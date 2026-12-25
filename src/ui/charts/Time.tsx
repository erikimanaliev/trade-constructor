import gsap from 'gsap';
import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { scaleLinear, scaleLog } from 'd3-scale';
import type { Axis } from '@/engine/data/grid';
import { NBSP, period } from '@/engine/format';
import type { Band } from '@/engine/outcome';
import { scaleOf, show, type Unit } from '@/engine/unit';
import { calm, clip, textWidth, useFonts, useWidth } from '../hooks';
import { ChartFrame, domainOf, Legend, spread, svgProps, ticksOf, tickWidth, timeTicks, Tip, YAxis, type Mark, type Point, type Series } from './common';
import { useMorph, type Shape } from './morph';
import { AXIS, FOG, GRID, INK, INK2, INK3, PAPER } from './palette';

interface Props {
  title: string;
  axis: Axis;
  series: Series[];
  unit: Unit;
  kind: 'line' | 'area' | 'share';
  log?: boolean;
  marks?: Mark[];
  bands?: Band[];
  at?: Point | null;
  onAt?(p: Point): void;
  height?: number;
  svg?: RefObject<SVGSVGElement | null>;
  /** Крупный график на стартовой странице: толще линия */
  big?: boolean;
}

const f = (v: number) => Math.round(v * 10) / 10;
const ok = Number.isFinite;

function linePath(x: number[], y: number[]): string {
  let s = '';
  for (let i = 0; i < y.length; i++) {
    if (!ok(y[i])) continue;
    const pen = i > 0 && ok(y[i - 1]);
    s += `${pen ? 'L' : 'M'}${f(x[i])} ${f(y[i])}`;
    if (!pen && !ok(y[i + 1])) s += 'h0.01';
  }
  return s;
}
/** Пропуск в данных соединяем пунктиром: видно, что ряд продолжается, но чисел нет. */
function gapPath(x: number[], y: number[]): string {
  let s = '';
  let last = -1;
  for (let i = 0; i < y.length; i++) {
    if (!ok(y[i])) continue;
    if (last >= 0 && last < i - 1) s += `M${f(x[last])} ${f(y[last])}L${f(x[i])} ${f(y[i])}`;
    last = i;
  }
  return s;
}
function areaPath(x: number[], y: number[], b: number[]): string {
  let s = '';
  for (let i = 0; i < y.length; ) {
    if (!ok(y[i])) {
      i++;
      continue;
    }
    let j = i;
    while (ok(y[j + 1])) j++;
    s += `M${f(x[i])} ${f(y[i])}`;
    for (let k = i + 1; k <= j; k++) s += `L${f(x[k])} ${f(y[k])}`;
    for (let k = j; k >= i; k--) s += `L${f(x[k])} ${f(b[k])}`;
    s += 'Z';
    i = j + 1;
  }
  return s;
}

const LINES = 9;
/** В подсказку помещается девять строк. Выбранный ряд среди них всегда: иначе непонятно, что откроется по нажатию. */
function brief<T extends { id: string }>(list: T[], near: string | null, max = LINES): T[] {
  const i = list.findIndex((r) => r.id === near);
  return i < max ? list.slice(0, max) : [...list.slice(0, max - 1), list[i]];
}

/** Ряды по времени: линии, области друг на друге и доли от целого. */
const NO_MARKS: Mark[] = [];
export function TimeChart({ title, axis, series, unit, kind, log, marks = NO_MARKS, bands = [], at, onAt, height, svg, big }: Props) {
  const [box, w] = useWidth<HTMLDivElement>();
  const fonts = useFonts();
  const cid = useId();
  const n = axis.labels.length;
  const narrow = w < 620;
  const stacked = kind !== 'line';
  const h = height ?? (narrow ? 280 : 360);
  const [hover, setHover] = useState<number | null>(null);
  const [near, setNear] = useState<string | null>(null);

  const geo = useMemo(() => {
    const loud = series.filter((s) => !s.quiet);
    const total = axis.labels.map((_, t) => series.reduce((a, s) => a + (ok(s.y[t]) ? Math.max(0, s.y[t]) : 0), 0));
    const some = axis.labels.map((_, t) => series.some((s) => ok(s.y[t])));
    const u: Unit = kind === 'share' ? { k: 'share' } : unit;
    // Слои: верх и низ каждой строки в исходных единицах
    const base = new Float64Array(n);
    const layers = series.map((s) => {
      const top: number[] = [];
      const low: number[] = [];
      for (let t = 0; t < n; t++) {
        const v = s.y[t];
        if (!stacked) (top.push(log && !(v > 0) ? NaN : v), low.push(0));
        else if (!some[t]) (top.push(NaN), low.push(NaN));
        else {
          const add = (ok(v) ? Math.max(0, v) : 0) / (kind === 'share' ? total[t] || 1 : 1);
          low.push(base[t]);
          top.push((base[t] += add));
        }
      }
      return { s, top, low };
    });
    let min = Infinity;
    let max = -Infinity;
    for (const l of layers) for (const v of l.top) if (ok(v)) (min = Math.min(min, v)), (max = Math.max(max, v));
    const sc = scaleOf([min, max], u);
    const dom = kind === 'share' ? ([0, 100] as [number, number]) : log ? ([min / sc.div, max / sc.div] as [number, number]) : domainOf(stacked ? 0 : min / sc.div, max / sc.div, u);
    const tk = ticksOf(dom[0], dom[1], narrow ? 4 : 5, log);
    const names = !narrow && loud.length > 1 && loud.length <= 9;
    const value = (s: Series) => {
      for (let t = n - 1; t >= 0; t--) if (ok(s.y[t]) && (!log || s.y[t] > 0)) return stacked && kind === 'share' ? show(s.y[t] / total[t], u) : show(s.y[t], u, sc);
      return '';
    };
    const tags = loud.map((s) => ({ id: s.id, name: clip(s.label, 168, 13), value: value(s) }));
    const right = names ? Math.ceil(Math.max(...tags.map((t) => textWidth(t.name, 13) + textWidth(t.value, 13, 600)))) + 30 : loud.length === 1 && !stacked ? Math.max(18, Math.ceil(textWidth(tags[0]?.value ?? '', big ? 17 : 14, 600) / 2) + 4) : 10;
    const left = tickWidth(tk.ticks, tk.digits);
    const x0 = left;
    const x1 = Math.max(left + 40, w - right);
    const x = (i: number) => (n === 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (n - 1));
    // Подписи серых полос: если две рядом не помещаются, вторая встаёт строкой выше
    const ends: number[] = [];
    const zones = marks.flatMap((m) => {
      const a = axis.labels.findIndex((l) => l >= m.from);
      let b = n - 1;
      while (b > 0 && axis.labels[b] > m.to) b--;
      if (a < 0 || b < a) return [];
      const half = n > 1 ? (x1 - x0) / (n - 1) / 2 : 20;
      const [z0, z1] = [Math.max(x0, x(a) - half), Math.min(x1, x(b) + half)];
      const tw = textWidth(m.label, 13);
      const at = Math.max(0, Math.min(w - tw, tw + 12 < z1 - z0 ? z0 + 8 : z1 > w * 0.6 ? z1 - tw : z0));
      return [{ key: m.from + m.label, label: m.label, x0: z0, x1: z1, at, tw, row: 0 }];
    });
    for (const z of [...zones].sort((p, q) => p.at - q.at)) {
      while (ends[z.row] !== undefined && ends[z.row] + 14 > z.at) z.row++;
      ends[z.row] = z.at + z.tw;
    }
    const topPad = marks.length ? 46 + 17 * Math.max(0, ends.length - 1) : 34;
    const plot = { x0, x1, y0: topPad, y1: h - 28 };
    const ys = (log ? scaleLog() : scaleLinear()).domain(tk.domain).range([plot.y1, plot.y0]);
    const y = (v: number) => ys(v) as number;
    const zero = log ? plot.y1 : y(Math.max(tk.domain[0], Math.min(0, tk.domain[1])));
    const shape: Shape = new Map();
    for (const l of layers) {
      shape.set(l.s.id, [...axis.labels.map((_, i) => x(i)), ...l.top.map((v) => (ok(v) ? y(v / sc.div) : NaN)), ...l.low.map((v) => (stacked ? (ok(v) ? y(v / sc.div) : NaN) : zero))]);
    }
    return { u, sc, tk, names, tags, plot, x, y, zero, shape, layers, total, loud, zones };
  }, [axis, series, unit, kind, log, w, h, narrow, stacked, n, big, fonts, marks]);

  const { plot, tk, sc, u, shape, loud, layers } = geo;
  const paths = useRef(new Map<string, SVGPathElement>());
  const gaps = useRef(new Map<string, SVGPathElement>());
  const fills = useRef(new Map<string, SVGPathElement>());
  const dots = useRef(new Map<string, SVGCircleElement>());
  const tags = useRef(new Map<string, SVGGElement>());
  const keep = <E,>(m: RefObject<Map<string, E>>, id: string) => (el: E | null) => void (el ? m.current.set(id, el) : m.current.delete(id));

  const draw = (s: Shape) => {
    const ends: { id: string; x: number; y: number }[] = [];
    for (const [id, v] of s) {
      const k = v.length / 3;
      const [x, y, b] = [v.slice(0, k), v.slice(k, 2 * k), v.slice(2 * k)];
      paths.current.get(id)?.setAttribute('d', linePath(x, y));
      gaps.current.get(id)?.setAttribute('d', gapPath(x, y));
      fills.current.get(id)?.setAttribute('d', areaPath(x, y, b));
      let e = k - 1;
      while (e > 0 && !ok(y[e])) e--;
      if (ok(y[e])) ends.push({ id, x: x[e], y: stacked ? (y[e] + b[e]) / 2 : y[e] });
    }
    for (const e of ends) {
      const d = dots.current.get(e.id);
      d?.setAttribute('cx', String(f(e.x)));
      d?.setAttribute('cy', String(f(e.y)));
    }
    const named = ends.filter((e) => tags.current.has(e.id));
    const at = spread(named.map((e) => e.y), 19, plot.y0 - 6, plot.y1 + 4);
    named.forEach((e, i) => {
      const g = tags.current.get(e.id)!;
      const single = loud.length === 1;
      g.setAttribute('transform', single ? `translate(${f(e.x)} ${f(e.y - (big ? 18 : 15))})` : `translate(${f(plot.x1 + 20)} ${f(at[i])})`);
      const lead = g.querySelector('polyline');
      if (lead) lead.setAttribute('points', Math.abs(at[i] - e.y) > 4 || e.x < plot.x1 - 2 ? `${f(e.x - plot.x1 - 12)},${f(e.y - at[i])} -10,0 -5,0` : '');
    });
  };

  // Новый ряд начинает движение с места старого: сначала ищем того же, потом любой освободившийся
  const labels = useRef(axis.labels);
  const adapt = (old: Shape): Shape => {
    const was = labels.current;
    const spare = [...old.keys()].filter((k) => !shape.has(k));
    const out: Shape = new Map();
    for (const [id, to] of shape) {
      const src = old.get(id) ?? old.get(spare.shift() ?? '');
      if (!src) {
        // Ряда не было: поднимается от основания
        out.set(id, to.map((v, i) => (i >= n && i < 2 * n && ok(v) ? geo.zero : v)));
        continue;
      }
      const k = src.length / 3;
      out.set(
        id,
        to.map((_, i) => {
          const part = Math.floor(i / n);
          let j = was.indexOf(axis.labels[i % n]);
          if (j < 0) j = axis.labels[i % n] < was[0] ? 0 : k - 1;
          return src[part * k + j];
        }),
      );
    }
    return out;
  };
  useMorph(shape, draw, adapt, { still: `${w}x${h}${fonts}`, ready: w > 0 });
  useLayoutEffect(() => {
    labels.current = axis.labels;
  });

  // Первое появление: график рисуется слева направо
  const veil = useRef<SVGRectElement>(null);
  const root = useRef<SVGGElement>(null);
  const shown = useRef(false);
  useLayoutEffect(() => {
    if (!w || !veil.current) return;
    if (shown.current) return veil.current.setAttribute('width', String(w));
    if (calm()) return void (shown.current = true);
    const tl = gsap.timeline({ paused: true });
    tl.fromTo(veil.current, { attr: { width: 0 } }, { attr: { width: w }, duration: 1.1, ease: 'power2.inOut' });
    if (root.current) tl.fromTo(root.current.querySelectorAll('[data-late]'), { opacity: 0 }, { opacity: 1, duration: 0.3, stagger: 0.04, clearProps: 'opacity' }, '-=0.25');
    const play = () => {
      shown.current = true;
      tl.play();
    };
    // Большой график на главной ждёт, пока до него долистают; остальные рисуются сразу
    const seen = big ? new IntersectionObserver(([e]) => e.isIntersecting && (play(), seen?.disconnect()), { threshold: 0.3 }) : null;
    if (seen) seen.observe(box.current!);
    else play();
    // Если ширина сменилась раньше показа, следующий запуск начнёт заново
    return () => {
      seen?.disconnect();
      tl.progress(1).kill();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w]);

  const near2 = (px: number, py: number): { t: number; id: string } => {
    const t = Math.max(0, Math.min(n - 1, Math.round(((px - plot.x0) / (plot.x1 - plot.x0)) * (n - 1)))) || 0;
    let id = loud[0]?.id ?? '';
    let best = Infinity;
    for (const l of layers) {
      if (l.s.quiet || !ok(l.top[t])) continue;
      const [a, b] = [geo.y(l.top[t] / sc.div), geo.y((l.low[t] || 0) / sc.div)];
      const d = stacked ? (py >= a && py <= b ? 0 : Math.min(Math.abs(py - a), Math.abs(py - b))) : Math.abs(py - a);
      if (d < best) [best, id] = [d, l.s.id];
    }
    return { t, id };
  };
  const spot = (e: PointerEvent<SVGElement>) => {
    const r = (e.currentTarget.ownerSVGElement ?? e.currentTarget).getBoundingClientRect();
    return near2(e.clientX - r.left, e.clientY - r.top);
  };
  const move = (e: PointerEvent<SVGElement>) => {
    const p = spot(e);
    setHover(p.t);
    setNear(p.id);
  };
  const pick = (t: number, id: string) => onAt?.({ row: id, period: axis.labels[t] });

  const atT = at ? axis.labels.indexOf(at.period) : -1;
  const focusT = hover ?? null;
  const readout = (t: number) =>
    layers
      .filter((l) => !l.s.quiet)
      .map((l) => ({ id: l.s.id, label: l.s.label, color: l.s.color, raw: l.s.y[t], value: show(kind === 'share' ? l.s.y[t] / geo.total[t] : l.s.y[t], u, sc) }))
      .sort((a, b) => (ok(b.raw) ? b.raw : -Infinity) - (ok(a.raw) ? a.raw : -Infinity));
  const markAt = (t: number) => marks.find((m) => axis.labels[t] >= m.from && axis.labels[t] <= m.to);
  const step = (dx: number, dy: number) => {
    const from = hover ?? (atT >= 0 ? atT : n - 1);
    const t = Math.max(0, Math.min(n - 1, from + (hover === null && dx ? 0 : dx)));
    setHover(t);
    const list = readout(t).map((r) => r.id);
    const i = list.indexOf(near ?? at?.row ?? list[0]);
    setNear(list[Math.max(0, Math.min(list.length - 1, i + dy))] ?? null);
  };
  const single = loud.length === 1;
  const xt = timeTicks(axis, plot.x1 - plot.x0);
  const unitText = sc.label && u.k !== 'index' ? sc.label : '';
  const spoken = focusT === null ? '' : `${period(axis.labels[focusT], true)}: ${brief(readout(focusT), near, 6).map((r) => `${r.label} ${r.value}`).join(', ')}`;

  return (
    <ChartFrame title={title} say={spoken} onStep={step} onEnter={() => hover !== null && pick(hover, near ?? loud[0].id)} onLeave={() => setHover(null)}>
      {(narrow || !geo.names) && loud.length > 1 && <Legend items={loud.map((s) => ({ ...s, kind: stacked ? 'box' : 'line' }))} />}
      <div ref={box} className="chart-box" style={{ height: h }}>
        {w > 0 && (
          <svg ref={svg} {...svgProps(w, h)}>
            <defs>
              <clipPath id={cid}>
                <rect ref={veil} x={0} y={-10} width={w} height={h + 20} />
              </clipPath>
            </defs>
            {geo.zones.map((z) => (
              <g key={z.key}>
                <rect x={z.x0} y={plot.y0 - 20} width={z.x1 - z.x0} height={plot.y1 - plot.y0 + 20} fill={FOG} />
                <text x={z.at} y={plot.y0 - 27 - 17 * z.row} fill={INK3}>
                  {z.label}
                </text>
              </g>
            ))}
            {xt.map(({ i }) => (
              <line key={i} x1={Math.round(geo.x(i)) + 0.5} x2={Math.round(geo.x(i)) + 0.5} y1={plot.y0} y2={plot.y1} stroke={GRID} strokeWidth={1} />
            ))}
            <YAxis ticks={tk.ticks} y={geo.y} x0={plot.x0} x1={plot.x1} d={tk.digits} base={0} />
            {unitText && (
              <text x={0} y={plot.y0 - 15} fill={INK3}>
                {unitText}
              </text>
            )}
            {xt.map(({ i, text }) => (
              <text key={i} x={geo.x(i)} y={h - 8} textAnchor={i === n - 1 && !geo.names && n > 1 ? 'end' : 'middle'} dx={i === n - 1 && !geo.names && n > 1 ? Math.min(textWidth(text) / 2, w - plot.x1) : 0} fill={focusT === i ? INK : INK3} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {text}
              </text>
            ))}
            {!stacked &&
              bands.map((b) => {
                const v = b.from / sc.div;
                if (!(v > tk.domain[0] && v < tk.domain[1])) return null;
                return (
                  <g key={b.label}>
                    <line x1={plot.x0} x2={plot.x1} y1={geo.y(v)} y2={geo.y(v)} stroke={INK3} strokeWidth={1.5} strokeDasharray="6 4" />
                    <text x={plot.x0 + 4} y={geo.y(v) - 7} fill={INK2} stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
                      {b.label}
                    </text>
                  </g>
                );
              })}
            {focusT !== null && <line x1={geo.x(focusT)} x2={geo.x(focusT)} y1={plot.y0 - 8} y2={plot.y1} stroke={AXIS} strokeWidth={1} />}
            <g clipPath={`url(#${cid})`}>
              {layers.map(({ s }) => (
                <g key={s.id}>
                  {(stacked || single) && !s.quiet && <path ref={keep(fills, s.id)} fill={s.color} fillOpacity={stacked ? (near && focusT !== null && near !== s.id ? 0.62 : 0.88) : 0} stroke={stacked ? PAPER : 'none'} strokeWidth={stacked ? 1.5 : 0} strokeLinejoin="round" />}
                  {!stacked && <path ref={keep(gaps, s.id)} fill="none" stroke={s.color} strokeWidth={1.5} strokeDasharray="2 5" strokeLinecap="round" opacity={0.8} />}
                  {!stacked && <path ref={keep(paths, s.id)} fill="none" stroke={s.color} strokeWidth={s.quiet ? 1.25 : big ? 4 : 3} strokeLinecap="round" strokeLinejoin="round" opacity={near && focusT !== null && !single && near !== s.id && !s.quiet ? 0.45 : 1} style={{ transition: 'opacity 160ms ease' }} />}
                </g>
              ))}
            </g>
            <g ref={root}>
              {!stacked &&
                layers
                  .filter((l) => !l.s.quiet)
                  .map(({ s }) => <circle key={s.id} data-late ref={keep(dots, s.id)} r={big ? 5.5 : 4.5} fill={s.color} stroke={PAPER} strokeWidth={2} />)}
              {(geo.names || (single && !stacked)) &&
                geo.tags.map((t) => (
                  <g key={t.id} data-late ref={keep(tags, t.id)}>
                    {single ? (
                      <text textAnchor="middle" fill={INK} fontWeight={600} fontSize={big ? 17 : 14} stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
                        {t.value}
                      </text>
                    ) : (
                      <>
                        <polyline fill="none" stroke={AXIS} strokeWidth={1} />
                        <text dy="0.34em" fill={INK2}>
                          {t.name}
                          <tspan fontWeight={600} fill={INK}>{`${NBSP}${NBSP}${t.value}`}</tspan>
                        </text>
                      </>
                    )}
                  </g>
                ))}
            </g>
            {atT >= 0 &&
              !stacked &&
              layers
                .filter((l) => l.s.id === at!.row && ok(l.top[atT]))
                .map((l) => <circle key="at" cx={geo.x(atT)} cy={geo.y(l.top[atT] / sc.div)} r={7.5} fill="none" stroke={INK} strokeWidth={2} />)}
            {focusT !== null &&
              !stacked &&
              layers
                .filter((l) => !l.s.quiet && ok(l.top[focusT]))
                .map((l) => <circle key={l.s.id} cx={geo.x(focusT)} cy={geo.y(l.top[focusT] / sc.div)} r={l.s.id === near ? 6 : 4} fill={l.s.color} stroke={PAPER} strokeWidth={2} />)}
            <rect
              x={0}
              y={0}
              width={w}
              height={h}
              fill="transparent"
              style={{ touchAction: 'pan-y', cursor: onAt ? 'pointer' : 'default' }}
              onPointerMove={move}
              onPointerDown={move}
              onPointerLeave={() => setHover(null)}
              onPointerCancel={() => setHover(null)}
              onClick={(e) => {
                const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
                const p = near2(e.clientX - r.left, e.clientY - r.top);
                pick(p.t, p.id);
              }}
            />
          </svg>
        )}
        {focusT !== null && w > 0 && (
          <Tip
            w={w}
            x={geo.x(focusT)}
            y={narrow ? 4 : plot.y0}
            head={period(axis.labels[focusT], true)}
            rows={brief(readout(focusT), near)
              .map((r) => ({ ...r, label: single ? '' : clip(r.label, 220, 13), color: single ? undefined : r.color, on: r.id === near && !single }))}
            foot={markAt(focusT)?.label}
          />
        )}
      </div>
    </ChartFrame>
  );
}

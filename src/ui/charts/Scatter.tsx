import { useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { scaleLinear, scaleLog, scaleSqrt } from 'd3-scale';
import { fmt } from '@/engine/format';
import { clip, textWidth, useFonts, useWidth } from '../hooks';
import { ChartFrame, svgProps, anchorAt, ticksOf, tickText, tickWidth, Tip, YAxis } from './common';
import { useMorph, type Shape } from './morph';
import { visible } from './place';
import { CAT, GRID, INK, INK2, INK3, PAPER } from './palette';
import { scaleOf, show, type Unit } from './units';

export interface Dot {
  id: string;
  label: string;
  x: number;
  y: number;
  size?: number;
}

interface Props {
  title: string;
  dots: Dot[];
  x: { label: string; unit: Unit; log?: boolean };
  y: { label: string; unit: Unit; log?: boolean };
  sizeLabel?: { label: string; unit: Unit };
  /** Линия равенства: факт против модели */
  diagonal?: boolean;
  /** Сколько нулей в расчёте есть, а точкой на логарифмической шкале быть не могут */
  hidden?: number;
  /** Сколько точек подписать */
  named?: number;
  at?: string | null;
  onAt?(id: string): void;
  svg?: RefObject<SVGSVGElement | null>;
}

/** Тысячу кругов по одному браузер рисует долго, поэтому точки одного размера идут одной линией. Крупные снизу, чтобы не закрыли мелкие */
export function bySize<T extends { r: number }>(pts: T[]): [number, T[]][] {
  const out = new Map<number, T[]>();
  for (const p of pts) {
    const d = Math.round(p.r * 2);
    out.set(d, [...(out.get(d) ?? []), p]);
  }
  return [...out].sort((a, b) => b[0] - a[0]);
}

/** Точки по двум показателям. Подписываем самые заметные, остальные называет подсказка. */
export function ScatterChart({ title, dots, x: X, y: Y, sizeLabel, diagonal, hidden = 0, named = 12, at, onAt, svg }: Props) {
  const [box, w] = useWidth<HTMLDivElement>();
  const fonts = useFonts();
  const [hover, setHover] = useState<number | null>(null);
  const narrow = w < 620;
  const h = Math.round(Math.max(320, Math.min(460, w * 0.62)));

  const geo = useMemo(() => {
    const { ok, lost } = visible(dots, X.log, Y.log);
    const sx = scaleOf(ok.map((d) => d.x), X.unit);
    const sy = scaleOf(ok.map((d) => d.y), Y.unit);
    const ext = (v: number[], log?: boolean): [number, number] => {
      let [lo, hi] = [Math.min(...v), Math.max(...v)];
      if (!v.length) [lo, hi] = log ? [1, 10] : [0, 1];
      if (log) return [lo * 0.8, hi * 1.25];
      const pad = (hi - lo || Math.abs(hi) || 1) * 0.06;
      return [lo >= 0 && lo < hi * 0.4 ? 0 : lo - pad, hi + pad];
    };
    let ex = ext(ok.map((d) => d.x / sx.div), X.log);
    let ey = ext(ok.map((d) => d.y / sy.div), Y.log);
    if (diagonal) ex = ey = [Math.min(ex[0], ey[0]), Math.max(ex[1], ey[1])];
    const tx = ticksOf(ex[0], ex[1], narrow ? 4 : 6, X.log);
    const ty = ticksOf(ey[0], ey[1], 5, Y.log);
    const left = tickWidth(ty.ticks, ty.digits);
    const plot = { x0: left, x1: w - 14, y0: 34, y1: h - 48 };
    const fx = (X.log ? scaleLog() : scaleLinear()).domain(tx.domain).range([plot.x0, plot.x1]);
    const fy = (Y.log ? scaleLog() : scaleLinear()).domain(ty.domain).range([plot.y1, plot.y0]);
    // Линия равенства идёт через точки, где x = y: начало и конец осей после округления бывают разными
    const [lo, hi] = [Math.max(tx.domain[0] * sx.div, ty.domain[0] * sy.div), Math.min(tx.domain[1] * sx.div, ty.domain[1] * sy.div)];
    const equal = diagonal && lo < hi ? { x1: fx(lo / sx.div) as number, y1: fy(lo / sy.div) as number, x2: fx(hi / sx.div) as number, y2: fy(hi / sy.div) as number } : null;
    const many = ok.length > 400;
    const top = Math.max(...ok.map((d) => d.size ?? 0), 0);
    const r = top > 0 ? scaleSqrt().domain([0, top]).range([3, narrow ? 16 : 24]) : null;
    const pts = ok.map((d) => ({ ...d, px: fx(d.x / sx.div) as number, py: fy(d.y / sy.div) as number, r: r ? (r(d.size ?? 0) as number) : many ? 2.2 : 5 }));
    const shape: Shape = many ? new Map() : new Map(pts.map((p) => [p.id, [p.px, p.py, p.r]]));
    // Подписи: сначала крупные и крайние точки, и только там, где не накрывают соседей
    const busy: [number, number, number, number][] = [];
    const rank = [...pts].sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || Math.abs(b.y) - Math.abs(a.y));
    const tags: { id: string; text: string; x: number; y: number; end: boolean }[] = [];
    if (!many)
      for (const p of rank) {
        if (tags.length >= (narrow ? Math.min(6, named) : named)) break;
        const t = clip(p.label, narrow ? 110 : 160, 13);
        const tw = textWidth(t, 13);
        for (const end of [false, true]) {
          const bx = end ? p.px - p.r - 5 - tw : p.px + p.r + 5;
          const b: [number, number, number, number] = [bx, p.py - 9, bx + tw, p.py + 9];
          if (b[0] < plot.x0 || b[2] > w || busy.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
          if (pts.some((q) => q !== p && q.px > b[0] - q.r && q.px < b[2] + q.r && q.py > b[1] - q.r && q.py < b[3] + q.r && q.r > 4)) continue;
          busy.push(b);
          tags.push({ id: p.id, text: t, x: end ? bx + tw : bx, y: p.py, end });
          break;
        }
      }
    return { ok, lost, pts, equal, sx, sy, tx, ty, plot, fx, fy, shape, many, tags };
  }, [dots, X, Y, diagonal, w, h, narrow, named, fonts]);

  const refs = useRef(new Map<string, SVGCircleElement>());
  useMorph(
    geo.shape,
    (s) => {
      for (const [id, [x, y, r]] of s) {
        const c = refs.current.get(id);
        c?.setAttribute('cx', x.toFixed(1));
        c?.setAttribute('cy', y.toFixed(1));
        c?.setAttribute('r', r.toFixed(1));
      }
    },
    (old) => new Map([...geo.shape].map(([id, v]) => [id, old.get(id) ?? [v[0], v[1], 0]])),
    { still: `${w}${fonts}`, ready: w > 0 && !geo.many },
  );

  const nearest = (e: PointerEvent<SVGElement>) => {
    const b = (e.currentTarget.ownerSVGElement ?? e.currentTarget).getBoundingClientRect();
    const [mx, my] = [e.clientX - b.left, e.clientY - b.top];
    let best = -1;
    let d = 900;
    geo.pts.forEach((p, i) => {
      const k = (p.px - mx) ** 2 + (p.py - my) ** 2;
      if (k < d) [d, best] = [k, i];
    });
    return best < 0 ? null : best;
  };
  const p = hover === null ? null : geo.pts[hover];
  const { plot } = geo;
  // Логарифма нет у нуля и у отрицательных чисел: о пропавших точках говорим прямо
  const lost = geo.lost + hidden;
  const total = geo.ok.length + lost;
  const chosen = geo.pts.find((d) => d.id === at);
  const unitOf = (a: typeof X, s: { label: string }) => (s.label && !a.label.includes(s.label) ? `${a.label}, ${s.label}` : a.label);
  return (
    <ChartFrame title={title} say={p ? `${p.label}: ${X.label} ${show(p.x, X.unit, geo.sx)}, ${Y.label} ${show(p.y, Y.unit, geo.sy)}` : ''} onStep={(dx, dy) => setHover((i) => Math.max(0, Math.min(geo.pts.length - 1, (i ?? -1) + (dx || dy))))} onEnter={() => p && onAt?.(p.id)} onLeave={() => setHover(null)}>
      <div ref={box} className="chart-box" style={{ height: h }}>
        {w > 0 && (
          <svg ref={svg} {...svgProps(w, h)}>
            <YAxis ticks={geo.ty.ticks} y={(v) => geo.fy(v) as number} x0={plot.x0} x1={plot.x1} d={geo.ty.digits} base={0} />
            {geo.tx.ticks.map((t) => (
              <g key={t}>
                <line x1={geo.fx(t)} x2={geo.fx(t)} y1={plot.y0} y2={plot.y1} stroke={GRID} />
                <text x={geo.fx(t)} y={plot.y1 + 18} textAnchor={anchorAt(geo.fx(t), tickText(t, geo.tx.digits), w)} fill={INK3} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {tickText(t, geo.tx.digits)}
                </text>
              </g>
            ))}
            <text x={0} y={16} fill={INK2}>
              {unitOf(Y, geo.sy)}
            </text>
            <text x={plot.x1} y={h - 8} textAnchor="end" fill={INK2}>
              {unitOf(X, geo.sx)}
            </text>
            {geo.equal && <line {...geo.equal} stroke={INK3} strokeWidth={1.5} strokeDasharray="6 4" />}
            {geo.many ? (
              bySize(geo.pts).map(([d, list]) => <path key={d} d={list.map((q) => `M${q.px.toFixed(1)} ${q.py.toFixed(1)}h0.01`).join('')} stroke={CAT[0]} strokeOpacity={0.35} strokeWidth={d} strokeLinecap="round" fill="none" />)
            ) : (
              geo.pts.map((q) => <circle key={q.id} ref={(el) => void (el ? refs.current.set(q.id, el) : refs.current.delete(q.id))} fill={CAT[0]} fillOpacity={0.62} stroke={PAPER} strokeWidth={1.5} />)
            )}
            {geo.tags.map((t) => (
              <text key={t.id} x={t.x} y={t.y} dy="0.34em" textAnchor={t.end ? 'end' : 'start'} fill={INK2} stroke={PAPER} strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">
                {t.text}
              </text>
            ))}
            {chosen && <circle cx={chosen.px} cy={chosen.py} r={chosen.r + 3} fill="none" stroke={INK} strokeWidth={2} />}
            {p && <circle cx={p.px} cy={p.py} r={Math.max(4, p.r)} fill={CAT[0]} stroke={INK} strokeWidth={2} />}
            <rect width={w} height={h} fill="transparent" style={{ touchAction: 'pan-y', cursor: onAt ? 'pointer' : 'default' }} onPointerMove={(e) => setHover(nearest(e))} onPointerDown={(e) => setHover(nearest(e))} onPointerLeave={() => setHover(null)} onClick={() => p && onAt?.(p.id)} />
          </svg>
        )}
        {p && (
          <Tip
            w={w}
            x={p.px}
            y={Math.max(0, p.py - 30)}
            head={clip(p.label, 260, 13)}
            rows={[
              { id: 'x', label: X.label, value: show(p.x, X.unit, geo.sx) },
              { id: 'y', label: Y.label, value: show(p.y, Y.unit, geo.sy) },
              ...(sizeLabel && p.size !== undefined ? [{ id: 's', label: sizeLabel.label, value: show(p.size, sizeLabel.unit) }] : []),
            ]}
          />
        )}
      </div>
      {lost > 0 && (
        <p className="chart-note">
          {geo.ok.length ? `На графике ${fmt(geo.ok.length, 0)} из ${fmt(total, 0)} точек` : `Ни одной из ${fmt(total, 0)} точек на графике нет`}: логарифмическая шкала не показывает нули и отрицательные числа.{diagonal ? ' В самом расчёте эти наблюдения есть.' : ' Чтобы увидеть все, выберите обычную шкалу.'}
        </p>
      )}
    </ChartFrame>
  );
}

import { useMemo, useState, type PointerEvent, type RefObject } from 'react';
import { scaleLinear } from 'd3-scale';
import { fmt, period } from '@/engine/format';
import type { FitColumn, ModelResult } from '@/engine/outcome';
import { clip, textWidth, useFonts, useWidth } from '../hooks';
import { ChartFrame, Legend, svgProps, anchorAt, ticksOf, tickText, tickWidth, Tip, YAxis } from './common';
import { placeOf } from './place';
import { AXIS, BAND, CAT, GRID, INK, INK2, INK3, PAPER } from './palette';

const num = (v: number) => fmt(v, Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 1 ? 2 : 3);

/** Коэффициенты с доверительными интервалами. Столбцы таблицы стоят рядом: видно, меняется ли вывод. */
export function CoefChart({ title, cols, svg }: { title: string; cols: FitColumn[]; svg?: RefObject<SVGSVGElement | null> }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const fonts = useFonts();
  const [hover, setHover] = useState<string | null>(null);
  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cols) for (const k of c.coefs) if (!/^(const|_cons|\(Intercept\))$/i.test(k.name)) m.set(k.name, k.label);
    return [...m];
  }, [cols]);
  const narrow = w < 560;
  const label = narrow ? 0 : Math.min(260, Math.max(0, ...names.map(([, l]) => textWidth(l, 14))) + 18);
  const line = Math.max(18, 15 * cols.length + 8);
  const row = line + (narrow ? 26 : 14);
  const h = names.length * row + 34;
  const all = cols.flatMap((c) => c.coefs.filter((k) => names.some(([n]) => n === k.name)).flatMap((k) => k.ci)).filter(Number.isFinite);
  const tk = ticksOf(Math.min(0, ...all), Math.max(0, ...all), narrow ? 4 : 6);
  const x = scaleLinear().domain(tk.domain).range([label + 8, w - 14]);
  void fonts;
  const said = hover?.split('|');
  const cur = said && cols[Number(said[0])]?.coefs.find((k) => k.name === said[1]);
  return (
    <ChartFrame title={title} say={cur ? `${cur.label}: ${num(cur.beta)}, от ${num(cur.ci[0])} до ${num(cur.ci[1])}` : ''}>
      {cols.length > 1 && <Legend items={cols.map((c, i) => ({ id: String(i), label: /^\(\d+\)$/.test(c.title) ? `${c.title} ${c.method}` : c.title, color: CAT[i % CAT.length] }))} />}
      <div ref={box} className="chart-box" style={{ height: h }}>
        {w > 0 && (
          <svg ref={svg} {...svgProps(w, h)}>
            {tk.ticks.map((t) => (
              <g key={t}>
                <line x1={x(t)} x2={x(t)} y1={0} y2={h - 26} stroke={t === 0 ? INK3 : GRID} strokeWidth={t === 0 ? 1.5 : 1} />
                <text x={x(t)} y={h - 8} textAnchor={anchorAt(x(t), tickText(t, tk.digits), w)} fill={INK3} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {tickText(t, tk.digits)}
                </text>
              </g>
            ))}
            {names.map(([name, l], r) => (
              <g key={name} transform={`translate(0 ${r * row})`}>
                {r > 0 && <line x1={0} x2={w} y1={0} y2={0} stroke={GRID} />}
                <text x={0} y={narrow ? 17 : row / 2} dy={narrow ? 0 : '0.34em'} fontSize={14} fill={INK}>
                  {clip(l, narrow ? w : label - 10, 14)}
                </text>
                {cols.map((c, i) => {
                  const k = c.coefs.find((q) => q.name === name);
                  if (!k || !Number.isFinite(k.beta)) return null;
                  const y = (narrow ? 24 : 7) + line / 2 + (i - (cols.length - 1) / 2) * 15;
                  const key = `${i}|${name}`;
                  const [a, b] = [Math.max(tk.domain[0], k.ci[0]), Math.min(tk.domain[1], k.ci[1])];
                  return (
                    <g key={i} onPointerEnter={() => setHover(key)} onPointerLeave={() => setHover(null)} onPointerDown={() => setHover(key)}>
                      <rect x={x(a) - 10} y={y - 8} width={x(b) - x(a) + 20} height={16} fill="transparent" />
                      <line x1={x(a)} x2={x(b)} y1={y} y2={y} stroke={CAT[i % CAT.length]} strokeWidth={hover === key ? 4 : 2.5} strokeLinecap="round" />
                      <circle cx={x(k.beta)} cy={y} r={5} fill={k.p < 0.05 ? CAT[i % CAT.length] : PAPER} stroke={k.p < 0.05 ? PAPER : CAT[i % CAT.length]} strokeWidth={2} />
                    </g>
                  );
                })}
              </g>
            ))}
          </svg>
        )}
        {cur && said && (
          <Tip
            w={w}
            x={x(cur.beta)}
            y={names.findIndex(([n]) => n === cur.name) * row}
            head={cols.length > 1 ? cols[Number(said[0])].title : cur.label}
            rows={[
              { id: 'b', label: 'оценка', value: num(cur.beta) },
              { id: 'c', label: '95% интервал', value: `${num(cur.ci[0])} … ${num(cur.ci[1])}` },
              { id: 'p', label: 'p-value', value: cur.p < 0.001 ? `< ${fmt(0.001, 3)}` : fmt(cur.p, 3) },
            ]}
          />
        )}
      </div>
      <p className="chart-note">Точка это оценка, линия это 95% доверительный интервал. Полая точка: отличие от нуля статистически не подтверждено (p ≥ 0,05).</p>
    </ChartFrame>
  );
}

/** Отклик во времени с доверительной полосой: импульсные функции и событие по годам. */
type Path = NonNullable<ModelResult['paths']>[number];
export function PathChart({ path, svg }: { path: Path; svg?: RefObject<SVGSVGElement | null> }) {
  const [box, w] = useWidth<HTMLDivElement>();
  useFonts();
  const [hover, setHover] = useState<number | null>(null);
  const h = 230;
  const n = path.x.length;
  // Уровень ряда вроде 17,2 от нуля превращается в прямую: такой шкале ноль не нужен
  const also = path.also ?? [];
  const known = [...path.y, ...path.lo, ...path.hi, ...also.flatMap((a) => a.y)].filter(Number.isFinite);
  const bare = path.lo.every((v, i) => v === path.hi[i]);
  const far = Math.min(...known) > 0.5 * Math.max(...known) && (bare || also.length > 0);
  const all = far ? known : [...known, 0];
  const tk = ticksOf(Math.min(...all), Math.max(...all), 4);
  const left = tickWidth(tk.ticks, tk.digits);
  const y = scaleLinear().domain(tk.domain).range([h - 28, 12]);
  const { x, mark } = placeOf(path, left + 6, w - 14);
  const edge = path.x.map((_, i) => i).filter((i) => Number.isFinite(path.lo[i]) && Number.isFinite(path.hi[i]));
  const point = (i: number, v: number) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
  const band = `M${[...edge.map((i) => point(i, path.hi[i])), ...edge.toReversed().map((i) => point(i, path.lo[i]))].join('L')}Z`;
  // Там, где чисел нет, линия прерывается
  const lineOf = (v: number[]) => v.map((a, i) => (Number.isFinite(a) ? `${i && Number.isFinite(v[i - 1]) ? 'L' : 'M'}${x(i).toFixed(1)} ${y(a).toFixed(1)}` : '')).join('');
  const every = Math.max(1, Math.ceil((n * 40) / Math.max(1, w - left)));
  // При неровном шаге подписываем годы, пока соседние подписи не налезают друг на друга
  const clear = path.x.reduce<number[]>((a, _, i) => (!a.length || x(i) - x(a[a.length - 1]) >= 40 ? [...a, i] : a), []);
  // У месяцев подписываем январи: год читается сразу и подписи не налезают друг на друга
  const januaries = path.x.flatMap((t, i) => (/^\d{4}-01$/.test(t) ? [i] : []));
  const skip = Math.max(1, Math.ceil((januaries.length * 40) / Math.max(1, w - left)));
  const labels = januaries.length > 1 ? januaries.filter((_, k) => k % skip === 0).map((i) => [i, path.x[i].slice(0, 4)] as const) : path.at ? clear.map((i) => [i, period(path.x[i])] as const) : path.x.flatMap((t, i) => (i % every ? [] : [[i, period(t)] as const]));
  const at = (e: PointerEvent<SVGRectElement>) => {
    const b = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const px = e.clientX - b.left;
    setHover(path.x.reduce((best, _, i) => (Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best), 0));
  };
  return (
    <ChartFrame title={path.title} say={hover === null ? '' : `${period(path.x[hover])}: ${num([path.y, ...also.map((a) => a.y)].map((v) => v[hover]).find(Number.isFinite) ?? NaN)}`} onStep={(d) => setHover((v) => Math.max(0, Math.min(n - 1, (v ?? -1) + d)))} onLeave={() => setHover(null)}>
      <h4 className="chart-sub">{path.title}</h4>
      {(also.length > 0 || path.band) && <Legend items={[{ id: 'y', label: path.name ?? 'оценка', color: CAT[0] }, ...also.map((a, k) => ({ id: a.label, label: a.label, color: CAT[k + 1] })), ...(path.band ? [{ id: 'band', label: path.band, color: BAND, kind: 'box' as const }] : [])]} />}
      <div ref={box} className="chart-box" style={{ height: h }}>
        {w > 0 && (
          <svg ref={svg} {...svgProps(w, h)}>
            <YAxis ticks={tk.ticks} y={(v) => y(v)} x0={left} x1={w} d={tk.digits} base={far ? tk.domain[0] : 0} />
            <path d={band} fill={CAT[0]} fillOpacity={0.14} />
            {mark !== null && <line x1={mark} x2={mark} y1={6} y2={h - 28} stroke={INK3} strokeWidth={1.5} strokeDasharray="6 4" />}
            {also.map((a, k) => <path key={a.label} d={lineOf(a.y)} fill="none" stroke={CAT[k + 1]} strokeWidth={2} strokeDasharray="7 5" strokeLinejoin="round" />)}
            <path d={lineOf(path.y)} fill="none" stroke={CAT[0]} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
            {n <= 16 && path.y.map((v, i) => Number.isFinite(v) && <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={CAT[0]} stroke={PAPER} strokeWidth={1.5} />)}
            {labels.map(([i, t]) => <text key={i} x={x(i)} y={h - 8} textAnchor="middle" fill={INK3}>{t}</text>)}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={6} y2={h - 28} stroke={AXIS} />}
            {hover !== null && Number.isFinite(path.y[hover]) && <circle cx={x(hover)} cy={y(path.y[hover])} r={5} fill={CAT[0]} stroke={PAPER} strokeWidth={2} />}
            <rect width={w} height={h} fill="transparent" style={{ touchAction: 'pan-y' }} onPointerMove={at} onPointerDown={at} onPointerLeave={() => setHover(null)} />
          </svg>
        )}
        {hover !== null && <Tip w={w} x={x(hover)} y={8} head={path.over ? `${path.over} ${path.x[hover]}` : period(path.x[hover], true)} rows={[{ id: 'y', label: path.name ?? 'оценка', value: num(path.y[hover]), v: path.y[hover] }, ...also.map((a) => ({ id: a.label, label: a.label, value: num(a.y[hover]), v: a.y[hover] })), ...(bare ? [] : [{ id: 'c', label: path.band ?? 'интервал', value: `${num(path.lo[hover])} … ${num(path.hi[hover])}`, v: path.lo[hover] }])].filter((r) => Number.isFinite(r.v))} />}
      </div>
    </ChartFrame>
  );
}
void INK2;

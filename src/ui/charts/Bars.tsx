import { useMemo, useRef, useState, type RefObject } from 'react';
import { scaleOf, show, type Scale, type Unit } from './units';
import { clip, textWidth, useFonts, useWidth } from '../hooks';
import { ChartFrame, svgProps } from './common';
import { useMorph, type Shape } from './morph';
import { AXIS, CAT, INK, INK2, INK3 } from './palette';

export interface Bar {
  id: string;
  label: string;
  value: number;
  color?: string;
  /** Мелкая строка в подсказке */
  note?: string;
}

interface Props {
  title: string;
  bars: Bar[];
  unit: Unit;
  scale?: Scale;
  at?: string | null;
  onAt?(id: string): void;
  svg?: RefObject<SVGSVGElement | null>;
}

/** Строки по убыванию: одна шкала, длина столбца это величина, подпись у конца. */
export function BarChart({ title, bars, unit, scale, at, onAt, svg }: Props) {
  const [box, w] = useWidth<HTMLDivElement>();
  const fonts = useFonts();
  const [hover, setHover] = useState<string | null>(null);
  const narrow = w < 560;
  const step = narrow ? 48 : 36;
  const h = bars.length * step + 6;

  const geo = useMemo(() => {
    const vals = bars.map((b) => b.value);
    const sc = scale ?? scaleOf(vals, unit);
    const text = bars.map((b) => show(b.value, unit, sc));
    const max = Math.max(0, ...vals.filter(Number.isFinite));
    const min = Math.min(0, ...vals.filter(Number.isFinite));
    const label = narrow ? 0 : Math.min(260, Math.max(...bars.map((b) => textWidth(b.label, 14))) + 16);
    const vw = Math.max(...text.map((t) => textWidth(t, 14, 600))) + 12;
    const x0 = label + (min < 0 ? vw : 0);
    const x1 = Math.max(x0 + 40, w - vw);
    const k = (x1 - x0) / (max - min || 1);
    const zero = x0 - min * k;
    const shape: Shape = new Map(bars.map((b, i) => [b.id, [i * step, zero, Number.isFinite(b.value) ? b.value * k : 0]]));
    return { text, label, zero, shape };
  }, [bars, unit, scale, w, narrow, step, fonts]);

  const rows = useRef(new Map<string, SVGGElement>());
  const draw = (s: Shape) => {
    for (const [id, [y, zero, len]] of s) {
      const g = rows.current.get(id);
      if (!g) continue;
      g.setAttribute('transform', `translate(0 ${y.toFixed(1)})`);
      const [p, t] = [g.querySelector('path'), g.querySelector('[data-value]')];
      const top = narrow ? 23 : 9;
      const a = Math.abs(len);
      const r = Math.min(4, a / 2);
      const d = len >= 0 ? 1 : -1;
      p?.setAttribute('d', a < 0.5 ? `M${zero} ${top}h1v18h-1z` : `M${zero} ${top}h${d * (a - r)}q${d * r} 0 ${d * r} ${r}v${18 - 2 * r}q0 ${r} ${-d * r} ${r}h${-d * (a - r)}z`);
      t?.setAttribute('x', String((zero + len + d * 8).toFixed(1)));
      t?.setAttribute('text-anchor', d > 0 ? 'start' : 'end');
    }
  };
  useMorph(geo.shape, draw, (old) => {
    const out: Shape = new Map();
    for (const [id, v] of geo.shape) out.set(id, old.get(id) ?? [v[0] + 24, v[1], 0]);
    return out;
  }, { still: `${w}${fonts}`, ready: w > 0, duration: 0.6 });

  const move = (dx: number, dy: number) => {
    const i = bars.findIndex((b) => b.id === (hover ?? at));
    setHover(bars[Math.max(0, Math.min(bars.length - 1, i + (dy || dx)))]?.id ?? null);
  };
  const now = bars.findIndex((b) => b.id === hover);
  return (
    <ChartFrame title={title} say={now >= 0 ? `${bars[now].label}: ${geo.text[now]}` : ''} onStep={move} onEnter={() => hover && onAt?.(hover)} onLeave={() => setHover(null)}>
      <div ref={box} className="chart-box" style={{ height: h }}>
        {w > 0 && (
          <svg ref={svg} {...svgProps(w, h)}>
            {geo.zero > geo.label + 1 && <line x1={geo.zero - 0.5} x2={geo.zero - 0.5} y1={0} y2={h} stroke={AXIS} />}
            {bars.map((b, i) => (
              <g
                key={b.id}
                ref={(el) => void (el ? rows.current.set(b.id, el) : rows.current.delete(b.id))}
                style={{ cursor: onAt ? 'pointer' : 'default' }}
                onPointerEnter={() => setHover(b.id)}
                onPointerLeave={() => setHover(null)}
                onClick={() => onAt?.(b.id)}
              >
                <rect x={0} y={0} width={w} height={step} fill="transparent" />
                <text x={0} y={narrow ? 15 : 18} dy={narrow ? 0 : '0.34em'} fontSize={14} fill={hover === b.id || at === b.id ? INK : INK2}>
                  {clip(b.label, narrow ? w - 8 : geo.label - 12, 14)}
                </text>
                <path fill={b.color ?? CAT[0]} opacity={hover && hover !== b.id ? 0.55 : 1} stroke={at === b.id ? INK : 'none'} strokeWidth={at === b.id ? 2 : 0} style={{ transition: 'opacity 160ms ease' }} />
                <text data-value y={(narrow ? 23 : 9) + 9} dy="0.34em" fontSize={14} fontWeight={600} fill={Number.isFinite(b.value) ? INK : INK3} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {geo.text[i]}
                </text>
              </g>
            ))}
          </svg>
        )}
      </div>
    </ChartFrame>
  );
}

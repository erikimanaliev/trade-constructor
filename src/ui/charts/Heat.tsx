import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Axis } from '@/engine/data/grid';
import { fmt, period } from '@/engine/format';
import { apcaInk } from './ink';
import { clip, textWidth, useFonts, useWidth } from '../hooks';
import { ChartFrame, svgProps, Tip, timeTicks, type Point, type Series } from './common';
import { div, GRID, INK, INK2, INK3, PAPER, seq } from './palette';
import { digitsOf, scaleOf, show, type Unit } from './units';

interface Props {
  title: string;
  axis: Axis;
  series: Series[];
  unit: Unit;
  /** Значение, вокруг которого расходятся цвета: 1 для RCA, 0 для приростов */
  middle?: number;
  at?: Point | null;
  onAt?(p: Point): void;
  svg?: RefObject<SVGSVGElement | null>;
}

/** Тепловая карта «строки × периоды». Число в клетке видно, если помещается, иначе в подсказке. */
export function HeatChart({ title, axis, series, unit, middle, at, onAt, svg }: Props) {
  const [box, w] = useWidth<HTMLDivElement>();
  useFonts();
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const n = axis.labels.length;
  const narrow = w < 620;
  const label = narrow ? 0 : Math.min(230, Math.max(0, ...series.map((s) => textWidth(s.label, 14))) + 14);
  const row = narrow ? 50 : 30;
  const cw = Math.max(3, (w - label) / n);
  // Клетки уже трёх пикселей не разглядеть. Если периодов больше, чем помещается, график прокручивается вбок, а названия строк стоят на месте
  const full = label + n * cw;
  const wide = full > w + 1;
  const scroll = useRef<HTMLDivElement>(null);
  const names = useRef<SVGGElement>(null);
  const gone = scroll.current?.scrollLeft ?? 0;
  // Единица стоит отдельной строкой внизу: у выбранных строк она может быть не такой, как у всей таблицы
  const foot = 18;
  const h = series.length * row + 28 + foot;
  const { sc, colour, text } = useMemo(() => {
    const all = series.flatMap((s) => Array.from(s.y)).filter(Number.isFinite);
    const sorted = [...all].sort((a, b) => a - b);
    // Крайние 2 % не растягивают шкалу: иначе одна клетка съест все оттенки
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))] ?? 0;
    const sc = scaleOf(all, unit);
    const [lo, hi] = [q(0.02), q(0.98)];
    const mid = middle ?? (lo < 0 && hi > 0 ? 0 : undefined);
    const colour = (v: number) => {
      if (mid === undefined) return seq((v - Math.min(0, lo)) / (hi - Math.min(0, lo) || 1));
      // Индексы вокруг единицы сравниваем в логарифмах: 2 и 1/2 одинаково далеки
      const k = mid === 1 ? Math.log(Math.max(v, 0.05)) / Math.log(Math.max(2, hi)) : (v - mid) / Math.max(Math.abs(hi - mid), Math.abs(lo - mid), 1e-9);
      return div(0.5 + Math.max(-1, Math.min(1, k)) / 2);
    };
    const d = Math.min(digitsOf(unit), Math.max(...all.map((v) => Math.abs(v / sc.div)), 0) >= 100 ? 0 : 2);
    return { sc, colour, text: (v: number) => fmt(v / sc.div, d) };
  }, [series, unit, middle]);
  const fits = cw > textWidth('00,00', 12) + 6;
  const cell = (r: number, c: number) => series[r]?.y[c];
  const step = (dx: number, dy: number) => setHover((x) => (x ? { r: Math.max(0, Math.min(series.length - 1, x.r + dy)), c: Math.max(0, Math.min(n - 1, x.c + dx)) } : { r: 0, c: n - 1 }));
  const now = hover && series[hover.r] ? hover : null;
  // Открываем на последних периодах, как и таблицу под графиком
  useLayoutEffect(() => {
    if (scroll.current && wide) scroll.current.scrollLeft = scroll.current.scrollWidth;
  }, [wide, full, w]);
  // Стрелками с клавиатуры можно уйти за край: клетка догоняется прокруткой
  useEffect(() => {
    const el = scroll.current;
    if (!el || !now || !wide) return;
    const x = now.c * cw;
    const seen = w - label;
    if (x < el.scrollLeft) el.scrollLeft = x;
    else if (x + cw > el.scrollLeft + seen) el.scrollLeft = x + cw - seen;
  }, [now, wide, cw, w, label]);
  return (
    <ChartFrame title={title} say={now ? `${series[now.r].label}, ${period(axis.labels[now.c], true)}: ${show(cell(now.r, now.c), unit, sc)}` : ''} onStep={step} onEnter={() => now && onAt?.({ row: series[now.r].id, period: axis.labels[now.c] })} onLeave={() => setHover(null)}>
      <div ref={box} className="chart-box" style={{ height: h }}>
        {w > 0 && (
          <div ref={scroll} className={wide ? 'chart-scroll' : undefined} onScroll={(e) => names.current?.setAttribute('transform', `translate(${e.currentTarget.scrollLeft} 0)`)}>
            <svg ref={svg} {...svgProps(Math.max(w, full), h)} onPointerLeave={() => setHover(null)}>
              {series.map((s, r) => (
                <g key={s.id}>
                  {axis.labels.map((l, c) => {
                    const v = s.y[c];
                    const has = Number.isFinite(v);
                    const [x, y, hh] = [label + c * cw, r * row + (narrow ? 20 : 1), 28];
                    const fill = has ? colour(v) : 'none';
                    const chosen = at?.row === s.id && at.period === l;
                    return (
                      <g key={l} style={{ cursor: onAt ? 'pointer' : 'default' }} onPointerEnter={() => setHover({ r, c })} onPointerDown={() => setHover({ r, c })} onClick={() => onAt?.({ row: s.id, period: l })}>
                        <rect x={x + 1} y={y} width={Math.max(1, cw - 2)} height={hh} rx={Math.min(4, cw / 4)} fill={has ? fill : PAPER} stroke={has ? (chosen || (now?.r === r && now.c === c) ? INK : 'none') : GRID} strokeWidth={chosen ? 2 : has ? 1.5 : 1} strokeDasharray={has ? undefined : '2 3'} style={{ transition: 'fill 300ms ease' }} />
                        {fits && has && (
                          <text x={x + cw / 2} y={y + hh / 2} dy="0.35em" textAnchor="middle" fontSize={12} fill={apcaInk(fill)} style={{ fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>
                            {text(v)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              ))}
              {timeTicks(axis, Math.max(w, full) - label).map(({ i, text: t }) => (
                <text key={i} x={label + (i + 0.5) * cw} y={h - foot - 8} textAnchor="middle" fill={INK3}>
                  {t}
                </text>
              ))}
              <g ref={names} className="chart-names">
                {wide && !narrow && <rect width={label} height={h} fill={PAPER} />}
                {sc.label && unit.k !== 'index' && (
                  <text x={0} y={h - 5} fill={INK2}>
                    {`Числа в клетках: ${sc.label}`}
                  </text>
                )}
                {series.map((s, r) => (
                  <text key={s.id} x={0} y={r * row + (narrow ? 14 : row / 2)} dy={narrow ? 0 : '0.34em'} fontSize={14} fill={now?.r === r ? INK : INK2}>
                    {clip(s.label, narrow ? w : label - 12, 14)}
                  </text>
                ))}
              </g>
            </svg>
          </div>
        )}
        {now && <Tip w={w} x={label + (now.c + 0.5) * cw - gone} y={Math.max(0, now.r * row - 8)} head={`${clip(series[now.r].label, 240, 13)}, ${period(axis.labels[now.c], true)}`} rows={[{ id: 'v', label: '', value: show(cell(now.r, now.c), unit, sc) }]} />}
      </div>
    </ChartFrame>
  );
}

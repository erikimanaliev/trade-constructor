import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { scaleLinear, scaleLog } from 'd3-scale';
import { fmt, period, sci } from '@/engine/format';
import type { Axis } from '@/engine/data/grid';
import type { Unit } from '@/engine/unit';
import { textWidth } from '../hooks';
import { AXIS, FACE, GRID, INK3 } from './palette';

export interface Series {
  id: string;
  label: string;
  color: string;
  y: ArrayLike<number>;
  /** Фон для сравнения: тонкая серая линия без подписи */
  quiet?: boolean;
}

/** Отрезок оси, который надо пометить: например, годы по данным партнёров. */
export interface Mark {
  from: string;
  to: string;
  label: string;
}

export interface Point {
  row: string;
  /** Подпись периода: «2024» */
  period: string;
}

export const digits = (step: number) => (step >= 1 ? 0 : Math.ceil(-Math.log10(step) - 1e-9));

/** На логарифмической оси у каждого деления своё число знаков: 0,1; 10; 1 000 */
const OWN = -1;
export const tickText = (t: number, d: number) => {
  const n = d === OWN ? digits(t) : d;
  // Шаг меньше миллионной доли: нули после запятой ничего не говорят, пишем со степенью
  if (n > 6 && t) return sci(t, n + Math.floor(Math.log10(Math.abs(t)) + 1e-9) + 1);
  return n > 6 ? '0' : fmt(t, n, d !== OWN);
};

/** Деления оси: круглые числа, не больше n. */
export function ticksOf(lo: number, hi: number, n: number, log = false): { domain: [number, number]; ticks: number[]; digits: number } {
  if (log) {
    const s = scaleLog().domain([lo, hi]).nice();
    const all = s.ticks(n).filter((v) => /^[125]/.test(String(v).replace(/^0\.0*/, '')));
    const ten = all.filter((v) => /^1/.test(String(v).replace(/^0\.0*/, '')));
    const ticks = ten.length >= 3 ? ten : all;
    return { domain: s.domain() as [number, number], ticks, digits: OWN };
  }
  const s = scaleLinear().domain([lo, hi]).nice(n);
  const ticks = s.ticks(n);
  return { domain: s.domain() as [number, number], ticks, digits: digits(ticks.length > 1 ? ticks[1] - ticks[0] : 1) };
}

const FROM_ZERO = new Set(['money', 'share', 'tons', 'hhi', 'count', 'people']);
/** Объёмы и доли всегда от нуля; индексы и цены можно показать ближе, если они меняются в узких пределах. */
export function domainOf(min: number, max: number, u: Unit): [number, number] {
  if (min > max) return [0, 1];
  if (min === max) return min === 0 ? [0, 1] : min > 0 ? [0, max * 1.1] : [min * 1.1, 0];
  if (FROM_ZERO.has(u.k) || min < 0 || min < max * 0.6) return [Math.min(0, min), Math.max(0, max)];
  const pad = (max - min) * 0.15;
  return [min - pad, max + pad];
}

/** Подписи оси времени: через равное число лет, последний период подписан всегда. */
export function timeTicks(axis: Axis, width: number): { i: number; text: string }[] {
  const n = axis.labels.length;
  if (axis.kind === 'month') {
    const jan = axis.labels.flatMap((l, i) => (l.endsWith('-01') ? [{ i, text: l.slice(0, 4) }] : []));
    if (jan.length < 2) {
      const step = Math.max(1, Math.ceil((n * 64) / width));
      return axis.labels.flatMap((l, i) => ((n - 1 - i) % step ? [] : [{ i, text: period(l) }]));
    }
    const step = Math.max(1, Math.ceil((jan.length * 48) / width));
    return jan.filter((_, i) => (jan.length - 1 - i) % step === 0);
  }
  const step = Math.max(1, Math.ceil((n * 46) / width));
  return axis.labels.flatMap((text, i) => ((n - 1 - i) % step ? [] : [{ i, text }]));
}

/** Разводит подписи по высоте, чтобы они не налезали друг на друга. */
export function spread(ys: number[], gap: number, lo: number, hi: number): number[] {
  const idx = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b]);
  const out = ys.slice();
  let last = lo - gap;
  for (const i of idx) last = out[i] = Math.max(out[i], last + gap);
  let next = hi + gap;
  for (const i of idx.reverse()) next = out[i] = Math.min(out[i], next - gap);
  return out;
}

/** Общая рамка: подпись для чтения вслух, фокус, стрелки и живая строка с текущим значением. */
export function ChartFrame({ title, say, onStep, onEnter, onLeave, children, className }: { title: string; say?: string; onStep?(dx: number, dy: number): void; onEnter?(): void; onLeave?(): void; children: ReactNode; className?: string }) {
  const [keyed, setKeyed] = useState(false);
  const keys = (e: KeyboardEvent) => {
    const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const m = d[e.key];
    if (m && onStep) {
      e.preventDefault();
      setKeyed(true);
      onStep(...m);
    } else if ((e.key === 'Enter' || e.key === ' ') && onEnter) {
      e.preventDefault();
      onEnter();
    } else if (e.key === 'Escape') onLeave?.();
  };
  return (
    <div className={`chart ${className ?? ''}`} role="group" tabIndex={0} aria-label={`${title}. Стрелками можно пройти по точкам, Enter покажет расчёт`} onKeyDown={keys} onBlur={onLeave}>
      {children}
      <span className="sr" aria-live="polite">
        {keyed ? say : ''}
      </span>
    </div>
  );
}

export const svgProps = (w: number, h: number) => ({ width: w, height: h, viewBox: `0 0 ${w} ${h}`, xmlns: 'http://www.w3.org/2000/svg', fontFamily: FACE, fontSize: 13, 'aria-hidden': true as const, style: { display: 'block', overflow: 'visible' as const } });

export function YAxis({ ticks, y, x0, x1, d, base }: { ticks: number[]; y(v: number): number; x0: number; x1: number; d: number; base?: number }) {
  return (
    <g>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x0} x2={x1} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} stroke={t === base ? AXIS : GRID} strokeWidth={1} />
          <text x={x0 - 10} y={y(t)} dy="0.34em" textAnchor="end" fill={INK3} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {tickText(t, d)}
          </text>
        </g>
      ))}
    </g>
  );
}

/** Подпись у края рисунка прижимается к нему, а не вылезает наружу */
export const anchorAt = (x: number, text: string, w: number) => (x + textWidth(text, 13) / 2 > w ? 'end' : x - textWidth(text, 13) / 2 < 0 ? 'start' : 'middle');

export const tickWidth = (ticks: number[], d: number) => Math.ceil(Math.max(0, ...ticks.map((t) => textWidth(tickText(t, d), 13)))) + 10;

export function Legend({ items, onPick, off }: { items: { id: string; label: string; color: string; kind?: 'line' | 'box' }[]; onPick?(id: string): void; off?: Set<string> }) {
  return (
    <ul className="legend">
      {items.map((i) => (
        <li key={i.id} data-off={off?.has(i.id) || undefined}>
          <span className={i.kind === 'box' ? 'key key-box' : 'key'} style={{ background: i.color }} />
          {onPick ? (
            <button type="button" onClick={() => onPick(i.id)}>
              {i.label}
            </button>
          ) : (
            i.label
          )}
        </li>
      ))}
    </ul>
  );
}

export interface TipRow {
  id: string;
  label: string;
  value: string;
  v?: number;
  color?: string;
  on?: boolean;
}
export function Tip({ x, y, w, head, rows, foot }: { x: number; y: number; w: number; head: string; rows: TipRow[]; foot?: string }) {
  const right = x > w * 0.55;
  return (
    <div className="tip" style={{ top: y, ...(right ? { right: w - x + 14 } : { left: x + 14 }) }} aria-hidden="true">
      <div className="tip-head">{head}</div>
      {rows.map((r) => (
        <div key={r.id} className="tip-row" data-on={r.on || undefined}>
          {r.color && <span className="key" style={{ background: r.color }} />}
          <b>{r.value}</b>
          <span>{r.label}</span>
        </div>
      ))}
      {foot && <div className="tip-foot">{foot}</div>}
    </div>
  );
}

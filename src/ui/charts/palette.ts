import { useRef } from 'react';

/**
 * Цвета рядов. Порядок закреплён: соседние различимы и при нарушениях цветового зрения
 * (проверено validate_palette.js: соседние ΔE не ниже 6.8, поэтому ряды ещё и подписаны).
 */
export const CAT = ['#d63a06', '#2a7bd1', '#c99200', '#7d4a96', '#1b9fb5', '#d9548f', '#4a7a2c', '#5b6fd6'];
/** «Прочие» и фон, который не спорит с главным */
export const REST = '#b4b4b4';
export const INK = '#1a1a1a';
export const INK2 = '#4a4a4a';
export const INK3 = '#696969';
export const GRID = '#e5e5e5';
export const AXIS = '#c8c8c8';
export const FOG = '#f5f5f5';
export const PAPER = '#ffffff';
export const FACE = "'Golos Text Variable', 'Golos Text', Arial, sans-serif";

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => {
  const [x, y] = [hex(a), hex(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};
const ramp = (stops: string[]) => (t: number) => {
  const p = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  return mix(stops[i], stops[i + 1], p - i);
};
/** Величина: один оттенок от светлого к тёмному. */
export const seq = ramp(['#fdf0ea', '#fbd3c2', '#f6a98a', '#ef7d52', '#e4561f', '#c23405', '#7c2002']);
/** Знак: синее ниже нуля, красное выше, середина серая. */
export const div = ramp(['#14508f', '#4a8fd8', '#b4d2f0', '#f0f0f0', '#f8c3ad', '#e8663a', '#a92c03']);

/** Цвет закреплён за строкой: если часть строк скрыть, остальные не перекрашиваются. */
export function useColors(ids: string[]): (id: string) => string {
  const slots = useRef(new Map<string, number>());
  const m = slots.current;
  for (const k of [...m.keys()]) if (!ids.includes(k)) m.delete(k);
  for (const k of ids) {
    if (m.has(k) || k === 'other') continue;
    const used = new Set(m.values());
    let n = 0;
    while (used.has(n)) n++;
    m.set(k, n);
  }
  return (id) => CAT[m.get(id) ?? 99] ?? REST;
}

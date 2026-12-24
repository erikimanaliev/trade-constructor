import { useRef } from 'react';

/**
 * Цвета рядов. Порядок закреплён: соседние различимы и при нарушениях цветового зрения
 * (проверено validate_palette.js: соседние ΔE не ниже 6.8, поэтому ряды ещё и подписаны).
 */
export const CAT = ['#d62f3c', '#174cfe', '#c98a00', '#0f8b8d', '#8b46c9', '#e0762b', '#4c7a34', '#7f95e8'];
/** «Прочие» и фон, который не спорит с главным */
export const REST = '#a9b3d6';
export const INK = '#174cfe';
export const INK2 = '#174cfe';
export const INK3 = '#174cfe';
export const GRID = '#cbd0ed';
export const AXIS = '#8da4f3';
export const FOG = '#e8e7e9';
export const PAPER = '#f5f1e8';
export const FACE = "'Inter Variable', Inter, Arial, sans-serif";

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
export const seq = ramp(['#e9e8ea', '#c9d2f1', '#a3b6f5', '#7593f8', '#4670fb', '#174cfe', '#0a2fb8']);
/** Знак: синее ниже нуля, красное выше, середина цвета бумаги. */
export const div = ramp(['#0a2fb8', '#4670fb', '#a9bbf5', '#efebe2', '#f0b3b0', '#dc5560', '#a5141f']);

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

import { useRef } from 'react';

/**
 * Цвета рядов. Порядок закреплён: соседние различимы и при нарушениях цветового зрения
 * (проверено validate_palette.js: соседние ΔE 14.2, первые четыре между собой 9.6).
 */
export const CAT = ['#0b7350', '#2a7bd1', '#c99200', '#d9548f', '#e8772e', '#1b9fb5', '#d84a45', '#7d4a96'];
/** «Прочие» и фон, который не спорит с главным */
export const REST = '#aeb9b4';
export const INK = '#14211b';
export const INK2 = '#45534c';
export const INK3 = '#5f6c66';
export const GRID = '#e4e9e7';
export const AXIS = '#c3cdc8';
export const FOG = '#f3f6f5';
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
export const seq = ramp(['#eef5f1', '#cfe6da', '#9fcdb7', '#62ad8c', '#2d8a65', '#0b6b4a', '#074a33']);
/** Знак: тёплое ниже нуля, зелёное выше, середина серая. */
export const div = ramp(['#a8400f', '#d9803f', '#f2c9a6', '#eff1f0', '#a9d3bf', '#3f9a76', '#0b5239']);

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

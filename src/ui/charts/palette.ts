import { useRef } from 'react';

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => {
  const [x, y] = [hex(a), hex(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};

/** Тот же синий, что --ink в tokens.css, и бумага. Остальные синие считаются из них. */
export const BLUE = '#3e588a';
export const PAPER = '#f5f1e8';

/**
 * Цвета рядов. Порядок закреплён: соседние различимы и при нарушениях цветового зрения
 * (дейтеранопия и протанопия по Мачадо: соседние ΔE в OKLab не ниже 10,9). Синий первый: красный на сайте занят главной кнопкой.
 */
export const CAT = [BLUE, '#d13a43', '#2f8a86', '#b98420', '#8a5a9e', '#d9783c', '#93a5c9', '#5d7d3a'];
/** «Прочие» и фон, который не спорит с главным */
export const REST = mix(PAPER, BLUE, 0.42);
/** Темнее основного: подписи на графиках мелкие */
export const INK = mix(BLUE, '#0b1220', 0.22);
export const INK2 = INK;
export const INK3 = INK;
export const GRID = mix(PAPER, BLUE, 0.2);
/** Полоса вокруг линии: тот же цвет, что даёт синий с прозрачностью 0,14 */
export const BAND = mix(PAPER, BLUE, 0.14);
export const AXIS = mix(PAPER, BLUE, 0.5);
export const FOG = mix(PAPER, BLUE, 0.08);
export const FACE = "'Inter Variable', Inter, Arial, sans-serif";

const ramp = (stops: string[]) => (t: number) => {
  const p = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  return mix(stops[i], stops[i + 1], p - i);
};
/** Величина: один оттенок от светлого к тёмному. */
export const seq = ramp([mix(PAPER, BLUE, 0.08), BLUE, mix(BLUE, '#0b1220', 0.5)]);
/** Знак: синее ниже нуля, красное выше, середина цвета бумаги. */
export const div = ramp([mix(BLUE, '#0b1220', 0.4), BLUE, mix(PAPER, BLUE, 0.35), '#efebe2', '#efb8b2', '#d13a43', '#8f1620']);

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

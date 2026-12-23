/**
 * Таблица «строки × периоды», которой обмениваются все шаги.
 * NaN значит «данных нет», ноль значит «торговли не было».
 */
export interface Axis {
  kind: 'year' | 'month';
  labels: string[];
}

export interface Item {
  id: string;
  label: string;
}

export interface Gap {
  partner: string;
  years: number[];
}

export type Dimension = 'total' | 'partner' | 'product' | 'reporter' | 'series';

export interface Grid {
  axis: Axis;
  dim: Dimension;
  items: Item[];
  /** items × axis, построчно */
  y: Float64Array;
  /** Пары стран, по которым за эти годы никто не отчитался */
  gaps: Gap[];
  /** Сколько записей источника сложено */
  rows: number;
}

export const yearAxis = (from: number, to: number): Axis => ({
  kind: 'year',
  labels: Array.from({ length: to - from + 1 }, (_, i) => String(from + i)),
});

export const width = (g: Grid) => g.axis.labels.length;

export function row(g: Grid, id: string): Float64Array | null {
  const n = g.items.findIndex((i) => i.id === id);
  return n < 0 ? null : g.y.subarray(n * width(g), (n + 1) * width(g));
}

/** Сумма по всем строкам. Год, где данных нет ни в одной строке, остаётся пропуском. */
export function totals(g: Grid): Float64Array {
  const w = width(g);
  const out = new Float64Array(w).fill(NaN);
  for (let i = 0; i < g.y.length; i++) {
    const v = g.y[i];
    if (!Number.isNaN(v)) out[i % w] = (Number.isNaN(out[i % w]) ? 0 : out[i % w]) + v;
  }
  return out;
}

export function mapGrid(g: Grid, f: (v: number, t: number, item: number) => number): Grid {
  const w = width(g);
  return { ...g, y: g.y.map((v, i) => f(v, i % w, Math.floor(i / w))) };
}

/** Последний год, где есть хоть одно значение. */
export function lastFilled(g: Grid): number {
  const t = totals(g);
  for (let i = t.length - 1; i >= 0; i--) if (!Number.isNaN(t[i])) return i;
  return t.length - 1;
}

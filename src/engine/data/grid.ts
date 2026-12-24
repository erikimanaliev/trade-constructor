import { USD, type Unit } from '../unit';

/**
 * Таблица «строки × периоды», которой обмениваются все шаги.
 * NaN значит «данных нет», ноль значит «торговли не было».
 */
export interface Axis {
  /** none: одно число, которое от времени не зависит */
  kind: 'year' | 'month' | 'none';
  labels: string[];
}

export interface Item {
  id: string;
  label: string;
}

export interface Gap {
  partner: string;
  years: number[];
  /** Чья торговля с этим партнёром неизвестна, если считали для нескольких стран */
  who?: string;
  /** Партнёр не показан отдельно, но в итог его торговля не вошла */
  hidden?: boolean;
}

export type Dimension = 'total' | 'partner' | 'product' | 'country' | 'part';

/** Значение в языке формул: строки одного измерения на оси времени. */
export interface Val {
  axis: Axis;
  /** total: строка одна, поэтому она сочетается с любой разбивкой */
  dim: Dimension;
  items: Item[];
  /** items × axis, построчно */
  y: Float64Array;
  unit: Unit;
  /** Чем считать строку, которой нет в этой таблице: ноль для торговли, NaN для остального */
  fill: number;
}

export interface Grid extends Val {
  /** Пары стран, по которым за эти годы никто не отчитался */
  gaps: Gap[];
  /** Сколько записей источника сложено */
  rows: number;
  /** false: сложены готовые суммы, и число исходных записей неизвестно */
  counted?: boolean;
}

export const yearAxis = (from: number, to: number): Axis => ({
  kind: 'year',
  labels: Array.from({ length: to - from + 1 }, (_, i) => String(from + i)),
});

export const NO_AXIS: Axis = { kind: 'none', labels: [''] };
export const TOTAL: Item[] = [{ id: 'total', label: 'Всего' }];

/** Общие поля торговой таблицы: деньги в тысячах долларов, отсутствие строки значит ноль. */
export const TRADE = { unit: USD, fill: 0 } as const;

export const width = (g: Val) => g.axis.labels.length;

export function row(g: Val, id: string): Float64Array | null {
  const n = g.items.findIndex((i) => i.id === id);
  return n < 0 ? null : g.y.subarray(n * width(g), (n + 1) * width(g));
}

/** Сумма по всем строкам. Год, где данных нет ни в одной строке, остаётся пропуском. */
export function totals(g: Val): Float64Array {
  const w = width(g);
  const out = new Float64Array(w).fill(NaN);
  for (let i = 0; i < g.y.length; i++) {
    const v = g.y[i];
    if (!Number.isNaN(v)) out[i % w] = (Number.isNaN(out[i % w]) ? 0 : out[i % w]) + v;
  }
  return out;
}

export function mapGrid<T extends Val>(g: T, f: (v: number, t: number, item: number) => number): T {
  const w = width(g);
  return { ...g, y: g.y.map((v, i) => f(v, i % w, Math.floor(i / w))) };
}

/** Последний год, где есть хоть одно значение. */
export function lastFilled(g: Val): number {
  const t = totals(g);
  for (let i = t.length - 1; i >= 0; i--) if (!Number.isNaN(t[i])) return i;
  return t.length - 1;
}

import type { Unit } from '../unit';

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
  /** Значения для любой строки, которой в таблице нет: ноль для торговли, пропуск для остального. У итога это он сам */
  rest: Float64Array;
  /** Есть ли в клетке торговля. Пустые клетки не входят в среднее, медиану и минимум: иначе ответ зависел бы от выбранных лет */
  on?: Uint8Array;
  /** Строки назвал сам пользователь: их набор от выбранных лет не зависит, поэтому в сумму и счёт входят и те, где торговли не было */
  named?: boolean;
}

export interface Grid extends Val {
  /** Пары стран, по которым за эти годы никто не отчитался */
  gaps: Gap[];
  /** Сколько записей источника сложено */
  rows: number;
  /** false: сложены готовые суммы, и число исходных записей неизвестно */
  counted?: boolean;
  /** Сколько стоили по годам поставки с известным весом и все отобранные поставки. Есть только у блоков, где нужен вес */
  cover?: [Float64Array, Float64Array];
}

export const yearAxis = (from: number, to: number): Axis => ({
  kind: 'year',
  labels: Array.from({ length: to - from + 1 }, (_, i) => String(from + i)),
});

export const NO_AXIS: Axis = { kind: 'none', labels: [''] };
export const TOTAL: Item[] = [{ id: 'total', label: 'Всего' }];

export const width = (g: Val) => g.axis.labels.length;

/** Строка для товара или партнёра без торговли: ноль, но пропуск в те периоды, о которых не известно ничего. */
export const zeros = (y: Float64Array, w: number): Float64Array =>
  Float64Array.from({ length: w }, (_, t) => {
    for (let k = t; k < y.length; k += w) if (!Number.isNaN(y[k])) return 0;
    return NaN;
  });

/** Считать ли клетку k: пустая ничем не отличается от строки, которой в таблице нет. */
export const alive = (v: Val, k: number) => (v.on ? v.on[k] === 1 : v.y[k] !== v.rest[k % v.rest.length]);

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

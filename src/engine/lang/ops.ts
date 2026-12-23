import { NO_AXIS, TOTAL, width, type Axis, type Dimension, type Item, type Val } from '../data/grid';
import { NUM, type Unit } from '../unit';
import { FormulaError } from './error';

export const DIM_NAME: Record<Dimension, string> = { total: 'итогу', partner: 'партнёрам', product: 'товарам', country: 'странам', part: 'составляющим' };

export const scalar = (v: number, unit: Unit = NUM): Val => ({ axis: NO_AXIS, dim: 'total', items: TOTAL, y: Float64Array.of(v), unit, fill: NaN });

function joinAxis(a: Axis, b: Axis): Axis {
  if (a === b || b.kind === 'none') return a;
  if (a.kind === 'none') return b;
  if (a.kind !== b.kind) throw new FormulaError('Одна часть формулы по месяцам, другая по годам. Сверните месяцы в годы: ПОГОДАМ(A; "сумма")');
  if (a.labels.length === b.labels.length && a.labels[0] === b.labels[0]) return a;
  const has = new Set(b.labels);
  return { kind: a.kind, labels: a.labels.filter((l) => has.has(l)) };
}

/** Общие строки и периоды двух таблиц. Строки совмещаются по коду, а не по порядку. */
function joinItems(a: Val, b: Val): { dim: Dimension; items: Item[] } {
  if (a.dim === 'total') return b;
  if (b.dim === 'total') return a;
  if (a.dim !== b.dim)
    throw new FormulaError(`Одна часть формулы разбита по ${DIM_NAME[a.dim]}, другая по ${DIM_NAME[b.dim]}. Сверните одну из них, например функцией СУММА`);
  if (a.items === b.items) return a;
  const seen = new Set(a.items.map((i) => i.id));
  return { dim: a.dim, items: [...a.items, ...b.items.filter((i) => !seen.has(i.id))] };
}

/** Откуда брать число для новой клетки (строка, период) из старой таблицы. */
function reader(v: Val, items: Item[], axis: Axis): (i: number, t: number) => number {
  const w = width(v);
  const row = v.dim === 'total' ? null : v.items === items ? items.map((_, i) => i) : ((m) => items.map((x) => m.get(x.id) ?? -1))(new Map(v.items.map((x, i) => [x.id, i])));
  const col = v.axis.kind === 'none' ? null : v.axis === axis ? axis.labels.map((_, t) => t) : ((m) => axis.labels.map((l) => m.get(l) ?? -1))(new Map(v.axis.labels.map((l, t) => [l, t])));
  return (i, t) => {
    const r = row ? row[i] : 0;
    if (r < 0) return v.fill;
    const c = col ? col[t] : 0;
    return c < 0 ? NaN : v.y[r * w + c];
  };
}

/** Поэлементное действие над любым числом таблиц. */
export function zip(list: Val[], f: (...x: number[]) => number, unit: Unit): Val {
  const axis = list.map((v) => v.axis).reduce(joinAxis);
  const { dim, items } = list.reduce((acc, v) => ({ ...v, ...joinItems(acc, v) }) as Val);
  const get = list.map((v) => reader(v, items, axis));
  const w = axis.labels.length;
  const y = new Float64Array(items.length * w);
  const x = new Array<number>(list.length);
  for (let i = 0; i < items.length; i++)
    for (let t = 0; t < w; t++) {
      for (let k = 0; k < get.length; k++) x[k] = get[k](i, t);
      y[i * w + t] = clean(f(...x));
    }
  const fill = dim === 'total' ? NaN : clean(f(...list.map((v) => (v.dim === 'total' ? NaN : v.fill))));
  return { axis, dim, items, y, unit, fill };
}

/** Деление на ноль и логарифм нуля это «нет данных», а не бесконечность. */
export const clean = (v: number) => (Number.isFinite(v) ? v : NaN);

export const map = (v: Val, f: (x: number) => number, unit: Unit = v.unit): Val => ({ ...v, y: v.y.map((x) => clean(f(x))), unit, fill: clean(f(v.fill)) });

/** Сворачивает строки: f получает столбец значений за один период. */
export function collapse(v: Val, f: (col: number[], t: number) => number, unit: Unit): Val {
  const w = width(v);
  const y = new Float64Array(w);
  for (let t = 0; t < w; t++) {
    const col: number[] = [];
    for (let i = 0; i < v.items.length; i++) col.push(v.y[i * w + t]);
    y[t] = clean(f(col, t));
  }
  return { axis: v.axis, dim: 'total', items: TOTAL, y, unit, fill: NaN };
}

/** Считает по каждой строке во времени. */
export function along(v: Val, f: (row: Float64Array, t: number) => number, unit: Unit = v.unit): Val {
  const w = width(v);
  const y = new Float64Array(v.y.length);
  for (let i = 0; i < v.items.length; i++) {
    const row = v.y.subarray(i * w, (i + 1) * w);
    for (let t = 0; t < w; t++) y[i * w + t] = clean(f(row, t));
  }
  return { ...v, y, unit, fill: NaN };
}

/** Сводит каждую строку к одному числу за период. */
export function overTime(v: Val, f: (row: Float64Array) => number, unit: Unit = v.unit): Val {
  const w = width(v);
  return { ...v, axis: NO_AXIS, y: Float64Array.from(v.items, (_, i) => clean(f(v.y.subarray(i * w, (i + 1) * w)))), unit, fill: NaN };
}

export const present = (col: ArrayLike<number>) => Array.from(col).filter((x) => !Number.isNaN(x));

export const NO_ITEMS_HINT = 'Выберите в данных разбивку по партнёрам или по товарам.';

import { alive, NO_AXIS, TOTAL, width, type Axis, type Dimension, type Item, type Val } from '../data/grid';
import { NUM, type Unit } from '../unit';
import { FormulaError } from './error';

export const DIM_NAME: Record<Dimension, string> = { total: 'итогу', partner: 'партнёрам', product: 'товарам', country: 'странам', part: 'составляющим' };

/** Таблица из одной строки. Она подходит любой строке другой таблицы, поэтому и для отсутствующих это она же. */
export const single = (axis: Axis, y: Float64Array, unit: Unit): Val => ({ axis, dim: 'total', items: TOTAL, y, unit, rest: y });

export const scalar = (v: number, unit: Unit = NUM): Val => single(NO_AXIS, Float64Array.of(v), unit);

/** Общие периоды двух осей. all: все периоды, которые есть хотя бы в одной. */
export function joinAxis(a: Axis, b: Axis, all = false): Axis {
  if (a === b || b.kind === 'none') return a;
  if (a.kind === 'none') return b;
  if (a.kind !== b.kind) throw new FormulaError('Одна часть формулы по месяцам, другая по годам. Сверните месяцы в годы: ПОГОДАМ(A; "сумма")');
  if (a.labels.length === b.labels.length && a.labels[0] === b.labels[0]) return a;
  if (all) return { kind: a.kind, labels: [...new Set([...a.labels, ...b.labels])].sort() };
  const has = new Set(b.labels);
  return { kind: a.kind, labels: a.labels.filter((l) => has.has(l)) };
}

const levels = new WeakMap<Item[], Set<number>>();
/** Товары разной подробности построчно не складывают: 2709 и 27 это не разные товары, одно внутри другого. */
function sameLevel(a: Item[], b: Item[]): void {
  const of = (x: Item[]) => {
    const got = levels.get(x) ?? new Set(x.filter((i) => /^\d+$/.test(i.id)).map((i) => i.id.length));
    levels.set(x, got);
    return got;
  };
  const [p, q] = [of(a), of(b)];
  if (p.size && q.size && ![...p].some((k) => q.has(k))) throw new FormulaError('В одной части формулы товары разбиты подробнее, чем в другой. Выберите в блоках одинаковую подробность или сверните одну часть функцией СУММА');
}

/** Общие строки и периоды двух таблиц. Строки совмещаются по коду, а не по порядку. */
function joinItems(a: Val, b: Val): { dim: Dimension; items: Item[] } {
  if (a.dim === 'total') return b;
  if (b.dim === 'total') return a;
  if (a.dim !== b.dim)
    throw new FormulaError(`Одна часть формулы разбита по ${DIM_NAME[a.dim]}, другая по ${DIM_NAME[b.dim]}. Сверните одну из них, например функцией СУММА`);
  if (a.items === b.items) return a;
  if (a.dim === 'product') sameLevel(a.items, b.items);
  const seen = new Set(a.items.map((i) => i.id));
  return { dim: a.dim, items: [...a.items, ...b.items.filter((i) => !seen.has(i.id))] };
}

/** Откуда брать клетку (строка, период) новой таблицы: номер в старой, -1 для строки, которой там нет, -2 вне периода. */
function finder(v: Val, items: Item[], axis: Axis): (i: number, t: number) => number {
  const w = width(v);
  const row = v.dim === 'total' ? null : v.items === items ? items.map((_, i) => i) : ((m) => items.map((x) => m.get(x.id) ?? -1))(new Map(v.items.map((x, i) => [x.id, i])));
  const col = columns(v, axis);
  return (i, t) => {
    const c = col ? col[t] : 0;
    if (c < 0) return -2;
    const r = row ? row[i] : 0;
    return r < 0 ? -1 : r * w + c;
  };
}

/** Где в таблице лежат периоды другой оси. null: период один на все. */
const columns = (v: Val, axis: Axis): number[] | null =>
  v.axis.kind === 'none' ? null : v.axis === axis ? axis.labels.map((_, t) => t) : ((m) => axis.labels.map((l) => m.get(l) ?? -1))(new Map(v.axis.labels.map((l, t) => [l, t])));

/** Поэлементное действие над любым числом таблиц. */
export function zip(list: Val[], f: (...x: number[]) => number, unit: Unit): Val {
  const axis = list.map((v) => v.axis).reduce((a, b) => joinAxis(a, b));
  const { dim, items } = list.reduce((acc, v) => ({ ...v, ...joinItems(acc, v) }) as Val);
  const w = axis.labels.length;
  const x = new Array<number>(list.length);
  const outside = list.map((v) => ((c) => (t: number) => (c ? (c[t] < 0 ? NaN : v.rest[c[t]]) : v.rest[0]))(columns(v, axis)));
  const rest = Float64Array.from(axis.labels, (_, t) => {
    for (let k = 0; k < x.length; k++) x[k] = outside[k](t);
    return clean(f(...x));
  });
  if (dim === 'total') return single(axis, rest, unit);

  const find = list.map((v) => finder(v, items, axis));
  const y = new Float64Array(items.length * w);
  const on = new Uint8Array(y.length);
  for (let i = 0; i < items.length; i++)
    for (let t = 0; t < w; t++) {
      const n = i * w + t;
      for (let k = 0; k < x.length; k++) {
        const at = find[k](i, t);
        x[k] = at >= 0 ? list[k].y[at] : at === -1 ? outside[k](t) : NaN;
        // Клетка живая, если торговля есть хотя бы в одной из таблиц с разбивкой
        if (at >= 0 && list[k].dim !== 'total' && alive(list[k], at)) on[n] = 1;
      }
      y[n] = clean(f(...x));
    }
  return { axis, dim, items, y, unit, rest, on, ...(list.every((v) => v.dim === 'total' || v.named) ? { named: true } : {}) };
}

/**
 * Берёт в каждой клетке значение одной из таблиц: choose получает числа всех таблиц и называет номер нужной или -1.
 * Клетка живая, если живая она в выбранной таблице: чужая ветвь условия строк не добавляет.
 */
export function branch(list: Val[], axis: Axis, choose: (x: number[]) => number, unit: Unit): Val {
  const { dim, items } = list.reduce((acc, v) => ({ ...v, ...joinItems(acc, v) }) as Val);
  const w = axis.labels.length;
  const cols = list.map((v) => columns(v, axis));
  const outside = (k: number, t: number) => (cols[k] ? (cols[k][t] < 0 ? NaN : list[k].rest[cols[k][t]]) : list[k].rest[0]);
  const take = (x: number[]) => ((n) => (n < 0 ? NaN : clean(x[n])))(choose(x));
  const rest = Float64Array.from(axis.labels, (_, t) => take(list.map((_, k) => outside(k, t))));
  if (dim === 'total') return single(axis, rest, unit);
  const find = list.map((v) => finder(v, items, axis));
  const y = new Float64Array(items.length * w);
  const on = new Uint8Array(y.length);
  for (let i = 0; i < items.length; i++)
    for (let t = 0; t < w; t++) {
      const at = find.map((f) => f(i, t));
      const x = at.map((p, k) => (p >= 0 ? list[k].y[p] : p === -1 ? outside(k, t) : NaN));
      const n = choose(x);
      y[i * w + t] = take(x);
      const live = (k: number) => list[k].dim !== 'total' && at[k] >= 0 && alive(list[k], at[k]);
      on[i * w + t] = +(n >= 0 && list[n].dim !== 'total' ? live(n) : list.some((_, k) => live(k)));
    }
  return { axis, dim, items, y, unit, rest, on, ...(list.every((v) => v.dim === 'total' || v.named) ? { named: true } : {}) };
}

/** Деление на ноль и логарифм нуля это «нет данных», а не бесконечность. */
export const clean = (v: number) => (Number.isFinite(v) ? v : NaN);

export const map = (v: Val, f: (x: number) => number, unit: Unit = v.unit): Val => zip([v], f, unit);

/**
 * Сворачивает строки: f получает живые клетки одного периода и значение для строки, которой нет.
 * all: у названных строк вместе с клетками без торговли, если формула дала в них не ноль. Сумме они нужны, а среднему нет.
 */
export function collapse(v: Val, f: (col: number[], t: number, rest: number) => number, unit: Unit, all = false): Val {
  const w = width(v);
  const y = Float64Array.from({ length: w }, (_, t) => {
    const col: number[] = [];
    for (let k = t; k < v.y.length; k += w) if (alive(v, k) || (all && v.named && v.y[k])) col.push(v.y[k]);
    return clean(f(col, t, v.rest[t]));
  });
  return single(v.axis, y, unit);
}

/** Считает по каждой строке во времени. from: из каких периодов взято значение периода t. Торговля в них и решает, живая ли клетка. */
export function along(v: Val, f: (row: Float64Array, t: number) => number, unit: Unit = v.unit, from: (t: number) => number[] = (t) => [t]): Val {
  const w = width(v);
  const over = (row: Float64Array) => row.map((_, t) => clean(f(row, t)));
  const rest = over(v.rest);
  if (v.dim === 'total') return single(v.axis, rest, unit);
  const y = new Float64Array(v.y.length);
  for (let k = 0; k < y.length; k += w) y.set(over(v.y.subarray(k, k + w)), k);
  const src = v.axis.labels.map((_, t) => from(t).filter((s) => s >= 0));
  return { ...v, y, unit, rest, on: Uint8Array.from(y, (_, k) => +src[k % w].some((s) => alive(v, k - (k % w) + s))) };
}

/** Сводит каждую строку к одному числу за периоды от first до last. Строка живая, если торговля была хотя бы в одном из них. */
export function overTime(v: Val, f: (row: Float64Array, i: number) => number, unit: Unit = v.unit, [first, last]: [number, number] = [0, width(v) - 1]): Val {
  const w = width(v);
  const rest = Float64Array.of(clean(f(v.rest, -1)));
  if (v.dim === 'total') return single(NO_AXIS, rest, unit);
  const on = Uint8Array.from(v.items, (_, i) => {
    for (let t = first; t <= last; t++) if (alive(v, i * w + t)) return 1;
    return 0;
  });
  return { axis: NO_AXIS, dim: v.dim, items: v.items, y: Float64Array.from(v.items, (_, i) => clean(f(v.y.subarray(i * w, (i + 1) * w), i))), unit, rest, on, ...(v.named ? { named: true } : {}) };
}

export const present = (col: ArrayLike<number>) => Array.from(col).filter((x) => !Number.isNaN(x));

export const NO_ITEMS_HINT = 'Выберите в данных разбивку по партнёрам или по товарам.';

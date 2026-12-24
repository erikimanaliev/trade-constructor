import { row, totals, type Grid } from '../data/grid';
import type { Store } from '../data/store';
import { loadGrid, type TradeQuery } from '../data/trade';
import { FOCUS, productLabel } from '../refs';

/**
 * Сопоставление трёх потоков: откуда -> через кого -> куда.
 *
 * Показывает, по каким товарам ввоз в страну-посредник и вывоз из неё выросли одновременно.
 * Это повод присмотреться, а не доказательство реэкспорта: статистика не видит, те же ли это товары.
 */
export interface CorridorQuery {
  origin: string;
  via: string;
  dest: string;
  /** Годы «до» и «после»: сравниваются среднегодовые значения */
  base: [number, number];
  now: [number, number];
  products: string[];
  exceptProducts: string[];
  /** Порог вывоза «после», тыс. долларов */
  minValue: number;
  /** Во сколько раз должны вырасти оба потока */
  minGrowth: number;
}

export interface CorridorRow {
  id: string;
  label: string;
  into: [number, number];
  out: [number, number];
  direct: [number, number];
  /** Тонны; null, если вес не указан */
  intoTons: number | null;
  outTons: number | null;
  /** Меньшая из двух прибавок: насколько ввоз и вывоз выросли вместе. Сколько из этого реэкспорт, по ней не узнать */
  matched: number;
  flagged: boolean;
}

export interface CorridorResult {
  via: string;
  rows: CorridorRow[];
  matched: number;
  intoGrowth: number;
  outGrowth: number;
  into: Grid;
  out: Grid;
  direct: Grid;
  /** Годы, за которые о вывозе из страны-посредника ничего не известно */
  blind: number[];
}

const mean = (g: Grid, id: string, from: number, [a, b]: [number, number]) => {
  const r = row(g, id);
  if (!r) return 0;
  let s = 0;
  let n = 0;
  for (let y = a; y <= b; y++) {
    const v = r[y - from];
    if (Number.isNaN(v)) continue;
    s += v;
    n++;
  }
  return n ? s / n : NaN;
};

export async function corridor(store: Store, q: CorridorQuery): Promise<CorridorResult> {
  const years: [number, number] = [Math.min(q.base[0], q.now[0]), Math.max(q.base[1], q.now[1])];
  const common = { years, by: 'product' as const, level: 6 as const, products: q.products, exceptProducts: q.exceptProducts };
  const intoQ: TradeQuery = { ...common, reporter: q.via, flow: 'm', partners: [q.origin] };
  const outQ: TradeQuery = { ...common, reporter: q.via, flow: 'x', partners: [q.dest] };
  const directQ: TradeQuery = FOCUS.includes(q.dest)
    ? { ...common, reporter: q.dest, flow: 'm', partners: [q.origin] }
    : { ...common, reporter: q.origin, flow: 'x', partners: [q.dest] };
  const [into, out, direct, intoW, outW] = await Promise.all([
    loadGrid(store, intoQ),
    loadGrid(store, outQ),
    loadGrid(store, directQ),
    loadGrid(store, { ...intoQ, weight: true }),
    loadGrid(store, { ...outQ, weight: true }),
  ]);
  const ids = new Set([...into.items, ...out.items].map((i) => i.id));
  const from = years[0];
  const rows: CorridorRow[] = [];
  for (const id of ids) {
    const a: [number, number] = [mean(into, id, from, q.base), mean(into, id, from, q.now)];
    const b: [number, number] = [mean(out, id, from, q.base), mean(out, id, from, q.now)];
    if (!a[1] && !b[1] && !a[0] && !b[0]) continue;
    const intoTons = mean(intoW, id, from, q.now) || null;
    const outTons = mean(outW, id, from, q.now) || null;
    const matched = Math.max(0, Math.min(a[1] - a[0], b[1] - b[0])) || 0;
    rows.push({
      id,
      label: productLabel(id),
      into: a,
      out: b,
      direct: [mean(direct, id, from, q.base), mean(direct, id, from, q.now)],
      intoTons,
      outTons,
      matched,
      flagged: matched > 0 && b[1] >= q.minValue && a[1] >= a[0] * q.minGrowth && b[1] >= b[0] * q.minGrowth && a[1] >= b[1],
    });
  }
  rows.sort((x, y) => y.matched - x.matched || y.out[1] - x.out[1]);
  const sum = (f: (r: CorridorRow) => number) => rows.reduce((s, r) => s + (f(r) || 0), 0);
  const blind = totals(out).reduce<number[]>((acc, v, t) => (Number.isNaN(v) ? [...acc, from + t] : acc), []);
  return {
    via: q.via,
    rows,
    matched: sum((r) => r.matched),
    intoGrowth: sum((r) => r.into[1]) - sum((r) => r.into[0]),
    outGrowth: sum((r) => r.out[1]) - sum((r) => r.out[0]),
    into,
    out,
    direct,
    blind,
  };
}

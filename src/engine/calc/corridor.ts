import { width, type Grid } from '../data/grid';
import type { Store } from '../data/store';
import { loadGrid, readMeta, readReporting, silentPair, type TradeQuery } from '../data/trade';
import type { Level } from '../products';
import { FOCUS, productLabel } from '../refs';

/**
 * Сопоставление потоков: откуда -> через кого -> куда.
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
  /** По скольким знакам различать товары, обычно по шести */
  level?: Level;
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
  /** Ввоз из страны отправления и вывоз в страну назначения: в среднем за год «до» и «после» */
  into: [number, number];
  out: [number, number];
  /** Прямые поставки из первой страны в третью. NaN, если обеих нет среди стран, чья торговля лежит на сайте подробно */
  direct: [number, number];
  /** Весь ввоз товара «после» и весь его вывоз «до» */
  allIn: number;
  allOut: number;
  /** Меньшая из двух прибавок: насколько ввоз и вывоз выросли вместе. Сколько из этого реэкспорт, по ней не узнать */
  matched: number;
  /** Оба потока выросли не меньше чем в minGrowth раз, а ввезли не меньше, чем вывезли */
  flagged: boolean;
}

export interface CorridorResult {
  via: string;
  rows: CorridorRow[];
  matched: number;
  intoGrowth: number;
  outGrowth: number;
  /** За какие годы «до» и «после» известны оба потока. Остальные годы в средние не вошли */
  known: [number[], number[]];
  /** За какие из этих лет известен и прямой поток */
  straight: [number[], number[]];
  /** Нужные годы, за которые не видно ввоза в страну и вывоза из неё */
  blank: { into: number[]; out: number[] };
  records: number;
}

/** Среднее за годы list. Товара нет в таблице, значит торговли им не было. */
function averages(g: Grid | null, from: number): (id: string, list: number[]) => number {
  const at = new Map(g?.items.map((it, n) => [it.id, n]));
  return (id, list) => {
    if (!g || !list.length) return NaN;
    const n = at.get(id);
    return n === undefined ? 0 : list.reduce((s, y) => s + g.y[n * width(g) + y - from], 0) / list.length;
  };
}

export async function corridor(store: Store, q: CorridorQuery): Promise<CorridorResult> {
  const from = Math.min(q.base[0], q.now[0]);
  const common = { years: [from, Math.max(q.base[1], q.now[1])] as [number, number], by: 'product' as const, level: q.level ?? 6, products: q.products, exceptProducts: q.exceptProducts };
  const via = { ...common, reporter: q.via };
  const direct: TradeQuery | null = FOCUS.includes(q.dest)
    ? { ...common, reporter: q.dest, flow: 'm', partners: [q.origin] }
    : FOCUS.includes(q.origin)
      ? { ...common, reporter: q.origin, flow: 'x', partners: [q.dest] }
      : null;
  const [meta, reporting, straight, ...own] = await Promise.all([
    readMeta(store),
    readReporting(store),
    direct ? loadGrid(store, direct) : null,
    loadGrid(store, { ...via, flow: 'm', partners: [q.origin] }),
    loadGrid(store, { ...via, flow: 'x', partners: [q.dest] }),
    loadGrid(store, { ...via, flow: 'm' }),
    loadGrid(store, { ...via, flow: 'x' }),
  ]);
  const span = ([a, b]: [number, number]) => Array.from({ length: b - a + 1 }, (_, n) => a + n).filter((y) => y >= meta.years[0] && y <= meta.years[1]);
  const mute = (a: string, b: string) => (y: number) => silentPair(reporting, a, b, y);
  const [noIn, noOut, noDirect] = [mute(q.via, q.origin), mute(q.via, q.dest), mute(q.origin, q.dest)];
  const known = (s: [number, number]) => span(s).filter((y) => !noIn(y) && !noOut(y));
  const both = [...new Set([...span(q.base), ...span(q.now)])];
  const [base, now] = [known(q.base), known(q.now)];
  const [into, out, allIn, allOut] = own.map((g) => averages(g, from));
  const past = averages(straight, from);
  // Прямые поставки могут быть неизвестны и тогда, когда оба потока через посредника видны
  const seen = [base, now].map((l) => l.filter((y) => !noDirect(y)));

  const rows: CorridorRow[] = [];
  for (const id of new Set([...own[0].items, ...own[1].items].map((i) => i.id))) {
    const a: [number, number] = [into(id, base), into(id, now)];
    const b: [number, number] = [out(id, base), out(id, now)];
    if (!a[1] && !b[1] && !a[0] && !b[0]) continue;
    const matched = Math.max(0, Math.min(a[1] - a[0], b[1] - b[0])) || 0;
    rows.push({
      id,
      label: productLabel(id),
      into: a,
      out: b,
      direct: [past(id, seen[0]), past(id, seen[1])],
      allIn: allIn(id, now),
      allOut: allOut(id, base),
      matched,
      flagged: matched > 0 && b[1] >= q.minValue && a[1] >= a[0] * q.minGrowth && b[1] >= b[0] * q.minGrowth && a[1] >= b[1],
    });
  }
  rows.sort((x, y) => y.matched - x.matched || y.out[1] - x.out[1]);
  const sum = (f: (r: CorridorRow) => number) => rows.reduce((s, r) => s + (f(r) || 0), 0);
  return {
    via: q.via,
    rows,
    matched: sum((r) => r.matched),
    intoGrowth: sum((r) => r.into[1]) - sum((r) => r.into[0]),
    outGrowth: sum((r) => r.out[1]) - sum((r) => r.out[0]),
    known: [base, now],
    straight: [seen[0], seen[1]],
    blank: { into: both.filter(noIn), out: both.filter(noOut) },
    records: own.reduce((s, g) => s + g.rows, 0),
  };
}

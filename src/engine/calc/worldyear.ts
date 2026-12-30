import type { Columns, Store } from '../data/store';
import { BY_CODE } from '../refs';
import { balassa, complexityOf, sift, type Complexity, type ExportMatrix } from './complexity';

/** Ряды Всемирного банка: v[страна][год − from]. */
export interface Macro {
  from: number;
  to: number;
  v: Record<string, (number | null)[]>;
}

/** Значение за год, а если его ещё нет, последнее известное до этого года. */
export function known(m: Macro, iso: string, year: number): number {
  const at = knownAt(m, iso, year);
  return at === null ? NaN : m.v[iso][at - m.from]!;
}

/** За какой год это значение на самом деле */
export function knownAt(m: Macro, iso: string, year: number): number | null {
  const row = m.v[iso];
  for (let t = Math.min(year, m.to) - m.from; row && t >= 0; t--) if (row[t] !== null && row[t] !== undefined) return m.from + t;
  return null;
}

/** Кого берём в расчёт сложности: жителей не меньше, экспорт страны и мировой экспорт товара не меньше (тыс. долларов). */
export const RULE = { people: 1e6, exports: 1e6, world: 1e5 };

/** Код Тайваня в BACI. У Всемирного банка нет данных о его населении, но там заведомо больше миллиона жителей. */
const TAIWAN = 490;

/** Экспорт всех стран по позициям из четырёх знаков за один год. */
export interface WorldYear {
  year: number;
  all: ExportMatrix;
  rca: Float64Array;
  /** Экспорт каждой страны и мировой экспорт каждого товара */
  total: Float64Array;
  world: Float64Array;
  /** Страны не меньше порога по населению и экспорту: номера строк в all */
  big: number[];
  /** Сколько записей «страна и товар» прочитано */
  records: number;
}

export interface ComplexYear extends WorldYear, Complexity {
  /** Отобранные страны и товары: номера в all. Все индексы сложности идут в этом порядке */
  rows: number[];
  cols: number[];
  m: Uint8Array;
}

const DONE = new WeakMap<Columns, ComplexYear>();

export async function loadWorldYear(store: Store, year: number): Promise<ComplexYear> {
  const [c, people] = await Promise.all([store.parquet(`baci/w/hs4/${year}.parquet`), store.json<Macro>('wb/SP.POP.TOTL.json')]);
  const ready = DONE.get(c);
  if (ready) return ready;

  const index = (codes: ArrayLike<number>) => {
    const seen = new Set<number>();
    for (let r = 0; r < codes.length; r++) if (c.x[r] > 0) seen.add(codes[r]);
    return [...seen].sort((a, b) => a - b);
  };
  const countries = index(c.c);
  const products = index(c.k);
  const at = (list: number[]) => new Map(list.map((v, i) => [v, i]));
  const [ci, pi] = [at(countries), at(products)];
  const x = new Float64Array(countries.length * products.length);
  const total = new Float64Array(countries.length);
  const world = new Float64Array(products.length);
  let records = 0;
  for (let r = 0; r < c.x.length; r++) {
    if (!(c.x[r] > 0)) continue;
    const i = ci.get(c.c[r])!;
    const p = pi.get(c.k[r])!;
    x[i * products.length + p] += c.x[r];
    total[i] += c.x[r];
    world[p] += c.x[r];
    records++;
  }
  const all = { countries, products, x };
  const rca = balassa(all);
  const big = countries.flatMap((code, i) => {
    const enough = code === TAIWAN || known(people, BY_CODE.get(code)?.i ?? '', year) >= RULE.people;
    return enough && total[i] >= RULE.exports ? [i] : [];
  });
  const f = sift(rca, countries.length, products.length, big, products.flatMap((_, p) => (world[p] >= RULE.world ? [p] : [])));
  const done = { year, all, rca, total, world, big, records, ...f, ...complexityOf(f.m, f.rows.length, f.cols.length) };
  DONE.set(c, done);
  return done;
}

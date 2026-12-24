import { BROADS, HEADINGS, LONG_HEADINGS } from './refs';

export type Level = 2 | 4 | 6;

export interface ProductFilter {
  /** Самая подробная разбивка, без которой фильтр не применить: 0 значит, что фильтра нет */
  level: 0 | Level;
  /** Главы, которых касается отбор. null: нужны все */
  chapters: number[] | null;
  test(hs6: number): boolean;
  testChapter(hs2: number): boolean;
}

/** Код нужного уровня с ведущими нулями: 40610 -> «04», «0406», «040610». */
export function parentsOf(hs6: number, level: Level): string {
  return String(hs6).padStart(6, '0').slice(0, level);
}

interface Rule {
  lo: number;
  hi: number;
  level: Level;
}

function rules(token: string): Rule[] {
  if (token.startsWith('b:')) {
    const b = BROADS.find((x) => x.id === token.slice(2));
    if (!b) throw new Error(`Неизвестная группа товаров ${token}`);
    return b.chapters.map((c) => ({ lo: c * 10000, hi: c * 10000 + 9999, level: 2 as Level }));
  }
  const n = Number(token);
  if (!/^(\d{2}|\d{4}|\d{6})$/.test(token)) throw new Error(`Неверный код товара ${token}`);
  const size = 10 ** (6 - token.length);
  return [{ lo: n * size, hi: n * size + size - 1, level: token.length as Level }];
}

export function makeProductFilter(include: string[], exclude: string[]): ProductFilter {
  const inc = include.flatMap(rules);
  const exc = exclude.flatMap(rules);
  const level = Math.max(0, ...inc.map((r) => r.level), ...exc.map((r) => r.level)) as 0 | Level;
  const hit = (list: Rule[], k: number) => list.some((r) => k >= r.lo && k <= r.hi);
  const test = (k: number) => (!inc.length || hit(inc, k)) && !hit(exc, k);
  return {
    level,
    chapters: inc.length ? [...new Set(inc.map((r) => Math.floor(r.lo / 10000)))].sort((a, b) => a - b) : null,
    test,
    testChapter: (h) => test(h * 10000 + 1),
  };
}

/** Этих кодов в BACI нет: монетарное золото, монеты и нераспределённые товары */
const ABSENT = new Set(['710820', '711890', '999999']);

/** Сколько товаров BACI различает на этом уровне. long: в кодах длинного ряда. */
export function countLines(level: Level, include: string[] = [], exclude: string[] = [], long = false): number {
  const { test } = makeProductFilter(include, exclude);
  const seen = new Set<string>();
  for (const h of long ? LONG_HEADINGS : HEADINGS) for (const c of h.six) if (!ABSENT.has(c) && test(Number(c))) seen.add(c.slice(0, level));
  return seen.size;
}

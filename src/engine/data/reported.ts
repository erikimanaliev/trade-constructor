import { and } from '../format';
import { makeProductFilter } from '../products';
import type { ReportedBlock } from '../recipe';
import { BY_ISO, countryLabel, expandCountries, productLabel } from '../refs';
import { TOTAL, yearAxis, zeros, type Grid } from './grid';
import { USD } from '../unit';
import { monthGrid, monthIndex } from './series';
import { LoadError, NotAvailable, type Store } from './store';
import type { Ctx } from './trade';

/** Что о своей торговле сообщила сама страна. Это UN Comtrade без зеркал и поправок, поэтому две стороны одного потока не совпадают. */
type Line = (number | null)[];
type Goods = Record<string, Line>;
interface Annual {
  axis: string[];
  v: Record<string, Record<string, Record<string, Line>>>;
}
interface Sides {
  axis: string[];
  v: Record<string, Record<string, Record<string, Goods>>>;
}
interface Monthly {
  axis: string[];
  last: string;
  v: Record<string, Record<string, Goods>>;
}

const HINT = 'Расчёты на BACI от этого не зависят.';

async function open<T>(store: Store, path: string): Promise<T> {
  const passport = await store.json<{ sources?: Record<string, { enabled?: boolean }> }>('sources.json').catch(() => null);
  if (passport?.sources?.comtrade?.enabled === false) throw new NotAvailable('Данные UN Comtrade на сайте сейчас отключены.', HINT);
  if (!(await store.has(path))) throw new NotAvailable('Этих данных UN Comtrade на сайте пока нет.', HINT);
  return store.json<T>(path).catch((e: unknown) => {
    throw e instanceof LoadError && e.status === 404 ? new NotAvailable('Этих данных UN Comtrade на сайте пока нет.', HINT) : e;
  });
}

const names = (codes: string[]) => and(codes.filter((c) => BY_ISO.has(c)).map((c) => countryLabel(c)).sort((a, b) => a.localeCompare(b, 'ru')));

/** Строка из файла или понятный отказ: чья отчётность есть и с какими партнёрами. */
function find<T>(v: Record<string, Record<string, T>>, who: string, p: string, flow: 'x' | 'm', what: string): T {
  const all = v[who];
  if (!all) throw new NotAvailable(`${what} ${countryLabel(who, 'g')} на сайте нет.`, `Есть данные стран: ${names(Object.keys(v))}.`);
  const got = all[p];
  if (got) return got;
  const list = Object.keys(all);
  throw new NotAvailable(
    `В отчётности ${countryLabel(who, 'g')} (${flow === 'x' ? 'экспорт' : 'импорт'}) нет разбивки по партнёру «${countryLabel(p === 'W' ? 'world' : p)}».`,
    `Есть ${names(list)}${list.includes('W') ? ' и весь мир' : ''}.`,
  );
}

export async function loadReported(store: Store, b: ReportedBlock, ctx: Ctx): Promise<Grid> {
  const who = b.who === 'this' ? ctx.me : b.who;
  const partner = b.partner === 'this' ? ctx.me : b.partner;
  if (/^(world|all|[gu]:)/.test(who)) throw new NotAvailable('Отчётность есть только по отдельным странам, не по группе целиком.', 'Возьмите страны по отдельности.');
  if (/^[gu]:/.test(partner)) throw new NotAvailable('В отчётности партнёр это одна страна или весь мир.', `Возьмите одну из стран: ${names(expandCountries([partner]))}.`);
  const p = partner === 'world' || partner === 'all' ? 'W' : partner;
  const filter = makeProductFilter(b.products, []);
  if (filter.level > 2) throw new NotAvailable('Отчётность UN Comtrade на сайте есть только по группам товаров из двух знаков.', 'Возьмите группу целиком, например 87 вместо 8703.');
  const detail = b.by === 'product' || filter.level > 0;
  const [from, to] = ctx.years;

  let axis: string[];
  let goods: Goods;
  if (b.freq === 'month') {
    const f = await open<Monthly>(store, `comtrade/monthly/${who}.json`);
    // Последние месяцы страна могла ещё не сдать: они остаются за пределами ряда
    axis = f.axis.filter((m) => monthIndex(m) <= monthIndex(f.last));
    goods = find({ [who]: f.v[b.flow] ?? {} }, who, p, b.flow, 'Месячной отчётности');
  } else if (detail) {
    const f = await open<Sides>(store, 'comtrade/sides.json');
    axis = f.axis;
    goods = find(Object.fromEntries(Object.entries(f.v).flatMap(([i, x]) => (x[b.flow] ? [[i, x[b.flow]]] : []))), who, p, b.flow, `Отчётности по группам товаров (${b.flow === 'x' ? 'экспорт' : 'импорт'})`);
  } else {
    const f = await open<Annual>(store, 'comtrade/annual.json');
    axis = f.axis;
    goods = { TOTAL: find(Object.fromEntries(Object.entries(f.v).flatMap(([i, x]) => (x[b.flow] ? [[i, x[b.flow]]] : []))), who, p, b.flow, 'Годовой отчётности') };
  }

  const chapters = Object.keys(goods).filter((h) => h !== 'TOTAL' && filter.testChapter(Number(h)));
  if (detail && !chapters.length && !Object.keys(goods).some((h) => h !== 'TOTAL'))
    throw new NotAvailable(`По партнёру «${countryLabel(partner)}» в отчётности ${countryLabel(who, 'g')} есть только общая сумма, без групп товаров.`, 'Уберите отбор и разбивку по товарам.');
  // Страна отчиталась за период, если в нём есть хоть одно число. Тогда пустая группа значит, что торговли не было
  const told = axis.map((_, t) => Object.values(goods).some((l) => l[t] !== null && l[t] !== undefined));
  const line = (l: Line): Line => axis.map((_, t) => (told[t] ? (l[t] ?? 0) : null));
  const sum = (list: string[]): Line => axis.map((_, t) => (told[t] ? list.reduce((s, h) => s + (goods[h][t] ?? 0), 0) : null));
  const items = b.by === 'product' ? chapters.map((h) => ({ id: h, label: productLabel(h) })) : TOTAL;
  const lines = b.by === 'product' ? chapters.map((h) => line(goods[h])) : [detail || !goods.TOTAL ? sum(chapters) : line(goods.TOTAL)];

  if (b.freq === 'month') {
    const grids = lines.map((v) => monthGrid({ from: axis[0], v }, ctx.years, USD, 'Месячная отчётность'));
    // Ни одной такой группы в отчётах нет: торговли не было, а месяцы ряда всё равно известны
    const any = grids[0] ?? monthGrid({ from: axis[0], v: sum([]) }, ctx.years, USD, 'Месячная отчётность');
    const w = any.y.length;
    const y = new Float64Array(w * lines.length);
    grids.forEach((g, i) => y.set(g.y, i * w));
    // Группы нет во всём отчёте: отчёт при этом есть, и сумма пустого списка это ноль, а не пропуск
    return { axis: any.axis, dim: b.by, items, y, unit: USD, rest: b.by === 'total' ? y : zeros(lines.length ? y : any.y, w), gaps: [], rows: y.length };
  }
  const at = new Map(axis.map((l, t) => [Number(l), t]));
  const w = to - from + 1;
  const y = Float64Array.from({ length: lines.length * w }, (_, n) => lines[Math.floor(n / w)][at.get(from + (n % w)) ?? -1] ?? NaN);
  const known = Float64Array.from({ length: w }, (_, t) => (told[at.get(from + t) ?? -1] ? 0 : NaN));
  return { axis: yearAxis(from, to), dim: b.by, items, y, unit: USD, rest: b.by === 'total' ? y : known, gaps: [], rows: y.length };
}

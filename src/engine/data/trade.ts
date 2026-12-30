import { makeProductFilter, parentsOf, type Level, type ProductFilter } from '../products';
import type { TradeBlock } from '../recipe';
import { BROADS, BY_CODE, BY_ISO, country, countryLabel, expandCountries, FOCUS, isProduct, productLabel } from '../refs';
import { USD } from '../unit';
import { width, yearAxis, type Dimension, type Gap, type Grid } from './grid';
import { heard, type Reporting } from './reporting';
import { NotAvailable, type Columns, type Store } from './store';

export type OneFlow = 'x' | 'm';
export type Flow = OneFlow | 'turnover' | 'balance';

export interface TradeQuery {
  /** ISO3, 'world' или группа как одно целое: 'u:eaeu' */
  reporter: string;
  flow: Flow;
  years: [number, number];
  by: Extract<Dimension, 'total' | 'partner' | 'product'>;
  level?: Level;
  partners?: string[];
  exceptPartners?: string[];
  products?: string[];
  exceptProducts?: string[];
  /** Складывать вес в тоннах вместо стоимости (есть только у стран СНГ и Китая) */
  weight?: boolean;
  /** Складывать стоимость только тех поставок, у которых известен вес: на неё и делят вес, чтобы получить цену */
  weighed?: boolean;
  /** Сколько стран считаем разом: когда их много, общие файлы выгоднее, чем файл на каждую */
  many?: number;
  /** Пары стран, чью торговлю не считать ни за один год: так сравнивают годы, когда за часть лет она неизвестна */
  without?: Pair[];
}

export type Pair = [string, string];

export interface Meta {
  version: string;
  years: [number, number];
  baseYear: number;
}

/** Для какой страны и за какие годы загружаются блоки листа. */
export interface Ctx {
  /** Вместо «this» */
  me: string;
  years: [number, number];
  /** Сколько стран в расчёте */
  many?: number;
  without?: Pair[];
}

/** Страна выбрана партнёром самой себе: в списке стран её просто пропускаем. */
export class SelfTrade extends NotAvailable {}

export const readMeta = (s: Store) => s.json<Meta>('baci/meta.json');

const told = new WeakMap<Reporting, Reporting>();
/** Чьи отчёты есть в данных. Отчитавшиеся в кодах старше HS2012 вычтены: в BACI этой версии их отчётов нет. */
export async function readReporting(s: Store): Promise<Reporting> {
  const raw = await s.json<Reporting>('refs/reporting.json');
  const known = told.get(raw) ?? heard(raw);
  told.set(raw, known);
  return known;
}

export const OTHER: Record<OneFlow, OneFlow> = { x: 'm', m: 'x' };
const inFocus = (iso: string) => FOCUS.includes(iso);

/** Какие партнёры разрешены: коды стран или null, если подходят все. */
function partnerTest(q: TradeQuery): ((code: number) => boolean) | null {
  const inc = expandCountries(q.partners ?? []).map((i) => country(i).c);
  const exc = expandCountries(q.exceptPartners ?? []).map((i) => country(i).c);
  if (!inc.length && !exc.length) return null;
  const a = new Set(inc);
  const b = new Set(exc);
  return (c) => (!a.size || a.has(c)) && !b.has(c);
}

/** Названные партнёры без исключённых и без самой страны. */
function listed(q: TradeQuery): string[] {
  const no = new Set(expandCountries(q.exceptPartners ?? []));
  return expandCountries(q.partners ?? []).filter((i) => !no.has(i) && i !== q.reporter);
}

interface Piece {
  path: string;
  value: 'v' | 'q' | 'w' | 'x' | 'm';
  /** Партнёр: код, если он в файле один, или столбец */
  partner?: number | 'p' | 'i' | 'j' | 'c';
  /** В файле много стран, нужна одна */
  only?: ['i' | 'j' | 'p' | 'c', number];
  /** Как записан товар: шесть знаков, четыре, группа или укрупнённая группа */
  product?: 'k6' | 'k4' | 'h' | 'g';
  /** Год, если в файле он один */
  year?: number;
  /** Файла может не быть, если такой торговли не было ни разу. Это не ошибка. */
  maybe?: boolean;
}

/** Укрупнённые группы, из которых ровно складывается отбор товаров, или null, если отбор подробнее. */
export function wholeBroads(f: ProductFilter): boolean[] | null {
  if (f.level > 2) return null;
  const mask = BROADS.map((b) => b.chapters.map((c) => f.testChapter(c)));
  return mask.every((m) => m.every((x) => x === m[0])) ? mask.map((m) => m[0]) : null;
}

const pad = (h: number) => String(h).padStart(2, '0');
export const CHAPTERS = Array.from({ length: 97 }, (_, n) => n + 1).filter((c) => c !== 77);

/** Набор файлов, которого хватит для ответа, и сколько примерно килобайт придётся загрузить. */
interface Way {
  pieces: Piece[];
  kb: number;
}

/** Больше стольких мегабайт за один расчёт не загружаем: на телефоне это уже минуты */
const LIMIT_MB = 60;
/** Готовые суммы не помнят, сколько записей в них сложено. Ради этого числа согласны на лишние килобайты */
const BLIND = 300;

/** Все способы ответить на вопрос. Числа в них одни и те же, разница только в весе файлов. heavy: во сколько раз файлы за все годы тяжелее, чем у основного ряда. */
function ways(q: TradeQuery, flow: OneFlow, filter: ProductFilter, span: number[], list: string[], heavy: number): Way[] {
  const out: Way[] = [];
  const need = Math.max(filter.level, q.by === 'product' ? (q.level ?? 2) : 0);
  const needPartner = q.by === 'partner' || list.length > 0 || (q.exceptPartners ?? []).length > 0;
  const many = q.many ?? 1;
  const v = q.weight ? 'q' : q.weighed ? 'w' : 'v';
  /** Вес есть только в подробных файлах стран СНГ и Китая */
  const deep = v !== 'v';
  const goods = deep ? { file: 'weights', kb: 500 } : { file: 'products', kb: 320 };
  const back = OTHER[flow];
  /** own: файлы только этой страны, при многих странах их будет столько же для каждой */
  const weight = (kb: number, pieces: Piece[]) => pieces.reduce((s, p) => s + kb * (p.year ? 1 : heavy), 0);
  const own = (kb: number, pieces: Piece[]) => out.push({ pieces, kb: weight(kb, pieces) * many });
  const shared = (kb: number, pieces: Piece[]) => out.push({ pieces, kb: weight(kb, pieces) });
  const perYear = (f: (year: number) => Piece) => span.map((year) => ({ ...f(year), year }));
  const home = list.length > 0 && list.every(inFocus);

  if (q.reporter === 'world') {
    if (!needPartner) {
      if (!deep) shared(240, [{ path: 'baci/w/products.parquet', value: 'v', product: 'k6' }]);
      return out;
    }
    // Мировой экспорт в страну это её импорт, и наоборот
    if (home && !need && !deep) shared(12, list.map((i) => ({ path: `baci/f/${i}/${back}/partners.parquet`, value: 'v', partner: country(i).c })));
    if (home) shared(goods.kb, list.map((i) => ({ path: `baci/f/${i}/${back}/${goods.file}.parquet`, value: v, partner: country(i).c, product: 'k6' })));
    if (deep || need > 4) return out;
    if (list.length) shared(110, list.map((i) => ({ path: `baci/c/${i}/products.parquet`, value: back, partner: country(i).c, product: 'k4', maybe: true })));
    if (need <= 2) shared(700, [back === 'm' ? { path: 'baci/w/importers-hs2.parquet', value: 'v', partner: 'j', product: 'h' } : { path: 'baci/w/exporters-hs2.parquet', value: 'v', partner: 'i', product: 'h' }]);
    shared(1600, perYear((year) => ({ path: `baci/w/hs4/${year}.parquet`, value: back, partner: 'c', product: 'k4' })));
    return out;
  }

  const who = q.reporter;
  const me = country(who).c;
  const chapters = filter.chapters ?? CHAPTERS;
  if (inFocus(who)) {
    const dir = `baci/f/${who}/${flow}`;
    if (!need && !deep) own(12, [{ path: `${dir}/partners.parquet`, value: 'v', partner: 'p' }]);
    if (!needPartner) own(goods.kb, [{ path: `${dir}/${goods.file}.parquet`, value: v, product: 'k6' }]);
    if (list.length) own(50, list.map((i) => ({ path: `${dir}/p/${i}.parquet`, value: v, partner: country(i).c, product: 'k6', maybe: true })));
    if (needPartner && !deep)
      if (need <= 2) own(260, [{ path: `${dir}/partners-hs2.parquet`, value: 'v', partner: 'p', product: 'h' }]);
      else own(80, chapters.map((c) => ({ path: `${dir}/h/${pad(c)}.parquet`, value: 'v', partner: 'p', product: 'k6', maybe: true })));
  }
  if (home) {
    // Зеркало: экспорт Германии в Россию это импорт России из Германии, в BACI это одно и то же число
    const dir = (i: string) => `baci/f/${i}/${back}`;
    const one = (i: string) => ({ only: ['p', me] as Piece['only'], partner: country(i).c });
    if (!deep)
      if (!need) shared(12, list.map((i) => ({ path: `${dir(i)}/partners.parquet`, value: 'v', ...one(i) })));
      else if (need <= 2) shared(260, list.map((i) => ({ path: `${dir(i)}/partners-hs2.parquet`, value: 'v', product: 'h', ...one(i) })));
      else shared(80, list.flatMap((i) => chapters.map((c): Piece => ({ path: `${dir(i)}/h/${pad(c)}.parquet`, value: 'v', product: 'k6', maybe: true, ...one(i) }))));
    own(50, list.map((i) => ({ path: `${dir(i)}/p/${who}.parquet`, value: v, partner: country(i).c, product: 'k6', maybe: true })));
  }
  if (deep) return out;
  if (!needPartner && need <= 4) {
    own(110 + BLIND, [{ path: `baci/c/${who}/products.parquet`, value: flow, product: 'k4' }]);
    if (need <= 2) shared(700 + BLIND, [flow === 'x' ? { path: 'baci/w/exporters-hs2.parquet', value: 'v', only: ['i', me], product: 'h' } : { path: 'baci/w/importers-hs2.parquet', value: 'v', only: ['j', me], product: 'h' }]);
    shared(1600 + BLIND, perYear((year) => ({ path: `baci/w/hs4/${year}.parquet`, value: flow, only: ['c', me], product: 'k4' })));
  }
  if (needPartner && q.by !== 'product' && wholeBroads(filter)) {
    own(130 + BLIND, [{ path: `baci/c/${who}/partners.parquet`, value: flow, partner: 'p', product: 'g' }]);
    shared(750 + BLIND, perYear((year) => ({ path: `baci/w/matrix/${year}.parquet`, value: 'v', only: [flow === 'x' ? 'i' : 'j', me], partner: flow === 'x' ? 'j' : 'i', product: 'g' })));
  }
  return out;
}

/** Самый лёгкий набор файлов. Если такого среза на сайте нет, объясняет, чего именно и что поменять. */
function plan(q: TradeQuery, flow: OneFlow, filter: ProductFilter, span: number[], list: string[], heavy: number): Piece[] {
  if (!span.length) return [];
  const best = ways(q, flow, filter, span, list, heavy).reduce<Way | null>((a, b) => (a && a.kb <= b.kb ? a : b), null);
  if (!best) throw refuse(q, filter, list);
  if (best.kb > LIMIT_MB * 1024) throw new NotAvailable(`Для такого расчёта пришлось бы загрузить около ${Math.round(best.kb / 1024)} МБ.`, 'Возьмите меньше лет, стран или товаров.');
  return best.pieces;
}

function refuse(q: TradeQuery, filter: ProductFilter, list: string[]): NotAvailable {
  const deep = 'Подробно, по шести знакам и с весом, на сайте есть торговля стран СНГ и Китая.';
  const need = Math.max(filter.level, q.by === 'product' ? (q.level ?? 2) : 0);
  if (inFocus(q.reporter)) return new NotAvailable('Вес сразу по всем партнёрам сайт не загружает: это сотни файлов.', 'Назовите партнёров, которые нужны, или уберите разбивку по партнёрам.');
  const whose = countryLabel(q.reporter, 'g');
  if (q.weight || q.weighed) return new NotAvailable(`Веса для ${whose} на сайте нет, есть только стоимость.`, deep);
  if (need > 4) return new NotAvailable(`Для ${whose} на сайте есть четыре знака ТН ВЭД, шести нет.`, `Возьмите четыре знака. ${deep}`);
  const rest = list.filter((i) => !inFocus(i));
  return new NotAvailable(
    `Для ${whose} нет разбивки по товарам ${rest.length === 1 ? countryLabel(rest[0], 'w') : 'с этими партнёрами'}: по партнёрам на сайте есть только десять укрупнённых групп товаров.`,
    `Выберите вместо кодов укрупнённую группу товаров или уберите отбор по партнёрам. ${deep}`,
  );
}

/** Номера строк каждой страны в общем файле. Строится один раз на файл. */
const INDEX = new WeakMap<Columns, Map<string, { order: Int32Array; at: Map<number, [number, number]> }>>();

function rowsOf(c: Columns, col: string, code: number): Int32Array {
  let byCol = INDEX.get(c);
  if (!byCol) INDEX.set(c, (byCol = new Map()));
  let ix = byCol.get(col);
  if (!ix) {
    const keys = c[col];
    const count = new Map<number, number>();
    for (let r = 0; r < keys.length; r++) count.set(keys[r], (count.get(keys[r]) ?? 0) + 1);
    const at = new Map<number, [number, number]>();
    let from = 0;
    for (const [k, n] of count) {
      at.set(k, [from, from]);
      from += n;
    }
    const order = new Int32Array(keys.length);
    for (let r = 0; r < keys.length; r++) order[at.get(keys[r])![1]++] = r;
    byCol.set(col, (ix = { order, at }));
  }
  const span = ix.at.get(code);
  return span ? ix.order.subarray(span[0], span[1]) : new Int32Array(0);
}

/** Стоимость поставок с известным весом. В файлах по партнёрам строка это одна запись, и вес у неё или есть, или нет. */
const weighed = (c: Columns) => (c.w ??= Float64Array.from(c.v, (v, r) => (c.q[r] > 0 ? v : 0)));

export async function read(store: Store, p: Piece): Promise<Columns | null> {
  try {
    return await store.parquet(p.path);
  } catch (e) {
    if (p.maybe && !(await store.has(p.path))) return null;
    throw e;
  }
}

/** О торговле пары за год ничего не известно: не отчиталась ни одна сторона или одной из них в статистике ещё не было. */
export function silentPair(reporting: Reporting, a: string, b: string, year: number): boolean {
  if (reporting.within?.(a, year) || reporting.within?.(b, year)) return true;
  const list = reporting.years[String(year)];
  return !!list && !list.includes(country(a).c) && !list.includes(country(b).c);
}

export async function loadGrid(store: Store, q: TradeQuery): Promise<Grid> {
  if (/^[gu]:/.test(q.reporter)) {
    const parts = await Promise.all(
      expandCountries([q.reporter]).map(async (i): Promise<Grid | null> => {
        try {
          const g = await loadGrid(store, { ...q, reporter: i });
          return { ...g, gaps: g.gaps.map((x) => ({ who: i, ...x })) };
        } catch (e) {
          if (e instanceof SelfTrade) return null;
          throw e;
        }
      }),
    );
    const known = parts.filter((g) => g !== null);
    if (!known.length) throw new SelfTrade(`${countryLabel(q.reporter)}: не осталось ни одного партнёра.`, 'Выберите партнёром другую страну.');
    return addGrids(known);
  }
  if (q.without?.length && q.reporter !== 'world') {
    const no = q.without.flatMap(([a, b]) => (a === q.reporter ? [b] : b === q.reporter ? [a] : []));
    return loadGrid(store, { ...q, without: undefined, exceptPartners: [...(q.exceptPartners ?? []), ...no] });
  }
  const [from, to] = q.years;
  const size = to - from + 1;
  const picked = listed(q);
  if (q.partners?.length && !picked.length) throw new SelfTrade(`${countryLabel(q.reporter)}: не осталось ни одного партнёра.`, 'Выберите партнёром другую страну.');
  // Мировой экспорт в одну страну это весь её импорт: там и файлы меньше, и пропуски видны
  if (q.reporter === 'world' && picked.length === 1 && q.by !== 'partner' && q.flow !== 'turnover' && q.flow !== 'balance')
    return loadGrid(store, { ...q, reporter: picked[0], flow: OTHER[q.flow], partners: undefined, exceptPartners: undefined });
  if (q.without?.length) return worldWithout(store, q, picked);
  const [meta, reporting] = await Promise.all([readMeta(store), readReporting(store)]);
  const filter = makeProductFilter(q.products ?? [], q.exceptProducts ?? []);
  const okPartner = partnerTest(q);
  const level = q.level ?? 2;
  const span = Array.from({ length: size }, (_, t) => from + t).filter((y) => y >= meta.years[0] && y <= meta.years[1]);
  const broads = wholeBroads(filter);
  const cells = new Map<string, Float64Array>();
  const cover: Grid['cover'] = q.weight || q.weighed ? [new Float64Array(size), new Float64Array(size)] : undefined;
  /** Для веса: стоимость тех же клеток. По ней видно, где вес просто не сообщили */
  const worth = q.weight ? new Map<string, Float64Array>() : null;
  /** Весь известный вес без знака: ноль в сальдо может быть разницей двух равных весов */
  const heavy = new Map<string, Float64Array>();
  let rows = 0;
  let counted = true;

  /** Сальдо может быть нулём и при живой торговле: вывезли столько же, сколько ввезли. Поэтому клетки с торговлей помним отдельно */
  const traded = q.flow === 'balance' ? new Map<string, Uint8Array>() : null;
  const flows: [OneFlow, number][] = q.flow === 'turnover' ? [['x', 1], ['m', 1]] : q.flow === 'balance' ? [['x', 1], ['m', -1]] : [[q.flow, 1]];
  await Promise.all(
    flows.map(async ([flow, sign]) => {
      const pieces = plan(q, flow, filter, span, picked, meta.baseYear < 2012 ? 2 : 1);
      const got = await Promise.all(pieces.map((p) => read(store, p)));
      got.forEach((c, n) => {
        if (!c) return;
        const src = pieces[n];
        const value = src.value === 'w' ? weighed(c) : c[src.value];
        const own = src.only ? rowsOf(c, src.only[0], src.only[1]) : null;
        const partners = typeof src.partner === 'string' ? c[src.partner] : null;
        const goods = src.product === 'k6' || src.product === 'k4' ? c.k : src.product ? c[src.product] : null;
        const len = own ? own.length : value.length;
        // Готовые суммы не говорят, из скольких записей они сложены
        if (!c.n && !(src.product === 'k6' && src.path.includes('/f/') && !src.path.endsWith('/weights.parquet'))) counted = false;
        for (let s = 0; s < len; s++) {
          const r = own ? own[s] : s;
          const v = value[r];
          if (!v && !cover) continue;
          const t = (src.year ?? c.t[r] + meta.baseYear) - from;
          if (t < 0 || t >= size) continue;
          const p = partners ? partners[r] : ((src.partner as number | undefined) ?? 0);
          if (okPartner && src.partner !== undefined && !okPartner(p)) continue;
          let id = 'total';
          if (goods) {
            const k = goods[r];
            if (src.product === 'g') {
              if (!broads![k]) continue;
            } else {
              const k6 = src.product === 'k6' ? k : src.product === 'k4' ? k * 100 + 1 : k * 10000 + 1;
              if (!filter.test(k6)) continue;
              if (q.by === 'product') id = parentsOf(k6, level);
            }
          }
          if (cover) {
            const w = weighed(c)[r];
            cover[0][t] += w;
            cover[1][t] += c.u ? w + c.u[r] : c.v[r];
            if (!v && !worth) continue;
          }
          if (q.by === 'partner') id = BY_CODE.get(p)?.i ?? String(p);
          if (worth) {
            const m = worth.get(id) ?? new Float64Array(size);
            m[t] += c.u ? weighed(c)[r] + c.u[r] : c.v[r];
            worth.set(id, m);
            const h = heavy.get(id) ?? new Float64Array(size);
            h[t] += v;
            heavy.set(id, h);
          }
          let a = cells.get(id);
          if (!a) cells.set(id, (a = new Float64Array(size)));
          a[t] += sign * v;
          if (v && traded) (traded.get(id) ?? traded.set(id, new Uint8Array(size)).get(id)!)[t] = 1;
          if (v) rows += c.n ? c.n[r] : 1;
        }
      });
    }),
  );

  // Ноль или пропуск: если за год не отчиталась ни одна сторона, о торговле пары ничего не известно
  const silent = (a: string, b: string) => span.filter((y) => silentPair(reporting, a, b, y));
  const kin = (me: string) => neighbours(me, q).flatMap((i) => (silent(me, i).length ? [{ partner: i, years: silent(me, i) }] : []));
  // Партнёр, которого назвали или о котором нет отчётности, остаётся в таблице, даже если торговли с ним не было
  if (q.by === 'partner') for (const i of picked.length ? picked : kin(q.reporter).map((g) => g.partner)) if (!cells.has(i)) cells.set(i, new Float64Array(size));
  // Товар, который назвали тем же числом знаков, что и разбивка, тоже остаётся: ноль торговли это ответ, а не пропажа строки
  const asked = q.by === 'product' && level < 6 && !(q.exceptProducts ?? []).length ? [...new Set(q.products ?? [])].filter((k) => k.length === level && isProduct(k)) : [];
  for (const k of asked) if (!cells.has(k)) cells.set(k, new Float64Array(size));
  const named = q.by === 'partner' ? picked.length > 0 : asked.length > 0 && asked.length === new Set(q.products).size;
  if (q.by === 'total' && !cells.size) cells.set('total', new Float64Array(size));
  // Товар привезли, а веса нет ни у одной поставки: это неизвестный вес, а не ноль тонн
  for (const [id, m] of worth ?? []) m.forEach((v, t) => v > 0 && !heavy.get(id)![t] && (cells.get(id)![t] = NaN));
  const ids = [...cells.keys()];
  let gaps: Gap[];
  if (q.reporter === 'world') {
    // Импорт страны из всего мира неполон, если о торговле с ней молчат соседи
    gaps = (q.by === 'partner' ? ids : picked).flatMap((who) => kin(who).map((g) => ({ ...g, who, hidden: true })));
  } else if (q.by === 'partner') {
    const own = (iso: string) => cells.get(iso)!;
    gaps = ids.filter((i) => BY_ISO.has(i)).map((partner) => ({ partner, years: silent(q.reporter, partner).filter((y) => !own(partner)[y - from]) }));
    gaps = gaps.filter((g) => g.years.length);
    for (const g of gaps) for (const y of g.years) own(g.partner)[y - from] = NaN;
  } else {
    gaps = picked.length ? picked.map((partner) => ({ partner, years: silent(q.reporter, partner) })).filter((g) => g.years.length) : kin(q.reporter).map((g) => ({ ...g, hidden: true }));
    // Итог по названным партнёрам неизвестен, только если молчат все сразу
    for (const y of span) if (picked.length && picked.every((i) => silentPair(reporting, q.reporter, i, y))) for (const a of cells.values()) if (!a[y - from]) a[y - from] = NaN;
  }

  const y = new Float64Array(ids.length * size);
  ids.forEach((id, n) => y.set(cells.get(id)!, n * size));
  const on = traded && Uint8Array.from(y, (v, k) => (Number.isNaN(v) ? 1 : (traded.get(ids[Math.floor(k / size)])?.[k % size] ?? 0)));
  // Годы, которых в BACI ещё или уже нет, и годы, когда страна не вела отдельной статистики
  const outside = (t: number) => from + t < meta.years[0] || from + t > meta.years[1] || !!reporting.within?.(q.reporter, from + t);
  for (let i = 0; i < y.length; i++) if (outside(i % size)) y[i] = NaN;
  // Товар или партнёр, которого в таблице нет, это нулевая торговля, если о самом потоке вообще что-то известно
  const mute = (t: number) => q.by === 'product' && picked.length > 0 && q.reporter !== 'world' && picked.every((i) => silentPair(reporting, q.reporter, i, from + t));
  const rest = q.by === 'total' ? y : Float64Array.from({ length: size }, (_, t) => (outside(t) || mute(t) ? NaN : 0));
  const label = (id: string) => (q.by === 'partner' ? (BY_ISO.get(id)?.n ?? id) : q.by === 'product' ? productLabel(id) : 'Всего');
  const unit = q.weight ? { k: 'tons' as const } : USD;
  return { axis: yearAxis(from, to), dim: q.by, items: ids.map((id) => ({ id, label: label(id) })), y, unit, rest, ...(on && q.by !== 'total' ? { on } : {}), gaps, rows, counted, ...(named ? { named: true } : {}), ...(cover ? { cover } : {}) };
}

/** Мировая торговля за вычетом потоков между странами названных пар. */
async function worldWithout(store: Store, q: TradeQuery, picked: string[]): Promise<Grid> {
  if (q.by === 'partner' || q.flow === 'turnover' || q.flow === 'balance') throw new NotAvailable('Мировую торговлю без отдельных пар здесь не пересчитать.', 'Выберите экспорт или импорт.');
  const { without, ...rest } = q;
  const g = await loadGrid(store, rest);
  // Экспорт мира в выбранные страны это потоки, где они покупатели, а импорт мира из них это потоки, где они продавцы
  // Исключённых партнёров в итоге уже нет: второй раз их не вычитаем
  const no = new Set(expandCountries(q.exceptPartners ?? []));
  const own = (from: string, to: string) => {
    const partner = q.flow === 'x' ? to : from;
    return (!picked.length || picked.includes(partner)) && !no.has(partner);
  };
  const cut = without!.flatMap(([a, b]) => [[a, b], [b, a]]).filter(([from, to]) => own(from, to));
  const parts = await Promise.all(cut.map(([from, to]) => loadGrid(store, { ...rest, reporter: from, flow: 'x', partners: [to], exceptPartners: undefined })));
  const at = new Map(g.items.map((it, n) => [it.id, n]));
  const w = width(g);
  const y = Float64Array.from(g.y);
  for (const p of parts) p.items.forEach((it, i) => { for (let t = 0; t < w; t++) y[at.get(it.id)! * w + t] -= p.y[i * w + t] || 0; });
  return { ...g, y, ...(q.by === 'total' ? { rest: y } : {}) };
}

/** Соседи по бывшему СССР: их торговля друг с другом выпадает из итогов чаще всего, поэтому о ней говорим отдельно. */
function neighbours(me: string, q: TradeQuery): string[] {
  const all = expandCountries(['g:exussr']);
  const no = new Set(expandCountries(q.exceptPartners ?? []));
  return all.includes(me) ? all.filter((i) => i !== me && !no.has(i)) : [];
}

/** Складывает торговлю стран группы. Клетка пуста, только если о ней ничего не знает ни одна страна. */
function addGrids(parts: Grid[]): Grid {
  const first = parts[0];
  const w = first.axis.labels.length;
  const items = new Map(parts.flatMap((g) => g.items.map((i) => [i.id, i] as const)));
  const at = new Map([...items.keys()].map((id, n) => [id, n]));
  const y = new Float64Array(items.size * w).fill(NaN);
  for (const g of parts)
    g.items.forEach((it, i) => {
      for (let t = 0; t < w; t++) {
        const v = g.y[i * w + t];
        const c = at.get(it.id)! * w + t;
        if (!Number.isNaN(v)) y[c] = (Number.isNaN(y[c]) ? 0 : y[c]) + v;
      }
    });
  // Строки у страны нет, но её торговля за этот год известна: значит, такого потока не было, и это ноль, а не пропуск
  if (first.dim !== 'total')
    for (const g of parts) {
      const own = new Set(g.items.map((i) => i.id));
      for (const [id, n] of at) if (!own.has(id)) for (let t = 0; t < w; t++) if (Number.isNaN(y[n * w + t]) && !Number.isNaN(g.rest[t])) y[n * w + t] = 0;
    }
  const rest = first.dim === 'total' ? y : first.rest.map((_, t) => (parts.some((g) => !Number.isNaN(g.rest[t])) ? 0 : NaN));
  const cover = first.cover && ([0, 1] as const).map((k) => first.cover![k].map((_, t) => parts.reduce((s, g) => s + g.cover![k][t], 0))) as Grid['cover'];
  return { ...first, items: [...items.values()], y, rest, ...(cover ? { cover } : {}), gaps: parts.flatMap((g) => g.gaps), rows: parts.reduce((s, g) => s + g.rows, 0), counted: parts.every((g) => g.counted) };
}

const named = (list: string[], me: string) => list.map((i) => (i === 'this' ? me : i));

/** Блок данных рецепта: подставляет текущую страну и загружает торговлю. */
export async function loadTrade(store: Store, b: TradeBlock, ctx: Ctx): Promise<Grid> {
  const all = (list: string[]) => list.some((i) => i === 'world' || i === 'all');
  const partners = named(b.partners, ctx.me);
  const picked = all(partners) ? [] : partners;
  const g = await loadGrid(store, {
    reporter: b.who === 'this' ? ctx.me : b.who,
    flow: b.flow,
    years: ctx.years,
    by: b.by,
    level: b.level,
    partners: picked,
    exceptPartners: named(b.exceptPartners, ctx.me),
    products: b.products,
    exceptProducts: b.exceptProducts,
    weight: b.weight,
    weighed: b.weighed,
    many: ctx.many,
    without: ctx.without,
  });
  return b.by === 'partner' ? mergeUnions(g, picked) : g;
}

/** Партнёр «u:cis» это СНГ одной строкой: складываем строки участников. Страна входит только в одну строку: названная отдельно в группу уже не входит. */
function mergeUnions(g: Grid, partners: string[]): Grid {
  const unions = [...new Set(partners.filter((p) => p.startsWith('u:')))];
  if (!unions.length) return g;
  const own = new Set(expandCountries(partners.filter((p) => !p.startsWith('u:'))));
  const taken = new Set(own);
  // Меньшая группа целиком, у большей остаются остальные: иначе одна поставка попала бы в сумму дважды
  const members = new Map(
    [...unions].sort((a, b) => expandCountries([a]).length - expandCountries([b]).length).map((u) => {
      const all = expandCountries([u]);
      const left = all.filter((i) => !taken.has(i));
      left.forEach((i) => taken.add(i));
      return [u, { left: new Set(left), label: left.length < all.length ? `${countryLabel(u)}, остальные страны` : countryLabel(u) }];
    }),
  );
  const w = width(g);
  const rows = new Map<string, { label: string; y: Float64Array }>();
  g.items.forEach((it, i) => {
    const y = g.y.subarray(i * w, (i + 1) * w);
    if (own.has(it.id)) rows.set(it.id, { label: it.label, y });
    for (const u of unions) {
      const m = members.get(u)!;
      if (!m.left.has(it.id)) continue;
      const r = rows.get(u) ?? { label: m.label, y: new Float64Array(w).fill(NaN) };
      y.forEach((v, t) => !Number.isNaN(v) && (r.y[t] = (Number.isNaN(r.y[t]) ? 0 : r.y[t]) + v));
      rows.set(u, r);
    }
  });
  const y = new Float64Array(rows.size * w);
  [...rows.values()].forEach((r, i) => y.set(r.y, i * w));
  const gaps = g.gaps.map((x) => (rows.has(x.partner) ? x : { ...x, hidden: true }));
  return { ...g, items: [...rows].map(([id, r]) => ({ id, label: r.label })), y, gaps };
}

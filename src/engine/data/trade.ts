import { makeProductFilter, parentsOf, type Level, type ProductFilter } from '../products';
import type { TradeBlock } from '../recipe';
import { BROADS, BY_CODE, BY_ISO, country, countryLabel, expandCountries, FOCUS, productLabel } from '../refs';
import { TRADE, width, yearAxis, type Dimension, type Gap, type Grid } from './grid';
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
  /** Сколько стран считаем разом: когда их много, общие файлы выгоднее, чем файл на каждую */
  many?: number;
}

export interface Meta {
  version: string;
  years: [number, number];
  baseYear: number;
}

export interface Reporting {
  years: Record<string, number[]>;
}

/** Для какой страны и за какие годы загружаются блоки листа. */
export interface Ctx {
  /** Вместо «this» */
  me: string;
  years: [number, number];
  /** Сколько стран в расчёте */
  many?: number;
}

/** Страна выбрана партнёром самой себе: в списке стран её просто пропускаем. */
export class SelfTrade extends NotAvailable {}

export const readMeta = (s: Store) => s.json<Meta>('baci/meta.json');
export const readReporting = (s: Store) => s.json<Reporting>('refs/reporting.json');

const OTHER: Record<OneFlow, OneFlow> = { x: 'm', m: 'x' };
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
  value: 'v' | 'q' | 'x' | 'm';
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

/** Все способы ответить на вопрос. Числа в них одни и те же, разница только в весе файлов. */
function ways(q: TradeQuery, flow: OneFlow, filter: ProductFilter, span: number[], list: string[]): Way[] {
  const out: Way[] = [];
  const need = Math.max(filter.level, q.by === 'product' ? (q.level ?? 2) : 0);
  const needPartner = q.by === 'partner' || list.length > 0 || (q.exceptPartners ?? []).length > 0;
  const many = q.many ?? 1;
  const v = q.weight ? 'q' : 'v';
  const back = OTHER[flow];
  /** own: файлы только этой страны, при многих странах их будет столько же для каждой */
  const own = (kb: number, pieces: Piece[]) => out.push({ pieces, kb: kb * pieces.length * many });
  const shared = (kb: number, pieces: Piece[]) => out.push({ pieces, kb: kb * pieces.length });
  const perYear = (f: (year: number) => Piece) => span.map((year) => ({ ...f(year), year }));
  const home = list.length > 0 && list.every(inFocus);

  if (q.reporter === 'world') {
    if (!needPartner) {
      if (!q.weight) shared(240, [{ path: 'baci/w/products.parquet', value: 'v', product: 'k6' }]);
      return out;
    }
    // Мировой экспорт в страну это её импорт, и наоборот
    if (home && !need && !q.weight) shared(12, list.map((i) => ({ path: `baci/f/${i}/${back}/partners.parquet`, value: 'v', partner: country(i).c })));
    if (home) shared(390, list.map((i) => ({ path: `baci/f/${i}/${back}/products.parquet`, value: v, partner: country(i).c, product: 'k6' })));
    if (q.weight || need > 4) return out;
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
    if (!need && !q.weight) own(12, [{ path: `${dir}/partners.parquet`, value: 'v', partner: 'p' }]);
    if (!needPartner) own(390, [{ path: `${dir}/products.parquet`, value: v, product: 'k6' }]);
    if (list.length) own(28, list.map((i) => ({ path: `${dir}/p/${i}.parquet`, value: v, partner: country(i).c, product: 'k6', maybe: true })));
    if (needPartner && !q.weight)
      if (need <= 2) own(260, [{ path: `${dir}/partners-hs2.parquet`, value: 'v', partner: 'p', product: 'h' }]);
      else own(80, chapters.map((c) => ({ path: `${dir}/h/${pad(c)}.parquet`, value: 'v', partner: 'p', product: 'k6', maybe: true })));
  }
  if (home) {
    // Зеркало: экспорт Германии в Россию это импорт России из Германии, в BACI это одно и то же число
    const dir = (i: string) => `baci/f/${i}/${back}`;
    const one = (i: string) => ({ only: ['p', me] as Piece['only'], partner: country(i).c });
    if (!q.weight)
      if (!need) shared(12, list.map((i) => ({ path: `${dir(i)}/partners.parquet`, value: 'v', ...one(i) })));
      else if (need <= 2) shared(260, list.map((i) => ({ path: `${dir(i)}/partners-hs2.parquet`, value: 'v', product: 'h', ...one(i) })));
      else shared(80, list.flatMap((i) => chapters.map((c): Piece => ({ path: `${dir(i)}/h/${pad(c)}.parquet`, value: 'v', product: 'k6', maybe: true, ...one(i) }))));
    own(28, list.map((i) => ({ path: `${dir(i)}/p/${who}.parquet`, value: v, partner: country(i).c, product: 'k6', maybe: true })));
  }
  if (q.weight) return out;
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
function plan(q: TradeQuery, flow: OneFlow, filter: ProductFilter, span: number[], list: string[]): Piece[] {
  if (!span.length) return [];
  const best = ways(q, flow, filter, span, list).reduce<Way | null>((a, b) => (a && a.kb <= b.kb ? a : b), null);
  if (!best) throw refuse(q, filter, list);
  if (best.kb > LIMIT_MB * 1024) throw new NotAvailable(`Для такого расчёта пришлось бы загрузить около ${Math.round(best.kb / 1024)} МБ.`, 'Возьмите меньше лет, стран или товаров.');
  return best.pieces;
}

function refuse(q: TradeQuery, filter: ProductFilter, list: string[]): NotAvailable {
  const deep = 'Подробно, по шести знакам и с весом, на сайте есть торговля стран СНГ и Китая.';
  const need = Math.max(filter.level, q.by === 'product' ? (q.level ?? 2) : 0);
  if (inFocus(q.reporter)) return new NotAvailable('Вес сразу по всем партнёрам сайт не загружает: это сотни файлов.', 'Назовите партнёров, которые нужны, или уберите разбивку по партнёрам.');
  const whose = countryLabel(q.reporter, 'g');
  if (q.weight) return new NotAvailable(`Веса для ${whose} на сайте нет, есть только стоимость.`, deep);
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

export async function read(store: Store, p: Piece): Promise<Columns | null> {
  try {
    return await store.parquet(p.path);
  } catch (e) {
    if (p.maybe && !(await store.has(p.path))) return null;
    throw e;
  }
}

/** Отчиталась ли за год хоть одна сторона пары. */
export function silentPair(reporting: Reporting, a: string, b: string, year: number): boolean {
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
  const [from, to] = q.years;
  const size = to - from + 1;
  const picked = listed(q);
  if (q.partners?.length && !picked.length) throw new SelfTrade(`${countryLabel(q.reporter)}: не осталось ни одного партнёра.`, 'Выберите партнёром другую страну.');
  // Мировой экспорт в одну страну это весь её импорт: там и файлы меньше, и пропуски видны
  if (q.reporter === 'world' && picked.length === 1 && q.by !== 'partner' && q.flow !== 'turnover' && q.flow !== 'balance')
    return loadGrid(store, { ...q, reporter: picked[0], flow: OTHER[q.flow], partners: undefined, exceptPartners: undefined });
  const [meta, reporting] = await Promise.all([readMeta(store), readReporting(store)]);
  const filter = makeProductFilter(q.products ?? [], q.exceptProducts ?? []);
  const okPartner = partnerTest(q);
  const level = q.level ?? 2;
  const span = Array.from({ length: size }, (_, t) => from + t).filter((y) => y >= meta.years[0] && y <= meta.years[1]);
  const broads = wholeBroads(filter);
  const cells = new Map<string, Float64Array>();
  let rows = 0;
  let counted = true;

  const flows: [OneFlow, number][] = q.flow === 'turnover' ? [['x', 1], ['m', 1]] : q.flow === 'balance' ? [['x', 1], ['m', -1]] : [[q.flow, 1]];
  await Promise.all(
    flows.map(async ([flow, sign]) => {
      const pieces = plan(q, flow, filter, span, picked);
      const got = await Promise.all(pieces.map((p) => read(store, p)));
      got.forEach((c, n) => {
        if (!c) return;
        const src = pieces[n];
        const value = c[src.value];
        const own = src.only ? rowsOf(c, src.only[0], src.only[1]) : null;
        const partners = typeof src.partner === 'string' ? c[src.partner] : null;
        const goods = src.product === 'k6' || src.product === 'k4' ? c.k : src.product ? c[src.product] : null;
        const len = own ? own.length : value.length;
        // Готовые суммы не говорят, из скольких записей они сложены
        if (!c.n && !(src.product === 'k6' && src.path.includes('/f/'))) counted = false;
        for (let s = 0; s < len; s++) {
          const r = own ? own[s] : s;
          const v = value[r];
          if (!v) continue;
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
          if (q.by === 'partner') id = BY_CODE.get(p)?.i ?? String(p);
          let a = cells.get(id);
          if (!a) cells.set(id, (a = new Float64Array(size)));
          a[t] += sign * v;
          rows += c.n ? c.n[r] : 1;
        }
      });
    }),
  );

  // Ноль или пропуск: если за год не отчиталась ни одна сторона, о торговле пары ничего не известно
  const silent = (a: string, b: string) => span.filter((y) => silentPair(reporting, a, b, y));
  const kin = (me: string) => neighbours(me, q).flatMap((i) => (silent(me, i).length ? [{ partner: i, years: silent(me, i) }] : []));
  // Партнёр, которого назвали или о котором нет отчётности, остаётся в таблице, даже если торговли с ним не было
  if (q.by === 'partner') for (const i of picked.length ? picked : kin(q.reporter).map((g) => g.partner)) if (!cells.has(i)) cells.set(i, new Float64Array(size));
  if (q.by === 'total' && !cells.size) cells.set('total', new Float64Array(size));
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
  // Годы, которых в BACI ещё или уже нет
  for (let i = 0; i < y.length; i++) if (from + (i % size) < meta.years[0] || from + (i % size) > meta.years[1]) y[i] = NaN;
  const label = (id: string) => (q.by === 'partner' ? (BY_ISO.get(id)?.n ?? id) : q.by === 'product' ? productLabel(id) : 'Всего');
  const unit = q.weight ? { k: 'tons' as const } : TRADE.unit;
  return { axis: yearAxis(from, to), dim: q.by, items: ids.map((id) => ({ id, label: label(id) })), y, unit, fill: 0, gaps, rows, counted };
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
  return { ...first, items: [...items.values()], y, gaps: parts.flatMap((g) => g.gaps), rows: parts.reduce((s, g) => s + g.rows, 0), counted: parts.every((g) => g.counted) };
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
    many: ctx.many,
  });
  return b.by === 'partner' ? mergeUnions(g, picked) : g;
}

/** Партнёр «u:cis» это СНГ одной строкой: складываем строки участников. */
function mergeUnions(g: Grid, partners: string[]): Grid {
  const unions = partners.filter((p) => p.startsWith('u:'));
  if (!unions.length) return g;
  const own = new Set(expandCountries(partners.filter((p) => !p.startsWith('u:'))));
  const w = width(g);
  const rows = new Map<string, { label: string; y: Float64Array }>();
  g.items.forEach((it, i) => {
    const y = g.y.subarray(i * w, (i + 1) * w);
    if (own.has(it.id)) rows.set(it.id, { label: it.label, y });
    for (const u of unions) {
      if (!expandCountries([u]).includes(it.id)) continue;
      const r = rows.get(u) ?? { label: countryLabel(u), y: new Float64Array(w).fill(NaN) };
      y.forEach((v, t) => !Number.isNaN(v) && (r.y[t] = (Number.isNaN(r.y[t]) ? 0 : r.y[t]) + v));
      rows.set(u, r);
    }
  });
  const y = new Float64Array(rows.size * w);
  [...rows.values()].forEach((r, i) => y.set(r.y, i * w));
  const gaps = g.gaps.map((x) => (rows.has(x.partner) ? x : { ...x, hidden: true }));
  return { ...g, items: [...rows].map(([id, r]) => ({ id, label: r.label })), y, gaps };
}

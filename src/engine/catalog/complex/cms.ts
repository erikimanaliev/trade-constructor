import { addParts, constantShare, type Cell, type ConstantShare, type Parts } from '../../calc/cms';
import { others } from '../../calc/margins';
import { NotAvailable, type Store } from '../../data/store';
import { readMeta, readReporting, silentPair } from '../../data/trade';
import { and, count, NBSP } from '../../format';
import { HOSTS } from '../../long';
import { eq, id, op, paren, row, sub, sum } from '../../formula';
import type { Row } from '../../outcome';
import { makeProductFilter, type ProductFilter } from '../../products';
import type { Params } from '../../recipe';
import { BROADS, BY_CODE, country, countryLabel, expandCountries, productLabel } from '../../refs';
import { value } from '../../say';
import { better } from '../../swap';
import { BIG } from '../../unseen';
import { USD } from '../../unit';
import type { Indicator } from '../types';
import { cell, columnsOf, inFocus, info, listed, mirrored, pct, preliminary, SHARE, span, warn } from './common';

const PARTS = [
  { id: 'world', name: 'Рост мира', what: 'Сколько прибавил бы экспорт, если бы рос вместе с мировой торговлей' },
  { id: 'goods', name: 'Набор товаров', what: 'Плюс, если мировые продажи товаров страны росли быстрее средних' },
  { id: 'markets', name: 'Набор рынков', what: 'Плюс, если страна продаёт туда, где ввоз этих товаров рос быстрее, чем в мире' },
  { id: 'rest', name: 'Остаток (конкурентоспособность)', what: 'Плюс, если экспорт рос быстрее своих рынков: страна потеснила других продавцов' },
] as const;

type Two = [number, number];
const usd = (v: number) => value(v, USD);
const plus = (v: number, f: (v: number) => string) => `${v > 0 ? '+' : ''}${f(v)}`;

/** Товар здесь это группа из двух знаков, а если есть страны, для которых таких данных нет, укрупнённая группа. */
interface Goods {
  broad: boolean;
  /** Номер группы по номеру главы или -1, если она не выбрана */
  of(chapter: number): number;
  label(n: number): string;
  code(n: number): string;
}

function goodsOf(f: ProductFilter, broad: boolean): Goods {
  if (f.level > 2) throw new NotAvailable('Здесь товары делятся на группы из двух знаков, подробнее нельзя.', 'Возьмите группу целиком, например 87 вместо 8703.');
  if (!broad) return { broad, of: (h) => (f.testChapter(h) ? h : -1), label: (n) => productLabel(String(n).padStart(2, '0')), code: (n) => String(n).padStart(2, '0') };
  const at = new Map(BROADS.flatMap((b, n) => b.chapters.map((h) => [h, n] as const)));
  if (BROADS.some((b) => b.chapters.some((h) => f.testChapter(h) !== f.testChapter(b.chapters[0]))))
    throw new NotAvailable('Для стран вне СНГ и Китая товары делятся только на десять укрупнённых групп.', 'Выберите укрупнённую группу или уберите отбор товаров.');
  return { broad, of: (h) => (f.testChapter(h) ? at.get(h)! : -1), label: (n) => BROADS[n].name, code: (n) => `b:${BROADS[n].id}` };
}

/** Складывает строки файла в клетки «товар и рынок» за два года. */
function put(into: Map<string, Two>, key: string, end: 0 | 1, v: number): void {
  const c = into.get(key);
  if (c) c[end] += v;
  else into.set(key, end ? [0, v] : [v, 0]);
}

/** Мировой экспорт на каждый рынок по товарам: это ввоз каждой страны. */
async function worldCells(store: Store, goods: Goods, t: Two): Promise<Map<string, Two>> {
  const c = await store.parquet('baci/w/importers-hs2.parquet');
  const out = new Map<string, Two>();
  for (let r = 0; r < c.v.length; r++) {
    const end = c.t[r] === t[0] ? 0 : c.t[r] === t[1] ? 1 : null;
    const i = end === null ? -1 : goods.of(c.h[r]);
    if (i >= 0) put(out, `${i}|${c.j[r]}`, end!, c.v[r]);
  }
  return out;
}

async function ownCells(store: Store, iso: string, goods: Goods, t: Two): Promise<{ cells: Map<string, Two>; records: number }> {
  const c = await store.parquet(goods.broad ? `baci/c/${iso}/partners.parquet` : `baci/f/${iso}/x/partners-hs2.parquet`);
  const [v, g] = goods.broad ? [c.x, c.g] : [c.v, c.h];
  const cells = new Map<string, Two>();
  let records = 0;
  for (let r = 0; r < v.length; r++) {
    const end = c.t[r] === t[0] ? 0 : c.t[r] === t[1] ? 1 : null;
    if (end === null || !v[r]) continue;
    const i = goods.broad ? (goods.of(BROADS[g[r]].chapters[0]) < 0 ? -1 : g[r]) : goods.of(g[r]);
    if (i < 0) continue;
    put(cells, `${i}|${c.p[r]}`, end, v[r]);
    records += c.n ? c.n[r] : 1;
  }
  return { cells, records };
}

interface Result {
  iso: string;
  list: Cell[];
  r: ConstantShare;
  records: number;
  /** Рынки, которые пришлось убрать, и сколько на них приходилось */
  gone: { codes: number[]; part: Two };
}

async function growthOf(store: Store, iso: string, goods: Goods, world: Map<string, Two>, p: Params, t: Two): Promise<Result> {
  const reporting = await readReporting(store);
  // Страна ещё не вела отдельной статистики: её экспорт за этот год записан за другой страной, и весь он выглядел бы приростом
  const hidden = p.years.filter((y) => reporting.within?.(iso, y));
  if (hidden.length) throw new NotAvailable(`За ${and(hidden.map(String))} год торговля ${countryLabel(iso, 'g')} входила в статистику другой страны, поэтому сравнить годы нельзя.`, 'Возьмите более поздний первый год.');
  // Наоборот: в первом году вместе со страной записаны соседи, а во втором их уже считают отдельно. Их уход вышел бы потерей конкурентоспособности
  const host = p.long ? HOSTS[iso] : undefined;
  if (host && p.years[0] <= host.to && p.years[1] > host.to)
    throw new NotAvailable(`По ${host.to} год под этой страной записана общая торговля: ${host.what}. Сравнивать её с более поздними годами нельзя: уход соседей из статистики выглядел бы потерей рынка.`, `Начните с ${host.to + 1} года.`, better(p.years, Array.from({ length: host.to - p.years[0] + 1 }, (_, n) => p.years[0] + n)));
  const me = country(iso).c;
  const { cells, records } = await ownCells(store, iso, goods, t);
  // О торговле с рынком в один из двух лет не сообщил никто: сравнивать нечего, убираем его из обоих лет
  const silent = (k: number) => p.years.some((y) => (BY_CODE.has(k) ? silentPair(reporting, iso, BY_CODE.get(k)!.i, y) : !!reporting.years[y] && !reporting.years[y].includes(me) && !reporting.years[y].includes(k)));
  const list: Cell[] = [];
  const lost = new Map<number, number>();
  const all: Two = [0, 0];
  const cut: Two = [0, 0];
  for (const key of new Set([...world.keys(), ...cells.keys()])) {
    const [i, k] = key.split('|').map(Number);
    if (k === me) continue;
    const v = cells.get(key) ?? [0, 0];
    const w = world.get(key) ?? v;
    all[0] += v[0];
    all[1] += v[1];
    if (silent(k)) {
      cut[0] += v[0];
      cut[1] += v[1];
      if (v[0] + v[1]) lost.set(k, (lost.get(k) ?? 0) + v[0] + v[1]);
      continue;
    }
    const own = p.variant === 'rivals' ? v : [0, 0];
    list.push({ i, k, v0: v[0], v1: v[1], w0: others(w[0], own[0]), w1: others(w[1], own[1]) });
  }
  return { iso, list, r: constantShare(list), records, gone: { codes: [...lost].sort((a, b) => b[1] - a[1]).map(([k]) => k), part: [cut[0] / all[0] || 0, cut[1] / all[1] || 0] } };
}

/** Складывает вклады клеток по рынкам или по товарам. */
function sumBy(x: Result, by: 'i' | 'k') {
  const out = new Map<number, { v0: number; v1: number; w0: number; w1: number; parts: Parts }>();
  x.list.forEach((c, n) => {
    const key = c[by] as number;
    const s = out.get(key) ?? { v0: 0, v1: 0, w0: 0, w1: 0, parts: { world: 0, goods: 0, markets: 0, rest: 0 } };
    out.set(key, { v0: s.v0 + c.v0, v1: s.v1 + c.v1, w0: s.w0 + c.w0, w1: s.w1 + c.w1, parts: addParts(s.parts, x.r.cells[n]) });
  });
  return [...out].filter(([, s]) => s.v0 + s.v1 > 0).map(([key, s]) => ({ iso: x.iso, key, ...s }));
}

const V = (s: string, i: string) => sub(row(id('V'), op(s)), id(i));

/** Экспорт против своих рынков: d это его изменение, m изменение, если бы он держал свою долю на каждом рынке */
function against(d: number, m: number): string {
  if (d > m) return `${d < 0 ? 'экспорт снизился меньше, чем его рынки' : m > 0 ? 'экспорт рос быстрее своих рынков' : 'экспорт вырос, хотя его рынки не росли'}`;
  return `${d > 0 ? 'экспорт рос медленнее своих рынков' : m < 0 ? 'экспорт снизился сильнее, чем его рынки' : 'экспорт снизился, хотя его рынки не сокращались'}`;
}

export const cms: Indicator = {
  id: 'cms',
  group: 'structure',
  name: 'Из чего сложился рост экспорта (CMS)',
  short: 'Мировой спрос, удачный набор товаров и рынков или победа над конкурентами',
  aka: ['constant market share', 'CMS', 'постоянная доля рынка', 'разложение роста экспорта', 'shift-share', 'Leamer Stern', 'конкурентоспособность экспорта', 'структурный сдвиг'],
  what: 'Прирост экспорта делится на четыре части. Первая: страна просто росла вместе с миром. Вторая и третья: ей повезло или не повезло с набором товаров и покупателей. Четвёртая это остаток: она вытеснила других продавцов на своих рынках или уступила им. Части вместе точно равны всему приросту.',
  when: 'Когда экспорт заметно вырос или упал и нужно понять, дело в мировой конъюнктуре или в самой стране.',
  limits: [
    'Последнюю часть принято называть конкурентоспособностью, но это остаток. В него попадает всё, чего не объяснили первые три: цены, качество, курс, санкции, новые месторождения, реэкспорт и ошибки данных.',
    'Результат зависит от выбранных лет, от подробности товаров и от порядка: сначала выделен набор товаров, потом набор рынков. При обратном порядке две средние части были бы другими.',
    'Всё считается в текущих долларах. Если нефть подорожала, у её экспортёров вырастет часть «Набор товаров», хотя вывезти они могли столько же.',
    'Внутри группы из двух знаков товары растут по-разному, и эта разница тоже уходит в остаток.',
  ],
  refs: ['leamer1970', 'richardson1971', 'ahmadi2006'],
  formula: row(
    eq(row(id('V″'), op('−'), id('V′')), row(id('r'), op('·'), id('V′'))),
    op('+'),
    sum(id('i'), row(paren(row(sub(id('r'), id('i')), op('−'), id('r'))), op('·'), V('′', 'i'))),
    op('+'),
    sum(row(id('i'), op(','), id('k')), row(paren(row(sub(id('r'), id('ik')), op('−'), sub(id('r'), id('i')))), op('·'), V('′', 'ik'))),
    op('+'),
    sum(row(id('i'), op(','), id('k')), paren(row(V('″', 'ik'), op('−'), V('′', 'ik'), op('−'), sub(id('r'), id('ik')), op('·'), V('′', 'ik')))),
  ),
  where: [
    ['V′, V″', 'экспорт страны в начале и в конце'],
    ['V_ik', 'экспорт товара i на рынок k'],
    ['r', 'на какую долю вырос мировой импорт со всех выбранных рынков, кроме самой страны'],
    ['r_i', 'на какую долю вырос ввоз товара i на тех же рынках'],
    ['r_ik', 'на какую долю вырос ввоз товара i на рынок k из всех стран'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Экспортёры', max: 12, unions: false },
    { k: 'by', step: 'data', label: 'Разложить', options: ['total', 'partner', 'product'] },
    { k: 'years', step: 'filter', min: 2 },
    { k: 'products', step: 'filter' },
    {
      k: 'variant',
      step: 'calc',
      label: 'С кем сравнивать',
      options: [
        { id: 'world', label: 'Со всем миром', what: 'Обычный вид: в мировой экспорт входит и сама страна' },
        { id: 'rivals', label: 'С конкурентами', what: 'Экспорт самой страны вычтен. Важно для крупных продавцов, таких как Китай' },
      ],
    },
  ],
  defaults: { countries: ['KAZ'], by: 'total', years: [2019, 2024], products: [], exceptProducts: [], variant: 'world' },
  chart: 'bar',
  sources: ['baci'],
  title: (p) => `Из чего сложилось изменение экспорта ${p.countries.length === 1 ? countryLabel(p.countries[0], 'g') : 'стран'}${{ partner: ' по рынкам', product: ' по товарам', total: '' }[p.by ?? 'total']}, ${span(p.years)}`,
  async compute(store, p) {
    const chosen = expandCountries(p.countries);
    const { baseYear, years } = await readMeta(store);
    const [from, to] = p.years;
    if (from >= to || from < years[0] || to > years[1]) throw new NotAvailable('Нужны два разных года, за которые есть данные.', `Данные BACI есть за ${span(years)} годы.`);
    const t: Two = [from - baseYear, to - baseYear];
    const goods = goodsOf(makeProductFilter(p.products ?? [], p.exceptProducts ?? []), !chosen.every(inFocus));
    const world = await worldCells(store, goods, t);
    const all = await Promise.all(chosen.map((iso) => growthOf(store, iso, goods, world, p, t)));
    const several = all.length > 1;
    const name = (iso: string) => countryLabel(iso);
    const cut = all.filter((x) => x.gone.codes.length).map((x) => {
      const when = x.gone.part[0] ? 0 : 1;
      const who = listed(x.gone.codes.map((k) => (BY_CODE.has(k) ? name(BY_CODE.get(k)!.i) : String(k))), 3);
      return `${several ? `${name(x.iso)}: без ${x.gone.codes.length > 1 ? 'рынков' : 'рынка'} ` : ''}${who} (в ${p.years[when]} году ${pct(x.gone.part[when], x.gone.part[when] < 0.1 ? 1 : 0)} экспорта)`;
    });
    const one = all[0];
    // Без крупного рынка прирост в тексте это не весь прирост экспорта
    const blind = all.filter((x) => Math.max(...x.gone.part) >= BIG).sort((a, b) => Math.max(...b.gone.part) - Math.max(...a.gone.part)).map((x) => {
      const when = x.gone.part[0] ? 0 : 1;
      const names = several ? name(x.iso) : listed(x.gone.codes.map((k) => (BY_CODE.has(k) ? name(BY_CODE.get(k)!.i) : String(k))), 3);
      return `${names} (в ${p.years[when]} году ${pct(x.gone.part[when])} экспорта)`;
    });
    const common = {
      blind: blind.length ? [`Рынки, о которых за один из двух лет не отчитался никто, убраны из обоих лет. ${several ? 'Сильнее всего это затронуло' : 'Это'} ${listed(blind, 3)}.`] : [],
      notes: [
        ...(cut.length ? [warn('Часть рынков убрана', `О торговле с ними в ${from} или ${to} году не сообщила ни одна сторона, поэтому сравнить годы нельзя. ${several ? cut.join('. ') : `Это ${cut[0]}`}.`)] : []),
        ...(goods.broad ? [info('Товары взяты укрупнённо', 'Для стран вне СНГ и Китая торговля по партнёрам есть только по десяти укрупнённым группам. Чтобы страны можно было сравнить, они взяты для всех.')] : []),
        ...(await mirrored(store, chosen, p.years)),
        ...(await preliminary(store, to)),
      ],
      records: all.reduce((s, x) => s + x.records, 0),
      steps: {
        data: { text: `Экспорт ${several ? count(all.length, 'страны', 'стран', 'стран') : countryLabel(one.iso, 'g')} и ввоз всех стран мира по ${goods.broad ? 'укрупнённым группам товаров' : 'группам товаров из двух знаков'}` },
        filter: { text: `${from} и ${to} годы, ${several ? '' : `${count(new Set(one.list.map((c) => c.k)).size, 'рынок', 'рынка', 'рынков')} и `}${count(new Set(one.list.map((c) => c.i)).size, 'группа', 'группы', 'групп')} товаров` },
        calc: { text: several ? (p.by === 'partner' || p.by === 'product' ? `Четыре части для каждой пары «страна и ${p.by === 'partner' ? 'рынок' : 'группа товаров'}», в долларах` : `Четыре части для каждой страны, в процентах к её экспорту ${from} года`) : `${p.variant === 'rivals' ? 'Экспорт остальных стран' : 'Мировой экспорт'} на эти рынки ${one.r.growth < 0 ? 'снизился' : 'вырос'} на ${pct(Math.abs(one.r.growth))}` },
      },
    };
    const part = { unit: USD };

    if (p.by === 'partner' || p.by === 'product') {
      const by = p.by === 'partner' ? 'k' : 'i';
      const code = (key: number) => (by === 'i' ? goods.code(key) : (BY_CODE.get(key)?.i ?? String(key)));
      const label = (key: number) => (by === 'i' ? goods.label(key) : (BY_CODE.get(key)?.n ?? String(key)));
      const rows = all.flatMap((x) => sumBy(x, by));
      return {
        ...common,
        columns: columnsOf(
          rows,
          (x) => ({ id: several ? `${x.iso}|${code(x.key)}` : code(x.key), label: several ? `${name(x.iso)} · ${label(x.key)}` : label(x.key), country: x.iso, item: code(x.key) }),
          [
            { id: 'd', label: 'Прирост экспорта', ...part, get: (x) => x.v1 - x.v0 },
            ...PARTS.map((q) => ({ id: q.id, label: q.name, ...part, what: q.what, get: (x: (typeof rows)[0]) => x.parts[q.id] })),
            { id: 'v0', label: `Экспорт, ${from}`, ...part, get: (x) => x.v0 },
            { id: 'v1', label: `Экспорт, ${to}`, ...part, get: (x) => x.v1 },
            { id: 'w', label: p.variant === 'rivals' ? (by === 'k' ? 'Рост ввоза рынка у остальных продавцов' : 'Рост экспорта товара остальными странами') : by === 'k' ? 'Рост всего ввоза рынка' : 'Рост мирового экспорта товара', unit: SHARE, get: (x) => (x.w0 ? x.w1 / x.w0 - 1 : NaN) },
          ],
          'd',
        ),
      };
    }
    // Начинали с нуля: процента к нулю не бывает
    const toStart = (v: number, x: ConstantShare) => (x.start > 0 ? v / x.start : NaN);
    if (several)
      return {
        ...common,
        columns: columnsOf(
          all,
          (x) => ({ id: x.iso, label: name(x.iso), country: x.iso }),
          [
            { id: 'rest', label: PARTS[3].name, unit: SHARE, what: `${PARTS[3].what}. В процентах к экспорту ${from} года`, get: (x) => toStart(x.r.rest, x.r) },
            { id: 'growth', label: 'Прирост экспорта', unit: SHARE, what: `К экспорту ${from} года`, get: (x) => toStart(x.r.end - x.r.start, x.r) },
            ...PARTS.slice(0, 3).map((q) => ({ id: q.id, label: q.name, unit: SHARE, what: `${q.what}. В процентах к экспорту ${from} года`, get: (x: Result) => toStart(x.r[q.id], x.r) })),
            { id: 'v0', label: `Экспорт, ${from}`, ...part, get: (x) => x.r.start },
            { id: 'v1', label: `Экспорт, ${to}`, ...part, get: (x) => x.r.end },
          ],
          'rest',
        ),
      };
    const { r } = one;
    const d = r.end - r.start;
    return {
      ...common,
      columns: columnsOf(
        [{ id: 'total', name: 'Весь прирост', v: d }, ...PARTS.map((q) => ({ id: q.id, name: q.name, v: r[q.id] }))],
        (x) => ({ id: x.id, label: x.name, country: one.iso, item: x.id }),
        [
          { id: 'usd', label: 'Вклад', ...part, get: (x) => x.v },
          { id: 'pct', label: `К экспорту ${from} года`, unit: SHARE, get: (x) => toStart(x.v, r) },
          { id: 'part', label: 'Доля в приросте', unit: SHARE, what: `Части с разными знаками гасят друг друга, поэтому доля бывает больше 100${NBSP}% или меньше нуля`, get: (x) => (d ? x.v / d : NaN) },
        ],
        'usd',
        { keep: true },
      ),
    };
  },
  say({ columns: c }, p) {
    if (!c?.rows.length) return [];
    const at = (id: string, col: string) => cell(c, c.rows.findIndex((r) => r.id === id), col);
    const last = c.rows.length - 1;
    if (p.by === 'partner' || p.by === 'product') {
      const where = ({ item }: Row) => (p.by === 'partner' ? `на рынке ${countryLabel(item!, 'g')}` : `в группе «${productLabel(item!)}»`);
      const tell = (i: number) => `экспорт ${countryLabel(c.rows[i].country!, 'g')} ${where(c.rows[i])}: ${plus(cell(c, i, 'd'), usd)} (остаток ${plus(cell(c, i, 'rest'), usd)})`;
      return [...(cell(c, 0, 'd') > 0 ? [`Больше всего прибавил ${tell(0)}.`] : []), ...(cell(c, last, 'd') < 0 ? [`Больше всего потерял ${tell(last)}.`] : [])];
    }
    if (c.rows[0].item === undefined) {
      const tell = (i: number) => `${countryLabel(c.rows[i].id, 'g')}: ${plus(cell(c, i, 'rest'), pct)} к экспорту ${p.years[0]} года`;
      // Страны, чей экспорт начался с нуля, в сравнении процентов не участвуют: они стоят внизу таблицы
      const known = c.rows.flatMap((_, i) => (Number.isNaN(cell(c, i, 'rest')) ? [] : [i]));
      if (!known.length) return [];
      if (known.length === 1) return [`Остаток ${tell(known[0])}.`];
      return [`Самый большой остаток у ${tell(known[0])}.`, `Самый маленький у ${tell(known.at(-1)!)}.`, 'Плюс значит, что экспорт стал больше, чем если бы он менялся вместе со своими рынками, минус, что меньше.'];
    }
    const d = at('total', 'usd');
    const share = at('total', 'pct');
    const start = Number.isNaN(share) ? 0 : d ? d / share : NaN;
    const rest = at('rest', 'usd');
    const who = countryLabel(p.countries[0], 'g');
    if (!d) return [start ? `Экспорт ${who} за ${span(p.years)} годы не изменился.` : `Такого экспорта ${who} не было ни в ${p.years[0]}, ни в ${p.years[1]} году.`];
    if (!start) return [`В ${p.years[0]} году такого экспорта ${who} не было, к ${p.years[1]} году он составил ${usd(d)}. Весь прирост попал в остаток: рост от нуля на части не делится.`];
    return [
      `Экспорт ${who} за ${span(p.years)} годы ${d < 0 ? 'снизился' : 'вырос'} на ${pct(Math.abs(d / start))}: с ${usd(start)} до ${usd(start + d)}.`,
      `Вместе с мировым экспортом он изменился бы на ${plus(at('world', 'usd'), usd)}. Набор товаров дал ${plus(at('goods', 'usd'), usd)}, набор рынков ${plus(at('markets', 'usd'), usd)}.`,
      rest === 0 ? 'Остаток нулевой: экспорт менялся так же, как его рынки.' : `Остаток ${plus(rest, usd)}: ${against(d, d - rest)}.`,
    ];
  },
};

import { and, count, fmt, NBSP } from './format';
import type { Note, SourceId } from './outcome';
import type { Recipe } from './recipe';
import { countryLabel, expandCountries, HEADINGS, LONG_HEADINGS } from './refs';
import { NotAvailable, type Store } from './data/store';
import { absent, absentNote, type Reporting } from './data/reporting';
import { makeProductFilter } from './products';
import { value } from './say';
import { better, betterFor } from './swap';
import { USD } from './unit';

/**
 * Два ряда BACI. Основной в кодах ГС 2012, с 2012 года. Длинный в кодах ГС 1992, с 1995 года.
 *
 * Склеивать их нельзя: CEPII сводит отчёты стран для каждой версии кодов заново, и на стыке получился бы ложный скачок.
 * Поэтому расчёт идёт либо целиком по одному, либо целиком по другому. Какой взят, записано в рецепте рядом с годами (long).
 * В старых ссылках этой пометки нет, и они открывают то же, что раньше.
 *
 * Файлы у рядов одинаковые, длинный лежит в папке baci/long. Расчёты о нём не знают: они просят baci/..., а адрес меняет longStore.
 */
export const MAIN_FROM = 2012;

/** Годы и ряд, который к ним подходит. Все годы в рецепт записываем только так. */
export function withYears<T extends { years: [number, number]; long?: boolean }>(x: T, years: [number, number]): T {
  const { long: _, ...rest } = x;
  return { ...rest, years, ...(years[0] < MAIN_FROM ? { long: true } : {}) } as T;
}

/** Правка могла добавить торговлю в расчёт, который и так начинается раньше 2012 года */
export const settle = <T extends { years: [number, number]; long?: boolean }>(x: T): T => (x.years[0] < MAIN_FROM ? withYears(x, x.years) : x);

export const isLong = (r: Recipe): boolean => !!(r.mode === 'indicator' ? r.p.long : r.mode === 'formula' ? r.sheet.long : r.model.sample.long);

/** Территории, которые раньше входили в статистику другой страны: по какой год и чьей. Отдельно об их торговле в эти годы ничего не известно. */
const INSIDE: Record<string, [string, number]> = {
  LUX: ['BEL', 1998],
  BWA: ['ZAF', 1999],
  NAM: ['ZAF', 1999],
  LSO: ['ZAF', 1999],
  SWZ: ['ZAF', 1999],
  MNE: ['SRB', 2005],
  SSD: ['SDN', 2011],
  SXM: ['CUW', 2010],
  BES: ['CUW', 2010],
};
/** Чья торговля записана на эту страну вместе с её собственной, пока соседей не считали отдельно */
export const HOSTS: Record<string, { to: number; what: string }> = {
  BEL: { to: 1998, what: 'Бельгия вместе с Люксембургом' },
  ZAF: { to: 1999, what: 'Южноафриканский таможенный союз: ещё Ботсвана, Намибия, Лесото и Эсватини' },
  SRB: { to: 2005, what: 'Сербия и Черногория' },
  SDN: { to: 2011, what: 'Судан вместе с Южным Суданом' },
  CUW: { to: 2010, what: 'Нидерландские Антильские острова целиком' },
};
const inside = (iso: string, year: number): boolean => iso in INSIDE && year <= INSIDE[iso][1];
/** О торговле этой территории в этом году ничего не известно: пустая клетка это пропуск, а не ноль */
export const within = (iso: string, year: number): boolean => inside(iso, year) || absent(iso, year);

export function longStore(store: Store): Store {
  const at = (path: string) => (path.startsWith('baci/') ? `baci/long/${path.slice(5)}` : path);
  return {
    long: true,
    json: async <T,>(path: string) => {
      const v = await store.json<T>(at(path));
      // Отчёты в старых кодах в этот ряд входят, поэтому old здесь не нужен
      return path === 'refs/reporting.json' ? ({ years: (v as Reporting).years, within } as T) : v;
    },
    parquet: (path) => store.parquet(at(path)),
    // Сверки с кодами 2017 года у длинного ряда нет
    has: (path) => (path.endsWith('/partners-hs17.parquet') ? Promise.resolve(false) : store.has(at(path))),
  };
}

export const storeOf = (store: Store, r: Recipe): Store => (isLong(r) ? longStore(store) : store);

const codesOf = (list: { code: string; six: string[] }[]) => new Set(list.flatMap((h) => [h.code, ...h.six]));
let known: { main: Set<string>; long: Set<string> } | undefined;

/** Товары из четырёх и шести знаков, названные в расчёте. Группы целиком смена кодов почти не задевает. */
const goodsIn = (r: Recipe): string[] => {
  const goods = r.mode === 'indicator' ? [...(r.p.products ?? []), ...(r.p.exceptProducts ?? [])] : r.mode === 'formula' ? r.sheet.blocks.flatMap((b) => (b.kind === 'trade' ? [...b.products, ...b.exceptProducts] : [])) : [];
  return [...new Set(goods)].filter((g) => /^(\d{4}|\d{6})$/.test(g));
};

/** Товар, которого в кодах этого ряда нет, дал бы ноль за все годы. Это не ноль, а другой справочник, поэтому говорим прямо. */
export function checkGoods(r: Recipe): void {
  const goods = goodsIn(r);
  if (!goods.length) return;
  known ??= { main: codesOf(HEADINGS), long: codesOf(LONG_HEADINGS) };
  const [here, there] = isLong(r) ? [known.long, known.main] : [known.main, known.long];
  const lost = goods.find((g) => !here.has(g) && there.has(g));
  if (!lost) return;
  const [from, to] = yearsIn(r);
  throw isLong(r)
    ? new NotAvailable(
        `Кода ${lost} в справочнике 1992 года нет, а расчёт, который начинается раньше ${MAIN_FROM} года, идёт в этих кодах.`,
        `Возьмите позицию из четырёх знаков или группу целиком, либо начните с ${MAIN_FROM} года.`,
        to > MAIN_FROM ? [{ label: `Начать с ${MAIN_FROM} года`, years: [Math.max(from, MAIN_FROM), to] }] : [],
      )
    : new NotAvailable(`Кода ${lost} в справочнике 2012 года уже нет, он есть только в кодах 1992 года.`, `Выберите другой товар или посчитайте по длинному ряду.`, [{ label: 'Взять длинный ряд', years: [from, to], long: true }]);
}

let wider: Set<string> | undefined;
/** Коды из шести знаков, чью позицию между 1992 и 2012 годами поделили иначе: имя 2012 года к ним не подходит */
export function WIDER(): Set<string> {
  if (wider) return wider;
  const now = new Map(HEADINGS.map((h) => [h.code, h.six.join()]));
  return (wider = new Set(LONG_HEADINGS.flatMap((h) => (now.has(h.code) && now.get(h.code) !== h.six.join() ? h.six : []))));
}

const yearsIn = (r: Recipe) => (r.mode === 'indicator' ? r.p : r.mode === 'formula' ? r.sheet : r.model.sample).years;

/** baci/long/thin.json: за какие годы BACI видит заметно меньше торговли, чем ВТО. Доля от 0 до 1. */
type Thin = Record<string, Partial<Record<'x' | 'm', Record<string, number>>>>;

/** С этого года отчитываются почти все. О странах, которые перестали отчитываться позже, говорят другие предупреждения */
const SETTLED = 2017;

const FLOW = { x: 'экспорта', m: 'импорта' } as const;

/** Чья торговля считается: страны расчёта и страны, названные в блоках формулы. */
function whoIn(r: Recipe): string[] {
  const list = r.mode === 'indicator' ? r.p.countries : r.mode === 'formula' ? [...r.sheet.countries, ...r.sheet.blocks.flatMap((b) => (b.kind === 'trade' ? [b.who] : []))] : (r.model.sample.countries ?? []);
  return expandCountries(list.filter((c) => !['this', 'world', 'all'].includes(c)));
}

/** Партнёры, названные в расчёте. Их торговля тоже могла считаться вместе с соседями */
function matesIn(r: Recipe): string[] {
  const list = r.mode === 'indicator' ? [r.p.partner ?? '', ...(r.p.partners ?? [])] : r.mode === 'formula' ? r.sheet.blocks.flatMap((b) => (b.kind === 'trade' ? b.partners : [])) : [];
  return expandCountries(list.filter((c) => c && !['this', 'world', 'all'].includes(c)));
}

/** Только экспорт, только импорт или то и другое */
function flowsIn(r: Recipe): ('x' | 'm')[] {
  const list = r.mode === 'indicator' ? [r.p.flow] : r.mode === 'formula' ? r.sheet.blocks.flatMap((b) => (b.kind === 'trade' ? [b.flow] : [])) : [];
  return (['x', 'm'] as const).filter((f) => !list.length || list.some((v) => v !== (f === 'x' ? 'm' : 'x')));
}

/** Новые редакции справочника кодов. Страны переходят на них в тот же год или на следующий */
const EDITIONS = [2002, 2007, 2012, 2017, 2022];

/**
 * Код 1992 года мог опустеть: в новой редакции товар получил другой код, и отчёты под старым почти прекратились.
 * Признак: мировая торговля им в год смены кодов упала больше чем в пять раз. Мелкие товары (до 50 млн $) не трогаем.
 */
async function emptied(store: Store, r: Recipe): Promise<Note[]> {
  const goods = goodsIn(r);
  if (!goods.length) return [];
  const [from, to] = yearsIn(r);
  const [{ baseYear }, c] = await Promise.all([store.json<{ baseYear: number }>('baci/meta.json'), store.parquet('baci/w/products.parquet')]);
  const size = to - from + 1;
  const world = new Map(goods.map((g) => [g, new Float64Array(size)]));
  for (let n = 0; n < c.v.length; n++) {
    const t = c.t[n] + baseYear - from;
    if (t < 0 || t >= size) continue;
    const six = String(c.k[n]).padStart(6, '0');
    for (const g of [six, six.slice(0, 4)]) {
      const w = world.get(g);
      if (w) w[t] += c.v[n];
    }
  }
  const found = goods.flatMap((g) => {
    const w = world.get(g)!;
    const t = EDITIONS.flatMap((e) => [e - from, e + 1 - from]).find((t) => t > 0 && t < size && w[t - 1] >= 5e4 && w[t] < w[t - 1] / 5);
    return t === undefined ? [] : [{ g, year: from + t }];
  });
  if (!found.length) return [];
  const said = found.slice(0, 4).map((x) => `${x.g} (с ${x.year} года)`);
  const first = Math.min(...found.map((x) => x.year));
  return [
    {
      level: 'warn',
      title: 'Код товара почти перестали использовать',
      text: `Мировая торговля под этим кодом разом упала больше чем в пять раз: ${and(said)}. Скорее всего, в новой редакции справочника товар получил другой код, поэтому спад после этого года не говорит о самой торговле.`,
      swap: better([from, to], Array.from({ length: to - first + 1 }, (_, n) => first + n)),
    },
  ];
}

/** Мировая торговля по позициям из четырёх знаков с 2012 года, в тысячах долларов */
async function byHeading(store: Store): Promise<Map<string, number>> {
  const [{ baseYear }, c] = await Promise.all([store.json<{ baseYear: number }>('baci/meta.json'), store.parquet('baci/w/products.parquet')]);
  const out = new Map<string, number>();
  for (let n = 0; n < c.v.length; n++) {
    if (c.t[n] + baseYear < MAIN_FROM) continue;
    const g = String(c.k[n]).padStart(6, '0').slice(0, 4);
    out.set(g, (out.get(g) ?? 0) + c.v[n]);
  }
  return out;
}

/**
 * Позиция с тем же номером в 1992 году могла быть другой: мобильные телефоны шли не в 8517, а в 8525. Названия у нас из справочника
 * 2012 года. Признак: за одни и те же годы мировая торговля под этим номером в двух рядах отличается больше чем на пятую часть.
 */
async function regrouped(long: Store, main: Store, r: Recipe): Promise<Note[]> {
  const goods = goodsIn(r).filter((g) => g.length === 4);
  if (!goods.length) return [];
  const [was, now] = await Promise.all([byHeading(long), byHeading(main)]);
  const moved = goods.flatMap((g) => {
    const [a, b] = [was.get(g) ?? 0, now.get(g) ?? 0];
    return a > 0 && b > 0 && Math.max(a / b, b / a) > 1.2 ? [{ g, a, b }] : [];
  });
  if (!moved.length) return [];
  return [
    {
      level: 'warn',
      title: 'Позиция в кодах 1992 года другая',
      text: `Название взято из справочника 2012 года, а расчёт идёт в кодах 1992 года, где под этим номером другой набор товаров. Мировая торговля с ${MAIN_FROM} года в старых и новых кодах: ${moved.slice(0, 4).map((x) => `${x.g} ${value(x.a, USD)} и ${value(x.b, USD)}`).join('; ')}.${moved.some((x) => ['8517', '8525'].includes(x.g)) ? ' Мобильные телефоны в кодах 1992 года идут в позиции 8525, а не 8517.' : ''}`,
    },
  ];
}

/** Показатели, которые следят, какие товары появились и какие пропали. Опустевший код они принимают за пропавший товар */
const TRACKS = (r: Recipe): boolean => r.mode === 'indicator' && (r.id === 'survival' || (['newgoods', 'count'].includes(r.id) && r.p.by === 'product') || r.id === 'margins');

async function retired(store: Store, r: Recipe): Promise<Note[]> {
  const [from, to] = yearsIn(r);
  if (!TRACKS(r) || !EDITIONS.some((e) => e > from && e <= to)) return [];
  const [{ baseYear }, c] = await Promise.all([store.json<{ baseYear: number }>('baci/meta.json'), store.parquet('baci/w/products.parquet')]);
  // Считаем опустевшими только коды, которые вошли в расчёт
  const { test } = makeProductFilter(r.mode === 'indicator' ? (r.p.products ?? []) : [], r.mode === 'indicator' ? (r.p.exceptProducts ?? []) : []);
  const world = new Map<number, { top: number; end: number }>();
  for (let n = 0; n < c.v.length; n++) {
    const year = c.t[n] + baseYear;
    if (year < from || year > to || !test(c.k[n])) continue;
    const w = world.get(c.k[n]) ?? { top: 0, end: 0 };
    world.set(c.k[n], { top: Math.max(w.top, c.v[n]), end: year === to ? w.end + c.v[n] : w.end });
  }
  // Товар шёл на десятки миллионов долларов, а в последнем году во всём мире не набралось и ста тысяч
  const n = [...world.values()].filter((w) => w.top > 5e4 && w.end < 100).length;
  if (!n) return [];
  return [
    {
      level: 'warn',
      title: 'Часть кодов вышла из употребления',
      text: `К ${to} году ${n % 10 === 1 && n % 100 !== 11 ? 'опустел' : 'опустели'} ${count(n, 'код', 'кода', 'кодов')} из шести знаков: в новых редакциях справочника эти товары получили другие коды. В расчёте они выглядят пропавшими, хотя торговля ими могла продолжаться.`,
    },
  ];
}

/** Что нужно знать о расчёте по длинному ряду. store здесь уже длинный, sources: чьи данные взял расчёт. */
export async function longNotes(store: Store, r: Recipe, sources: SourceId[], main?: Store): Promise<Note[]> {
  const out: Note[] = [];
  const years = yearsIn(r);
  const list = whoIn(r);
  const thin = (await store.has('baci/thin.json')) ? await store.json<Thin>('baci/thin.json') : {};
  const weak = list.flatMap((iso) =>
    flowsIn(r).flatMap((f) => {
      const bad = Object.entries(thin[iso]?.[f] ?? {}).map(([y, part]) => ({ year: Number(y), part })).filter((b) => b.year < SETTLED && b.year >= years[0] && b.year <= years[1]);
      return bad.length ? [{ iso, f, years: bad.map((b) => b.year), worst: bad.reduce((a, b) => (b.part < a.part ? b : a)) }] : [];
    }),
  );
  if (weak.length) {
    const said = weak.sort((a, b) => a.worst.part - b.worst.part).slice(0, 4).map((x) => `${countryLabel(x.iso)}, ${x.worst.year} год: ${fmt(x.worst.part * 100, 0)}${NBSP}% ${FLOW[x.f]}`);
    out.push({
      level: 'warn',
      title: 'За часть лет видна не вся торговля',
      text: `BACI за эти годы видит заметно меньше, чем ВТО. Самые слабые места: ${said.join('; ')}. Рост от таких лет завышен: часть его это появившиеся отчёты, а не торговля.`,
      swap: betterFor(years, list.map((iso) => weak.flatMap((x) => (x.iso === iso ? x.years : [])))),
    });
  }
  out.push(...(await emptied(store, r)), ...(await retired(store, r)));
  const span = Array.from({ length: years[1] - years[0] + 1 }, (_, n) => years[0] + n);
  const named = [...new Set([...list, ...matesIn(r)])];
  const part = named.filter((iso) => inside(iso, years[0]));
  if (part.length)
    out.push({
      level: 'info',
      title: 'Раньше эти территории считались вместе с другими',
      text: `${and(part.map((i) => `${countryLabel(i)} (по ${INSIDE[i][1]} год внутри ${countryLabel(INSIDE[i][0], 'g')})`))}. Отдельных данных за эти годы нет.`,
      swap: better(years, part.flatMap((i) => span.filter((y) => inside(i, y)))),
    });
  out.push(...absentNote(named, years));
  const hosts = Object.entries(HOSTS).filter(([iso, h]) => named.includes(iso) && years[0] <= h.to);
  // Торговля в эти годы общая, а ВВП и население Всемирный банк даёт по одной стране
  const macro = sources.includes('wb') && hosts.some(([iso]) => list.includes(iso));
  const across = hosts.filter(([, h]) => years[1] > h.to);
  if (hosts.length)
    out.push({
      level: macro || across.length ? 'warn' : 'info',
      title: 'Торговля этих стран раньше считалась вместе с соседями',
      text: `${hosts.map(([iso, h]) => `${countryLabel(iso)} по ${h.to} год это ${h.what}`).join('; ')}.${across.length ? ' Более поздние годы относятся к одной стране, поэтому рост или спад на этом стыке не говорит о торговле.' : ''}${macro ? ' ВВП, население и другие числа Всемирного банка относятся только к самой стране, поэтому отношение торговли к ним за эти годы завышено.' : ''}`,
      swap: better(years, hosts.flatMap(([, h]) => span.filter((y) => y <= h.to))),
    });
  const wide = goodsIn(r).filter((g) => WIDER().has(g));
  if (wide.length)
    out.push({
      level: 'warn',
      title: 'У этих кодов в 1992 году был другой состав',
      text: `${and(wide.slice(0, 4))}: в новых редакциях справочника позицию разделили иначе. В длинном ряду под старым кодом идут и товары, которые теперь считаются отдельно: например, литий-ионные аккумуляторы входят в 850780. Название товара из шести знаков в списке относится к кодам 2012 года.`,
    });
  if (main) out.push(...(await regrouped(store, main, r)));
  out.push({
    level: 'info',
    title: 'Расчёт идёт по длинному ряду',
    text: [
      years[0] < MAIN_FROM ? `Он начинается раньше ${MAIN_FROM} года, поэтому все годы взяты из BACI в кодах товаров 1992 года.` : 'Все годы взяты из BACI в кодах товаров 1992 года.',
      `В обычном ряду, который начинается с ${MAIN_FROM} года и идёт в кодах 2012 года, числа за те же годы немного другие: CEPII сводит отчёты стран для каждой версии кодов заново.`,
    ].join(' '),
  });
  return out;
}

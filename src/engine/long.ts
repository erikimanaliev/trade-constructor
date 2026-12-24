import { and, fmt, NBSP } from './format';
import type { Note } from './outcome';
import type { Recipe } from './recipe';
import { countryLabel, expandCountries, HEADINGS, LONG_HEADINGS } from './refs';
import { NotAvailable, type Store } from './data/store';
import type { Reporting } from './data/reporting';
import { better } from './swap';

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
export const within = (iso: string, year: number): boolean => iso in INSIDE && year <= INSIDE[iso][1];

export function longStore(store: Store): Store {
  const at = (path: string) => (path.startsWith('baci/') ? `baci/long/${path.slice(5)}` : path);
  return {
    json: async <T,>(path: string) => {
      const v = await store.json<T>(at(path));
      // Отчёты в старых кодах в этот ряд входят, поэтому old здесь не нужен
      return path === 'refs/reporting.json' ? ({ years: (v as Reporting).years, within } as T) : v;
    },
    parquet: (path) => store.parquet(at(path)),
    has: (path) => store.has(at(path)),
  };
}

export const storeOf = (store: Store, r: Recipe): Store => (isLong(r) ? longStore(store) : store);

const codesOf = (list: { code: string; six: string[] }[]) => new Set(list.flatMap((h) => [h.code, ...h.six]));
let known: { main: Set<string>; long: Set<string> } | undefined;

/** Товар, которого в кодах этого ряда нет, дал бы ноль за все годы. Это не ноль, а другой справочник, поэтому говорим прямо. */
export function checkGoods(r: Recipe): void {
  const goods = r.mode === 'indicator' ? [...(r.p.products ?? []), ...(r.p.exceptProducts ?? [])] : r.mode === 'formula' ? r.sheet.blocks.flatMap((b) => (b.kind === 'trade' ? [...b.products, ...b.exceptProducts] : [])) : [];
  if (!goods.some((g) => /^\d{4,6}$/.test(g))) return;
  known ??= { main: codesOf(HEADINGS), long: codesOf(LONG_HEADINGS) };
  const [here, there] = isLong(r) ? [known.long, known.main] : [known.main, known.long];
  const lost = goods.find((g) => /^\d{4,6}$/.test(g) && !here.has(g) && there.has(g));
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

/** Только экспорт, только импорт или то и другое */
function flowsIn(r: Recipe): ('x' | 'm')[] {
  const list = r.mode === 'indicator' ? [r.p.flow] : r.mode === 'formula' ? r.sheet.blocks.flatMap((b) => (b.kind === 'trade' ? [b.flow] : [])) : [];
  return (['x', 'm'] as const).filter((f) => !list.length || list.some((v) => v !== (f === 'x' ? 'm' : 'x')));
}

/** Что нужно знать о расчёте по длинному ряду. store здесь уже длинный. */
export async function longNotes(store: Store, r: Recipe): Promise<Note[]> {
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
      swap: better(years, weak.flatMap((x) => x.years)),
    });
  }
  const inside = list.filter((iso) => within(iso, years[0]));
  if (inside.length)
    out.push({
      level: 'info',
      title: 'Раньше эти территории считались вместе с другими',
      text: `${and(inside.map((i) => `${countryLabel(i)} (по ${INSIDE[i][1]} год внутри ${countryLabel(INSIDE[i][0], 'g')})`))}. Отдельных данных за эти годы нет.`,
      swap: better(years, inside.flatMap((i) => Array.from({ length: Math.max(0, INSIDE[i][1] - years[0] + 1) }, (_, n) => years[0] + n))),
    });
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

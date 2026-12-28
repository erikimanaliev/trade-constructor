import { en } from '@/i18n/t';
import { width, type Grid } from '../../data/grid';
import { NotAvailable, type Columns, type Store } from '../../data/store';
import { oldCodes, silentYears } from '../../data/reporting';
import { CHAPTERS, read, readReporting, type OneFlow } from '../../data/trade';
import { WIDER } from '../../long';
import { and, count, fmt, NBSP, plural, years as yearList } from '../../format';
import type { ColumnsResult, Note, Row } from '../../outcome';
import { makeProductFilter, type Level, type ProductFilter } from '../../products';
import { BY_CODE, country, countryLabel, FOCUS, productLabel } from '../../refs';
import { short } from '../../say';
import { betterFor } from '../../swap';
import type { Unit } from '../../unit';

export const SHARE: Unit = { k: 'share' };
export const COUNT: Unit = { k: 'count' };
export const RATIO: Unit = { k: 'ratio' };
export const PPP: Unit = { k: 'num', label: '$ по ППС 2021 года', digits: 0 };
export const num = (digits: number): Unit => ({ k: 'num', digits });

export interface Col<T> {
  id: string;
  label: string;
  unit: Unit;
  what?: string;
  get(r: T): number;
}

/** Собирает таблицу «строка на страну или товар»: сортирует по убыванию столбца sort, пропуски внизу. */
export function columnsOf<T>(
  list: T[],
  row: (r: T) => Row,
  cols: Col<T>[],
  sort: string,
  more: { scatter?: ColumnsResult['scatter']; texts?: { id: string; label: string; get(r: T): string }[]; keep?: boolean; bar?: string } = {},
): ColumnsResult {
  const key = cols.find((c) => c.id === sort);
  const v = (r: T) => (key ? key.get(r) : NaN);
  const sorted = more.keep || !key ? list : [...list].sort((a, b) => (Number.isNaN(v(a)) ? 1 : Number.isNaN(v(b)) ? -1 : v(b) - v(a)));
  const y = new Float64Array(sorted.length * cols.length);
  sorted.forEach((r, i) => cols.forEach((c, j) => (y[i * cols.length + j] = c.get(r))));
  return {
    rows: sorted.map(row),
    cols: cols.map(({ id, label, unit, what }) => ({ id, label, unit, ...(what ? { what } : {}) })),
    y,
    ...(more.scatter ? { scatter: more.scatter } : {}),
    sort,
    ...(more.bar ? { bar: more.bar } : {}),
    ...(more.texts ? { texts: more.texts.map((t) => ({ id: t.id, label: t.label, v: sorted.map(t.get) })) } : {}),
  };
}

/** Число из готовой таблицы: нужно, чтобы пересказать её словами. */
export function cell(c: ColumnsResult, rowIndex: number, col: string): number {
  const j = c.cols.findIndex((x) => x.id === col);
  return j < 0 || rowIndex < 0 || rowIndex >= c.rows.length ? NaN : c.y[rowIndex * c.cols.length + j];
}

/** «Чад, Куба и ещё 11 стран»: длинный список стран обрезаем, но говорим, сколько осталось. */
export const listed = (names: string[], max: number): string =>
  names.length <= max ? and(names) : `${names.slice(0, max).join(', ')} и ещё ${count(names.length - max, 'страна', 'страны', 'стран')}`;

/** Год заметно беднее соседних по числу отчитавшихся стран: отчёты за него ещё приходят. */
export async function preliminary(store: Store, year: number): Promise<Note[]> {
  const { years, old } = await readReporting(store);
  const told = (y: number) => years[y] && years[y].length + (old?.[y]?.length ?? 0);
  const now = told(year);
  const before = [1, 2, 3].flatMap((n) => told(year - n) ?? []);
  if (!now || !before.length) return [];
  const usual = before.reduce((a, b) => a + b, 0) / before.length;
  if (now >= usual * 0.93) return [];
  return [
    {
      level: 'warn',
      title: `${year} год предварительный`,
      text: `За него ${plural(now, 'отчиталась', 'отчитались', 'отчитались')} ${count(now, 'страна', 'страны', 'стран')}, а обычно их около ${fmt(usual, 0)}. Торговлю остальных видно только по отчётам партнёров, поэтому цифры ещё изменятся. Для надёжного вывода проверьте ${year - 1} год.`,
    },
  ];
}

/** Страны, которые за часть лет не передали данные: их торговля собрана по отчётам партнёров. */
export async function mirrored(store: Store, who: string[], [from, to]: [number, number]): Promise<Note[]> {
  const reporting = await readReporting(store);
  const years = Array.from({ length: to - from + 1 }, (_, t) => from + t);
  const late = oldCodes(reporting, who, [from, to]);
  const bad = who.map((iso) => ({ iso, list: silentYears(reporting, iso, years) })).filter((b) => b.list.length);
  if (!bad.length) return late;
  const said = listed(bad.map((b) => (from === to ? countryLabel(b.iso) : `${countryLabel(b.iso)} (${yearList(b.list)})`)), 6);
  const both = to >= 2022 && who.some((i) => i === 'RUS' || i === 'BLR') ? ', например России и Беларуси с 2022 года,' : '';
  return [
    {
      level: 'warn',
      title: 'Часть торговли видна только со стороны партнёров',
      swap: betterFor([from, to], bad.map((b) => b.list)),
      text: `Данные в ООН${from === to ? ` за ${from} год` : ''} не передали: ${said}. Цифры собраны по отчётам их партнёров. Торговля двух молчащих стран друг с другом${both} в расчёт не попала.`,
    },
    ...late,
  ];
}

/** Партнёры, о торговле с которыми за год не сообщила ни одна из сторон: их доля в торговле за ближайший год, где они видны. Год один на всех. */
export type Unseen = Map<number, { year: number; part: number }>;

/** Если на таких партнёров приходилось больше этой части торговли, вывод о стране за этот год не делаем */
export const LOST = 0.2;

/** partners: торговля страны с каждым партнёром за все годы. NaN в этой таблице значит, что обе стороны молчали. */
export function unseen(partners: Grid, year: number): Unseen {
  const w = width(partners);
  const v = (i: number, t: number) => partners.y[i * w + t];
  const years = partners.axis.labels.map(Number);
  const total = years.map((_, t) => partners.items.reduce((s, _, i) => s + (v(i, t) || 0), 0));
  const near = [...years.keys()].sort((a, b) => Math.abs(years[a] - year) - Math.abs(years[b] - year) || a - b);
  const silent = [...partners.items.keys()].flatMap((i) => {
    if (!Number.isNaN(v(i, years.indexOf(year)))) return [];
    const t = near.find((n) => !Number.isNaN(v(i, n)));
    return t !== undefined && v(i, t) ? [{ i, part: v(i, t) / total[t] }] : [];
  });
  // Доли из разных лет складывать нельзя: берём для всех один год, ближайший, где известны все эти партнёры или почти все
  const seen = (t: number) => silent.reduce((s, x) => s + (Number.isNaN(v(x.i, t)) ? 0 : x.part), 0);
  const best = Math.max(0, ...near.map(seen));
  const base = near.find((t) => seen(t) >= best * 0.99);
  return new Map(base === undefined ? [] : silent.map(({ i }) => [country(partners.items[i].id).c, { year: years[base], part: (v(i, base) || 0) / total[base] }]));
}

export const lostPart = (u: Unseen) => Math.min(1, [...u.values()].reduce((s, x) => s + x.part, 0));
/** Имена таких партнёров, крупные первыми */
export const unseenNames = (u: Unseen, max: number) => listed([...u].sort((a, b) => b[1].part - a[1].part).map(([c]) => BY_CODE.get(c)!.n), max);

export const info = (title: string, text: string): Note => ({ level: 'info', title, text });
export const warn = (title: string, text: string): Note => ({ level: 'warn', title, text });

export const inFocus = (iso: string) => FOCUS.includes(iso);

/** Торговля страны СНГ или Китая по товарам из шести знаков и партнёрам сразу, за все годы. Файл на каждую группу товаров, берём только нужные. */
export async function byGoodAndPartner(store: Store, iso: string, flow: OneFlow, filter: ProductFilter): Promise<Columns[]> {
  const files = (filter.chapters ?? CHAPTERS).map((c) => `baci/f/${iso}/${flow}/h/${String(c).padStart(2, '0')}.parquet`);
  return (await Promise.all(files.map((path) => read(store, { path, value: 'v', maybe: true })))).filter((c) => c !== null);
}

/** Отбор товаров для расчётов по четырём знакам. Код из шести знаков здесь не выделить, поэтому говорим об этом прямо. */
export function fourDigits(p: { products?: string[]; exceptProducts?: string[] }): ProductFilter {
  const f = makeProductFilter(p.products ?? [], p.exceptProducts ?? []);
  if (f.level > 4) throw new NotAvailable('Этот расчёт идёт по товарам из четырёх знаков, а выбран код из шести.', 'Возьмите позицию целиком, например 5201 вместо 520100.');
  return f;
}

/** Шесть знаков есть у стран СНГ и Китая. Если среди выбранных есть другие, для честного сравнения всем берём четыре. */
export function levelOf(want: Level | undefined, deep: boolean): { level: 4 | 6; notes: Note[] } {
  if (want === 4 || deep) return { level: want === 4 ? 4 : 6, notes: [] };
  return {
    level: 4,
    notes: [info('Посчитано по четырём знакам', 'Шесть знаков на сайте есть только для стран СНГ и Китая. Числа по четырём и по шести знакам нельзя сравнивать, поэтому четыре взяты для всех выбранных стран.')],
  };
}

/** «42 %» из доли от 0 до 1 */
export const pct = (v: number, digits = 0) => `${fmt(v * 100, near(v * 100, digits))}${en() ? '' : NBSP}%`;

/** Малая доля не должна стать нулём, а почти вся не должна стать целой: 0,3 % и 99,7 % показываем как есть */
function near(x: number, digits: number): number {
  let d = digits;
  const lost = (n: number) => (x !== 0 && Number(x.toFixed(n)) === 0) || (Math.abs(x) < 100 && Math.abs(Number(x.toFixed(n))) === 100);
  while (d < digits + 3 && lost(d)) d++;
  return lost(d) ? digits : d;
}

/** «2019–2024» или «2024» */
export const span = ([a, b]: [number, number]) => (a === b ? String(a) : `${a}–${b}`);
/** «в 2024 году», «в 2019–2024 годах» */
export const during = ([a, b]: [number, number]) => (a === b ? `в ${a}${NBSP}году` : `в ${a}–${b}${NBSP}годах`);

/** Товар внутри предложения. Полные имена шести знаков длинные и похожие, а имя позиции одно на весь ряд кодов, поэтому называем и код, и позицию. */
export const itemName = (code: string, max = 60) => `${code.length === 6 ? `${code} из позиции ` : ''}«${short(productLabel(code), max)}»`;

/** Полные названия товаров из шести знаков: справочник разбит на файлы по группам, грузим только нужные. */
export async function namesOf(store: Store, codes: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all(
    [...new Set(codes.map((c) => c.slice(0, 2)))].map(async (h) => {
      const path = `refs/names${en() ? '-en' : ''}/${h}.json`;
      if (!(await store.has(path))) return;
      const f = await store.json<{ h6: Record<string, [string, ...unknown[]]> }>(path);
      // В длинном ряду коды 1992 года: где позицию потом поделили, имя 2012 года называет не тот товар
      for (const c of codes) if (c.startsWith(h) && f.h6[c] && !(store.long && WIDER().has(c))) out.set(c, f.h6[c][0]);
    }),
  );
  return out;
}

/**
 * Подписи товаров. У позиций из четырёх знаков имя уже в сборке. Для шести знаков ставим код и полное имя у первых
 * строк списка, а у остальных код и имя позиции: иначе пришлось бы загрузить весь справочник.
 */
export async function labelsOf(store: Store, codes: string[]): Promise<(code: string) => string> {
  const names = await namesOf(store, codes.filter((c) => c.length === 6).slice(0, 60));
  return (c) => (c.length === 6 ? `${c} ${names.get(c) ?? productLabel(c)}` : productLabel(c));
}

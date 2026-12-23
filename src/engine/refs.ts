import countriesJson from '../../data/refs/countries.json';
import productsJson from '../../data/refs/products.json';

/** Справочники: страны, их группы, товары. Лежат в сборке, потому что нужны всегда и весят мало. */
export interface Country {
  /** Код BACI: почти везде совпадает с ISO 3166, кроме Франции, США, Индии, Норвегии и Швейцарии */
  c: number;
  i: string;
  n: string;
  /** Родительный падеж: «экспорт Казахстана» */
  g: string;
  /** Творительный падеж с предлогом: «торговля с Казахстаном» */
  w: string;
  e: string;
}

export interface CountryGroup {
  id: string;
  name: string;
  gen: string;
  members: string[];
  note?: string;
}

export interface Broad {
  id: string;
  name: string;
  chapters: number[];
}

export const COUNTRIES = (countriesJson.countries as Country[]).slice().sort((a, b) => a.n.localeCompare(b.n, 'ru'));
export const BY_ISO = new Map(COUNTRIES.map((c) => [c.i, c]));
export const BY_CODE = new Map(COUNTRIES.map((c) => [c.c, c]));
export const GROUPS = countriesJson.groups as CountryGroup[];
/** Страны, чья торговля лежит на сайте целиком */
export const FOCUS = countriesJson.focus as string[];

type RawBroad = { id: string; name: string; from?: number; to?: number; chapters?: number[] };
export const BROADS: Broad[] = (countriesJson.broad as RawBroad[]).map((b) => ({
  id: b.id,
  name: b.name,
  chapters: b.chapters ?? Array.from({ length: b.to! - b.from! + 1 }, (_, n) => b.from! + n),
}));

export const CHAPTERS = (productsJson.chapters as [string, string, string][]).map(([code, name, broad]) => ({ code, name, broad }));
export const HEADINGS = (productsJson.headings as [string, string][]).map(([code, name]) => ({ code, name }));
const CHAPTER_NAME = new Map(CHAPTERS.map((c) => [c.code, c.name]));
const HEADING_NAME = new Map(HEADINGS.map((h) => [h.code, h.name]));

export function country(iso: string): Country {
  const c = BY_ISO.get(iso);
  if (!c) throw new Error(`Неизвестная страна ${iso}`);
  return c;
}

/** Раскрывает группы («g:cis») в список стран без повторов. */
export function expandCountries(tokens: string[]): string[] {
  const out = new Set<string>();
  for (const t of tokens) {
    if (t.startsWith('g:')) GROUPS.find((g) => g.id === t.slice(2))?.members.forEach((m) => out.add(m));
    else out.add(t);
  }
  return [...out];
}

export function countryLabel(token: string, form: 'n' | 'g' = 'n'): string {
  if (token.startsWith('g:')) {
    const g = GROUPS.find((x) => x.id === token.slice(2));
    return g ? (form === 'g' ? g.gen : g.name) : token;
  }
  return BY_ISO.get(token)?.[form] ?? token;
}

/** Короткое имя товара любого уровня. Для шести знаков имя подгружается отдельно, до этого показываем код. */
export function productLabel(token: string): string {
  if (token.startsWith('b:')) return BROADS.find((b) => b.id === token.slice(2))?.name ?? token;
  if (token.length === 2) return CHAPTER_NAME.get(token) ?? `Группа ${token}`;
  if (token.length === 4) return HEADING_NAME.get(token) ?? `Позиция ${token}`;
  return HEADING_NAME.get(token.slice(0, 4)) ?? token;
}

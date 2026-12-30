import countriesJson from '../../data/refs/countries.json';
import productsJson from '../../data/refs/products.json';
import { en, nameOf } from '@/i18n/t';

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

const THE = new Set('USA GBR NLD ARE PHL BHS GMB MDV COM SYC SLB CAF DOM MHL COD CYM VGB COK FLK TCA MNP ATF IOT CCK'.split(' '));
/** По-английски падежей нет: одно имя, перед ним предлог. */
const inEnglish = (c: Country): Country => {
  const n = nameOf(`c:${c.i}`, c.e);
  const g = THE.has(c.i) ? `the ${n}` : n;
  return { ...c, n, g, w: `with ${g}` };
};

export const COUNTRIES = (en() ? (countriesJson.countries as Country[]).map(inEnglish) : (countriesJson.countries as Country[])).slice().sort((a, b) => a.n.localeCompare(b.n, 'ru'));
export const BY_ISO = new Map(COUNTRIES.map((c) => [c.i, c]));
export const BY_CODE = new Map(COUNTRIES.map((c) => [c.c, c]));
export const GROUPS = (countriesJson.groups as CountryGroup[]).map((g) => (en() ? { ...g, name: nameOf(`g:${g.id}`, g.name), gen: nameOf(`gg:${g.id}`, nameOf(`g:${g.id}`, g.gen)), note: g.note && nameOf(`gn:${g.id}`, g.note) } : g));
/** Страны, чья торговля лежит на сайте целиком */
export const FOCUS = countriesJson.focus as string[];

type RawBroad = { id: string; name: string; from?: number; to?: number; chapters?: number[] };
export const BROADS: Broad[] = (countriesJson.broad as RawBroad[]).map((b) => ({
  id: b.id,
  name: nameOf(`b:${b.id}`, b.name),
  chapters: b.chapters ?? Array.from({ length: b.to! - b.from! + 1 }, (_, n) => b.from! + n),
}));

export const CHAPTERS = (productsJson.chapters as [string, string, string][]).map(([code, name, broad]) => ({ code, name: nameOf(code, name), broad }));
export const HEADINGS = (productsJson.headings as [string, string, string][]).map(([code, name, six]) => ({ code, name: nameOf(code, name), six: (six.match(/../g) ?? []).map((x) => code + x) }));
/** Позиции ГС 1992: в этих кодах идёт длинный ряд. Имена те же, свои есть только у 34 позиций, которых потом не стало. */
export const LONG_HEADINGS = (productsJson.long as [string, string, string][]).map(([code, name, six]) => ({ code, name: name ? nameOf(code, name) : '', six: (six.match(/../g) ?? []).map((x) => code + x) }));
const CHAPTER_NAME = new Map(CHAPTERS.map((c) => [c.code, c.name]));
const HEADING_NAME = new Map([...LONG_HEADINGS.filter((h) => h.name), ...HEADINGS].map((h) => [h.code, h.name]));
for (const h of LONG_HEADINGS) h.name ||= HEADING_NAME.get(h.code)!;

export function country(iso: string): Country {
  const c = BY_ISO.get(iso);
  if (!c) throw new Error(`Неизвестная страна ${iso}`);
  return c;
}

const groupOf = (token: string) => (/^[gu]:/.test(token) ? GROUPS.find((g) => g.id === token.slice(2)) : undefined);

/** Раскрывает группы («g:cis», «u:cis») и «all» в список стран без повторов. */
export function expandCountries(tokens: string[]): string[] {
  const out = new Set<string>();
  for (const t of tokens) {
    if (t === 'all') COUNTRIES.forEach((c) => out.add(c.i));
    else if (/^[gu]:/.test(t)) groupOf(t)?.members.forEach((m) => out.add(m));
    else out.add(t);
  }
  return [...out];
}

type Form = 'n' | 'g' | 'w' | 'to';

const WHOLE: Record<string, Record<Form, string>> = {
  world: { n: 'Весь мир', g: 'мира', w: 'со всем миром', to: 'во все страны' },
  all: { n: 'Все страны', g: 'всех стран', w: 'со всеми странами', to: 'во все страны' },
};

/** Острова и Украина: «на Кипр», остальные «в Китай» */
const ON = new Set('ABW AIA ASM BES BHS BLM BMU BRB CCK COK COM CUB CUW CXR CYM CYP DMA FJI FLK GRD GUM HTI JAM KNA LCA LKA MDG MDV MHL MLT MNP MSR MUS MYT NFK NIU NRU PCN PHL PLW SHN SLB SPM SXM SYC TCA TKL TTO TUV TWN UKR VCT VGB WLF WSM'.split(' '));

/** Винительный падеж по именительному и родительному: слова, которые не склоняются, в них совпадают. */
function accusative(c: Country): string {
  const gen = c.g.match(/[А-Яа-яЁё’]+/g) ?? [];
  let n = 0;
  return c.n.replace(/[А-Яа-яЁё’]+/g, (w) => {
    if (w === gen[n++] || /^острова$/i.test(w)) return w;
    return w.replace(/ая$/, 'ую').replace(/яя$/, 'юю').replace(/а$/, 'у').replace(/я$/, 'ю');
  });
}

/** Имя страны, группы или всего мира: «Казахстан», «Казахстана», «с Казахстаном», «в Казахстан». */
export function countryLabel(token: string, form: Form = 'n'): string {
  const g = groupOf(token);
  if (g) return { n: g.name, g: g.gen, w: `со странами ${g.gen}`, to: `в страны ${g.gen}` }[form];
  const c = BY_ISO.get(token);
  if (c && form === 'to' && en()) return `to ${c.g}`;
  if (c && form === 'to') return `${ON.has(c.i) ? 'на' : /^(Вьетнам|Ф[рл])/.test(c.n) ? 'во' : 'в'} ${accusative(c)}`;
  return WHOLE[token]?.[form] ?? c?.[form as 'n'] ?? token;
}

/** Короткое имя товара любого уровня. Для шести знаков имя подгружается отдельно, до этого показываем код. */
/** Есть ли в справочнике такая группа или позиция */
export const isProduct = (code: string): boolean => CHAPTER_NAME.has(code) || HEADING_NAME.has(code);

export function productLabel(token: string): string {
  if (token.startsWith('b:')) return BROADS.find((b) => b.id === token.slice(2))?.name ?? token;
  if (token.length === 2) return CHAPTER_NAME.get(token) ?? `Группа ${token}`;
  if (token.length === 4) return HEADING_NAME.get(token) ?? `Позиция ${token}`;
  return HEADING_NAME.get(token.slice(0, 4)) ?? token;
}

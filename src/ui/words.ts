import { en } from '@/i18n/t';
import { and, count, fmt, plural } from '@/engine/format';
import { BY_ISO, GROUPS, productLabel } from '@/engine/refs';
import type { Flow } from '@/engine/data/trade';

/** Склонения и короткие фразы для предложений конструктора. n: кто? что?  g: кого? чего?  p: в чём? */
export type Form = 'n' | 'g';

export const FLOWS: Record<Flow, { n: string; g: string; p: string; what: string }> = {
  x: { n: 'экспорт', g: 'экспорта', p: en() ? 'exports of' : 'экспорте', what: 'Что страна продала за границу' },
  m: { n: 'импорт', g: 'импорта', p: en() ? 'imports of' : 'импорте', what: 'Что страна купила за границей' },
  turnover: { n: 'товарооборот', g: 'товарооборота', p: en() ? 'turnover of' : 'товарообороте', what: 'Экспорт и импорт вместе' },
  balance: { n: 'сальдо', g: 'сальдо', p: 'сальдо', what: 'Экспорт минус импорт' },
};

const group = (id: string) => GROUPS.find((g) => g.id === id);

/** Одна страна, группа по отдельности (g:) или группа как целое (u:). */
export function countryWord(token: string, form: Form = 'n'): string {
  if (token === 'world') return form === 'g' ? 'всего мира' : 'весь мир';
  if (token === 'all') return form === 'g' ? 'всех стран' : 'все страны';
  if (token === 'this') return form === 'g' ? 'этой страны' : 'эта страна';
  const [kind, id] = token.includes(':') ? token.split(':') : ['', token];
  if (kind) {
    const g = group(id);
    if (!g) return token;
    if (kind === 'g') return form === 'g' ? `каждой страны ${g.gen}` : `страны ${g.gen}`;
    return form === 'g' ? g.gen : g.name;
  }
  return BY_ISO.get(token)?.[form] ?? token;
}

/** Сколько стран стоит за списком: группа «по отдельности» раскрывается. */
export function countryCount(tokens: string[]): number {
  const out = new Set<string>();
  for (const t of tokens) if (t.startsWith('g:')) group(t.slice(2))?.members.forEach((m) => out.add(m));
    else out.add(t);
  return out.size;
}

export function countriesWord(tokens: string[], form: Form = 'n', empty = form === 'g' ? 'всех стран' : 'все страны'): string {
  if (!tokens.length) return empty;
  if (tokens.length <= 3 && tokens.every((t) => !t.startsWith('g:'))) return and(tokens.map((t) => countryWord(t, form)));
  if (tokens.length === 1) return countryWord(tokens[0], form);
  const n = countryCount(tokens);
  const rest = n - 1;
  if (tokens.some((t) => t.startsWith('g:'))) return `${n} ${form === 'g' ? 'стран' : plural(n, 'страна', 'страны', 'стран')}`;
  return `${countryWord(tokens[0], form)} и ещё ${rest} ${form === 'g' ? 'стран' : plural(rest, 'страна', 'страны', 'стран')}`;
}

/** «всем товарам», «группе „Машины“», «всем товарам, кроме топлива»: после предлога «по». */
export function productsWord(only: string[] = [], except: string[] = []): string {
  if (en()) return productsEn(only, except);
  if (!only.length && !except.length) return 'всем товарам';
  if (!only.length) return except.length === 1 ? `всем товарам, кроме «${short(except[0])}»` : `всем товарам, кроме ${except.length} ${plural(except.length, 'группы', 'групп', 'групп')}`;
  const tail = except.length ? ' с исключениями' : '';
  if (only.length === 1) return `${kindOf(only[0])} «${short(only[0])}»${tail}`;
  const codes = only.every((t) => !t.startsWith('b:'));
  return `${only.length} ${codes ? plural(only.length, 'товару', 'товарам', 'товарам') : plural(only.length, 'группе', 'группам', 'группам')} товаров`.replace(/(товару|товарам) товаров$/, '$1') + tail;
}

/** По-английски слова стоят после «for», склонений нет. */
function productsEn(only: string[], except: string[]): string {
  const one = (t: string) => `“${short(t)}”`;
  if (!only.length) return except.length ? `all products except ${except.length === 1 ? one(except[0]) : `${except.length} groups`}` : 'all products';
  return `${only.length === 1 ? one(only[0]) : `${only.length} ${only.every((t) => !t.startsWith('b:')) ? 'products' : 'product groups'}`}${except.length ? ' with exceptions' : ''}`;
}

const short = (t: string) => {
  const s = productLabel(t);
  return s.length > 42 ? `${s.slice(0, 40).replace(/[\s,;]+\S*$/, '')}…` : s;
};
const kindOf = (t: string) => (t.startsWith('b:') || t.length === 2 ? 'группе' : 'товару');

export const yearsWord = ([a, b]: [number, number]) => (a === b ? String(a) : `${a}–${b}`);

export const LEVELS: Record<number, { n: string; what: string }> = {
  2: { n: '2 знакам', what: '97 крупных групп: «Машины», «Топливо», «Зерно»' },
  4: { n: '4 знакам', what: 'Больше 1 200 позиций: «Легковые автомобили», «Пшеница»' },
  6: { n: '6 знакам', what: 'Самая подробная разбивка, около 5 000 товаров' },
};

export const BY: Record<'total' | 'partner' | 'product', { n: string; what: string }> = {
  total: { n: 'одной суммой', what: 'Одно число за год' },
  partner: { n: 'по странам-партнёрам', what: 'Строка для каждой страны, с которой идёт торговля' },
  product: { n: 'по товарам', what: 'Строка для каждого товара или группы' },
};

/** Большие количества словами: «12,4 тыс. записей» */
export const records = (n: number) => (n >= 1e6 ? `${fmt(n / 1e6, 1)} млн записей` : n >= 1e5 ? `${fmt(n / 1e3, 0)} тыс. записей` : count(n, 'запись', 'записи', 'записей'));

/** Для поиска: без регистра и без разницы между е и ё */
export const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

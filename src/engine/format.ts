import { en } from '@/i18n/t';

/** Числа и слова по-русски, а по-английски через en(). Деньги внутри расчётов всегда в тысячах единиц валюты. */
export type Currency = 'usd' | 'rub' | 'cny';

export const NBSP = '\u00a0';
const THIN = '\u202f';
const SIGN: Record<Currency, string> = { usd: '$', rub: '₽', cny: '¥' };
export const NO_DATA = 'нет данных';

/** Число с запятой и тонкими пробелами. keep оставляет нули в конце, чтобы столбцы стояли ровно. */
export function fmt(v: number | null | undefined, digits = 1, keep = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return NO_DATA;
  if (en()) return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits, minimumFractionDigits: keep ? digits : 0 }).format(v).replace(/^-(?=.)/, '−').replace(/^−0(\.0*)?$/, '0$1');
  const s = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits, minimumFractionDigits: keep ? digits : 0 }).format(v);
  return s.replace(/[\s\u00a0]/g, THIN).replace(/^-(?=.)/, '−').replace(/^−0(,0*)?$/, '0$1');
}

const UP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** Очень маленькое число: «3,41·10⁻¹¹». Обычной записью оно превратилось бы в ноль */
export function sci(v: number, digits = 3): string {
  const [m, e] = v.toExponential(Math.max(0, digits - 1)).split('e-');
  return e ? `${fmt(Number(m), digits - 1)}·10⁻${[...e].map((d) => UP[Number(d)]).join('')}` : fmt(v, digits);
}

export interface Scale {
  div: number;
  label: string;
}

const STEPS: [number, string][] = [
  [1e9, 'трлн'],
  [1e6, 'млрд'],
  [1e3, 'млн'],
  [1, 'тыс.'],
];

/** Один масштаб на всю ось или таблицу, чтобы числа можно было сравнивать глазами. */
export function pickScale(values: ArrayLike<number>, cur: Currency): Scale {
  let max = 0;
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) max = Math.max(max, Math.abs(values[i]));
  const [div, word] = STEPS.find(([d]) => max >= d * 1.5) ?? STEPS[STEPS.length - 1];
  return { div, label: en() ? `${SIGN[cur]}${NBSP}${word}` : `${word}${NBSP}${SIGN[cur]}` };
}

export function money(thousand: number, cur: Currency): string {
  if (!Number.isFinite(thousand)) return NO_DATA;
  const [div, word] = STEPS.find(([d]) => Math.abs(thousand) >= d) ?? STEPS[STEPS.length - 1];
  const v = thousand / div;
  const s = fmt(v, Math.abs(v) >= 100 ? 1 : 2);
  if (en()) return `${s.startsWith('−') ? '−' : ''}${SIGN[cur]}${s.replace('−', '')}${NBSP}${word}`;
  return `${s}${NBSP}${word}${NBSP}${SIGN[cur]}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  if (en()) return Math.abs(n) === 1 ? one : many;
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  return b === 1 ? one : b > 1 && b < 5 ? few : many;
}

export const count = (n: number, one: string, few: string, many: string) => `${fmt(n, 0)}${NBSP}${plural(n, one, few, many)}`;

/** [2013, 2015, 2016] -> «2013, 2015–2016» */
export function years(list: number[]): string {
  const s = [...new Set(list)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `${s[i]}–${s[j]}` : String(s[i]));
    i = j + 1;
  }
  return out.join(', ');
}

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

/** «2026-10» -> «окт 2026» или «октябрь 2026»; год остаётся годом */
export function period(label: string, full = false): string {
  const m = /^(\d{4})-(\d{2})$/.exec(label);
  return m ? `${(full ? MONTHS_FULL : MONTHS)[Number(m[2]) - 1]} ${m[1]}` : label;
}

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** «2026-12-15» -> «15 декабря 2026» */
export function date(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return d ? `${d}${NBSP}${MONTHS_GEN[m - 1]} ${y}` : period(iso, true);
}

/** «2022-03» -> «марта 2022 года» */
export const monthGen = (label: string) => `${MONTHS_GEN[Number(label.slice(5)) - 1]}${NBSP}${label.slice(0, 4)}${NBSP}года`;

export const capital = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

/** «а, б и в» */
export function and(list: string[]): string {
  return list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} и ${list[list.length - 1]}`;
}

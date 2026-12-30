import type { DataKind } from './types';
import type { Term } from '../recipe';
import { variable } from './vars';

/** Подпись и латинское имя переменной с её преобразованиями. Порядок всегда один: логарифм, квадрат, изменение, лаг, произведение. */

/** Английские имена собственные остаются с большой буквы. */
const PROPER = /^(Russia|China|Brent|Theil|Belarus|Russian|Kazakh|Kyrgyz|Uzbek|Armenian|Azerbaijani|Tajik|Turkmen|Moldovan|European|Bank of Russia|Africa|Asia|America|Oceania)/;

/** Первая буква маленькая, если это не сокращение: «Расстояние» -> «расстояние», «ВВП» остаётся. */
export const low = (s: string) => (s.length > 1 && !PROPER.test(s) && s[1] === s[1].toLowerCase() && s[1] !== s[1].toUpperCase() ? s[0].toLowerCase() + s.slice(1) : s);

const AGO: Record<DataKind, string> = { pairs: 'г. назад', panel: 'г. назад', series: 'мес. назад' };

export function termLabel(data: DataKind, t: Term, names?: Record<string, string>): string {
  const base = names?.[t.v] ?? variable(data, t.v).label;
  const plain = !t.ln && !t.sq && !t.d && !t.lag;
  let s = t.ln ? `ln(${low(base)})` : t.d || t.sq ? low(base) : base;
  if (t.sq) s = t.ln ? `${s}²` : `(${s})²`;
  if (t.d) s = `Δ ${s}`;
  if (t.lag) s = `${s}, ${t.lag} ${AGO[data]}`;
  if (t.by) s = `${s} × ${plain ? low(termLabel(data, t.by, names)) : termLabel(data, t.by, names)}`;
  return s;
}

/** Полное имя. Второй множитель входит уже сокращённым, если он сам длинный */
function fullCode(data: DataKind, t: Term, inner = termCode): string {
  let s = variable(data, t.v).code ?? t.v.replace(/\W+/g, '_').toLowerCase();
  if (t.ln) s = `ln_${s}`;
  if (t.sq) s = `${s}_sq`;
  if (t.d) s = `d_${s}`;
  if (t.lag) s = `l${t.lag}_${s}`;
  if (t.by) s = `${s}_x_${inner(data, t.by)}`;
  return s;
}

export function termCode(data: DataKind, t: Term): string {
  const s = fullCode(data, t);
  return s.length > 32 ? `${s.slice(0, 23)}_${short(s)}` : s;
}

/**
 * Stata не принимает имён длиннее 32 знаков: хвост заменяется восемью знаками, которые зависят от полного имени.
 * Четырёх мало: у двух разных произведений они совпадали, и в таблице одна переменная затирала другую
 */
function short(s: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const c of s) {
    a = Math.imul(a ^ c.charCodeAt(0), 2654435761);
    b = Math.imul(b ^ c.charCodeAt(0), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (b & 2097151) + (a >>> 0)).toString(36).padStart(8, '0').slice(-8);
}

/** Прежнее длинное имя: оно осталось в старых ссылках */
export function oldCode(data: DataKind, t: Term): string {
  const s = fullCode(data, t, oldCode);
  let h = 7;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 1679616;
  return s.length > 32 ? `${s.slice(0, 27)}_${h.toString(36).padStart(4, '0')}` : s;
}

/** Все простые переменные, которые нужны, чтобы посчитать эту. */
export const parts = (t: Term): string[] => [t.v, ...(t.by ? parts(t.by) : [])];

/** На сколько периодов назад смотрит переменная. */
export const reach = (t: Term): number => Math.max((t.lag ?? 0) + (t.d ? 1 : 0), t.by ? reach(t.by) : 0);

export const sameTerm = (a: Term, b: Term): boolean => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const norm = (t: Term): unknown => [t.v, !!t.ln, !!t.sq, !!t.d, t.lag ?? 0, t.by ? norm(t.by) : null];

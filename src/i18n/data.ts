import { en, t } from './t';

const CYR = /[А-Яа-яЁё]/;
const AMOUNT = /^([+−-]?)([\d\s\u00a0\u202f]+(?:,\d+)?)(?:[\s\u00a0]?(млрд[\s\u00a0]\$|млн|%))?$/;

/** «284,25 млрд $» -> «$284.25 bn» */
function amount(s: string): string | null {
  const m = AMOUNT.exec(s);
  if (!m || !/\d/.test(s)) return null;
  const [whole, part] = m[2].replace(/[\s\u00a0\u202f]/g, '').split(',');
  const n = `${m[1]}${Number(whole).toLocaleString('en-US')}${part ? `.${part}` : ''}`;
  return m[3]?.startsWith('млрд') ? `$${n}\u00a0bn` : m[3] === 'млн' ? `${n}\u00a0mn` : m[3] === '%' ? `${n}%` : n;
}

/** Строка из файла данных. Годы в ней меняются от выпуска к выпуску, поэтому в словаре вместо них {0}, {1}. */
export function told(s: string): string {
  if (!en()) return s;
  const flat = s.replace(/[\u00a0\u202f]/g, ' ');
  if (t(s) !== s) return t(s);
  if (t(flat) !== flat) return t(flat);
  const years: string[] = [];
  const key = flat.replace(/(?<!\d)(?:19|20)\d\d(?!\d)/g, (y) => `{${years.push(y) - 1}}`);
  if (CYR.test(s) && t(key) !== key) return t(key).replace(/\{(\d+)\}/g, (_, i) => years[Number(i)]);
  return (/^(19|20)\d\d$/.test(s) ? null : amount(s)) ?? s;
}

/** Таблица сверки целиком: переводятся подписи и числа, адреса остаются. */
export function toldAll<T>(v: T): T {
  if (!en()) return v;
  if (typeof v === 'string') return (/^https?:/.test(v) || /^\d{4}-\d\d/.test(v) ? v : told(v)) as T;
  if (Array.isArray(v)) return v.map(toldAll) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toldAll(x)])) as T;
  return v;
}

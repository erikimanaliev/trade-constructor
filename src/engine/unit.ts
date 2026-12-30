import { en } from '@/i18n/t';
import { fmt, NBSP, NO_DATA, pickScale, sci, type Currency, type Scale } from './format';

/**
 * Единица измерения. Деньги внутри расчётов всегда в тысячах, доля лежит от 0 до 1 и показывается в процентах.
 * По единице сайт сам выбирает подпись оси, число знаков и масштаб.
 */
export type UnitKind =
  | 'money'
  | 'tons'
  | 'price'
  | 'share'
  | 'percent'
  | 'pp'
  | 'ratio'
  | 'index'
  | 'hhi'
  | 'people'
  | 'count'
  | 'num';

export interface Unit {
  k: UnitKind;
  cur?: Currency;
  /** Деньги в постоянных ценах этого года. С деньгами в ценах другого года их не складывают */
  base?: number;
  /** Своя подпись вместо обычной: «рублей за доллар» */
  label?: string;
  digits?: number;
  /** Перемножены или поделены разные величины: своего имени у такой единицы нет, но и простым числом её считать нельзя */
  mixed?: boolean;
  /** Доля, у каждой строки которой свой знаменатель: складывать такие доли нельзя */
  apart?: boolean;
}

export const USD: Unit = { k: 'money', cur: 'usd' };
export const NUM: Unit = { k: 'num' };
export const MIXED: Unit = { k: 'num', mixed: true };

const LABEL: Record<UnitKind, string> = {
  money: '',
  tons: 'тонн',
  price: '$ за кг',
  share: '%',
  percent: '%',
  pp: 'п. п.',
  ratio: '',
  index: 'индекс',
  hhi: 'от 0 до 10 000',
  people: 'человек',
  count: '',
  num: '',
};

const DIGITS: Record<UnitKind, number> = { money: 1, tons: 0, price: 2, share: 1, percent: 1, pp: 1, ratio: 2, index: 1, hhi: 0, people: 0, count: 0, num: 2 };

const TONS: [number, string][] = [
  [1e6, 'млн т'],
  [1e3, 'тыс. т'],
  [1, 'т'],
];
const PEOPLE: [number, string][] = [
  [1e6, 'млн чел.'],
  [1e3, 'тыс. чел.'],
  [1, 'чел.'],
];

/** Во сколько раз делить числа и как подписать ось. Один масштаб на весь график или таблицу. */
export function scaleOf(values: ArrayLike<number>, u: Unit): Scale {
  if (u.k === 'money') return pickScale(values, u.cur ?? 'usd');
  if (u.k === 'share') return { div: 0.01, label: u.label ?? '%' };
  if (u.k === 'tons' || u.k === 'people') {
    let max = 0;
    for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) max = Math.max(max, Math.abs(values[i]));
    const list = u.k === 'tons' ? TONS : PEOPLE;
    const [div, label] = list.find(([d]) => max >= d * 1.5) ?? list[list.length - 1];
    return { div, label };
  }
  return { div: 1, label: u.label ?? LABEL[u.k] };
}

export const digitsOf = (u: Unit) => u.digits ?? DIGITS[u.k];

/** Меньше этого числа обычная запись с восемью знаками уже теряет цифры */
export const TINY = 1e-7;
/** Малые числа показываем с двумя значащими знаками, иначе 0,003 превратится в 0. */
function enough(v: number, digits: number): number {
  const a = Math.abs(v);
  if (!a || a >= 10 ** -digits) return digits;
  return Math.min(8, Math.ceil(-Math.log10(a)) + 1);
}

/** Число с единицей для подсказок и текста: «56,4 %», «12,3 млрд $», «1,85». */
export function show(v: number, u: Unit, scale: Scale = scaleOf([v], u)): string {
  if (!Number.isFinite(v)) return NO_DATA;
  const x = v / scale.div;
  const s = x && Math.abs(x) < TINY ? sci(x) : fmt(x, enough(x, u.k === 'money' && Math.abs(x) < 10 ? 2 : digitsOf(u)));
  if (u.k === 'index' || u.k === 'hhi' || !scale.label) return s;
  return withUnit(s, scale.label);
}

/** Число и подпись вместе: «2,1 млрд $», «42 %»; по-английски «$2.1 bn», «42%» */
export function withUnit(s: string, label: string): string {
  if (en() && label[0] === '%') return `${s}${label}`;
  if (en() && /^[$₽¥][\u00a0 ]/.test(label)) return `${s.startsWith('−') ? '−' : ''}${label[0]}${s.replace('−', '')}${label.slice(1)}`;
  return `${s}${NBSP}${label}`;
}

const same = (a: Unit, b: Unit) => a.k === b.k && a.cur === b.cur && (a.k !== 'num' || (a.label === b.label && !a.mixed && !b.mixed));
const plain = (u: Unit) => u.k === 'num' && !u.label && !u.mixed;
const inPercent = (u: Unit) => u.k === 'percent' || u.k === 'pp';
/** Можно ли одну величину назвать долей другой: доллары от долларов, тонны от тонн, но не доллары от людей */
export const comparable = (a: Unit, b: Unit) => same(a, b) || (bare(a) && bare(b)) || plain(a) || plain(b) || ((inPercent(a) || a.k === 'share') && (inPercent(b) || b.k === 'share'));

/** Число без размерности: на него можно умножить или разделить что угодно, и единица не изменится */
export const bare = (u: Unit) => plain(u) || u.k === 'ratio' || u.k === 'share' || u.k === 'count' || u.k === 'index';

/**
 * Доля хранится от 0 до 1, а проценты от 0 до 100. Чтобы РОСТ(A) > 5% сравнивал одно и то же, долю переводят в проценты.
 * Возвращает множители для левой и правой части.
 */
export function align(op: string, a: Unit, b: Unit): [number, number] {
  if (op === '*' || op === '^') return [1, 1];
  // Прирост, делённый на отношение, остаётся приростом: переводить здесь можно только долю
  if (op === '/') return [a.k === 'share' && inPercent(b) ? 100 : 1, b.k === 'share' && inPercent(a) ? 100 : 1];
  return level(a, b) as [number, number];
}

/**
 * Множители для величин, которые складывают, сравнивают или подставляют одну вместо другой. Если среди них есть проценты,
 * доли и отношения (A / B, 1,11 значит 111 %) переводятся в проценты.
 */
export function level(...u: Unit[]): number[] {
  const percents = u.some(inPercent);
  return u.map((x) => (percents && (x.k === 'share' || x.k === 'ratio') ? 100 : 1));
}

/** Разница двух долей: на экране те же сотые, но это процентные пункты, а не проценты */
export const SHARE_GAP: Unit = { k: 'share', label: 'п. п.' };
export const gapOf = (u: Unit) => u.k === 'share' && u.label === SHARE_GAP.label;

/** Единица результата арифметического действия. ca и cb: значения частей, если это просто числа. */
export function combine(op: string, a: Unit, b: Unit, cb?: number, ca?: number): Unit {
  const lost = bare(a) && bare(b) ? NUM : MIXED;
  if (op === '+' || op === '-') {
    if (a.k === 'share' && b.k === 'share') return op === '-' ? (gapOf(b) && !gapOf(a) ? a : SHARE_GAP) : gapOf(a) ? b : a;
    if (op === '-' && a.k === 'percent' && b.k === 'percent') return { k: 'pp' };
    // Доллары 2015 года и текущие доллары это разные величины
    if (same(a, b)) return a.base === b.base ? a : MIXED;
    // Ряд из процентов, в котором пропуски заполнены процентами, это те же проценты, а не разница двух приростов
    if ([a, b].some(inPercent) && [a, b].every((u) => inPercent(u) || u.k === 'share' || u.k === 'ratio')) return { k: 'percent' };
    return plain(b) ? a : plain(a) ? b : lost;
  }
  if (op === '/') {
    if (same(a, b) && !plain(a)) return { k: 'ratio' };
    if (align(op, a, b).some((k) => k !== 1) || (inPercent(a) && inPercent(b))) return { k: 'ratio' };
    if (a.k === 'money' && b.k === 'tons') return { k: 'price' };
    if (a.k === 'money' && b.k === 'price') return { k: 'tons' };
    if ((a.k === 'share' || a.k === 'ratio') && (b.k === 'share' || b.k === 'ratio')) return { k: 'ratio' };
    if (a.k === 'percent' && cb === 100) return { k: 'share' };
    return bare(b) ? a : MIXED;
  }
  if (op === '*') {
    if ((a.k === 'share' || a.k === 'ratio') && plain(b) && cb === 100) return { k: 'percent' };
    if ((b.k === 'share' || b.k === 'ratio') && plain(a) && ca === 100) return { k: 'percent' };
    if ((a.k === 'price' && b.k === 'tons') || (a.k === 'tons' && b.k === 'price')) return USD;
    if (plain(a)) return b;
    return bare(b) ? a : bare(a) ? b : MIXED;
  }
  if (op === '^') return cb === 1 ? a : bare(a) ? NUM : MIXED;
  return NUM;
}

import { alive, width, type Val } from '../data/grid';
import { align, bare, combine, comparable, gapOf, level, MIXED, NUM, SHARE_GAP, type Unit } from '../unit';
import { FormulaError } from './error';
import { along, branch, collapse, joinAxis, map, NO_ITEMS_HINT, overTime, present, single, zip } from './ops';

/** Функции языка формул. Отсюда же берутся подсказки, справка и шаблоны формул Excel. */
export type Group = 'rows' | 'time' | 'conc' | 'price' | 'math';

export const GROUPS: { id: Group; name: string }[] = [
  { id: 'rows', name: 'По строкам: партнёрам или товарам' },
  { id: 'time', name: 'По времени' },
  { id: 'conc', name: 'Концентрация и неравенство' },
  { id: 'price', name: 'Цены и физический объём' },
  { id: 'math', name: 'Математика и условия' },
];

export type Arg = Val | string;

export interface Fn {
  name: string;
  alias: string[];
  group: Group;
  /** Как писать: ЛАГ(A; [1]) */
  sign: string;
  what: string;
  min: number;
  max: number;
  run(a: Arg[]): Val;
}

const fail = (m: string): never => {
  throw new FormulaError(m);
};

const table = (a: Arg | undefined, f: string): Val => (typeof a === 'object' ? a : fail(`${f}: здесь нужен блок или число, а не текст в кавычках`));

/** Аргумент, который должен быть одним числом: число периодов, порог, количество. */
function one(a: Arg | undefined, or: number, f: string): number {
  if (a === undefined) return or;
  if (typeof a === 'string' || a.y.length !== 1) return fail(`${f}: второй аргумент должен быть числом`);
  return a.y[0];
}

/** Число периодов или строк: целое, от единицы. */
function whole(a: Arg | undefined, or: number, f: string, what = 'число периодов'): number {
  const n = one(a, or, f);
  return Number.isInteger(n) && n >= 1 ? n : fail(`${f}: ${what} должно быть целым, от 1`);
}

function rows(a: Arg | undefined, f: string): Val {
  const v = table(a, f);
  return v.dim === 'total' ? fail(`${f} считается по строкам, а здесь только итог. ${NO_ITEMS_HINT}`) : v;
}

/** Столбцы периода: год 2021, месяц "2021-03" или весь 2021 год для месячного ряда. */
function period(a: Arg | undefined, v: Val, f: string): number[] {
  const want = typeof a === 'string' ? a : String(one(a, NaN, f));
  const out = v.axis.labels.flatMap((l, t) => (l === want || (v.axis.kind === 'month' && l.startsWith(`${want}-`)) ? [t] : []));
  const [from, to] = [v.axis.labels[0], v.axis.labels[v.axis.labels.length - 1]];
  return out.length ? out : fail(`${f}: периода ${want} нет в данных, они идут с ${from} по ${to}`);
}

/** Назван целый год, а часть его месяцев ещё не наступила: по такому году ответа нет. Нужны месяцы, пишут их сами. */
const partial = (v: Val, ...a: (Arg | undefined)[]) =>
  v.axis.kind === 'month' && a.some((x) => x !== undefined && ((y) => /^\d{4}$/.test(y) && v.axis.labels.filter((l) => l.startsWith(y)).length < 12)(typeof x === 'string' ? x : String(x.y[0])));

const between = (v: Val, a: Arg | undefined, b: Arg | undefined, f: string, several = false): [number, number] => {
  const from = a === undefined ? 0 : period(a, v, f)[0];
  const last = b === undefined ? width(v) - 1 : period(b, v, f).at(-1)!;
  return last > from || (last === from && !several) ? [from, last] : fail(last === from ? `${f}: нужны хотя бы два разных периода` : `${f}: конец периода раньше начала`);
};

const sum = (x: number[]) => x.reduce((s, v) => s + v, 0);
const mean = (x: number[]) => sum(x) / x.length;
/** Все числа одинаковы с точностью до нескольких последних двоичных знаков: разброса нет, а среднее могло сдвинуться */
const flat = (x: number[]) => Math.max(...x) - Math.min(...x) <= 64 * Number.EPSILON * Math.max(...x.map(Math.abs));
/** Отклонения от среднего. Сначала вычитается первое число: у больших чисел с малым разбросом само среднее уже неточное */
const centred = (x: number[]) => {
  const y = x.map((v) => v - x[0]);
  const m = mean(y);
  return y.map((v) => v - m);
};
const std = (x: number[]) => (x.length > 1 && flat(x) ? 0 : Math.sqrt(sum(centred(x).map((v) => v ** 2)) / (x.length - 1)));
const median = (x: number[]) => {
  const s = [...x].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
/** Считает только по имеющимся числам; если нет ни одного, результата тоже нет. */
const known = (f: (x: number[]) => number) => (col: number[]) => {
  const x = present(col);
  return x.length ? f(x) : NaN;
};
/** Сумма и число строк. Если торговли за период не было совсем, это ноль, а не пропуск. */
const tally = (f: (x: number[]) => number) => (col: number[], _: number, rest: number) => {
  const x = present(col);
  return x.length ? f(x) : col.length ? NaN : 0 * rest;
};
/** Доли положительных строк в их сумме. */
const shares = (f: (s: number[], n: number) => number) => (col: number[]) => {
  const x = col.filter((v) => v > 0);
  const t = sum(x);
  return x.length ? f(x.map((v) => v / t), x.length) : NaN;
};

export const herfindahl = (s: number[]) => sum(s.map((v) => v * v));
export const entropy = (s: number[]) => -sum(s.map((v) => (v > 0 ? v * Math.log(v) : 0)));

/** Доли рядом с процентами переводятся в проценты, как в сложении: СУММА(РОСТ(A); 5%) это РОСТ(A) + 5% */
const leveled = (v: Val[]): Val[] => {
  const k = level(...v.map((x) => x.unit));
  return v.map((x, i) => (k[i] === 1 ? x : map(x, (y) => y * k[i], { k: 'percent' })));
};

/** Один аргумент сворачивает строки, несколько аргументов сравниваются поэлементно, как в Excel. */
const pooled = (f: string, how: (x: number[]) => number, fold: typeof tally = known) => (a: Arg[]) => {
  const v = leveled(a.map((x) => table(x, f)));
  // Доллары с людьми не складывают: у такой суммы нет ни той, ни другой единицы
  const unit = v.map((x) => x.unit).reduce((p, q) => combine('+', p, q));
  return v.length > 1 ? zip(v, (...x) => (x.some(Number.isNaN) ? NaN : how(x)), unit) : v[0].dim === 'total' ? v[0] : collapse(v[0], fold(how), unit, fold === tally);
};

const lagOf = (v: Val) => (v.axis.kind === 'month' ? 12 : 1);
const change = (v: Val, k: number, f: (now: number, was: number) => number, unit: Unit, from = (k: number) => (t: number) => [t, t - k]) => along(v, (r, t) => (t >= k ? f(r[t], r[t - k]) : NaN), unit, from(k));

/** Запас у порога цены: товар, подорожавший ровно в cut раз, входит всегда. В файлах семь верных знаков, запас чуть больше. */
export const EDGE = 1 + 1e-6;

export interface PriceSums {
  p0q0: number;
  p1q0: number;
  p0q1: number;
  p1q1: number;
  /** Вся стоимость периода вместе с несопоставимыми товарами */
  all: number;
}

/** Стоимость за те периоды, которые есть и у стоимости, и у веса. */
export const priced = (v: Val, q: Val): Val => zip([v, q], (a) => a, v.unit);

/** Суммы по товарам, которые есть в периоде и в прошлом: из них собирается звено индекса. Первый период пустой. */
export function priceSums(v: Val, q: Val, cut: number): PriceSums[] {
  const pair = priced(v, q);
  const Q = zip([v, q], (_, b) => b, q.unit);
  const w = width(pair);
  const n = pair.items.length;
  const top = cut * EDGE;
  return Array.from({ length: w }, (_, t) => {
    const s: PriceSums = { p0q0: 0, p1q0: 0, p0q1: 0, p1q1: 0, all: 0 };
    for (let i = 0; t && i < n; i++) {
      const v0 = pair.y[i * w + t - 1];
      const v1 = pair.y[i * w + t];
      const q0 = Q.y[i * w + t - 1];
      const q1 = Q.y[i * w + t];
      if (v1 > 0) s.all += v1;
      if (!(v0 > 0 && v1 > 0 && q0 > 0 && q1 > 0)) continue;
      const jump = v1 / q1 / (v0 / q0);
      if (jump > top || jump < 1 / top) continue;
      s.p0q0 += v0;
      s.p1q1 += v1;
      s.p1q0 += (v1 / q1) * q0;
      s.p0q1 += (v0 / q0) * q1;
    }
    return s;
  });
}

/** Обычный порог скачка цены */
export const CUT = 5;
/** Порог скачка цены: меньше единицы он отсёк бы все товары. */
function cutoff(a: Arg | undefined, f: string): number {
  if (a !== undefined && (typeof a === 'string' || a.y.length !== 1 || !(a.y[0] > 1))) return fail(`${f}: третий аргумент должен быть числом больше 1`);
  return one(a, CUT, f);
}

/** Цепной индекс по товарам, которые есть в обоих соседних периодах. Цена товара это стоимость, делённая на вес. */
export function priceLinks(v: Val, q: Val, kind: 'L' | 'P' | 'F', cut: number): { link: number; covered: number }[] {
  return priceSums(v, q, cut).map((s) => {
    const L = s.p1q0 / s.p0q0;
    const P = s.p1q1 / s.p0q1;
    return { link: kind === 'L' ? L : kind === 'P' ? P : Math.sqrt(L * P), covered: s.p1q1 / s.all };
  });
}

/** Индекс равен 100 в первом периоде, только если там есть хоть одна поставка с известной ценой */
export const startOf = (v: Val, q: Val): number => {
  const w = width(priced(v, q));
  const Q = zip([v, q], (_, b) => b, q.unit);
  return priced(v, q).y.some((x, k) => k % w === 0 && x > 0 && Q.y[k] > 0) ? 100 : NaN;
};

/** Цена это стоимость, делённая на вес. Если блоки перепутаны или вместо веса стоит стоимость, индекс вышел бы правдоподобным, но бессмысленным */
function valueAndWeight(a: Arg[], name: string): [Val, Val] {
  const [v, q] = [rows(a[0], name), rows(a[1], name)];
  const odd = (u: Unit, need: Unit['k']) => u.k !== need && !(u.k === 'num' && !u.mixed);
  if (odd(v.unit, 'money') || odd(q.unit, 'tons')) return fail(`${name}: первым идёт блок со стоимостью в деньгах, вторым блок с весом в тоннах`);
  return [v, q];
}

const priceIndex = (name: string, kind: 'L' | 'P' | 'F') => (a: Arg[]): Val => {
  const [v, q] = valueAndWeight(a, name);
  const links = priceLinks(v, q, kind, cutoff(a[2], name));
  let level = startOf(v, q);
  return single(priced(v, q).axis, Float64Array.from(links, (l, t) => (t ? (level *= l.link) : level)), { k: 'index' });
};

const agg = (name: string, f: ReturnType<typeof tally>, unit?: Unit, all = true) => (a: Arg[]) => {
  const v = rows(a[0], name);
  return collapse(v, f, unit ?? v.unit, all);
};

const sized = (name: string, f: (s: number[], n: number) => number, unit: Unit) => (a: Arg[]) => {
  const v = rows(a[0], name);
  if (a[1] === undefined) return collapse(v, shares((s, n) => f(s, n)), unit, true);
  const size = table(a[1], name);
  if (size.dim !== 'total') return fail(`${name}: число позиций это одно число на период. Сверните блок, например функцией СЧЁТ`);
  if (size.y.some((n) => !Number.isNaN(n) && !(Number.isInteger(n) && n >= 1))) return fail(`${name}: число позиций должно быть целым, от 1`);
  // Годы у блока и у числа позиций могут не совпадать: дальше только общие
  const own = zip([v, size], (x) => x, v.unit);
  const count = zip([collapse(own, () => 1, NUM), size], (_, n) => n, NUM);
  return collapse(own, (col, t) => shares((s, n) => (count.y[t] >= n ? f(s, count.y[t]) : NaN))(col), unit, true);
};

/** Джини по долям; недостающие до n позиции считаются нулевыми. */
function gini(s: number[], n: number): number {
  const x = [...new Array<number>(n - s.length).fill(0), ...[...s].sort((a, b) => a - b)];
  return (2 * sum(x.map((v, i) => (i + 1) * v))) / n - (n + 1) / n;
}

/** Шкала по строкам имеет смысл только для строк, по которым она построена: у остальных ответа нет. */
const living = (v: Val, of: Val): Val => ({ ...v, y: v.y.map((x, k) => (alive(of, k) ? x : NaN)), rest: v.rest.map(() => NaN) });

const math = (name: string, f: (x: number) => number, unit: Unit | 'same') => (a: Arg[]) => {
  const v = table(a[0], name);
  return map(v, f, unit === 'same' ? v.unit : unit);
};

/** Как свернуть месяцы в год: слово из второго аргумента ПОГОДАМ. */
export const yearHow = (word: string): 'sum' | 'mean' | null => (/^\s*(сумм?а?|sum|total)\.?\s*$/i.test(word) ? 'sum' : /^\s*(ср|сред|средн|среднее|срзнач|mean|avg|average)\.?\s*$/i.test(word) ? 'mean' : null);

export const FUNCTIONS: Fn[] = [
  { name: 'СУММА', alias: ['SUM'], group: 'rows', sign: 'СУММА(A)', what: 'Складывает строки: всех партнёров или все товары. Несколько блоков складывает поэлементно.', min: 1, max: 9, run: pooled('СУММА', sum, tally) },
  { name: 'ДОЛЯ', alias: ['SHARE'], group: 'rows', sign: 'ДОЛЯ(A; [B])', what: 'Доля каждой строки в сумме строк. Со вторым блоком: доля A в B. Если среди строк есть отрицательные, доли бывают меньше нуля и больше 100 %.', min: 1, max: 2, run: (a) => {
    const v = table(a[0], 'ДОЛЯ');
    const of = a[1] === undefined ? null : table(a[1], 'ДОЛЯ');
    if (of && !comparable(v.unit, of.unit)) return fail('ДОЛЯ: у двух блоков разные единицы, поэтому один не может быть долей другого. Чтобы просто поделить, напишите A / B');
    // 31 % ВВП и 0,57 ВВП записаны в разном масштабе
    const [ka, kb] = of ? align('/', v.unit, of.unit) : [1, 1];
    return zip([v, a[1] === undefined ? collapse(rows(v, 'ДОЛЯ'), tally(sum), v.unit, true) : of!], (x, y) => (y === 0 ? NaN : (x * ka) / (y * kb)), of && of.dim !== 'total' ? { k: 'share', apart: true } : { k: 'share' });
  } },
  { name: 'СРЕДНЕЕ', alias: ['AVERAGE', 'СРЗНАЧ', 'MEAN'], group: 'rows', sign: 'СРЕДНЕЕ(A)', what: 'Среднее по строкам, где в этом году есть торговля. Для нескольких блоков среднее между ними.', min: 1, max: 9, run: pooled('СРЕДНЕЕ', mean) },
  { name: 'МЕДИАНА', alias: ['MEDIAN'], group: 'rows', sign: 'МЕДИАНА(A)', what: 'Середина ряда: половина строк больше, половина меньше. Строки без торговли в этом году не считаются.', min: 1, max: 9, run: pooled('МЕДИАНА', median) },
  { name: 'МИН', alias: ['MIN'], group: 'rows', sign: 'МИН(A; [B])', what: 'Наименьшая строка из тех, где торговля есть. С двумя блоками выбирает меньшее в каждой клетке.', min: 1, max: 9, run: pooled('МИН', (x) => Math.min(...x)) },
  { name: 'МАКС', alias: ['MAX'], group: 'rows', sign: 'МАКС(A; [B])', what: 'Наибольшая строка. С двумя блоками выбирает большее в каждой клетке.', min: 1, max: 9, run: pooled('МАКС', (x) => Math.max(...x)) },
  { name: 'СТОТКЛ', alias: ['STDEV', 'STD'], group: 'rows', sign: 'СТОТКЛ(A)', what: 'Стандартное отклонение по строкам, где есть торговля: насколько они разбросаны.', min: 1, max: 1, run: agg('СТОТКЛ', known(std), undefined, false) },
  { name: 'СЧЁТ', alias: ['COUNT', 'СЧЕТ'], group: 'rows', sign: 'СЧЁТ(A)', what: 'Сколько строк больше нуля: например, сколько товаров страна реально вывозит.', min: 1, max: 1, run: agg('СЧЁТ', tally((c) => c.filter((x) => x > 0).length), { k: 'count' }) },
  { name: 'РАНГ', alias: ['RANK'], group: 'rows', sign: 'РАНГ(A)', what: 'Место строки по убыванию: у самой большой ранг 1.', min: 1, max: 1, run: (a) => {
    const v = rows(a[0], 'РАНГ');
    const w = width(v);
    // Место это число живых строк, которые больше, плюс один
    const above = v.axis.labels.map((_, t) => {
      const col = present(v.items.map((_, i) => (alive(v, i * w + t) ? v.y[i * w + t] : NaN))).sort((x, y) => y - x);
      return (x: number) => {
        let [lo, hi] = [0, col.length];
        while (lo < hi) col[(lo + hi) >> 1] > x ? (lo = ((lo + hi) >> 1) + 1) : (hi = (lo + hi) >> 1);
        return Number.isNaN(x) ? NaN : lo + 1;
      };
    });
    return { ...v, unit: { k: 'count' }, y: v.y.map((x, k) => (alive(v, k) ? above[k % w](x) : NaN)), rest: v.rest.map(() => NaN), on: Uint8Array.from(v.y, (_, k) => +alive(v, k)) };
  } },
  { name: 'НОРМ', alias: ['ZSCORE', 'ZОЦЕНКА'], group: 'rows', sign: 'НОРМ(A)', what: 'Сколько стандартных отклонений от среднего по строкам. Удобно складывать разные показатели в один индекс.', min: 1, max: 1, run: (a) => {
    const v = rows(a[0], 'НОРМ');
    return living(zip([v, collapse(v, known(mean), v.unit), collapse(v, known(std), v.unit)], (x, m, s) => (s > 0 ? (x - m) / s : NaN), NUM), v);
  } },
  { name: 'МИНМАКС', alias: ['MINMAX'], group: 'rows', sign: 'МИНМАКС(A)', what: 'Переводит строки в шкалу от 0 до 1: наименьшая 0, наибольшая 1.', min: 1, max: 1, run: (a) => {
    const v = rows(a[0], 'МИНМАКС');
    return living(zip([v, collapse(v, known((x) => Math.min(...x)), v.unit), collapse(v, known((x) => Math.max(...x)), v.unit)], (x, l, h) => (h > l ? (x - l) / (h - l) : NaN), NUM), v);
  } },

  { name: 'ЛАГ', alias: ['LAG'], group: 'time', sign: 'ЛАГ(A; [1])', what: 'Значение столько-то периодов назад.', min: 1, max: 2, run: (a) => {
    const v = table(a[0], 'ЛАГ');
    return change(v, whole(a[1], 1, 'ЛАГ'), (_, was) => was, v.unit, (k) => (t) => [t - k]);
  } },
  { name: 'РАЗНОСТЬ', alias: ['DIFF', 'D'], group: 'time', sign: 'РАЗНОСТЬ(A; [1])', what: 'На сколько изменилось за период, в тех же единицах.', min: 1, max: 2, run: (a) => {
    const v = table(a[0], 'РАЗНОСТЬ');
    return change(v, whole(a[1], 1, 'РАЗНОСТЬ'), (x, was) => x - was, v.unit.k === 'percent' ? { k: 'pp' } : v.unit.k === 'share' && !gapOf(v.unit) ? SHARE_GAP : v.unit);
  } },
  { name: 'РОСТ', alias: ['GROWTH', 'ТЕМП'], group: 'time', sign: 'РОСТ(A; [1])', what: 'Прирост в процентах к прошлому году. Для месяцев по умолчанию к тому же месяцу прошлого года.', min: 1, max: 2, run: (a) => {
    const v = table(a[0], 'РОСТ');
    return change(v, whole(a[1], lagOf(v), 'РОСТ'), (x, was) => (was > 0 ? (x / was - 1) * 100 : NaN), { k: 'percent' });
  } },
  { name: 'ИНДЕКС', alias: ['INDEX'], group: 'time', sign: 'ИНДЕКС(A; 2021)', what: 'Ряд, где выбранный период равен 100. Удобно сравнивать страны разного размера.', min: 2, max: 2, run: (a) => {
    const v = table(a[0], 'ИНДЕКС');
    const at = period(a[1], v, 'ИНДЕКС');
    const whole = !partial(v, a[1]);
    return along(v, (r, t) => {
      const b = mean(at.map((k) => r[k]));
      return b > 0 && whole ? (r[t] / b) * 100 : NaN;
    }, { k: 'index' }, (t) => [t, ...at]);
  } },
  { name: 'БАЗА', alias: ['BASE'], group: 'time', sign: 'БАЗА(A; 2021)', what: 'Значение одного периода, протянутое на все остальные.', min: 2, max: 2, run: (a) => {
    const v = table(a[0], 'БАЗА');
    const at = period(a[1], v, 'БАЗА');
    return along(v, (r) => (partial(v, a[1]) ? NaN : mean(at.map((k) => r[k]))), v.unit, () => at);
  } },
  { name: 'СКОЛЬЗ', alias: ['MA', 'ROLLING'], group: 'time', sign: 'СКОЛЬЗ(A; 3)', what: 'Скользящее среднее: сглаживает скачки, усредняя несколько последних периодов.', min: 2, max: 2, run: (a) => {
    const v = table(a[0], 'СКОЛЬЗ');
    const n = whole(a[1], 3, 'СКОЛЬЗ');
    return along(v, (r, t) => (t + 1 >= n ? mean(Array.from(r.subarray(t + 1 - n, t + 1))) : NaN), v.unit, (t) => Array.from({ length: n }, (_, k) => t - k));
  } },
  { name: 'НАКОП', alias: ['CUMSUM'], group: 'time', sign: 'НАКОП(A)', what: 'Нарастающий итог с начала периода.', min: 1, max: 1, run: (a) => {
    const v = table(a[0], 'НАКОП');
    return along(v, (r, t) => sum(Array.from(r.subarray(0, t + 1))), v.unit, (t) => Array.from({ length: t + 1 }, (_, k) => k));
  } },
  { name: 'CAGR', alias: ['СРЕДНГОД'], group: 'time', sign: 'CAGR(A; [2015]; [2024])', what: 'Среднегодовой темп прироста между двумя годами, в процентах.', min: 1, max: 3, run: (a) => {
    const v = table(a[0], 'CAGR');
    const [f, l] = between(v, a[1], a[2], 'CAGR', true);
    const span = (l - f) / (v.axis.kind === 'month' ? 12 : 1);
    const cut = partial(v, a[1], a[2]);
    return overTime(v, (r) => (r[f] > 0 && r[l] >= 0 && !cut ? ((r[l] / r[f]) ** (1 / span) - 1) * 100 : NaN), { k: 'percent' }, [f, l]);
  } },
  { name: 'СРЕДНЕЕ_ЗА', alias: ['MEAN_OVER'], group: 'time', sign: 'СРЕДНЕЕ_ЗА(A; 2019; 2021)', what: 'Среднее за отрезок времени, одно число на строку. Годы, о которых нет данных, пропускаются.', min: 1, max: 3, run: (a) => {
    const v = table(a[0], 'СРЕДНЕЕ_ЗА');
    const [f, l] = between(v, a[1], a[2], 'СРЕДНЕЕ_ЗА');
    return overTime(v, (r) => (partial(v, a[1], a[2]) ? NaN : known(mean)(Array.from(r.subarray(f, l + 1)))), v.unit, [f, l]);
  } },
  { name: 'СУММА_ЗА', alias: ['SUM_OVER'], group: 'time', sign: 'СУММА_ЗА(A; 2019; 2021)', what: 'Сумма за отрезок времени, одно число на строку. Если хотя бы за один год данных нет, суммы тоже нет. Для месяцев год должен быть полным.', min: 1, max: 3, run: (a) => {
    const v = table(a[0], 'СУММА_ЗА');
    const [f, l] = between(v, a[1], a[2], 'СУММА_ЗА');
    return overTime(v, (r) => (partial(v, a[1], a[2]) ? NaN : sum(Array.from(r.subarray(f, l + 1)))), v.unit, [f, l]);
  } },
  { name: 'СТОТКЛ_ЗА', alias: ['STD_OVER'], group: 'time', sign: 'СТОТКЛ_ЗА(A; 2015; 2024)', what: 'Насколько ряд колебался во времени: стандартное отклонение за отрезок.', min: 1, max: 3, run: (a) => {
    const v = table(a[0], 'СТОТКЛ_ЗА');
    const [f, l] = between(v, a[1], a[2], 'СТОТКЛ_ЗА', true);
    return overTime(v, (r) => (partial(v, a[1], a[2]) ? NaN : known(std)(Array.from(r.subarray(f, l + 1)))), v.unit, [f, l]);
  } },
  { name: 'КОРРЕЛ', alias: ['CORREL', 'CORR'], group: 'time', sign: 'КОРРЕЛ(A; B)', what: 'Корреляция двух рядов во времени: от -1 до 1. Показывает связь, а не причину.', min: 2, max: 2, run: (a) => {
    const [x, y] = [table(a[0], 'КОРРЕЛ'), table(a[1], 'КОРРЕЛ')];
    const X = zip([x, y], (p, q) => (Number.isNaN(q) ? NaN : p), NUM);
    const Y = zip([x, y], (p, q) => (Number.isNaN(p) ? NaN : q), NUM);
    const w = width(X);
    return overTime(X, (r, i) => {
      const p = present(r);
      const q = present(i < 0 ? Y.rest : Y.y.subarray(i * w, (i + 1) * w));
      if (p.length < 3) return NaN;
      if (flat(p) || flat(q)) return NaN;
      const [dp, dq] = [centred(p), centred(q)];
      return sum(dp.map((v, n) => v * dq[n])) / Math.sqrt(sum(dp.map((v) => v ** 2)) * sum(dq.map((v) => v ** 2)));
    }, NUM);
  } },
  { name: 'ПОГОДАМ', alias: ['TO_YEARS'], group: 'time', sign: 'ПОГОДАМ(A; "сумма")', what: 'Сворачивает месяцы в годы: "сумма" для торговли, "среднее" для курса. Неполные годы остаются пустыми.', min: 1, max: 2, run: (a) => {
    const v = table(a[0], 'ПОГОДАМ');
    if (v.axis.kind !== 'month') return v;
    const word = a[1] === undefined ? 'сумма' : a[1];
    const kind = typeof word === 'string' ? yearHow(word) : null;
    const how = kind && { sum, mean }[kind];
    if (!how) return fail('ПОГОДАМ: вторым пишут "сумма" или "среднее"');
    const years = [...new Set(v.axis.labels.map((l) => l.slice(0, 4)))];
    const w = width(v);
    const axis = { kind: 'year' as const, labels: years };
    const yearly = (r: Float64Array) => years.map((y) => {
      const x = Array.from(r).filter((_, t) => v.axis.labels[t].startsWith(y));
      return x.length === 12 ? how(x) : NaN;
    });
    const rest = Float64Array.from(yearly(v.rest));
    if (v.dim === 'total') return single(axis, rest, v.unit);
    // Год живой, если торговля была хотя бы в одном его месяце. Год, в котором плюс и минус дали ноль, тоже живой
    const on = Uint8Array.from(v.items.flatMap((_, i) => years.map((y) => +v.axis.labels.some((l, t) => l.startsWith(y) && alive(v, i * w + t)))));
    return { on, ...(v.named ? { named: true } : {}), axis, dim: v.dim, items: v.items, unit: v.unit, rest, y: Float64Array.from(v.items.flatMap((_, i) => yearly(v.y.subarray(i * w, (i + 1) * w)))) };
  } },

  { name: 'HHI', alias: ['ХХИ'], group: 'conc', sign: 'HHI(A)', what: 'Индекс Херфиндаля-Хиршмана от 0 до 10 000: сумма квадратов долей в процентах. Доли считаются среди положительных строк: отрицательные, например отрицательное сальдо, не участвуют.', min: 1, max: 1, run: agg('HHI', shares((s) => herfindahl(s) * 10000), { k: 'hhi' }) },
  { name: 'HHIН', alias: ['HHIN'], group: 'conc', sign: 'HHIН(A; [n])', what: 'HHI без влияния числа строк: 0, когда все равны, 10 000, когда всё у одного. Отрицательные строки не участвуют.', min: 1, max: 2, run: sized('HHIН', (s, n) => (n > 1 ? ((herfindahl(s) - 1 / n) / (1 - 1 / n)) * 10000 : NaN), { k: 'hhi' }) },
  { name: 'CR', alias: ['КК'], group: 'conc', sign: 'CR(A; 3)', what: 'Доля нескольких крупнейших строк, в процентах. Считается среди положительных строк.', min: 2, max: 2, run: (a) => {
    const n = whole(a[1], 3, 'CR', 'число строк');
    return collapse(rows(a[0], 'CR'), shares((s) => sum([...s].sort((x, y) => y - x).slice(0, n)) * 100), { k: 'percent' }, true);
  } },
  { name: 'ТЕЙЛ', alias: ['THEIL'], group: 'conc', sign: 'ТЕЙЛ(A; [n])', what: 'Индекс Тейла: 0, когда доли равны, и до ln(n), когда всё у одной строки. n задаёт число возможных позиций вместе с нулевыми.', min: 1, max: 2, run: sized('ТЕЙЛ', (s, n) => Math.log(n) - entropy(s), NUM) },
  { name: 'ДЖИНИ', alias: ['GINI'], group: 'conc', sign: 'ДЖИНИ(A; [n])', what: 'Коэффициент Джини: 0 при равных долях, ближе к 1 при сильном неравенстве.', min: 1, max: 2, run: sized('ДЖИНИ', gini, NUM) },
  { name: 'ЭНТРОПИЯ', alias: ['ENTROPY', 'ШЕННОН'], group: 'conc', sign: 'ЭНТРОПИЯ(A)', what: 'Энтропия Шеннона: чем больше, тем разнообразнее торговля.', min: 1, max: 1, run: agg('ЭНТРОПИЯ', shares(entropy), NUM) },

  { name: 'ФИШЕР', alias: ['FISHER'], group: 'price', sign: 'ФИШЕР(V; Q; [5])', what: 'Индекс цен Фишера. V это стоимость по товарам в долларах, где известен вес, Q это вес в тоннах. Первый период равен 100. Третье число отсекает товары, чья цена скачет сильнее, чем в столько раз.', min: 2, max: 3, run: priceIndex('ФИШЕР', 'F') },
  { name: 'ЛАСПЕЙРЕС', alias: ['LASPEYRES'], group: 'price', sign: 'ЛАСПЕЙРЕС(V; Q; [5])', what: 'Индекс цен с весами прошлого периода.', min: 2, max: 3, run: priceIndex('ЛАСПЕЙРЕС', 'L') },
  { name: 'ПААШЕ', alias: ['PAASCHE'], group: 'price', sign: 'ПААШЕ(V; Q; [5])', what: 'Индекс цен с весами текущего периода.', min: 2, max: 3, run: priceIndex('ПААШЕ', 'P') },
  { name: 'ФИЗОБЪЁМ', alias: ['VOLUME', 'ФИЗОБЪЕМ'], group: 'price', sign: 'ФИЗОБЪЁМ(V; Q; [5])', what: 'Индекс физического объёма: рост стоимости V, очищенный от цен по Фишеру.', min: 2, max: 3, run: (a) => {
    const v = rows(a[0], 'ФИЗОБЪЁМ');
    const level = zip([collapse(v, tally(sum), v.unit, true), priceIndex('ФИЗОБЪЁМ', 'F')(a)], (x, p) => x / p, { k: 'index' });
    return along(level, (r, t) => (r[t] / r[0]) * 100);
  } },
  { name: 'СОПОСТ', alias: ['COVERAGE'], group: 'price', sign: 'СОПОСТ(V; Q; [5])', what: 'Какая часть стоимости попала в индекс цен: товары с известным весом в обоих периодах.', min: 2, max: 3, run: (a) => {
    const [v, q] = valueAndWeight(a, 'СОПОСТ');
    const links = priceLinks(v, q, 'F', cutoff(a[2], 'СОПОСТ'));
    return single(priced(v, q).axis, Float64Array.from(links, (l) => l.covered), { k: 'share' });
  } },

  { name: 'LN', alias: [], group: 'math', sign: 'LN(A)', what: 'Натуральный логарифм. Деньги берутся в тысячах, вес в тоннах. От нуля и отрицательных чисел не считается.', min: 1, max: 1, run: math('LN', (x) => (x > 0 ? Math.log(x) : NaN), NUM) },
  { name: 'LOG10', alias: ['LG'], group: 'math', sign: 'LOG10(A)', what: 'Десятичный логарифм. Деньги берутся в тысячах, вес в тоннах.', min: 1, max: 1, run: math('LOG10', (x) => (x > 0 ? Math.log10(x) : NaN), NUM) },
  { name: 'EXP', alias: [], group: 'math', sign: 'EXP(A)', what: 'Число e в степени A, обратное к LN.', min: 1, max: 1, run: math('EXP', Math.exp, NUM) },
  { name: 'КОРЕНЬ', alias: ['SQRT'], group: 'math', sign: 'КОРЕНЬ(A)', what: 'Квадратный корень.', min: 1, max: 1, run: (a) => {
    const v = table(a[0], 'КОРЕНЬ');
    return map(v, Math.sqrt, bare(v.unit) ? NUM : MIXED);
  } },
  { name: 'МОДУЛЬ', alias: ['ABS'], group: 'math', sign: 'МОДУЛЬ(A)', what: 'Число без знака минус.', min: 1, max: 1, run: math('МОДУЛЬ', Math.abs, 'same') },
  { name: 'ЕСЛИ', alias: ['IF'], group: 'math', sign: 'ЕСЛИ(A > 100; A; 0)', what: 'Если условие верно, берёт второе значение, иначе третье.', min: 3, max: 3, run: (a) => {
    const [c, ...both] = a.map((v) => table(v, 'ЕСЛИ'));
    const [x, y] = leveled(both);
    // Годы задаёт условие. Если оно от года не зависит, годятся все годы обеих ветвей
    const axis = c.axis.kind === 'none' ? joinAxis(x.axis, y.axis, true) : (joinAxis(joinAxis(c.axis, x.axis), y.axis), c.axis);
    return branch([c, x, y], axis, ([p]) => (Number.isNaN(p) ? -1 : p ? 1 : 2), combine('+', x.unit, y.unit));
  } },
  { name: 'ЕСЛИПУСТО', alias: ['IFNA', 'IFERROR'], group: 'math', sign: 'ЕСЛИПУСТО(A; 0)', what: 'Подставляет второе значение там, где данных нет.', min: 2, max: 2, run: (a) => {
    const [x, y] = leveled(a.map((v) => table(v, 'ЕСЛИПУСТО')));
    return branch([x, y], joinAxis(x.axis, y.axis, true), ([p]) => (Number.isNaN(p) ? 1 : 0), combine('+', x.unit, y.unit));
  } },
  { name: 'ОКРУГЛ', alias: ['ROUND'], group: 'math', sign: 'ОКРУГЛ(A; 1)', what: 'Округляет до стольких знаков после запятой.', min: 1, max: 2, run: (a) => {
    const k = one(a[1], 0, 'ОКРУГЛ');
    if (!Number.isInteger(k)) fail('ОКРУГЛ: число знаков должно быть целым');
    const d = 10 ** k;
    // Половина округляется от нуля, как в Excel: −0,5 это −1
    return map(table(a[0], 'ОКРУГЛ'), (x) => (Math.sign(x) * Math.round(Number((Math.abs(x) * d).toPrecision(15)))) / d);
  } },
];

const INDEX = new Map(FUNCTIONS.flatMap((f) => [f.name, ...f.alias].map((n) => [n, f] as const)));

/** Ё и Е, строчные и прописные, кириллица и латиница в HHI не различаются. */
const LATIN: Record<string, string> = { Н: 'H', С: 'C', Р: 'P', А: 'A' };
export function findFunction(name: string): Fn | undefined {
  const up = name.toUpperCase();
  return INDEX.get(up) ?? INDEX.get(up.replace(/Е/g, 'Ё')) ?? INDEX.get(up.replace(/Ё/g, 'Е')) ?? INDEX.get([...up].map((c) => LATIN[c] ?? c).join(''));
}

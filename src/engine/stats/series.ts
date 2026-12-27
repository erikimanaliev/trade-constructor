import { chiTail } from './dist';
import { checkSeries, dot, jointZero, ols, ones, SeriesError, tooShort } from './matrix';

/** Сдвиги, сезонные переменные, автокорреляция. Повторяют statsmodels 0.15, сверка: tests/series.misc.test.ts. */

/** Ряд k периодов назад на наблюдениях с номера from (с нуля, from не меньше k). */
export const lag = (y: Float64Array, k: number, from = k): Float64Array => y.slice(from - k, y.length - k);

/** Приросты; order раз подряд. season = 12 сравнивает месяц с тем же месяцем год назад. */
export function difference(y: Float64Array, order = 1, season = 1): Float64Array {
  let out = y;
  for (let i = 0; i < order; i++) out = Float64Array.from({ length: Math.max(0, out.length - season) }, (_, t) => out[t + season] - out[t]);
  return out;
}

export interface SeasonOptions {
  period?: number;
  /** Вычесть 1/period: тогда константа остаётся средним уровнем, а не уровнем опущенного месяца */
  centered?: boolean;
  /** Номер первого наблюдения внутри года, с нуля */
  first?: number;
}

/** Переменные для всех месяцев, кроме последнего в году. */
export function seasonalDummies(n: number, { period = 12, centered = false, first = 0 }: SeasonOptions = {}): Float64Array[] {
  const shift = centered ? 1 / period : 0;
  return Array.from({ length: period - 1 }, (_, m) => Float64Array.from({ length: n }, (_, t) => ((t + first) % period === m ? 1 : 0) - shift));
}

/** Самый длинный отрезок, на котором известны все ряды: [начало, конец) и сколько пропусков осталось за его пределами. */
export function solid(ys: ArrayLike<number>[]): { from: number; to: number; holes: number } {
  const n = ys[0].length;
  let from = 0;
  let to = 0;
  let known = 0;
  for (let a = 0, t = 0; t <= n; t++) {
    if (t < n && ys.every((y) => Number.isFinite(y[t]))) {
      known++;
      continue;
    }
    if (t - a > to - from) [from, to] = [a, t];
    a = t + 1;
  }
  return { from, to, holes: n - known };
}

/** Автоковариации 0..lags. adjusted делит на число пар n - k, иначе на n. */
function autocov(y: Float64Array, lags: number, adjusted: boolean): Float64Array {
  const n = y.length;
  if (lags >= n) throw tooShort(n, lags + 1);
  const mean = y.reduce((s, v) => s + v, 0) / n;
  const e = y.map((v) => v - mean);
  return Float64Array.from({ length: lags + 1 }, (_, k) => dot(e, e, k) / (adjusted ? n - k : n));
}

/** Автокорреляция и её стандартная ошибка по Бартлетту: полоса ±1,96·se, если дальше связи нет. */
export function acf(series: ArrayLike<number>, lags: number, adjusted = false): { r: Float64Array; se: Float64Array } {
  const y = checkSeries(series, 3);
  const c = autocov(y, lags, adjusted);
  const r = c.map((v) => v / c[0]);
  let s = 0;
  const se = r.map((_, k) => {
    if (k > 1) s += r[k - 1] ** 2;
    return k ? Math.sqrt((1 + 2 * s) / y.length) : 0;
  });
  return { r, se };
}

/** Частная автокорреляция по Дурбину-Левинсону: связь с месяцем k назад при тех же промежуточных месяцах. */
export function pacf(series: ArrayLike<number>, lags: number, adjusted = false): Float64Array {
  const c = autocov(checkSeries(series, 3), lags, adjusted);
  const out = new Float64Array(lags + 1);
  out[0] = 1;
  let phi: number[] = [];
  let v = c[0];
  for (let k = 1; k <= lags; k++) {
    const a = (c[k] - phi.reduce((s, b, i) => s + b * c[k - 1 - i], 0)) / v;
    phi = [...phi.map((b, i) => b - a * phi[k - 2 - i]), a];
    v *= 1 - a * a;
    out[k] = a;
  }
  return out;
}

export interface Portmanteau {
  lag: number;
  stat: number;
  /** NaN, если лагов не больше, чем параметров модели */
  p: number;
}

/** Льюнг-Бокс для лагов 1..lags. used - сколько лагов уже оценено в модели, на столько меньше степеней свободы. */
export function ljungBox(series: ArrayLike<number>, lags: number, used = 0): Portmanteau[] {
  const { r } = acf(series, lags);
  const n = series.length;
  let s = 0;
  return Array.from({ length: lags }, (_, i) => {
    const k = i + 1;
    s += r[k] ** 2 / (n - k);
    const stat = n * (n + 2) * s;
    return { lag: k, stat, p: k > used ? chiTail(stat, k - used) : NaN };
  });
}

export interface LagTest {
  lm: number;
  p: number;
  f: number;
  pF: number;
}

/** Бройш-Годфри: связаны ли остатки регрессии на столбцы x со своими лагами. Работает и тогда, когда среди x есть лаги y. */
export function breuschGodfrey(e: Float64Array, x: ArrayLike<number>[], lags: number, time?: ArrayLike<number>): LagTest {
  const n = e.length;
  // С time прошлое ищется по календарю: месяц, которого в выборке нет, даёт ноль, как и месяцы до её начала
  const at = new Map(Array.from({ length: n }, (_, t) => [time ? time[t] : t, e[t]]));
  const past = Array.from({ length: lags }, (_, i) => Float64Array.from({ length: n }, (_, t) => at.get((time ? time[t] : t) - i - 1) ?? 0));
  const r = ols(e, [...past, ...x]);
  const w = jointZero(r, past.map((_, i) => i));
  const lm = n * r.r2;
  return { lm, p: chiTail(lm, lags), f: w.f, pF: w.p };
}

/** ARCH-LM Энгла: идут ли месяцы с большим разбросом подряд. */
export function archTest(e: Float64Array, lags: number): LagTest {
  const s = e.map((v) => v * v);
  const r = ols(s.slice(lags), [...Array.from({ length: lags }, (_, i) => lag(s, i + 1, lags)), ones(s.length - lags)]);
  const w = jointZero(r, Array.from({ length: lags }, (_, i) => i));
  const lm = r.n * r.r2;
  return { lm, p: chiTail(lm, lags), f: w.f, pF: w.p };
}

export function durbinWatson(e: Float64Array): number {
  let s = 0;
  for (let t = 1; t < e.length; t++) s += (e[t] - e[t - 1]) ** 2;
  return s / dot(e, e);
}

/** Число лагов: целое, от нуля. */
export function wholeLags(v: number, min = 0): number {
  if (!Number.isInteger(v) || v < min) throw new SeriesError('options', `Число лагов должно быть целым и не меньше ${min}.`);
  return v;
}

/** Внешние столбцы на строках от from. Столбец из нулей (отдельный месяц до начала выборки) ничего не объясняет и расчёту мешает */
export const alive = (cols: ArrayLike<number>[], from: number): Float64Array[] => cols.map((c) => Float64Array.from(c).slice(from)).filter((c) => c.some((v) => v !== 0));

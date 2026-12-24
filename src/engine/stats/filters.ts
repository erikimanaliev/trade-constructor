import { checkSeries, dot, ols, ones, SeriesError, tooShort } from './matrix';
import { lag } from './series';

/** Тренд, цикл и сезонность: Ходрик-Прескотт, Гамильтон, STL. Сверка со statsmodels: tests/series.filters.test.ts. */

/** Тренд Ходрика-Прескотта. Для месячных рядов обычно берут lambda = 129600 (Рэйвн и Улиг) или 14400. */
export function hpTrend(series: ArrayLike<number>, lambda = 129600): Float64Array {
  const y = checkSeries(series, 5);
  const n = y.length;
  // (I + lambda·D'D)·тренд = y, матрица из пяти диагоналей раскладывается как L·diag(d)·L'
  const main = (i: number) => 1 + lambda * [1, 5, 6][Math.min(i, n - 1 - i, 2)];
  const next = (i: number) => -lambda * (i === 0 || i === n - 2 ? 2 : 4);
  const d = new Float64Array(n);
  const e = new Float64Array(n);
  const f = new Float64Array(n);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [e1, d1, f1] = i ? [e[i - 1], d[i - 1], f[i - 1]] : [0, 0, 0];
    const [f2, d2] = i > 1 ? [f[i - 2], d[i - 2]] : [0, 0];
    d[i] = main(i) - e1 * e1 * d1 - f2 * f2 * d2;
    if (i < n - 1) e[i] = (next(i) - e1 * f1 * d1) / d[i];
    if (i < n - 2) f[i] = lambda / d[i];
    x[i] = y[i] - (i ? e1 * x[i - 1] : 0) - (i > 1 ? f2 * x[i - 2] : 0);
  }
  for (let i = n - 1; i >= 0; i--) x[i] = x[i] / d[i] - (i < n - 1 ? e[i] * x[i + 1] : 0) - (i < n - 2 ? f[i] * x[i + 2] : 0);
  return x;
}

/**
 * Цикл Гамильтона (2018): ошибка прогноза на h месяцев вперёд по p последним значениям. Для месячных рядов автор советует h = 24, p = 12.
 * Первые h + p - 1 месяцев NaN.
 */
export function hamiltonCycle(series: ArrayLike<number>, h = 24, p = 12): Float64Array {
  const y = checkSeries(series);
  const from = h + p - 1;
  if (y.length - from <= p + 1) throw tooShort(y.length, from + p + 2);
  const { resid } = ols(y.slice(from), [ones(y.length - from), ...Array.from({ length: p }, (_, i) => lag(y, h + i, from))]);
  return Float64Array.from(y, (_, t) => (t < from ? NaN : resid[t - from]));
}

/**
 * Локальная линейная регрессия (loess) по окну из width соседей в точке x; точки ряда стоят в 1..n.
 * Повторяет подпрограмму est из исходной программы Кливленда. Возвращает NaN, если все веса нулевые.
 */
function loess(y: Float64Array, width: number, x: number, left: number, right: number, robust: Float64Array | null): number {
  const n = y.length;
  const h = Math.max(x - left, right - x) + (width > n ? Math.floor((width - n) / 2) : 0);
  const w = new Float64Array(right - left + 1);
  let sum = 0;
  for (let j = left; j <= right; j++) {
    const r = Math.abs(j - x);
    if (r > 0.999 * h) continue;
    const v = (r <= 0.001 * h ? 1 : (1 - (r / h) ** 3) ** 3) * (robust ? robust[j - 1] : 1);
    w[j - left] = v;
    sum += v;
  }
  if (!(sum > 0)) return NaN;
  let mean = 0;
  for (let j = left; j <= right; j++) mean += (w[j - left] /= sum) * j;
  let spread = 0;
  for (let j = left; j <= right; j++) spread += w[j - left] * (j - mean) ** 2;
  const slope = h > 0 && Math.sqrt(spread) > 0.001 * (n - 1) ? (x - mean) / spread : 0;
  let out = 0;
  for (let j = left; j <= right; j++) out += w[j - left] * (slope * (j - mean) + 1) * y[j - 1];
  return out;
}

/** loess во всех точках ряда. */
function smooth(y: Float64Array, width: number, robust: Float64Array | null): Float64Array {
  const n = y.length;
  let left = 1;
  let right = Math.min(width, n);
  return y.map((v, i) => {
    if (i + 1 > (width + 1) >> 1 && right < n) [left, right] = [left + 1, right + 1];
    const s = loess(y, width, i + 1, left, right, robust);
    return Number.isNaN(s) ? v : s;
  });
}

function movingAverage(y: Float64Array, width: number): Float64Array {
  let sum = 0;
  for (let i = 0; i < width; i++) sum += y[i];
  return Float64Array.from({ length: y.length - width + 1 }, (_, i) => (i ? (sum += y[i + width - 1] - y[i - 1]) : sum) / width);
}

export interface Stl {
  seasonal: Float64Array;
  trend: Float64Array;
  resid: Float64Array;
  /** Веса устойчивого варианта: у выбросов близки к нулю; в обычном все единицы */
  weights: Float64Array;
}

/**
 * STL: ряд = тренд + сезонность + остаток (Кливленд и соавторы, 1990). seasonal: сколько соседних лет сглаживает сезонность,
 * trend: окно тренда в месяцах; оба нечётные. robust гасит влияние выбросов.
 */
export function stl(series: ArrayLike<number>, { period = 12, seasonal = 7, trend, robust = false }: { period?: number; seasonal?: number; trend?: number; robust?: boolean } = {}): Stl {
  const y = checkSeries(series, 2 * period + 1);
  const n = y.length;
  const window = trend ?? Math.ceil((1.5 * period) / (1 - 1.5 / seasonal)) | 1;
  if (seasonal < 3 || !(seasonal % 2) || window <= period || !(window % 2)) throw new SeriesError('options', 'Окна STL должны быть нечётными, а окно тренда длиннее года.');
  let T: Float64Array = new Float64Array(n);
  let S: Float64Array = new Float64Array(n);
  let weights: Float64Array | null = null;
  for (let outer = 0; outer <= (robust ? 15 : 0); outer++) {
    if (outer) {
      const r = y.map((v, i) => Math.abs(v - T[i] - S[i]));
      const sorted = r.slice().sort();
      const wide = 3 * (sorted[n >> 1] + sorted[n - (n >> 1) - 1]);
      weights = r.map((v) => (v <= 0.001 * wide ? 1 : v <= 0.999 * wide ? (1 - (v / wide) ** 2) ** 2 : 0));
    }
    for (let inner = 0; inner < (robust ? 2 : 5); inner++) {
      // Сезонность: каждый месяц года сглаживается отдельно и продолжается на год в обе стороны
      const C = new Float64Array(n + 2 * period);
      for (let m = 0; m < period; m++) {
        const pick = (v: Float64Array) => Float64Array.from({ length: Math.ceil((n - m) / period) }, (_, i) => v[m + i * period]);
        const part = pick(y.map((v, i) => v - T[i]));
        const w = weights && pick(weights);
        const k = part.length;
        const mid = smooth(part, seasonal, w);
        const first = loess(part, seasonal, 0, 1, Math.min(seasonal, k), w);
        const last = loess(part, seasonal, k + 1, Math.max(1, k - seasonal + 1), k, w);
        [Number.isNaN(first) ? mid[0] : first, ...mid, Number.isNaN(last) ? mid[k - 1] : last].forEach((v, i) => (C[m + i * period] = v));
      }
      const low = smooth(movingAverage(movingAverage(movingAverage(C, period), period), 3), (period + 1) | 1, null);
      S = low.map((v, i) => C[period + i] - v);
      T = smooth(y.map((v, i) => v - S[i]), window, weights);
    }
  }
  return { seasonal: S, trend: T, resid: y.map((v, i) => v - S[i] - T[i]), weights: weights ?? ones(n) };
}

/** Сила сезонности и тренда от 0 до 1 (Хайндман и Атанасопулос): какую часть разброса без другой составляющей они объясняют. */
export function strength({ seasonal, trend, resid }: Stl): { seasonal: number; trend: number } {
  const variance = (v: Float64Array) => {
    const mean = dot(v, ones(v.length)) / v.length;
    return v.reduce((s, a) => s + (a - mean) ** 2, 0);
  };
  const share = (part: Float64Array) => Math.max(0, 1 - variance(resid) / variance(part.map((v, i) => v + resid[i])));
  return { seasonal: share(seasonal), trend: share(trend) };
}

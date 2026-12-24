import { chiTail } from './dist';
import {
  checkAll, cholesky, type Crit, fromRows, inverse, leastSquares, logDet, type Matrix, multiply, ols, SeriesError, symEigen, tooShort, transpose, trend as line, zeros, ones,
} from './matrix';
import { lag, wholeLags } from './series';
import { adf, diff, type LagRule, mackinnonCrit, mackinnonP, type Trend, trendColumns } from './unitroot';

/**
 * Долгосрочная связь рядов с единичным корнем: Энгл-Грейнджер, Йохансен, VECM.
 * Повторяет statsmodels 0.15 (coint, coint_johansen, VECM). Сверка: tests/series.coint.test.ts.
 */

/**
 * Константа и тренд в системе (пять случаев Йохансена):
 *   none    ничего;
 *   rconst  константа только внутри долгосрочной связи: у рядов нет тренда;
 *   const   константа в приростах: у рядов есть линейный тренд, в связи его нет;
 *   rtrend  константа в приростах и тренд внутри связи;
 *   trend   тренд в приростах: у рядов квадратичный тренд.
 */
export type Deterministic = 'none' | 'rconst' | 'const' | 'rtrend' | 'trend';

/**
 * Критические значения 10, 5 и 1% МакКиннона, Хауга и Мишелиса (1999). Строка k: осталось k общих трендов (k - r).
 * Случаи none, const и trend выгружены из statsmodels, rconst и rtrend из пакета johansen (два знака).
 */
const TRACE: Record<Deterministic, number[][]> = {
  none: [[2.9762, 4.1296, 6.9406], [10.4741, 12.3212, 16.364], [21.7781, 24.2761, 29.5147], [37.0339, 40.1749, 46.5716], [56.2839, 60.0627, 67.6367], [79.5329, 83.9383, 92.7136], [106.7351, 111.7797, 121.7375], [137.9954, 143.6691, 154.7977]],
  rconst: [[7.56, 9.16, 12.76], [17.98, 20.26, 25.08], [32.27, 35.19, 41.2], [50.53, 54.08, 61.27], [72.77, 76.97, 85.34], [99.02, 103.84, 113.42], [129.23, 134.68, 145.4], [163.5, 169.61, 181.51]],
  const: [[2.7055, 3.8415, 6.6349], [13.4294, 15.4943, 19.9349], [27.0669, 29.7961, 35.4628], [44.4929, 47.8545, 54.6815], [65.8202, 69.8189, 77.8202], [91.109, 95.7542, 104.9637], [120.3673, 125.6185, 135.9825], [153.6341, 159.529, 171.0905]],
  rtrend: [[10.67, 12.52, 16.55], [23.34, 25.87, 31.16], [39.75, 42.91, 49.36], [60.09, 63.88, 71.47], [84.38, 88.8, 97.6], [112.65, 117.71, 127.71], [144.87, 150.56, 161.72], [181.16, 187.47, 199.81]],
  trend: [[2.7055, 3.8415, 6.6349], [16.1619, 18.3985, 23.1485], [32.0645, 35.0116, 41.0815], [51.6492, 55.2459, 62.5202], [75.1027, 79.3422, 87.7748], [102.4674, 107.3429, 116.9829], [133.7852, 139.278, 150.0778], [169.0618, 175.1584, 187.1891]],
};
const MAXEIG: Record<Deterministic, number[][]> = {
  none: [[2.9762, 4.1296, 6.9406], [9.4748, 11.2246, 15.0923], [15.7175, 17.7961, 22.2519], [21.837, 24.1592, 29.0609], [27.916, 30.4428, 35.7359], [33.9271, 36.6301, 42.2333], [39.9085, 42.7679, 48.6606], [45.893, 48.8795, 55.0335]],
  rconst: [[7.56, 9.16, 12.76], [13.91, 15.89, 20.16], [20.05, 22.3, 27.07], [26.12, 28.59, 33.73], [32.17, 34.81, 40.29], [38.16, 40.96, 46.75], [44.13, 47.07, 53.12], [50.11, 53.19, 59.51]],
  const: [[2.7055, 3.8415, 6.6349], [12.2971, 14.2639, 18.52], [18.8928, 21.1314, 25.865], [25.1236, 27.5858, 32.7172], [31.2379, 33.8777, 39.3693], [37.2786, 40.0763, 45.8662], [43.2947, 46.2299, 52.3069], [49.2855, 52.3622, 58.6634]],
  rtrend: [[10.67, 12.52, 16.55], [17.23, 19.39, 23.97], [23.44, 25.82, 30.83], [29.54, 32.12, 37.49], [35.58, 38.33, 44.02], [41.6, 44.5, 50.47], [47.56, 50.59, 56.85], [53.55, 56.71, 63.17]],
  trend: [[2.7055, 3.8415, 6.6349], [15.0006, 17.1481, 21.7465], [21.8731, 24.2522, 29.2631], [28.2398, 30.8151, 36.193], [34.4202, 37.1646, 42.8612], [40.5244, 43.4183, 49.4095], [46.5583, 49.5875, 55.8171], [52.5858, 55.7302, 62.1741]],
};

/** Доорник (1998): среднее и дисперсия гамма-распределения, близкого к предельному. Множители при k², k, 1, [k=1], [k=2], √k. */
const GAMMA: Record<'trace' | 'max', Record<Deterministic, [number[], number[]]>> = {
  trace: {
    none: [[2, -1, 0.07, 0.07, 0, 0], [3, -0.33, -0.55, 0, 0, 0]],
    rconst: [[2, 2.01, 0, 0.06, 0.05, 0], [3, 3.6, 0.75, -0.4, -0.3, 0]],
    const: [[2, 1.05, -1.55, -0.5, -0.23, 0], [3, 1.8, 0, -2.8, -1.1, 0]],
    rtrend: [[2, 4.05, 0.5, -0.23, -0.07, 0], [3, 5.7, 3.2, -1.3, -0.5, 0]],
    trend: [[2, 2.85, -5.1, -0.1, -0.06, 1.35], [3, 4, 0.8, -5.8, -2.66, 0]],
  },
  max: {
    none: [[0, 6.0019, -2.7558, 0.67185, 0.1149, -2.7764], [0, 1.8806, -15.499, 1.1136, 0.070508, 14.714]],
    rconst: [[0, 5.9498, 0.43402, 0.04836, 0.018198, -2.3669], [0, 2.2231, -7.9064, 0.58592, -0.034324, 12.058]],
    const: [[0, 5.8271, -1.6487, -1.6118, -0.25949, -1.5666], [0, 2.0785, -9.7846, -3.368, -0.24528, 13.074]],
    rtrend: [[0, 5.8658, 2.5595, -0.34443, -0.077991, -1.7552], [0, 1.9955, -5.5428, 1.2425, 0.41949, 12.841]],
    trend: [[0, 5.6364, -0.90531, -3.5166, -0.47966, -0.21447], [0, 2.0899, -5.3303, -7.1523, -0.2526, 12.393]],
  },
};

/** Больше рядов таблицы не знают */
const MAX = TRACE.none.length;
const LEVELS = [0.1, 0.05, 0.01];

/**
 * p-value теста Йохансена: гамма-приближение Доорника, подправленное так, чтобы на табличных критических значениях
 * получалось ровно 10, 5 и 1%. k - сколько общих трендов остаётся при нулевой гипотезе.
 */
export function johansenP(stat: number, k: number, det: Deterministic, kind: 'trace' | 'max'): number {
  if (!(stat > 0)) return 1;
  const [mean, variance] = GAMMA[kind][det].map((c) => c[0] * k * k + c[1] * k + c[2] + (k === 1 ? c[3] : 0) + (k === 2 ? c[4] : 0) + c[5] * Math.sqrt(k));
  const tail = (x: number) => chiTail((2 * x * mean) / variance, (2 * mean * mean) / variance);
  const at = [0, ...(kind === 'trace' ? TRACE : MAXEIG)[det][k - 1]];
  const fix = at.map((x, i) => (i ? Math.log(LEVELS[i - 1] / tail(x)) : 0));
  let i = 1;
  while (i < 3 && stat > at[i]) i++;
  const share = Math.min(1, (stat - at[i - 1]) / (at[i] - at[i - 1]));
  return Math.min(1, tail(stat) * Math.exp(fix[i - 1] + share * (fix[i] - fix[i - 1])));
}

export interface EngleGranger extends Omit<ReturnType<typeof adf>, 'crit'> {
  /** 1, 5 и 10%; без константы таблицы нет */
  crit: Crit[];
  /** Долгосрочное уравнение: коэффициенты при xs, затем константа и тренд. Обычные t здесь не работают */
  beta: Float64Array;
  resid: Float64Array;
  r2: number;
}

/** Энгл-Грейнджер: стационарны ли остатки регрессии уровней. Нулевая гипотеза: долгосрочной связи нет. */
export function engleGranger(y: ArrayLike<number>, xs: ArrayLike<number>[], { trend = 'c', lags = 'aic', maxLags }: { trend?: Trend; lags?: LagRule; maxLags?: number } = {}): EngleGranger {
  const [v, ...x] = checkAll([y, ...xs], 10);
  const fit = ols(v, [...x, ...trendColumns(trend, v.length)]);
  if (fit.r2 > 1 - 1e-6) throw new SeriesError('collinear', 'Ряды повторяют друг друга почти точно: связь между ними тождество, проверять нечего.');
  const r = adf(fit.resid, { trend: 'n', lags, maxLags });
  const k = 1 + x.length;
  // Минус одно наблюдение: так критические значения считают egranger в Stata и statsmodels
  return { ...r, p: mackinnonP(r.stat, trend, k), crit: mackinnonCrit(trend, k, v.length - 1), beta: fit.beta, resid: fit.resid, r2: fit.r2 };
}

export interface CointOptions {
  det?: Deterministic;
  /** Сколько прошлых приростов в системе: на один меньше, чем лагов в VAR уровней */
  lags?: number;
  /** Сезонные и другие внешние переменные, длиной как сами ряды */
  exog?: ArrayLike<number>[];
}

/** Система без краткосрочной части: из приростов и уровней вычтены прошлые приросты, константа и сезонность. */
function reduce(series: ArrayLike<number>[], { det = 'const', lags = 1, exog = [] }: CointOptions) {
  if (series.length < 2) throw new SeriesError('options', 'Для проверки долгосрочной связи нужны хотя бы два ряда.');
  if (series.length > MAX) throw new SeriesError('options', `Таблицы критических значений есть только для ${MAX} рядов и меньше.`);
  wholeLags(lags);
  const ys = checkAll(series, 10);
  const k = ys.length;
  const from = lags + 1;
  const n = ys[0].length - from;
  const dys = ys.map(diff);
  // Прирост с номером t - 1 это изменение от наблюдения t - 1 к t
  const past = Array.from({ length: lags }, (_, i) => dys.map((d) => lag(d, i + 1, lags))).flat();
  const short = [
    ...past,
    ...(det === 'const' || det === 'rtrend' || det === 'trend' ? [ones(n)] : []),
    ...exog.map((c) => Float64Array.from(c).slice(from)),
    ...(det === 'trend' ? [line(n, from + 1)] : []),
  ];
  const level = [...ys.map((y) => lag(y, 1, from)), ...(det === 'rconst' ? [ones(n)] : det === 'rtrend' ? [line(n, from)] : [])];
  const dy = dys.map((d) => d.slice(lags));
  if (n < short.length + 2 * k + 1) throw tooShort(ys[0].length, short.length + 2 * k + 1 + from);
  const both = short.length ? leastSquares(short, [...dy, ...level]).resid : [...dy, ...level];
  const R = fromRows(both);
  const S = multiply(R, transpose(R));
  const block = (a: number, b: number, c: number, d: number): Matrix => ({
    rows: b - a, cols: d - c, d: Float64Array.from({ length: (b - a) * (d - c) }, (_, i) => S.d[(a + Math.floor(i / (d - c))) * S.cols + c + (i % (d - c))] / n),
  });
  const m = k + level.length;
  const [s00, s01, s11] = [block(0, k, 0, k), block(0, k, k, m), block(k, m, k, m)];
  const l0 = inverse(cholesky(s00));
  const l1 = inverse(cholesky(s11));
  const c = multiply(multiply(l0, s01), transpose(l1));
  const { values, vectors } = symEigen(multiply(transpose(c), c));
  // Столбцы vectors это веса связей, нормированные так, что b'·s11·b = 1
  return { k, n, lags, det, short, level, dy, s00, s11, past: past.length, eig: values.slice(0, k), vectors: multiply(transpose(l1), vectors), R1: both.slice(k) };
}

export interface RankTest {
  /** Нулевая гипотеза: связей не больше r */
  r: number;
  stat: number;
  p: number;
  /** 1, 5 и 10% */
  crit: Crit[];
}

export interface Johansen {
  n: number;
  lags: number;
  det: Deterministic;
  eig: Float64Array;
  trace: RankTest[];
  /** Против r + 1 связи */
  max: RankTest[];
  /** Сколько связей на уровне 5%: первая гипотеза, которую не удалось отвергнуть */
  rank: { trace: number; max: number };
}

/** Тест Йохансена: сколько независимых долгосрочных связей между рядами. */
export function johansen(series: ArrayLike<number>[], options: CointOptions = {}): Johansen {
  const { k, n, eig, lags, det } = reduce(series, options);
  const each = -1 * n;
  const row = (kind: 'trace' | 'max', r: number): RankTest => {
    const stat = each * Array.from(eig.subarray(r, kind === 'trace' ? k : r + 1), (v) => Math.log1p(-v)).reduce((s, v) => s + v, 0);
    const table = (kind === 'trace' ? TRACE : MAXEIG)[det][k - r - 1];
    return { r, stat, p: johansenP(stat, k - r, det, kind), crit: LEVELS.map((level, i) => ({ level, value: table[i] })).reverse() };
  };
  const tests = (kind: 'trace' | 'max') => Array.from({ length: k }, (_, r) => row(kind, r));
  const count = (list: RankTest[]) => {
    const first = list.findIndex((t) => t.stat <= t.crit[1].value);
    return first < 0 ? k : first;
  };
  const trace = tests('trace');
  const max = tests('max');
  return { n, lags, det, eig, trace, max, rank: { trace: count(trace), max: count(max) } };
}

export interface Vecm {
  n: number;
  k: number;
  rank: number;
  lags: number;
  det: Deterministic;
  /** Ряды × связи: какую часть отклонения ряд закрывает за один период */
  alpha: Matrix;
  alphaSe: Matrix;
  /** Ряды (и константа или тренд внутри связи) × связи; верхний квадрат единичный */
  beta: Matrix;
  /** Там, где стоит единица или ноль нормировки, ошибка равна нулю */
  betaSe: Matrix;
  /** Ряды × (приросты с лагом 1 всех рядов, с лагом 2, ..., константа, внешние переменные, тренд) */
  gamma: Matrix;
  gammaSe: Matrix;
  /** Ковариация ошибок, делитель n */
  sigma: Matrix;
  ll: number;
  resid: Float64Array[];
}

const cut = (a: Matrix, from: number, to: number): Matrix => fromRows(Array.from({ length: a.rows }, (_, i) => a.d.subarray(i * a.cols + from, i * a.cols + to)));

/** Модель коррекции ошибок при заданном числе связей: метод максимального правдоподобия Йохансена. */
export function vecm(series: ArrayLike<number>[], { rank = 1, ...options }: CointOptions & { rank?: number } = {}): Vecm {
  const s = reduce(series, options);
  const { k, n } = s;
  if (!(Number.isInteger(rank) && rank >= 1 && rank < k)) throw new SeriesError('options', `Число связей для ${k} рядов может быть от 1 до ${k - 1}.`);
  const raw = cut(s.vectors, 0, rank);
  const top: Matrix = { rows: rank, cols: rank, d: raw.d.slice(0, rank * rank) };
  const beta = multiply(raw, inverse(top));
  for (let i = 0; i < rank; i++) for (let j = 0; j < rank; j++) beta.d[i * rank + j] = i === j ? 1 : 0;
  // При известной связи остальное это обычный МНК: приросты на отклонения от связи и краткосрочную часть
  const gap = Array.from({ length: rank }, (_, j) => Float64Array.from({ length: n }, (_, t) => s.level.reduce((v, c, i) => v + c[t] * beta.d[i * rank + j], 0)));
  const fit = leastSquares([...gap, ...s.short], s.dy);
  const all = fromRows(fit.coef);
  const E = fromRows(fit.resid);
  const sigma = multiply(E, transpose(E));
  sigma.d = sigma.d.map((v) => v / n);
  const se = zeros(all.rows, all.cols);
  for (let i = 0; i < k; i++) for (let j = 0; j < all.cols; j++) se.d[i * all.cols + j] = Math.sqrt(sigma.d[i * k + i] * fit.xtxi.d[j * all.cols + j]);
  const alpha = cut(all, 0, rank);
  const free = fromRows(s.R1.slice(rank));
  const inner = inverse(multiply(free, transpose(free)));
  const speed = inverse(multiply(multiply(transpose(alpha), inverse(sigma)), alpha));
  const betaSe = zeros(beta.rows, rank);
  for (let i = rank; i < beta.rows; i++) for (let j = 0; j < rank; j++) betaSe.d[i * rank + j] = Math.sqrt(inner.d[(i - rank) * inner.cols + i - rank] * speed.d[j * rank + j]);
  const ll = (-n / 2) * (k * Math.log(2 * Math.PI) + logDet(s.s00) + s.eig.subarray(0, rank).reduce((v, e) => v + Math.log1p(-e), 0) + k);
  return {
    n, k, rank, lags: s.lags, det: s.det, alpha, alphaSe: cut(se, 0, rank), beta, betaSe, gamma: cut(all, rank, all.cols), gammaSe: cut(se, rank, all.cols), sigma, ll, resid: fit.resid,
  };
}

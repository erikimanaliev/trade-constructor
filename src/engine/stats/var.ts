import { chiTail, fTail } from './dist';
import { checkAll, cholesky, dot, eigenvalues, fromRows, identity, inverse, leastSquares, logDet, type Matrix, multiply, ones, SeriesError, solve, tooShort, transpose, trend as line, zeros } from './matrix';
import { alive, lag, wholeLags } from './series';

/**
 * Векторная авторегрессия: оценка, выбор лага, причинность по Грейнджеру, отклики, разложение дисперсии, проверки остатков.
 * Повторяет statsmodels 0.15 (VAR, IRAnalysis). Сверка: tests/series.var.test.ts.
 */
export interface VarOptions {
  /** Число лагов */
  p: number;
  /** Без константы, с константой, с константой и трендом */
  trend?: 'n' | 'c' | 'ct';
  /** Внешние переменные длиной как сами ряды: сезонность, событие */
  exog?: ArrayLike<number>[];
  /** Сколько первых наблюдений пропустить сверх p: нужно, чтобы модели с разным p считались на одной выборке */
  skip?: number;
}

export interface Var {
  /** Число рядов */
  k: number;
  p: number;
  n: number;
  /** n минус число коэффициентов в одном уравнении */
  df: number;
  /** Столбцы регрессии до лагов: константа, тренд, внешние переменные */
  m: number;
  /** По уравнениям: сначала m внешних столбцов, потом лаг 1 всех рядов, лаг 2 и так далее */
  coef: Float64Array[];
  se: Float64Array[];
  /** Обратная к Z'Z, одна на все уравнения */
  xtxi: Matrix;
  /** Ковариация ошибок с делителем df */
  sigma: Matrix;
  resid: Float64Array[];
  ll: number;
  aic: number;
  bic: number;
  hq: number;
  /** Модули корней сопровождающей матрицы, от большего к меньшему. Все меньше единицы: система возвращается к равновесию */
  roots: number[];
}

export function fitVar(series: ArrayLike<number>[], { p, trend = 'c', exog = [], skip = 0 }: VarOptions): Var {
  wholeLags(p);
  const ys = checkAll(series, 4);
  const k = ys.length;
  const from = p + skip;
  const total = ys[0].length;
  const n = total - from;
  const outer = [...(trend === 'n' ? [] : [ones(n)]), ...(trend === 'ct' ? [line(n, from + 1)] : []), ...alive(exog, from)];
  const z = [...outer, ...Array.from({ length: p }, (_, i) => ys.map((y) => lag(y, i + 1, from))).flat()];
  const df = n - z.length;
  if (df < k) throw tooShort(total, z.length + k + from);
  const y = ys.map((v) => v.slice(from));
  const fit = z.length ? leastSquares(z, y) : { coef: y.map(() => new Float64Array(0)), resid: y, xtxi: zeros(0, 0) };
  const E = fromRows(fit.resid);
  const s = multiply(E, transpose(E));
  const by = (d: number): Matrix => ({ rows: k, cols: k, d: s.d.map((v) => v / d) });
  const sigma = by(df);
  const ld = logDet(by(n));
  const free = k * z.length;
  return {
    k, p, n, df, m: outer.length,
    coef: fit.coef,
    se: fit.coef.map((b, i) => b.map((_, j) => Math.sqrt(sigma.d[i * k + i] * fit.xtxi.d[j * z.length + j]))),
    xtxi: fit.xtxi,
    sigma,
    resid: fit.resid,
    ll: (-n / 2) * (k * Math.log(2 * Math.PI) + ld + k),
    aic: ld + (2 / n) * free,
    bic: ld + (Math.log(n) / n) * free,
    hq: ld + ((2 * Math.log(Math.log(n))) / n) * free,
    roots: p ? eigenvalues(companion(fit.coef, outer.length, k, p)).map((r) => Math.hypot(r.re, r.im)).sort((a, b) => b - a) : [],
  };
}

/** Наибольший по модулю корень авторегрессии с коэффициентами a: меньше единицы, если отклонения затухают */
export const largestRoot = (a: ArrayLike<number>): number =>
  a.length ? Math.max(...eigenvalues(companion([Float64Array.from(a)], 0, 1, a.length)).map((r) => Math.hypot(r.re, r.im))) : 0;

function companion(coef: Float64Array[], m: number, k: number, p: number): Matrix {
  const out = zeros(k * p, k * p);
  coef.forEach((b, i) => out.d.set(b.subarray(m), i * k * p));
  for (let i = k; i < k * p; i++) out.d[i * k * p + i - k] = 1;
  return out;
}

export type Criterion = 'aic' | 'bic' | 'hq';

export interface LagChoice {
  /** Значения критериев для p = 0..max на одной и той же выборке */
  table: Record<Criterion, number[]>;
  /** Лучший лаг, не меньше одного */
  best: Record<Criterion, number>;
  max: number;
}

/** Перебор числа лагов. Все модели считаются на наблюдениях после max лагов, иначе критерии сравнивать нельзя. */
export function selectVar(series: ArrayLike<number>[], max: number, options: Omit<VarOptions, 'p' | 'skip'> = {}): LagChoice {
  const fits = Array.from({ length: wholeLags(max, 1) + 1 }, (_, p) => fitVar(series, { ...options, p, skip: max - p }));
  const table = { aic: fits.map((f) => f.aic), bic: fits.map((f) => f.bic), hq: fits.map((f) => f.hq) };
  const argmin = (v: number[]) => v.reduce((b, x, i) => (i > 1 && x < v[b] ? i : b), 1);
  return { table, best: { aic: argmin(table.aic), bic: argmin(table.bic), hq: argmin(table.hq) }, max };
}

export interface GrangerTest {
  chi2: number;
  f: number;
  df1: number;
  df2: number;
  /** По F-распределению: на коротких рядах точнее */
  p: number;
  pChi2: number;
}

/**
 * Причинность по Грейнджеру: помогают ли прошлые значения рядов causing предсказать ряд caused. Нулевая гипотеза: не помогают.
 * lags меньше p нужно для приёма Тода-Ямамото: лишние лаги оцениваются, но не проверяются.
 */
export function granger(v: Var, caused: number, causing: number[], lags = v.p): GrangerTest {
  const at = Array.from({ length: lags }, (_, h) => causing.map((j) => v.m + h * v.k + j)).flat();
  const q = at.length;
  if (!q) throw new SeriesError('options', 'Проверять нечего: в модели нет лагов.');
  const width = v.coef[0].length;
  const cov = zeros(q, q);
  at.forEach((a, i) => at.forEach((b, j) => (cov.d[i * q + j] = v.xtxi.d[a * width + b] * v.sigma.d[caused * v.k + caused])));
  const b: Matrix = { rows: q, cols: 1, d: Float64Array.from(at, (a) => v.coef[caused][a]) };
  const chi2 = dot(b.d, solve(cov, b).d);
  const df2 = v.k * v.df;
  return { chi2, f: chi2 / q, df1: q, df2, p: fTail(chi2 / q, q, df2), pChi2: chiTail(chi2, q) };
}

export interface ChiTest {
  stat: number;
  df: number;
  p: number;
}

const chi = (stat: number, df: number): ChiTest => ({ stat, df, p: chiTail(stat, df) });

/** Одновременная связь: есть ли корреляция ошибок между рядом one и остальными в тот же месяц (Вальд). */
export function instant(v: Var, one: number): ChiTest {
  const { k, sigma: s } = v;
  const rest = Array.from({ length: k }, (_, i) => i).filter((i) => i !== one);
  const q = rest.length;
  // Дисперсия оценки ковариации нормальных ошибок: (σ_ab·σ_cd + σ_ad·σ_bc)/n
  const cov = zeros(q, q);
  rest.forEach((i, a) => rest.forEach((j, b) => (cov.d[a * q + b] = s.d[one * k + one] * s.d[i * k + j] + s.d[one * k + i] * s.d[one * k + j])));
  const c: Matrix = { rows: q, cols: 1, d: Float64Array.from(rest, (i) => s.d[one * k + i]) };
  return chi(v.n * dot(c.d, solve(cov, c).d), q);
}

const centered = (v: Var) => v.resid.map((e) => {
  const mean = e.reduce((s, x) => s + x, 0) / e.length;
  return e.map((x) => x - mean);
});

/** Многомерный тест Льюнга-Бокса (Хоскинг, 1980) с поправкой на короткий ряд. Нулевая гипотеза: в остатках не осталось связи с прошлым. */
export function whiteness(v: Var, lags: number, adjusted = true): ChiTest {
  if (lags <= v.p) throw new SeriesError('options', `Для проверки остатков нужно больше ${v.p} лагов.`);
  const { k, n } = v;
  const u = centered(v);
  const cov = (h: number) => fromRows(u.map((a) => u.map((b) => dot(a, b, h) / n)));
  const c0 = inverse(cov(0));
  let stat = 0;
  for (let h = 1; h <= lags; h++) {
    const c = cov(h);
    const t = multiply(multiply(multiply(transpose(c), c0), c), c0);
    let trace = 0;
    for (let i = 0; i < k; i++) trace += t.d[i * k + i];
    stat += adjusted ? (trace * n * n) / (n - h) : trace * n;
  }
  return chi(stat, k * k * (lags - v.p));
}

/** Нормальность остатков: многомерный Харке-Бера по Лютеполю. */
export function normality(v: Var): ChiTest {
  const { k, n } = v;
  const u = fromRows(centered(v));
  const cov = multiply(u, transpose(u));
  cov.d = cov.d.map((x) => x / n);
  const w = multiply(inverse(cholesky(cov)), u);
  let stat = 0;
  for (let i = 0; i < k; i++) {
    let b1 = 0;
    let b2 = 0;
    for (const x of w.d.subarray(i * n, (i + 1) * n)) {
      b1 += x ** 3 / n;
      b2 += x ** 4 / n;
    }
    stat += (n * b1 * b1) / 6 + (n * (b2 - 3) ** 2) / 24;
  }
  return chi(stat, 2 * k);
}

function kron(a: Matrix, b: Matrix): Matrix {
  const out = zeros(a.rows * b.rows, a.cols * b.cols);
  for (let i = 0; i < a.rows; i++) for (let j = 0; j < a.cols; j++) {
    const v = a.d[i * a.cols + j];
    if (v) for (let r = 0; r < b.rows; r++) for (let c = 0; c < b.cols; c++) out.d[(i * b.rows + r) * out.cols + j * b.cols + c] = v * b.d[r * b.cols + c];
  }
  return out;
}

const plus = (a: Matrix, b: Matrix): Matrix => ({ ...a, d: a.d.map((v, i) => v + b.d[i]) });

/** Диагональ a·c·a' */
function variances(a: Matrix, c: Matrix): Float64Array {
  const t = multiply(a, c);
  return Float64Array.from({ length: a.rows }, (_, i) => dot(t.d.subarray(i * t.cols, (i + 1) * t.cols) as Float64Array, a.d.subarray(i * a.cols, (i + 1) * a.cols) as Float64Array));
}

/**
 * Производная vec(P) по vech(Σ), где Σ = P·P' (Лютеполь, 2005, A.13), и ковариация оценки vech(Σ), умноженная на n.
 * vech: нижний треугольник по столбцам.
 */
function sigmaPart(sigma: Matrix, P: Matrix): { H: Matrix; cov: Matrix } {
  const k = sigma.rows;
  const pairs: [number, number][] = [];
  for (let j = 0; j < k; j++) for (let i = j; i < k; i++) pairs.push([i, j]);
  const q = pairs.length;
  // dΣ = dP·P' + P·dP', dP нижняя треугольная
  const B = zeros(q, q);
  pairs.forEach(([a, b], r) => pairs.forEach(([i, j], c) => (B.d[r * q + c] = (a === i ? P.d[b * k + j] : 0) + (b === i ? P.d[a * k + j] : 0))));
  const Bi = inverse(B);
  const H = zeros(k * k, q);
  pairs.forEach(([i, j], r) => H.d.set(Bi.d.subarray(r * q, (r + 1) * q), (j * k + i) * q));
  const cov = zeros(q, q);
  const s = (i: number, j: number) => sigma.d[i * k + j];
  pairs.forEach(([a, b], r) => pairs.forEach(([i, j], c) => (cov.d[r * q + c] = s(a, i) * s(b, j) + s(a, j) * s(b, i))));
  return { H, cov };
}

/** Отклики по шагам: y[h] матрица «отклик ряда i на шок ряда j», se её стандартные ошибки. */
export interface Responses {
  y: Matrix[];
  se: Matrix[];
}

export interface IrfOptions {
  /** orth: шок в одно стандартное отклонение, порядок рядов по Холецкому; plain: шок ошибки на единицу, остальные ошибки стоят */
  kind?: 'orth' | 'plain';
  /** Накопленная сумма откликов: для рядов в приростах это отклик уровня */
  cumulative?: boolean;
}

interface System {
  k: number;
  p: number;
  n: number;
  coef: Float64Array[];
  sigma: Matrix;
  /** Блок лагов из xtxi */
  q: Matrix;
}

function system(v: Var, order = Array.from({ length: v.k }, (_, i) => i)): System {
  const { k, p, m } = v;
  const width = m + k * p;
  const at = Array.from({ length: p }, (_, h) => order.map((j) => m + h * k + j)).flat();
  return {
    k, p, n: v.n,
    coef: order.map((i) => Float64Array.from(at, (a) => v.coef[i][a])),
    sigma: fromRows(order.map((i) => order.map((j) => v.sigma.d[i * k + j]))),
    q: fromRows(at.map((a) => at.map((b) => v.xtxi.d[a * width + b]))),
  };
}

function respond(s: System, steps: number, { kind = 'orth', cumulative = false }: IrfOptions): Responses {
  const { k, p } = s;
  const I = identity(k);
  const A = Array.from({ length: p }, (_, h) => fromRows(s.coef.map((b) => b.subarray(h * k, (h + 1) * k))));
  const psi = [I];
  for (let h = 1; h <= steps; h++) psi.push(A.slice(0, h).reduce((sum, a, i) => plus(sum, multiply(psi[h - 1 - i], a)), zeros(k, k)));
  const P = cholesky(s.sigma);
  const orth = kind === 'orth';
  const { H, cov } = sigmaPart(s.sigma, P);
  const covA = kron(s.q, s.sigma);
  const turn = kron(transpose(P), I);
  // Первые k строк степеней транспонированной сопровождающей матрицы
  const At = transpose(companion(s.coef, 0, k, p));
  const power = [fromRows(Array.from({ length: k }, (_, i) => Float64Array.from({ length: k * p }, (_, j) => (i === j ? 1 : 0))))];
  for (let h = 1; h < steps; h++) power.push(multiply(power[h - 1], At));
  const y: Matrix[] = [];
  const se: Matrix[] = [];
  let sumPsi = zeros(k, k);
  let sumG = zeros(k * k, k * k * p);
  for (let h = 0; h <= steps; h++) {
    let G = zeros(k * k, k * k * p);
    for (let m = 0; m < h; m++) G = plus(G, kron(power[h - 1 - m], psi[m]));
    sumPsi = plus(sumPsi, psi[h]);
    sumG = plus(sumG, G);
    const at = cumulative ? sumPsi : psi[h];
    const slope = cumulative ? sumG : G;
    y.push(orth ? multiply(at, P) : at);
    let v = variances(orth ? multiply(turn, slope) : slope, covA);
    if (orth) {
      const own = variances(multiply(kron(I, at), H), cov);
      v = v.map((x, i) => x + own[i] / s.n);
    }
    const e = zeros(k, k);
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) e.d[i * k + j] = Math.sqrt(v[j * k + i]);
    se.push(e);
  }
  return { y, se };
}

/** Импульсные отклики с асимптотическими ошибками (Лютеполь, 2005, раздел 3.7). */
export function irf(v: Var, steps: number, options: IrfOptions = {}): Responses {
  if (!v.p) throw new SeriesError('options', 'В модели нет лагов: откликов во времени у неё нет.');
  return respond(system(v), steps, options);
}

/** Обобщённые отклики Песарана и Шина (1998): шок ряда j берётся вместе с обычной связью ошибок, от порядка рядов ответ не зависит. */
export function generalized(v: Var, steps: number, cumulative = false): Responses {
  const { k } = v;
  const y = Array.from({ length: steps + 1 }, () => zeros(k, k));
  const se = y.map(() => zeros(k, k));
  for (let j = 0; j < k; j++) {
    const order = [j, ...Array.from({ length: k }, (_, i) => i).filter((i) => i !== j)];
    const r = respond(system(v, order), steps, { kind: 'orth', cumulative });
    order.forEach((i, row) => r.y.forEach((m, h) => {
      y[h].d[i * k + j] = m.d[row * k];
      se[h].d[i * k + j] = r.se[h].d[row * k];
    }));
  }
  return { y, se };
}

/** Разложение дисперсии ошибки прогноза на h = 1..steps шагов: доля шоков ряда j в ряде i. */
export function decompose(v: Var, steps: number): Matrix[] {
  const { k } = v;
  const { y } = irf(v, steps - 1);
  const sum = zeros(k, k);
  return y.map((m) => {
    m.d.forEach((x, i) => (sum.d[i] += x * x));
    return fromRows(Array.from({ length: k }, (_, i) => {
      const line = sum.d.subarray(i * k, (i + 1) * k);
      const all = line.reduce((s, x) => s + x, 0);
      return line.map((x) => x / all);
    }));
  });
}

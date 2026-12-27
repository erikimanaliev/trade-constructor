import { chiTail, fTail, tTwoSided } from './dist';

/** Линейная алгебра для небольших матриц и МНК для временных рядов. Сверено со statsmodels в tests/series*.test.ts. */

export type SeriesErrorCode = 'short' | 'constant' | 'missing' | 'collinear' | 'options';

/** Данные или настройки не годятся для расчёта. Текст можно показывать читателю как есть. */
export class SeriesError extends Error {
  constructor(
    readonly code: SeriesErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SeriesError';
  }
}

export const tooShort = (n: number, need: number) =>
  new SeriesError('short', `Мало наблюдений: ${n}. Для этого расчёта нужно не меньше ${need}.`);

/** Проверяет ряд перед расчётом: пропуски, бесконечности, длина и, если просят, что ряд вообще меняется. */
export function checkSeries(y: ArrayLike<number>, need = 1, varies = true): Float64Array {
  const v = Float64Array.from(y);
  if (v.length < need) throw tooShort(v.length, need);
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) throw new SeriesError('missing', `В ряду пропуск на ${i + 1}-м месте. Возьмите отрезок без пропусков.`);
    if (!Number.isFinite(v[i])) throw new SeriesError('missing', `На ${i + 1}-м месте ряда не число. Так бывает, если логарифм взят от нуля.`);
  }
  if (varies && v.every((a) => a === v[0])) throw new SeriesError('constant', 'Ряд не меняется: все значения одинаковы.');
  return v;
}

/** То же для нескольких рядов сразу; длины должны совпадать. */
export function checkAll(ys: ArrayLike<number>[], need = 1, varies = true): Float64Array[] {
  const out = ys.map((y) => checkSeries(y, need, varies));
  const odd = out.find((y) => y.length !== out[0].length);
  if (odd) throw new SeriesError('options', `Ряды разной длины: ${out[0].length} и ${odd.length}.`);
  return out;
}

/** Плотная матрица, элементы записаны построчно. */
export interface Matrix {
  rows: number;
  cols: number;
  d: Float64Array;
}

export const zeros = (rows: number, cols: number): Matrix => ({ rows, cols, d: new Float64Array(rows * cols) });

export function identity(n: number): Matrix {
  const out = zeros(n, n);
  for (let i = 0; i < n; i++) out.d[i * n + i] = 1;
  return out;
}

export function fromRows(rows: ArrayLike<number>[]): Matrix {
  const out = zeros(rows.length, rows[0]?.length ?? 0);
  rows.forEach((r, i) => out.d.set(Array.from(r), i * out.cols));
  return out;
}

export const toRows = (a: Matrix): number[][] =>
  Array.from({ length: a.rows }, (_, i) => Array.from(a.d.subarray(i * a.cols, (i + 1) * a.cols)));

export function transpose(a: Matrix): Matrix {
  const out = zeros(a.cols, a.rows);
  for (let i = 0; i < a.rows; i++) for (let j = 0; j < a.cols; j++) out.d[j * a.rows + i] = a.d[i * a.cols + j];
  return out;
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  if (a.cols !== b.rows) throw new Error(`Размеры матриц не подходят: ${a.rows}×${a.cols} и ${b.rows}×${b.cols}`);
  const out = zeros(a.rows, b.cols);
  for (let i = 0; i < a.rows; i++)
    for (let m = 0; m < a.cols; m++) {
      const v = a.d[i * a.cols + m];
      if (v) for (let j = 0; j < b.cols; j++) out.d[i * b.cols + j] += v * b.d[m * b.cols + j];
    }
  return out;
}

export function dot(a: Float64Array, b: Float64Array, shift = 0): number {
  let s = 0;
  for (let i = shift; i < a.length; i++) s += a[i] * b[i - shift];
  return s;
}

const collinear = () => new SeriesError('collinear', 'Переменные повторяют друг друга, модель нельзя оценить. Уберите одну из них или уменьшите число лагов.');

/** Нижняя треугольная L, для которой a = L·L'. Матрица должна быть положительно определённой. */
export function cholesky(a: Matrix): Matrix {
  const n = a.rows;
  const l = zeros(n, n);
  for (let j = 0; j < n; j++)
    for (let i = j; i < n; i++) {
      let s = a.d[i * n + j];
      for (let m = 0; m < j; m++) s -= l.d[i * n + m] * l.d[j * n + m];
      if (i === j) {
        if (!(s > a.d[j * n + j] * 1e-14)) throw collinear();
        l.d[j * n + j] = Math.sqrt(s);
      } else l.d[i * n + j] = s / l.d[j * n + j];
    }
  return l;
}

/** LU-разложение с выбором ведущего элемента; swaps хранит чётность перестановок. */
function lu(a: Matrix): { d: Float64Array; perm: number[]; sign: number; singular: boolean } {
  const n = a.rows;
  const d = Float64Array.from(a.d);
  const perm = Array.from({ length: n }, (_, i) => i);
  let sign = 1;
  let singular = false;
  let scale = 0;
  for (const v of d) scale = Math.max(scale, Math.abs(v));
  for (let j = 0; j < n; j++) {
    let best = j;
    for (let i = j + 1; i < n; i++) if (Math.abs(d[i * n + j]) > Math.abs(d[best * n + j])) best = i;
    if (best !== j) {
      for (let m = 0; m < n; m++) [d[j * n + m], d[best * n + m]] = [d[best * n + m], d[j * n + m]];
      [perm[j], perm[best]] = [perm[best], perm[j]];
      sign = -sign;
    }
    const pivot = d[j * n + j];
    if (Math.abs(pivot) <= scale * 1e-300) {
      singular = true;
      continue;
    }
    for (let i = j + 1; i < n; i++) {
      const f = (d[i * n + j] /= pivot);
      if (f) for (let m = j + 1; m < n; m++) d[i * n + m] -= f * d[j * n + m];
    }
  }
  return { d, perm, sign, singular };
}

/** Решает a·x = b для квадратной a; b может содержать несколько столбцов. */
export function solve(a: Matrix, b: Matrix): Matrix {
  const n = a.rows;
  const f = lu(a);
  if (f.singular) throw collinear();
  const out = zeros(n, b.cols);
  for (let c = 0; c < b.cols; c++) {
    for (let i = 0; i < n; i++) {
      let s = b.d[f.perm[i] * b.cols + c];
      for (let m = 0; m < i; m++) s -= f.d[i * n + m] * out.d[m * b.cols + c];
      out.d[i * b.cols + c] = s;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = out.d[i * b.cols + c];
      for (let m = i + 1; m < n; m++) s -= f.d[i * n + m] * out.d[m * b.cols + c];
      out.d[i * b.cols + c] = s / f.d[i * n + i];
    }
  }
  return out;
}

export const inverse = (a: Matrix): Matrix => solve(a, identity(a.rows));

export function determinant(a: Matrix): number {
  const f = lu(a);
  let out = f.sign;
  for (let i = 0; i < a.rows; i++) out *= f.d[i * a.rows + i];
  return f.singular ? 0 : out;
}

/** Логарифм определителя ковариационной матрицы. */
export function logDet(a: Matrix): number {
  const l = cholesky(a);
  let s = 0;
  for (let i = 0; i < a.rows; i++) s += 2 * Math.log(l.d[i * a.rows + i]);
  return s;
}

/** Собственные числа и векторы симметричной матрицы (вращения Якоби), от большего числа к меньшему. Векторы в столбцах. */
export function symEigen(a: Matrix): { values: Float64Array; vectors: Matrix } {
  const n = a.rows;
  const d = Float64Array.from(a.d);
  const v = identity(n).d;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    let all = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      all += d[i * n + j] ** 2;
      if (i !== j) off += d[i * n + j] ** 2;
    }
    if (off <= all * 1e-32) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const apq = d[p * n + q];
      if (!apq) continue;
      const theta = (d[q * n + q] - d[p * n + p]) / (2 * apq);
      const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let m = 0; m < n; m++) {
        const x = d[m * n + p];
        const y = d[m * n + q];
        d[m * n + p] = c * x - s * y;
        d[m * n + q] = s * x + c * y;
      }
      for (let m = 0; m < n; m++) {
        const x = d[p * n + m];
        const y = d[q * n + m];
        d[p * n + m] = c * x - s * y;
        d[q * n + m] = s * x + c * y;
        const e = v[m * n + p];
        const f = v[m * n + q];
        v[m * n + p] = c * e - s * f;
        v[m * n + q] = s * e + c * f;
      }
    }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => d[j * n + j] - d[i * n + i]);
  const vectors = zeros(n, n);
  order.forEach((from, to) => {
    for (let m = 0; m < n; m++) vectors.d[m * n + to] = v[m * n + from];
  });
  return { values: Float64Array.from(order, (i) => d[i * n + i]), vectors };
}

/** Приводит матрицу к форме Хессенберга вращениями Хаусхолдера: собственные числа не меняются. */
function hessenberg(a: Matrix): Float64Array[] {
  const n = a.rows;
  const h = Array.from({ length: n }, (_, i) => a.d.slice(i * n, (i + 1) * n));
  for (let j = 0; j < n - 2; j++) {
    let norm = 0;
    for (let i = j + 1; i < n; i++) norm += h[i][j] ** 2;
    norm = Math.sqrt(norm);
    if (!norm) continue;
    const v = new Float64Array(n);
    for (let i = j + 1; i < n; i++) v[i] = h[i][j];
    v[j + 1] += v[j + 1] >= 0 ? norm : -norm;
    const vv = dot(v, v);
    for (let c = 0; c < n; c++) {
      let s = 0;
      for (let i = j + 1; i < n; i++) s += v[i] * h[i][c];
      s *= 2 / vv;
      for (let i = j + 1; i < n; i++) h[i][c] -= s * v[i];
    }
    for (let r = 0; r < n; r++) {
      let s = 0;
      for (let i = j + 1; i < n; i++) s += h[r][i] * v[i];
      s *= 2 / vv;
      for (let i = j + 1; i < n; i++) h[r][i] -= s * v[i];
    }
    for (let i = j + 2; i < n; i++) h[i][j] = 0;
  }
  return h;
}

/** Собственные числа произвольной вещественной матрицы: QR-алгоритм Фрэнсиса с двойным сдвигом (как hqr в EISPACK). */
export function eigenvalues(a: Matrix): { re: number; im: number }[] {
  const h = hessenberg(a);
  const eps = 2 ** -52;
  const out: { re: number; im: number }[] = [];
  let norm = 0;
  for (const row of h) for (const v of row) norm += Math.abs(v);
  let end = a.rows - 1;
  let shift = 0;
  let its = 0;
  while (end >= 0) {
    let low = end;
    while (low > 0) {
      const s = Math.abs(h[low - 1][low - 1]) + Math.abs(h[low][low]) || norm;
      if (Math.abs(h[low][low - 1]) <= eps * s) {
        h[low][low - 1] = 0;
        break;
      }
      low--;
    }
    let x = h[end][end];
    if (low === end) {
      out.push({ re: x + shift, im: 0 });
      end--;
      its = 0;
      continue;
    }
    let y = h[end - 1][end - 1];
    let w = h[end][end - 1] * h[end - 1][end];
    if (low === end - 1) {
      const p = (y - x) / 2;
      const q = p * p + w;
      const z = Math.sqrt(Math.abs(q));
      x += shift;
      if (q >= 0) {
        const big = p + (p >= 0 ? z : -z);
        out.push({ re: x + big, im: 0 }, { re: big ? x - w / big : x, im: 0 });
      } else out.push({ re: x + p, im: z }, { re: x + p, im: -z });
      end -= 2;
      its = 0;
      continue;
    }
    if (++its > 200) throw new Error('Собственные числа не сошлись');
    if (its % 10 === 0) {
      shift += x;
      for (let i = 0; i <= end; i++) h[i][i] -= x;
      const s = Math.abs(h[end][end - 1]) + Math.abs(h[end - 1][end - 2]);
      x = y = 0.75 * s;
      w = -0.4375 * s * s;
    }
    let p = 0;
    let q = 0;
    let r = 0;
    let m = end - 2;
    for (; m >= low; m--) {
      const z = h[m][m];
      const f = x - z;
      const g = y - z;
      p = (f * g - w) / h[m + 1][m] + h[m][m + 1];
      q = h[m + 1][m + 1] - z - f - g;
      r = h[m + 2][m + 1];
      const s = Math.abs(p) + Math.abs(q) + Math.abs(r);
      p /= s;
      q /= s;
      r /= s;
      if (m === low) break;
      if (Math.abs(h[m][m - 1]) * (Math.abs(q) + Math.abs(r)) <= eps * Math.abs(p) * (Math.abs(h[m - 1][m - 1]) + Math.abs(z) + Math.abs(h[m + 1][m + 1]))) break;
    }
    for (let i = m + 2; i <= end; i++) {
      h[i][i - 2] = 0;
      if (i > m + 2) h[i][i - 3] = 0;
    }
    for (let k = m; k < end; k++) {
      const last = k === end - 1;
      let scale = 1;
      if (k !== m) {
        p = h[k][k - 1];
        q = h[k + 1][k - 1];
        r = last ? 0 : h[k + 2][k - 1];
        scale = Math.abs(p) + Math.abs(q) + Math.abs(r);
        if (!scale) continue;
        p /= scale;
        q /= scale;
        r /= scale;
      }
      const s = Math.sqrt(p * p + q * q + r * r) * (p >= 0 ? 1 : -1);
      if (!s) continue;
      if (k !== m) h[k][k - 1] = -s * scale;
      else if (low !== m) h[k][k - 1] = -h[k][k - 1];
      p += s;
      const u = p / s;
      const v = q / s;
      const z = r / s;
      q /= p;
      r /= p;
      for (let j = k; j <= end; j++) {
        let t = h[k][j] + q * h[k + 1][j];
        if (!last) {
          t += r * h[k + 2][j];
          h[k + 2][j] -= t * z;
        }
        h[k + 1][j] -= t * v;
        h[k][j] -= t * u;
      }
      for (let i = low; i <= Math.min(end, k + 3); i++) {
        let t = u * h[i][k] + v * h[i][k + 1];
        if (!last) {
          t += z * h[i][k + 2];
          h[i][k + 2] -= t * r;
        }
        h[i][k + 1] -= t * q;
        h[i][k] -= t;
      }
    }
  }
  return out;
}

/** МНК по Хаусхолдеру сразу для нескольких зависимых рядов. x и y заданы столбцами. */
export function leastSquares(x: ArrayLike<number>[], y: ArrayLike<number>[]): { coef: Float64Array[]; resid: Float64Array[]; xtxi: Matrix } {
  const n = y[0].length;
  const k = x.length;
  if (n < k) throw tooShort(n, k + 1);
  const resid = y.map((c) => Float64Array.from(c));
  const q = x.map((c) => Float64Array.from(c));
  const norm = q.map((c) => Math.sqrt(dot(c, c)));
  const diag = new Float64Array(k);
  const vv = new Float64Array(k);
  const reflect = (v: Float64Array, j: number, c: Float64Array) => {
    let s = 0;
    for (let i = j; i < n; i++) s += v[i] * c[i];
    s /= vv[j];
    for (let i = j; i < n; i++) c[i] -= s * v[i];
  };
  // Столбцы приводим к единичной длине: ряды в миллионах и доли тогда не мешают друг другу.
  q.forEach((c, j) => {
    if (!norm[j]) throw collinear();
    for (let i = 0; i < n; i++) c[i] /= norm[j];
  });
  for (let j = 0; j < k; j++) {
    const v = q[j];
    let s = 0;
    for (let i = j; i < n; i++) s += v[i] * v[i];
    s = Math.sqrt(s);
    if (s < 1e-10) throw collinear();
    if (v[j] > 0) s = -s;
    diag[j] = s;
    v[j] -= s;
    vv[j] = -s * v[j];
    for (let m = j + 1; m < k; m++) reflect(v, j, q[m]);
    for (const c of resid) reflect(v, j, c);
  }
  // q[j][i] при i < j хранит верхний треугольник R
  const inv = zeros(k, k);
  for (let c = 0; c < k; c++)
    for (let i = c; i >= 0; i--) {
      let s = i === c ? 1 : 0;
      for (let m = i + 1; m <= c; m++) s -= q[m][i] * inv.d[m * k + c];
      inv.d[i * k + c] = s / diag[i];
    }
  const coef = resid.map((c) => {
    const b = new Float64Array(k);
    for (let i = 0; i < k; i++) {
      for (let m = i; m < k; m++) b[i] += inv.d[i * k + m] * c[m];
      b[i] /= norm[i];
    }
    return b;
  });
  for (const c of resid) {
    c.fill(0, 0, k);
    for (let j = k - 1; j >= 0; j--) reflect(q[j], j, c);
  }
  const xtxi = zeros(k, k);
  for (let i = 0; i < k; i++)
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let m = i; m < k; m++) s += inv.d[i * k + m] * inv.d[j * k + m];
      xtxi.d[i * k + j] = xtxi.d[j * k + i] = s / (norm[i] * norm[j]);
    }
  return { coef, resid, xtxi };
}

/** Ошибки коэффициентов: обычные или Ньюи-Веста с весами Бартлетта. correct умножает их на n/(n - k), jack делит остаток на 1 − h, как в HC3. */
export type SeriesCov = 'classic' | { hac: number; correct?: boolean; jack?: boolean };

export interface Ols {
  n: number;
  k: number;
  /** n - k */
  df: number;
  beta: Float64Array;
  se: Float64Array;
  t: Float64Array;
  /** По распределению Стьюдента с n - k степенями свободы */
  p: Float64Array;
  /** Ковариация оценок */
  cov: Matrix;
  /** (X'X)⁻¹ */
  xtxi: Matrix;
  fitted: Float64Array;
  resid: Float64Array;
  ssr: number;
  /** ssr / (n - k) */
  s2: number;
  /** Центрированный, если среди переменных есть константа */
  r2: number;
  r2adj: number;
  ll: number;
  aic: number;
  bic: number;
}

function hacMiddle(x: ArrayLike<number>[], e: Float64Array, lags: number): Matrix {
  const k = x.length;
  const n = e.length;
  const g = x.map((c) => Float64Array.from(e, (v, i) => v * c[i]));
  const s = zeros(k, k);
  for (let i = 0; i < k; i++)
    for (let j = 0; j < k; j++) {
      let sum = dot(g[i], g[j]);
      for (let l = 1; l <= Math.min(lags, n - 1); l++) sum += (1 - l / (lags + 1)) * (dot(g[i], g[j], l) + dot(g[j], g[i], l));
      s.d[i * k + j] = sum;
    }
  return s;
}

/** Регрессия одного ряда на столбцы x. Константу, если нужна, передайте отдельным столбцом из единиц. */
export function ols(y: ArrayLike<number>, x: ArrayLike<number>[], cov: SeriesCov = 'classic'): Ols {
  const n = y.length;
  const k = x.length;
  if (n <= k) throw tooShort(n, k + 1);
  const { coef, resid, xtxi } = leastSquares(x, [y]);
  const beta = coef[0];
  const e = resid[0];
  const df = n - k;
  const ssr = dot(e, e);
  const s2 = ssr / df;
  let v: Matrix;
  if (cov === 'classic') v = { rows: k, cols: k, d: xtxi.d.map((c) => c * s2) };
  else {
    const own = (r: number) => x.reduce((s, a, i) => s + a[r] * x.reduce((q, b, j) => q + xtxi.d[i * k + j] * b[r], 0), 0);
    v = multiply(multiply(xtxi, hacMiddle(x, cov.jack ? e.map((u, r) => u / (1 - own(r))) : e, cov.hac)), xtxi);
    if (cov.correct) v.d = v.d.map((c) => (c * n) / df);
  }
  const se = Float64Array.from(beta, (_, i) => Math.sqrt(v.d[i * k + i]));
  const t = beta.map((b, i) => b / se[i]);
  const hasConstant = x.some((c) => c[0] !== 0 && Array.prototype.every.call(c, (a: number) => a === c[0]));
  let mean = 0;
  if (hasConstant) for (let i = 0; i < n; i++) mean += y[i] / n;
  let tss = 0;
  for (let i = 0; i < n; i++) tss += (y[i] - mean) ** 2;
  const r2 = 1 - ssr / tss;
  const ll = (-n / 2) * (Math.log(2 * Math.PI) + Math.log(ssr / n) + 1);
  return {
    n,
    k,
    df,
    beta,
    se,
    t,
    p: t.map((a) => tTwoSided(a, df)),
    cov: v,
    xtxi,
    fitted: e.map((a, i) => y[i] - a),
    resid: e,
    ssr,
    s2,
    r2,
    r2adj: 1 - ((1 - r2) * (n - (hasConstant ? 1 : 0))) / df,
    ll,
    aic: -2 * ll + 2 * k,
    bic: -2 * ll + Math.log(n) * k,
  };
}

/** Совместная проверка: линейные сочетания коэффициентов rows·b равны to (по умолчанию нулю). */
export interface Wald {
  f: number;
  chi2: number;
  df1: number;
  df2: number;
  /** По F-распределению */
  p: number;
  /** По хи-квадрат */
  pChi2: number;
}

export function wald(beta: Float64Array, cov: Matrix, rows: Matrix, df2: number, to?: ArrayLike<number>): Wald {
  const q = rows.rows;
  const gap = multiply(rows, { rows: beta.length, cols: 1, d: beta });
  if (to) gap.d = gap.d.map((v, i) => v - to[i]);
  const mid = solve(multiply(multiply(rows, cov), transpose(rows)), gap);
  const chi2 = dot(gap.d, mid.d);
  return { f: chi2 / q, chi2, df1: q, df2, p: fTail(chi2 / q, q, df2), pChi2: chiTail(chi2, q) };
}

/** Вместе ли равны нулю коэффициенты с номерами which. */
export function jointZero(fit: Ols, which: number[]): Wald {
  const rows = zeros(which.length, fit.k);
  which.forEach((j, i) => (rows.d[i * fit.k + j] = 1));
  return wald(fit.beta, fit.cov, rows, fit.df);
}

/** Долгосрочная дисперсия по Ньюи-Весту с весами Бартлетта; среднее не вычитается. */
export function longRunVariance(u: Float64Array, lags: number): number {
  let s = dot(u, u);
  for (let l = 1; l <= Math.min(lags, u.length - 1); l++) s += 2 * (1 - l / (lags + 1)) * dot(u, u, l);
  return s / u.length;
}

/** Критическое значение для уровня значимости level (0,05 это 5%). */
export interface Crit {
  level: number;
  value: number;
}

/** Столбцы для регрессий: единицы, номер наблюдения и его квадрат. */
export const ones = (n: number): Float64Array => new Float64Array(n).fill(1);
export const trend = (n: number, from = 1, power = 1): Float64Array => Float64Array.from({ length: n }, (_, i) => (i + from) ** power);

/** Корень монотонной функции на отрезке делением пополам. */
export function bisect(f: (x: number) => number, lo: number, hi: number, steps = 60): number {
  const up = f(lo) < 0;
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0 === up) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

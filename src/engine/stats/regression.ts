import type { Cov } from './api';
import { fTail, normalTwoSided, tQuantile, tTwoSided } from './dist';
import { cross2, groups, nested, periods, type Groups } from './hdfe';

/** Общая кухня регрессий: матрица X'WX, отсев лишних столбцов и ковариация оценок. */

export type Vec = Float64Array;
export type Matrix = number[][];

/** X'WZ */
export function cross(X: Vec[], Z: Vec[], w?: Vec): Matrix {
  return X.map((x) =>
    Z.map((z) => {
      let s = 0;
      if (w) for (let r = 0; r < x.length; r++) s += x[r] * z[r] * w[r];
      else for (let r = 0; r < x.length; r++) s += x[r] * z[r];
      return s;
    }),
  );
}

export const times = (A: Matrix, B: Matrix): Matrix => A.map((row) => B[0].map((_, c) => row.reduce((s, v, q) => s + v * B[q][c], 0)));
export const apply = (A: Matrix, v: number[]) => A.map((row) => row.reduce((s, a, q) => s + a * v[q], 0));
/** v'Av */
export const quad = (A: Matrix, v: number[]) => apply(A, v).reduce((s, a, q) => s + a * v[q], 0);
export const pick = (A: Matrix, rows: number[]): Matrix => rows.map((a) => rows.map((b) => A[a][b]));

/**
 * Обратная к X'WX разложением Холецкого. Столбец, который выражается через предыдущие
 * (остаток меньше tol от его исходной суммы квадратов scale), пропускается.
 */
export function invert(A: Matrix, scale: ArrayLike<number> = A.map((r, a) => r[a]), tol = 1e-10): { keep: number[]; inv: Matrix } {
  const L: Matrix = [];
  const keep: number[] = [];
  for (let a = 0; a < A.length; a++) {
    const row: number[] = [];
    let diag = A[a][a];
    keep.forEach((b, m) => {
      let s = A[a][b];
      for (let q = 0; q < m; q++) s -= row[q] * L[m][q];
      row.push(s / L[m][m]);
      diag -= row[m] ** 2;
    });
    if (!(diag > tol * scale[a]) || !(diag > tol * A[a][a])) continue;
    row.push(Math.sqrt(diag));
    L.push(row);
    keep.push(a);
  }
  const m = keep.length;
  const inv = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let c = 0; c < m; c++) {
    const y = new Array<number>(m).fill(0);
    for (let a = c; a < m; a++) {
      let s = a === c ? 1 : 0;
      for (let b = c; b < a; b++) s -= L[a][b] * y[b];
      y[a] = s / L[a][a];
    }
    for (let a = m - 1; a >= c; a--) {
      let s = y[a];
      for (let b = a + 1; b < m; b++) s -= L[b][a] * inv[b][c];
      inv[a][c] = inv[c][a] = s / L[a][a];
    }
  }
  return { keep, inv };
}

/** Параметры, которые съели эффекты: на каждую группировку после первой одна группа лишняя (так считают fixest и reghdfe). */
export const absorbed = (fe: { size: number }[]) => (fe.length ? fe.reduce((s, f) => s + f.size, 0) - (fe.length - 1) : 0);

export interface Scores {
  /** Столбцы за вычетом эффектов (для IV предсказанные инструментами) */
  X: Vec[];
  /** Остаток: e у МНК, y - mu у PPML */
  u: Vec;
  /** (X'WX)^-1 */
  bread: Matrix;
  /** Веса PPML */
  w?: Vec;
  fe: Groups[];
  /** Строки исходной таблицы, на которых идёт расчёт: по ним берутся кластеры и время */
  rows?: Int32Array;
}

export interface Covariance {
  vcov: Matrix;
  df: number;
  clusters?: number[];
}

/** Лаги по умолчанию, правило Ньюи и Веста: 4(T/100)^(2/9) */
export const defaultLags = (periods: number) => Math.floor(4 * (periods / 100) ** (2 / 9));

/** Сумма произведений с весами Бартлетта; строки S идут по порядку времени. */
function bartlett(S: Vec[], lags: number): Matrix {
  const T = S[0]?.length ?? 0;
  const meat = cross(S, S);
  for (let l = 1; l <= Math.min(lags, T - 1); l++) {
    const lag = cross(S.map((s) => s.subarray(l)), S.map((s) => s.subarray(0, T - l)));
    const weight = 1 - l / (lags + 1);
    for (let a = 0; a < S.length; a++) for (let b = 0; b < S.length; b++) meat[a][b] += weight * (lag[a][b] + lag[b][a]);
  }
  return meat;
}

/** Суммы вклада наблюдений по группам */
function collect(S: Vec[], by: Groups): Vec[] {
  return S.map((s) => {
    const out = new Float64Array(by.size);
    for (let r = 0; r < s.length; r++) out[by.id[r]] += s[r];
    return out;
  });
}

/** Разброс суммы вкладов без поправок на малую выборку: середина «сэндвича» и веса обобщённого метода моментов. */
export function spreadOf(score: Vec[], cov: Exclude<Cov, { kind: 'classic' | 'hc3' }>, rows?: Int32Array): Matrix {
  if (cov.kind === 'hc1') return cross(score, score);
  if (cov.kind === 'hac') return bartlett(score, cov.lags ?? defaultLags(score[0]?.length ?? 0));
  if (cov.kind === 'dk') {
    const time = periods(cov.time, rows);
    return bartlett(collect(score, time), cov.lags ?? defaultLags(time.size));
  }
  const by = cov.by.map((g) => groups(g, rows));
  const part = (g: Groups) => {
    const S = collect(score, g);
    return cross(S, S);
  };
  const first = part(by[0]);
  if (by.length === 1) return first;
  const second = part(by[1]);
  const both = part(cross2(by[0], by[1]));
  return first.map((row, a) => row.map((v, b) => v + second[a][b] - both[a][b]));
}

/**
 * Ковариация оценок. Поправки на малую выборку, n наблюдений, k параметров вместе с эффектами:
 *   classic  МНК: s² = SSR/(n-k); PPML: (n-1)/(n-k). Как fixest vcov = "iid".
 *   hc1      n/(n-k). Как fixest vcov = "hetero".
 *   hc3      без множителя, e/(1-h). Как sandwich::vcovHC(type = "HC3") и statsmodels.
 *   cluster  G/(G-1) · (n-1)/(n-k'), в k' не входят эффекты, вложенные в кластер; при двух
 *            группировках V1 + V2 - V12 и меньшее из G. t с G-1 степенями свободы. Как fixest cluster = ~a + b.
 *   hac      n/(n-k), ядро Бартлетта. Как sandwich::NeweyWest(prewhite = FALSE, adjust = TRUE) и statsmodels use_correction.
 *   dk       n/(n-k), ядро Бартлетта по периодам. Как linearmodels cov_type = "kernel".
 * У PPML везде нормальное распределение (df = Infinity).
 */
export function covariance(s: Scores, cov: Cov, normal: boolean): Covariance {
  const n = s.u.length;
  const { X, u, bread } = s;
  const k = X.length + absorbed(s.fe);
  const sandwich = (meat: Matrix, f: number) => times(times(bread, meat), bread).map((row) => row.map((v) => v * f));
  const df = normal ? Infinity : n - k;
  if (!X.length) return { vcov: [], df };
  if (cov.kind === 'classic') {
    let ssr = 0;
    for (let r = 0; r < n; r++) ssr += u[r] * u[r];
    const f = normal ? (n - 1) / (n - k) : ssr / (n - k);
    return { vcov: bread.map((row) => row.map((v) => v * f)), df };
  }
  const score = X.map((x) => x.map((v, r) => v * u[r]));
  if (cov.kind === 'hc3') {
    const h = leverage(s);
    // Наблюдение со своей собственной переменной модель повторяет точно: h = 1, остаток 0, поправка 0/0
    const solo = (r: number) => h[r] > 1 - 1e-9;
    const S = score.map((c) => c.map((v, r) => (solo(r) ? 0 : v / (1 - h[r]))));
    const vcov = sandwich(cross(S, S), 1);
    X.forEach((x, a) => {
      if (x.some((v, r) => v !== 0 && solo(r)) && x.every((v, r) => v === 0 || solo(r))) vcov.forEach((row, b) => (row[a] = vcov[a][b] = NaN));
    });
    return { vcov, df };
  }
  if (cov.kind !== 'cluster') return { vcov: sandwich(spreadOf(score, cov, s.rows), n / (n - k)), df };
  const { by, G, f } = clusterFactor(cov, s.fe, n, k, s.rows);
  const V = sandwich(spreadOf(score, cov, s.rows), f);
  return { vcov: by.length > 1 ? positive(V) : V, df: normal ? Infinity : G - 1, clusters: by.map((g) => g.size) };
}

/** Поправка ошибок по группам на малое число групп и параметров */
export function clusterFactor(cov: Extract<Cov, { kind: 'cluster' }>, fe: Groups[], n: number, k: number, rows?: Int32Array) {
  const by = cov.by.map((g) => groups(g, rows));
  if (by.length < 1 || by.length > 2) throw new Error('Кластеров может быть один или два');
  const G = Math.min(...by.map((g) => g.size));
  if (G < 2) throw new Error('Для ошибок по группам нужны хотя бы две группы, а здесь она одна. Выберите другие стандартные ошибки');
  const inside = fe.filter((f) => by.some((g) => nested(f, g)));
  const free = k - inside.reduce((t, f) => t + f.size, 0) + inside.length;
  return { by, G, f: (G / (G - 1)) * ((n - 1) / (n - free)) };
}

/** Вес наблюдения в собственном предсказании, h = w·x'(X'WX)^-1·x плюс доля в своём эффекте. */
export function leverage(s: Pick<Scores, 'X' | 'bread' | 'w' | 'fe' | 'u'>): Vec {
  const { X, bread, w, fe } = s;
  if (fe.length > 1) throw new Error('HC3 не считается при двух и более наборах фиксированных эффектов: возьмите HC1 или кластеры');
  const n = s.u.length;
  const h = new Float64Array(n);
  X.forEach((x, a) =>
    X.forEach((z, b) => {
      for (let r = 0; r < n; r++) h[r] += x[r] * z[r] * bread[a][b];
    }),
  );
  if (fe.length) {
    const mass = new Float64Array(fe[0].size);
    for (let r = 0; r < n; r++) mass[fe[0].id[r]] += w ? w[r] : 1;
    for (let r = 0; r < n; r++) h[r] += 1 / mass[fe[0].id[r]];
  }
  if (w) for (let r = 0; r < n; r++) h[r] *= w[r];
  return h;
}

/**
 * Матрица от двусторонней кластеризации может получиться не положительной. Тогда, как в fixest и reghdfe,
 * отрицательные собственные числа заменяются нулём (Cameron, Gelbach, Miller, 2011). Смотреть только на дисперсии
 * мало: все они могут быть больше нуля, а ошибки всё равно занижены.
 */
function positive(V: Matrix): Matrix {
  const { values, vectors } = eigen(V);
  if (values.every((v) => v > 0)) return V;
  return V.map((_, a) => V.map((_, b) => values.reduce((s, v, q) => s + Math.max(v, 1e-16) * vectors[a][q] * vectors[b][q], 0)));
}

/** Собственные числа симметричной матрицы вращениями Якоби. */
export function eigen(M: Matrix): { values: number[]; vectors: Matrix } {
  const n = M.length;
  const A = M.map((row) => [...row]);
  const V: Matrix = M.map((_, a) => M.map((_, b) => (a === b ? 1 : 0)));
  const size = Math.max(...A.map((row, a) => Math.abs(row[a])), Number.MIN_VALUE);
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        off = Math.max(off, Math.abs(A[p][q]));
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const t0 = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(t0 || 1) / (Math.abs(t0) + Math.sqrt(t0 * t0 + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let r = 0; r < n; r++) [A[r][p], A[r][q]] = [c * A[r][p] - s * A[r][q], s * A[r][p] + c * A[r][q]];
        for (let r = 0; r < n; r++) [A[p][r], A[q][r]] = [c * A[p][r] - s * A[q][r], s * A[p][r] + c * A[q][r]];
        for (let r = 0; r < n; r++) [V[r][p], V[r][q]] = [c * V[r][p] - s * V[r][q], s * V[r][p] + c * V[r][q]];
      }
    if (off <= 1e-17 * size) break;
  }
  return { values: A.map((row, a) => row[a]), vectors: V };
}

/** Совместная проверка: коэффициенты с номерами at все равны нулю. F(q, df) или хи-квадрат/q при df = Infinity. */
export function jointZero(beta: number[], vcov: Matrix, at: number[], df: number): { stat: number; df1: number; df2: number; p: number } | undefined {
  if (!at.length) return undefined;
  const { keep, inv } = invert(pick(vcov, at), undefined, 1e-14);
  if (!keep.length) return undefined;
  const stat = quad(inv, keep.map((a) => beta[at[a]])) / keep.length;
  return { stat, df1: keep.length, df2: df, p: fTail(stat, keep.length, df) };
}

/** Таблица оценок: статистика, p-value и 95% интервал. */
export function table(names: string[], beta: number[], { vcov, df }: Covariance) {
  const se = beta.map((_, a) => Math.sqrt(vcov[a][a]));
  const stat = beta.map((b, a) => b / se[a]);
  const q = Number.isFinite(df) ? tQuantile(0.975, df) : 1.959963984540054;
  return {
    names,
    beta,
    se,
    stat,
    p: stat.map((z) => (Number.isFinite(df) ? tTwoSided(z, df) : normalTwoSided(z))),
    ci: beta.map((b, a) => [b - q * se[a], b + q * se[a]] as [number, number]),
    vcov,
  };
}

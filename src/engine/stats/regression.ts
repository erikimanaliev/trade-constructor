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

const ranks = new WeakMap<Groups[], number>();

/**
 * Параметры, которые съели эффекты: ранг матрицы их фиктивных переменных. У двух группировок лишних групп столько, на сколько
 * несвязанных частей распадаются данные. У трёх и больше ранг считается прямо, а если групп слишком много для плотной матрицы,
 * по каждой следующей группировке берётся наибольшее число лишних групп в паре с прошлыми, как в reghdfe.
 */
export function absorbed(fe: Groups[]): number {
  if (!fe.length) return 0;
  let k = ranks.get(fe);
  if (k === undefined) ranks.set(fe, (k = rankOf(fe)));
  return k;
}

/** Больше стольких групп (без самой большой группировки) плотную матрицу не строим */
const DENSE = 800;

function rankOf(fe: Groups[]): number {
  if (fe.length === 1) return fe[0].size;
  const list = [...fe].sort((a, b) => b.size - a.size);
  const [main, ...rest] = list;
  if (fe.length === 2) return main.size + rest[0].size - parts(main, rest[0]);
  const m = rest.reduce((s, f) => s + f.size, 0);
  if (m > DENSE) return list.reduce((s, f, q) => s + f.size - Math.max(0, ...list.slice(0, q).map((g) => parts(f, g))), 0);
  // Что остаётся от остальных группировок после вычитания самой большой
  const M: Matrix = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  const mass = new Float64Array(main.size);
  const inside: Map<number, number>[] = Array.from({ length: main.size }, () => new Map());
  const at = rest.map((_, q) => rest.slice(0, q).reduce((s, f) => s + f.size, 0));
  for (let r = 0; r < main.id.length; r++) {
    const g = main.id[r];
    const own = rest.map((f, q) => at[q] + f.id[r]);
    mass[g]++;
    for (const a of own) {
      inside[g].set(a, (inside[g].get(a) ?? 0) + 1);
      for (const b of own) M[a][b]++;
    }
  }
  inside.forEach((row, g) => row.forEach((x, a) => row.forEach((y, b) => (M[a][b] -= (x * y) / mass[g]))));
  const size = rest.flatMap((f) => {
    const n = new Array<number>(f.size).fill(0);
    for (const g of f.id) n[g]++;
    return n;
  });
  return main.size + invert(M, size, 1e-9).keep.length;
}

/** На сколько несвязанных частей распадаются две группировки */
function parts(a: Groups, b: Groups): number {
  const up = Int32Array.from({ length: a.size + b.size }, (_, q) => q);
  const root = (q: number) => {
    while (up[q] !== q) q = up[q] = up[up[q]];
    return q;
  };
  let n = up.length;
  for (let r = 0; r < a.id.length; r++) {
    const [x, y] = [root(a.id[r]), root(a.size + b.id[r])];
    if (x !== y) (up[x] = y), n--;
  }
  return n;
}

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
  /** HC3: как наблюдения с h = 1 входят в каждый коэффициент. Где вклад есть, ошибка не определена */
  solo?: number[][];
  /** Дрисколл-Край: коэффициенты, у которых вклад каждого периода точно ноль. Их ошибка не определена, у остальных всё в порядке */
  still?: number[];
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

/** Коэффициенты, у которых сумма вкладов каждого периода это ноль с точностью до округления */
function silent(score: Vec[], time: Groups): number[] {
  return collect(score, time).flatMap((s, a) => (Math.max(...s.map(Math.abs)) <= 1e-9 * score[a].reduce((q, v) => q + Math.abs(v), 0) ? [a] : []));
}

/** Разброс суммы вкладов без поправок на малую выборку: середина «сэндвича» и веса обобщённого метода моментов. */
export function spreadOf(score: Vec[], cov: Exclude<Cov, { kind: 'classic' | 'hc3' }>, rows?: Int32Array): Matrix {
  if (cov.kind === 'hc1') return cross(score, score);
  if (cov.kind === 'hac') return bartlett(score, cov.lags ?? defaultLags(score[0]?.length ?? 0));
  if (cov.kind === 'dk') {
    const time = periods(cov.time, rows);
    if (time.size < 2) throw new Error('Ошибкам Дрисколла-Края нужны хотя бы два года, а здесь он один. Выберите другие стандартные ошибки');
    const S = collect(score, time);
    // Два года и эффекты стран: вклады стран в каждом году взаимно гасятся, и вместо разброса остаётся шум округления.
    // Если так только у части переменных (у переменных года это всегда), остальные считаются как обычно
    if (score.length && silent(score, time).length === score.length)
      throw new Error('Ошибки Дрисколла-Края здесь не определены: сумма вкладов каждого года в точности равна нулю. Так бывает, когда лет всего два и в модели есть эффекты стран. Возьмите больше лет или другие стандартные ошибки');
    return bartlett(S, cov.lags ?? defaultLags(time.size));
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
 * У PPML везде нормальное распределение (df = Infinity). raw оставляет матрицу двух группировок без исправления positive.
 */
export function covariance(s: Scores, cov: Cov, normal: boolean, raw = false): Covariance {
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
    // Наблюдение со своей собственной переменной модель повторяет точно: h = 1, остаток 0, поправка 0/0.
    // Но h чуть меньше единицы бывает и у одной огромной страны, и её вклад настоящий. Отличает их ранг: без своей
    // строки собственная переменная исчезает
    const alone = new Set([...h.keys()].filter((r) => h[r] > 1 - 1e-6 && (h[r] >= 1 || own(s, r))));
    const solo = (r: number) => alone.has(r);
    const S = score.map((c) => c.map((v, r) => (solo(r) ? 0 : v / (1 - h[r]))));
    return { vcov: sandwich(cross(S, S), 1), df, solo: [...alone].map((r) => apply(bread, X.map((x) => x[r]))) };
  }
  if (cov.kind !== 'cluster') return { vcov: sandwich(spreadOf(score, cov, s.rows), n / (n - k)), df, ...(cov.kind === 'dk' ? { still: silent(score, periods(cov.time, s.rows)) } : {}) };
  const { by, G, f } = clusterFactor(cov, s.fe, n, k, s.rows);
  const V = sandwich(spreadOf(score, cov, s.rows), f);
  return { vcov: by.length > 1 && !raw ? positive(V) : V, df: normal ? Infinity : G - 1, clusters: by.map((g) => g.size) };
}

/** Без строки r одну из переменных (или эффект) оценить уже нельзя */
function own({ X, fe, w }: Scores, r: number): boolean {
  const cut = (v: Vec) => Float64Array.from(v.subarray(0, v.length - 1), (x, q) => (q < r ? x : v[q + 1]));
  const left = X.map(cut);
  const size = left.map((x) => cross([x], [x])[0][0]);
  if (fe.length) {
    const id = fe[0].id.filter((_, q) => q !== r);
    if (!id.includes(fe[0].id[r])) return true;
    const mass = new Float64Array(fe[0].size);
    const weight = w ? cut(w) : undefined;
    id.forEach((g, q) => (mass[g] += weight ? weight[q] : 1));
    for (const x of left) {
      const sum = new Float64Array(fe[0].size);
      x.forEach((v, q) => (sum[id[q]] += v * (weight ? weight[q] : 1)));
      id.forEach((g, q) => (x[q] -= sum[g] / mass[g]));
    }
  }
  return invert(cross(left, left), size).keep.length < X.length;
}

/** Поправка ошибок по группам на малое число групп и параметров */
export function clusterFactor(cov: Extract<Cov, { kind: 'cluster' }>, fe: Groups[], n: number, k: number, rows?: Int32Array) {
  const by = cov.by.map((g) => groups(g, rows));
  if (by.length < 1 || by.length > 2) throw new Error('Кластеров может быть один или два');
  const G = Math.min(...by.map((g) => g.size));
  if (G < 2) throw new Error('Для ошибок по группам нужны хотя бы две группы, а здесь она одна. Выберите другие стандартные ошибки');
  const outside = fe.filter((f) => !by.some((g) => nested(f, g)));
  const free = k - absorbed(fe) + (fe.length ? Math.max(1, absorbed(outside)) : 0);
  return { by, G, free, f: (G / (G - 1)) * ((n - 1) / (n - free)) };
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
export function positive(V: Matrix): Matrix {
  const { values, vectors } = eigen(V);
  if (values.every((v) => v >= 0)) return V;
  return V.map((_, a) => V.map((_, b) => values.reduce((s, v, q) => s + Math.max(v, 0) * vectors[a][q] * vectors[b][q], 0)));
}

/** Собственные числа симметричной матрицы вращениями Якоби. */
export function eigen(M: Matrix): { values: number[]; vectors: Matrix } {
  const n = M.length;
  const A = M.map((row) => [...row]);
  const V: Matrix = M.map((_, a) => M.map((_, b) => (a === b ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let turned = false;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        // Порог свой у каждой пары: у коэффициентов в разных единицах дисперсии отличаются на десятки порядков
        if (Math.abs(A[p][q]) <= 1e-17 * Math.sqrt(Math.abs(A[p][p] * A[q][q])) || Math.abs(A[p][q]) < 1e-300) continue;
        turned = true;
        const t0 = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(t0 || 1) / (Math.abs(t0) + Math.sqrt(t0 * t0 + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let r = 0; r < n; r++) [A[r][p], A[r][q]] = [c * A[r][p] - s * A[r][q], s * A[r][p] + c * A[r][q]];
        for (let r = 0; r < n; r++) [A[p][r], A[q][r]] = [c * A[p][r] - s * A[q][r], s * A[p][r] + c * A[q][r]];
        for (let r = 0; r < n; r++) [V[r][p], V[r][q]] = [c * V[r][p] - s * V[r][q], s * V[r][p] + c * V[r][q]];
      }
    if (!turned) break;
  }
  return { values: A.map((row, a) => row[a]), vectors: V };
}

/**
 * Совместная проверка: коэффициенты с номерами at все равны нулю. F(q, df) или хи-квадрат/q при df = Infinity.
 * Если матрица ошибок вырождена (групп меньше, чем проверяемых коэффициентов), всю гипотезу проверить нельзя: ответа нет.
 */
export function jointZero(beta: number[], vcov: Matrix, at: number[], df: number): { stat: number; df1: number; df2: number; p: number } | undefined {
  if (!at.length) return undefined;
  const { keep, inv } = invert(pick(vcov, at), undefined, 1e-10);
  if (keep.length < at.length) return undefined;
  const stat = quad(inv, keep.map((a) => beta[at[a]])) / keep.length;
  return { stat, df1: keep.length, df2: df, p: fTail(stat, keep.length, df) };
}

/** Таблица оценок: статистика, p-value и 95% интервал. */
export function table(names: string[], beta: number[], { vcov, df, still }: Covariance) {
  const se = beta.map((_, a) => (still?.includes(a) ? NaN : Math.sqrt(vcov[a][a])));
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

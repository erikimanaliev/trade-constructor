import { normalTwoSided, tQuantile, tTwoSided } from './dist';

/**
 * Регрессии для гравитационной модели: МНК и PPML с робастными ошибками (HC1)
 * и фиксированными эффектами, которые убираются центрированием, а не сотнями фиктивных переменных.
 */
export interface Fit {
  names: string[];
  beta: number[];
  se: number[];
  /** t для МНК, z для PPML */
  stat: number[];
  p: number[];
  ci: [number, number][];
  n: number;
  /** Число оценённых параметров вместе с фиксированными эффектами */
  k: number;
  r2: number;
  /** Предсказание в единицах зависимой переменной */
  fitted: Float64Array;
  /** Переменные, которые нельзя отделить от остальных */
  dropped: string[];
  converged: boolean;
  iterations: number;
}

export interface FitOptions {
  names?: string[];
  /** Номера групп для фиксированных эффектов, например экспортёр и импортёр */
  fe?: ArrayLike<number>[];
}

type Column = Float64Array;

function groups(raw: ArrayLike<number>): { id: Int32Array; size: number } {
  const map = new Map<number, number>();
  const id = new Int32Array(raw.length);
  for (let r = 0; r < raw.length; r++) {
    let g = map.get(raw[r]);
    if (g === undefined) map.set(raw[r], (g = map.size));
    id[r] = g;
  }
  return { id, size: map.size };
}

/** Вычитает взвешенные средние по каждой группе по очереди, пока столбец не перестанет меняться. */
function demean(col: Column, fe: { id: Int32Array; size: number }[], w?: Column): Column {
  const out = Float64Array.from(col);
  if (!fe.length) return out;
  let scale = 0;
  for (let r = 0; r < out.length; r++) scale = Math.max(scale, Math.abs(out[r]));
  const sums = fe.map((f) => new Float64Array(f.size));
  const mass = fe.map((f) => {
    const m = new Float64Array(f.size);
    for (let r = 0; r < out.length; r++) m[f.id[r]] += w ? w[r] : 1;
    return m;
  });
  for (let it = 0; it < 5000; it++) {
    let shift = 0;
    fe.forEach((f, g) => {
      const s = sums[g].fill(0);
      for (let r = 0; r < out.length; r++) s[f.id[r]] += out[r] * (w ? w[r] : 1);
      for (let q = 0; q < s.length; q++) {
        s[q] = mass[g][q] ? s[q] / mass[g][q] : 0;
        shift = Math.max(shift, Math.abs(s[q]));
      }
      for (let r = 0; r < out.length; r++) out[r] -= s[f.id[r]];
    });
    if (fe.length === 1 || shift <= 1e-12 * (scale || 1)) break;
  }
  return out;
}

/** Обратная матрица к X'WX. Столбцы, которые выражаются через предыдущие, исключаются. */
function gramInverse(X: Column[], w?: Column): { keep: number[]; inv: number[][] } {
  const k = X.length;
  const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let a = 0; a < k; a++)
    for (let b = a; b < k; b++) {
      let s = 0;
      for (let r = 0; r < X[a].length; r++) s += X[a][r] * X[b][r] * (w ? w[r] : 1);
      A[a][b] = A[b][a] = s;
    }
  const L: number[][] = [];
  const keep: number[] = [];
  for (let a = 0; a < k; a++) {
    const row: number[] = [];
    let diag = A[a][a];
    keep.forEach((b, m) => {
      let s = A[a][b];
      for (let q = 0; q < m; q++) s -= row[q] * L[m][q];
      const v = s / L[m][m];
      row.push(v);
      diag -= v * v;
    });
    if (diag > 1e-10 * A[a][a] && A[a][a] > 0) {
      row.push(Math.sqrt(diag));
      L.push(row);
      keep.push(a);
    }
  }
  const m = keep.length;
  const inv = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let c = 0; c < m; c++) {
    const y = new Array<number>(m).fill(0);
    for (let a = 0; a < m; a++) {
      let s = a === c ? 1 : 0;
      for (let b = 0; b < a; b++) s -= L[a][b] * y[b];
      y[a] = s / L[a][a];
    }
    for (let a = m - 1; a >= 0; a--) {
      let s = y[a];
      for (let b = a + 1; b < m; b++) s -= L[b][a] * inv[b][c];
      inv[a][c] = s / L[a][a];
    }
  }
  return { keep, inv };
}

function multiply(X: Column[], v: Column, w?: Column): number[] {
  return X.map((x) => {
    let s = 0;
    for (let r = 0; r < x.length; r++) s += x[r] * v[r] * (w ? w[r] : 1);
    return s;
  });
}

const apply = (inv: number[][], v: number[]) => inv.map((row) => row.reduce((s, a, n) => s + a * v[n], 0));

/** Робастная (HC1) ковариация: хлеб * сумма x·x'·e² * хлеб, с поправкой n/(n-k). */
function robust(X: Column[], inv: number[][], e: Column, n: number, k: number): number[] {
  const m = X.length;
  const meat = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let a = 0; a < m; a++)
    for (let b = a; b < m; b++) {
      let s = 0;
      for (let r = 0; r < e.length; r++) s += X[a][r] * X[b][r] * e[r] * e[r];
      meat[a][b] = meat[b][a] = s;
    }
  const left = inv.map((row) => meat[0].map((_, c) => row.reduce((s, v, q) => s + v * meat[q][c], 0)));
  return inv.map((_, a) => Math.sqrt((left[a].reduce((s, v, q) => s + v * inv[q][a], 0) * n) / (n - k)));
}

const absorbed = (fe: { size: number }[]) => (fe.length ? fe.reduce((s, f) => s + f.size, 0) - (fe.length - 1) : 0);

function report(names: string[], beta: number[], se: number[], quantile: number, pvalue: (z: number) => number) {
  const stat = beta.map((b, a) => b / se[a]);
  return {
    names,
    beta,
    se,
    stat,
    p: stat.map((z) => pvalue(Math.abs(z))),
    ci: beta.map((b, a) => [b - quantile * se[a], b + quantile * se[a]] as [number, number]),
  };
}

export function ols(y: Column, X: Column[], opt: FitOptions = {}): Fit {
  const n = y.length;
  const labels = opt.names ?? X.map((_, a) => `x${a + 1}`);
  const fe = (opt.fe ?? []).map(groups);
  const yd = demean(y, fe);
  const all = X.map((x) => demean(x, fe));
  const { keep, inv } = gramInverse(all);
  const Xd = keep.map((a) => all[a]);
  const beta = apply(inv, multiply(Xd, yd));
  const e = Float64Array.from(yd);
  Xd.forEach((x, a) => {
    for (let r = 0; r < n; r++) e[r] -= beta[a] * x[r];
  });
  const k = keep.length + absorbed(fe);
  const mean = y.reduce((s, v) => s + v, 0) / n;
  let ssr = 0;
  let sst = 0;
  for (let r = 0; r < n; r++) {
    ssr += e[r] * e[r];
    sst += (y[r] - mean) ** 2;
  }
  return {
    ...report(keep.map((a) => labels[a]), beta, robust(Xd, inv, e, n, k), tQuantile(0.975, n - k), (t) => tTwoSided(t, n - k)),
    n,
    k,
    r2: 1 - ssr / sst,
    fitted: Float64Array.from(y, (v, r) => v - e[r]),
    dropped: labels.filter((_, a) => !keep.includes(a)),
    converged: true,
    iterations: 1,
  };
}

/** Псевдо-МНК Пуассона (Santos Silva, Tenreyro, 2006): итерационный взвешенный МНК, нули остаются в выборке. */
export function ppml(y: Column, X: Column[], opt: FitOptions = {}): Fit {
  const n = y.length;
  const labels = opt.names ?? X.map((_, a) => `x${a + 1}`);
  const fe = (opt.fe ?? []).map(groups);
  const mean = y.reduce((s, v) => s + v, 0) / n;
  const mu = Float64Array.from(y, (v) => (v + mean) / 2);
  const eta = Float64Array.from(mu, Math.log);
  const z = new Float64Array(n);
  let deviance = Infinity;
  let converged = false;
  let it = 0;
  let last = { keep: [] as number[], inv: [] as number[][], Xd: [] as Column[], beta: [] as number[] };
  while (it < 200 && !converged) {
    it++;
    for (let r = 0; r < n; r++) z[r] = eta[r] + (y[r] - mu[r]) / mu[r];
    const zd = demean(z, fe, mu);
    const all = X.map((x) => demean(x, fe, mu));
    const { keep, inv } = gramInverse(all, mu);
    const Xd = keep.map((a) => all[a]);
    const beta = apply(inv, multiply(Xd, zd, mu));
    let dev = 0;
    for (let r = 0; r < n; r++) {
      let e = zd[r];
      for (let a = 0; a < Xd.length; a++) e -= beta[a] * Xd[a][r];
      eta[r] = Math.max(-60, Math.min(60, z[r] - e));
      mu[r] = Math.exp(eta[r]);
      dev += 2 * ((y[r] > 0 ? y[r] * Math.log(y[r] / mu[r]) : 0) - (y[r] - mu[r]));
    }
    converged = Math.abs(deviance - dev) <= 1e-11 * (Math.abs(dev) + 0.1);
    deviance = dev;
    last = { keep, inv, Xd, beta };
  }
  // Матрицы для ошибок считаем на весах последнего приближения
  const all = X.map((x) => demean(x, fe, mu));
  const Xd = last.keep.map((a) => all[a]);
  const { inv } = gramInverse(Xd, mu);
  const e = Float64Array.from(y, (v, r) => v - mu[r]);
  const k = last.keep.length + absorbed(fe);
  const mm = mu.reduce((s, v) => s + v, 0) / n;
  let cov = 0;
  let vy = 0;
  let vm = 0;
  for (let r = 0; r < n; r++) {
    cov += (y[r] - mean) * (mu[r] - mm);
    vy += (y[r] - mean) ** 2;
    vm += (mu[r] - mm) ** 2;
  }
  return {
    ...report(last.keep.map((a) => labels[a]), last.beta, robust(Xd, inv, e, n, k), 1.959963984540054, normalTwoSided),
    n,
    k,
    r2: (cov * cov) / (vy * vm),
    fitted: mu,
    dropped: labels.filter((_, a) => !last.keep.includes(a)),
    converged,
    iterations: it,
  };
}

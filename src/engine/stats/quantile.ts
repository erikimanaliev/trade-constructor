import type { FitInput, FitOut } from './api';
import { chiTail, fTail, normalPdf, normalQuantile } from './dist';
import { sample, scales, within } from './fit';
import { Absorber, type Groups } from './hdfe';
import { absorbed, clusterFactor, covariance, cross, invert, jointZero, pick, positive, quad, spreadOf, table, times, type Matrix, type Vec } from './regression';

/**
 * Квантильная регрессия (Koenker, Bassett, 1978): коэффициенты минимизируют Σ ρ_τ(y − x'b), где
 * ρ_τ(u) = u·(τ − 1{u<0}). Задача линейного программирования решается методом внутренней точки
 * Фриш-Ньютон (Portnoy, Koenker, 1997), как rq(method = "fn") в пакете quantreg.
 */
export interface QuantileOut extends FitOut {
  tau: number;
  /** Для сравнения квантилей: матрица H^-1 и вклад каждого наблюдения в условия первого порядка */
  bread: Matrix;
  score: Vec[];
  /** Поправка ошибок по группам на малую выборку */
  factor: number;
  /** Столбцы, очищенные от эффектов с весами плотности */
  X: Vec[];
  /** Коэффициенты, для которых наименьшую сумму отклонений даёт целый отрезок значений: ошибки и значимость не определены */
  loose: string[];
  /** Эффекты можно сдвинуть, не меняя суммы отклонений: сами коэффициенты единственные, а их ошибки зависят от того, какое решение взято */
  vague: boolean;
}

export type QuantileInput = Omit<FitInput, 'method' | 'endog' | 'z' | 'start'> & { tau: number };

export function quantile({ tau, ...rest }: QuantileInput): QuantileOut {
  if (!(tau > 0 && tau < 1)) throw new Error('Квантиль должен быть больше 0 и меньше 1');
  const { cov } = rest;
  if (cov.kind !== 'hc1' && cov.kind !== 'cluster') throw new Error('Для квантильной регрессии есть два вида ошибок: ядерные и по группам');
  const input: FitInput = { ...rest, method: 'ols' };
  const s = sample(input);
  const n = s.y.length;
  const { keep } = within(s.X, s.fe);
  const names = keep.map((a) => s.X[a].name);
  const X = keep.map((a) => s.X[a].v);
  const k = X.length + absorbed(s.fe);
  if (n <= k) throw new Error(`Наблюдений (${n}) не больше, чем параметров (${k}): оценить ошибки нельзя`);
  const m = solve(s.y, X, s.fe, tau);

  // Плотность ошибок около нуля: гауссово ядро и окно Холла-Шизера, как summary.rq(se = "ker")
  const h = width(m.resid, tau);
  const f = m.resid.map((u) => normalPdf(u / h) / h);
  // Эффекты вычитаются с весами плотности: так блок коэффициентов в H^-1 получается без обращения большой матрицы
  const clean = X.map((x) => x.slice());
  if (s.fe.length) {
    const a = new Absorber(s.fe, n).weigh(f);
    const size = scales(keep.map((q) => s.X[q]), s.fe, f);
    clean.forEach((x, q) => a.demean(x, size[q], 1e-10));
  }
  const bread = invert(cross(clean, clean, f)).inv;
  if (bread.length < X.length) throw new Error('Около этого квантиля слишком мало наблюдений: ошибки посчитать нельзя. Возьмите квантиль ближе к середине');
  // Через столько точек, сколько параметров, плоскость проходит точно: их остаток это шум около нуля, а не «ниже»
  const zero = 1e-6 * h;
  const psi = m.resid.map((u) => tau - (u < -zero ? 1 : 0));
  const score = clean.map((x) => x.map((v, r) => v * psi[r]));
  const c =
    cov.kind === 'cluster'
      ? covariance({ X: clean, u: psi, bread, fe: s.fe, rows: s.used }, cov, false)
      : { vcov: times(times(bread, cross(clean, clean)), bread).map((row) => row.map((v) => v * tau * (1 - tau))), df: n - k };
  const room = slack(m.resid, X, s.fe, zero);
  const loose = room.range.flatMap((range, a) => (range > 0.25 * Math.sqrt(c.vcov[a][a]) ? [a] : []));
  c.vcov = c.vcov.map((row, a) => row.map((v, b) => (loose.includes(a) || loose.includes(b) ? NaN : v)));
  const loss = check(m.resid, tau);
  const base = check(centre(s.y, tau), tau);
  return {
    ...table(names, m.beta, c),
    n,
    k,
    df: c.df,
    r2: NaN,
    r2adj: NaN,
    r2within: NaN,
    // Koenker, Machado (1999): насколько взвешенная сумма отклонений меньше, чем у модели из одной константы
    r2pseudo: 1 - loss / base,
    ll: NaN,
    aic: NaN,
    bic: NaN,
    ssr: NaN,
    wald: jointZero(m.beta, c.vcov, names.flatMap((x, a) => (x === 'const' ? [] : [a])), c.df),
    fitted: s.y.map((v, r) => v - m.resid[r]),
    resid: m.resid,
    used: s.used,
    dropped: s.X.map((x) => x.name).filter((x) => !names.includes(x)),
    singletons: s.singletons,
    separated: 0,
    clusters: 'clusters' in c ? c.clusters : undefined,
    effects: s.fe.map((g, q) => ({ name: input.fe![q].name, size: g.size })),
    converged: m.converged,
    iterations: m.iterations,
    tau,
    bread,
    score,
    factor: cov.kind === 'cluster' ? clusterFactor(cov, s.fe, n, k, s.used).f : 1,
    X: clean,
    loose: loose.map((a) => names[a]),
    // Плотность ошибок меряется в окне шириной h: сдвиг эффекта заметно меньше окна на ошибки почти не влияет
    vague: room.effect > 0.1 * h,
  };
}

/** Больше стольких параметров множество решений не разбираем: там эффекты тысяч групп, а сдвиг коэффициентов мал */
const DENSE = 500;

/**
 * На сколько можно сдвинуть каждый коэффициент, не увеличив сумму отклонений. Метод внутренней точки останавливается внутри
 * множества решений, поэтому через наблюдения с нулевым остатком проходит любое решение. Двигаться можно вдоль направлений,
 * которые эти наблюдения не меняют, пока ещё один остаток не станет нулём.
 */
function slack(resid: Vec, X: Vec[], fe: Groups[], zero: number): { range: number[]; effect: number } {
  const at: number[] = [];
  let P = X.length;
  fe.forEach((f, q) => {
    at.push(P - (q ? 1 : 0));
    P += f.size - (q ? 1 : 0);
  });
  const range = new Array<number>(X.length).fill(0);
  let effect = 0;
  if (P > DENSE) return { range, effect };
  const size = X.map((x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length) || 1);
  const on = [...resid.keys()].filter((r) => Math.abs(resid[r]) <= zero);
  const M = on.map((r) => {
    const row = new Float64Array(P);
    X.forEach((x, a) => (row[a] = x[r] / size[a]));
    fe.forEach((f, q) => (!q || f.id[r]) && (row[at[q] + f.id[r]] = 1));
    return row;
  });
  // Приведение к ступенчатому виду: свободные столбцы дают направления
  const lead: number[] = [];
  for (let c = P - 1; c >= 0 && lead.length < M.length; c--) {
    const k = lead.length;
    let best = k;
    for (let r = k; r < M.length; r++) if (Math.abs(M[r][c]) > Math.abs(M[best][c])) best = r;
    if (Math.abs(M[best][c]) < 1e-9) continue;
    [M[k], M[best]] = [M[best], M[k]];
    const pivot = M[k][c];
    for (let q = 0; q < P; q++) M[k][q] /= pivot;
    for (let r = 0; r < M.length; r++) {
      const f = M[r][c];
      if (r !== k && f) for (let q = 0; q < P; q++) M[r][q] -= f * M[k][q];
    }
    lead.push(c);
  }
  if (lead.length === P) return { range, effect };
  const bound = new Set(lead);
  for (let c = 0; c < P; c++) {
    if (bound.has(c)) continue;
    const d = new Float64Array(P);
    d[c] = 1;
    lead.forEach((q, k) => (d[q] = -M[k][c]));
    let [up, down] = [Infinity, Infinity];
    for (let r = 0; r < resid.length; r++) {
      if (Math.abs(resid[r]) <= zero) continue;
      let step = 0;
      X.forEach((x, a) => (step += (d[a] * x[r]) / size[a]));
      fe.forEach((f, q) => (!q || f.id[r]) && (step += d[at[q] + f.id[r]]));
      if (Math.abs(step) < 1e-12) continue;
      const t = resid[r] / step;
      if (t > 0) up = Math.min(up, t);
      else down = Math.min(down, -t);
    }
    X.forEach((_, a) => (range[a] = Math.max(range[a], (Math.abs(d[a]) * (up + down)) / size[a] || 0)));
    if (fe.length && Number.isFinite(up + down)) for (let q = X.length; q < P; q++) effect = Math.max(effect, Math.abs(d[q]) * (up + down));
  }
  return { range, effect };
}

const check = (u: Vec, tau: number) => u.reduce((s, v) => s + v * (tau - (v < 0 ? 1 : 0)), 0);

const sorted = (v: Vec) => v.slice().sort();
/** Выборочный квантиль с линейной интерполяцией, type = 7 в R */
const cut = (v: Vec, p: number) => {
  const at = (v.length - 1) * p;
  const lo = Math.floor(at);
  return v[lo] + (at - lo) * ((v[lo + 1] ?? v[lo]) - v[lo]);
};

function centre(y: Vec, tau: number): Vec {
  const v = sorted(y);
  const q = v[Math.min(v.length - 1, Math.max(0, Math.ceil(v.length * tau) - 1))];
  return y.map((a) => a - q);
}

/** Окно Холла и Шизера (1988) в долях, переведённое в единицы остатков */
function width(u: Vec, tau: number): number {
  const n = u.length;
  const x = normalQuantile(tau);
  let h = n ** (-1 / 3) * normalQuantile(0.975) ** (2 / 3) * ((1.5 * normalPdf(x) ** 2) / (2 * x * x + 1)) ** (1 / 3);
  while (tau - h < 0 || tau + h > 1) h /= 2;
  const mean = u.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(u.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  const v = sorted(u);
  return (normalQuantile(tau + h) - normalQuantile(tau - h)) * Math.min(sd, (cut(v, 0.75) - cut(v, 0.25)) / 1.34);
}

/**
 * Нормальные уравнения с весами. Самая большая группировка входит диагональю и исключается точно,
 * остальные эффекты и переменные образуют плотную матрицу: у двух сотен стран это доли секунды.
 */
class Normal {
  private readonly main?: Groups;
  private readonly rest: Int32Array[] = [];
  readonly size: number;

  constructor(private readonly X: Vec[], fe: Groups[], private readonly n: number) {
    this.main = fe.length ? fe.reduce((a, b) => (b.size > a.size ? b : a)) : undefined;
    let at = X.length;
    for (const g of fe) {
      if (g === this.main) continue;
      // Нулевая группа лишняя: её уровень уже есть в главной группировке
      this.rest.push(g.id.map((v) => (v ? at + v - 1 : -1)));
      at += g.size - 1;
    }
    this.size = at;
  }

  /** b = argmin Σ q (v − Ab)²; возвращает Ab */
  project(q: Vec, v: Vec): { solve(v: Vec): Vec; first: Vec } {
    const { X, rest, main, n, size: K } = this;
    const d = X.length;
    const G = main?.size ?? 0;
    const M = new Float64Array(K * K);
    const B = new Float64Array(G * K);
    const D = new Float64Array(G);
    for (let r = 0; r < n; r++) {
      const w = q[r];
      const g = main ? main.id[r] : 0;
      if (main) D[g] += w;
      for (let a = 0; a < d; a++) {
        const wa = w * X[a][r];
        for (let b = 0; b <= a; b++) M[a * K + b] += wa * X[b][r];
        for (const id of rest) if (id[r] >= 0) M[id[r] * K + a] += wa;
        if (main) B[g * K + a] += wa;
      }
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i][r];
        if (a < 0) continue;
        if (main) B[g * K + a] += w;
        for (let j = 0; j <= i; j++) if (rest[j][r] >= 0) M[Math.max(a, rest[j][r]) * K + Math.min(a, rest[j][r])] += w;
      }
    }
    for (let g = 0; g < G; g++) {
      const at: number[] = [];
      for (let a = 0; a < K; a++) if (B[g * K + a]) at.push(a);
      for (const a of at) {
        const f = B[g * K + a] / D[g];
        for (const b of at) {
          if (b > a) break;
          M[a * K + b] -= f * B[g * K + b];
        }
      }
    }
    // Разложение Холецкого; почти нулевой ведущий элемент значит, что направление уже выражено через прошлые
    const L = M;
    const top = Float64Array.from({ length: K }, (_, a) => M[a * K + a]);
    for (let a = 0; a < K; a++) {
      for (let b = 0; b <= a; b++) {
        let t = L[a * K + b];
        const [ra, rb] = [a * K, b * K];
        for (let c = 0; c < b; c++) t -= L[ra + c] * L[rb + c];
        if (a === b) L[ra + a] = t > 1e-13 * top[a] && t > 0 ? Math.sqrt(t) : Infinity;
        else L[ra + b] = t / L[rb + b];
      }
    }
    const solve = (u: Vec): Vec => {
      const c = new Float64Array(K);
      const m = new Float64Array(G);
      for (let r = 0; r < n; r++) {
        const w = q[r] * u[r];
        if (main) m[main.id[r]] += w;
        for (let a = 0; a < d; a++) c[a] += w * X[a][r];
        for (const id of rest) if (id[r] >= 0) c[id[r]] += w;
      }
      for (let g = 0; g < G; g++) for (let a = 0; a < K; a++) c[a] -= (B[g * K + a] * m[g]) / D[g];
      for (let a = 0; a < K; a++) {
        for (let b = 0; b < a; b++) c[a] -= L[a * K + b] * c[b];
        c[a] /= L[a * K + a];
      }
      for (let a = K - 1; a >= 0; a--) {
        for (let b = a + 1; b < K; b++) c[a] -= L[b * K + a] * c[b];
        c[a] /= L[a * K + a];
      }
      for (let g = 0; g < G; g++) {
        let t = m[g];
        for (let a = 0; a < K; a++) t -= B[g * K + a] * c[a];
        m[g] = t / D[g];
      }
      this.coef = c;
      const out = new Float64Array(n);
      for (let r = 0; r < n; r++) {
        let t = main ? m[main.id[r]] : 0;
        for (let a = 0; a < d; a++) t += c[a] * X[a][r];
        for (const id of rest) if (id[r] >= 0) t += c[id[r]];
        out[r] = t;
      }
      return out;
    };
    return { solve, first: solve(v) };
  }

  /** Коэффициенты последнего решения: сначала переменные */
  coef = new Float64Array(0);
}

/** Самый длинный шаг, при котором v + f·d остаётся неотрицательным */
function room(v: Vec, d: Vec): number {
  let f = 1e20;
  for (let r = 0; r < v.length; r++) if (d[r] < 0) f = Math.min(f, -v[r] / d[r]);
  return f;
}

function solve(y0: Vec, X0: Vec[], fe: Groups[], tau: number): { beta: number[]; resid: Vec; converged: boolean; iterations: number } {
  const n = y0.length;
  // Столбцы одного масштаба: у ВВП в долларах и у переменной «да или нет» разница в триллион раз
  const size = X0.map((x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / n));
  const X = X0.map((x, a) => x.map((v) => v / size[a]));
  const unit = Math.sqrt(y0.reduce((s, v) => s + v * v, 0) / n) || 1;
  const c = y0.map((v) => -v / unit);
  const A = new Normal(X, fe, n);
  const beta = new Float64Array(X.length);

  // min c'x при A'x = b, 0 ≤ x ≤ 1; начальная точка x = 1 − τ лежит внутри
  const x = new Float64Array(n).fill(1 - tau);
  const s = new Float64Array(n).fill(tau);
  const fit = A.project(new Float64Array(n).fill(1), c).first;
  beta.set(A.coef.subarray(0, X.length));
  const z = new Float64Array(n);
  const w = new Float64Array(n);
  for (let r = 0; r < n; r++) {
    const e = c[r] - fit[r] || 0.001;
    z[r] = e > 0 ? e : 0;
    w[r] = z[r] - e;
  }
  const gap = () => {
    let t = 0;
    for (let r = 0; r < n; r++) t += x[r] * z[r] + s[r] * w[r];
    return t;
  };
  const q = new Float64Array(n);
  const e = new Float64Array(n);
  const [dx, ds, dz, dw] = [0, 0, 0, 0].map(() => new Float64Array(n));
  let it = 0;
  let mu = gap();
  for (; it < 100 && mu > 1e-11 * n; it++) {
    for (let r = 0; r < n; r++) {
      q[r] = 1 / (z[r] / x[r] + w[r] / s[r]);
      e[r] = z[r] - w[r];
    }
    const p = A.project(q, e);
    let step = p.first;
    let move = A.coef.slice(0, X.length);
    for (let r = 0; r < n; r++) {
      dx[r] = q[r] * (step[r] - e[r]);
      ds[r] = -dx[r];
      dz[r] = -z[r] * (1 + dx[r] / x[r]);
      dw[r] = -w[r] * (1 + ds[r] / s[r]);
    }
    const BACK = 0.99995;
    let fp = Math.min(1, BACK * Math.min(room(x, dx), room(s, ds)));
    let fd = Math.min(1, BACK * Math.min(room(z, dz), room(w, dw)));
    if (Math.min(fp, fd) < 1) {
      let g = 0;
      for (let r = 0; r < n; r++) g += (z[r] + fd * dz[r]) * (x[r] + fp * dx[r]) + (w[r] + fd * dw[r]) * (s[r] + fp * ds[r]);
      const aim = (mu * (g / mu) ** 3) / (2 * n);
      const right = new Float64Array(n);
      const shift = new Float64Array(n);
      for (let r = 0; r < n; r++) {
        shift[r] = dx[r] * dz[r] / x[r] - (ds[r] * dw[r]) / s[r] - aim * (1 / x[r] - 1 / s[r]);
        right[r] = e[r] + shift[r];
      }
      step = p.solve(right);
      move = A.coef.slice(0, X.length);
      for (let r = 0; r < n; r++) {
        const [xz, sw] = [dx[r] * dz[r], ds[r] * dw[r]];
        dx[r] = q[r] * (step[r] - right[r]);
        ds[r] = -dx[r];
        dz[r] = (aim - z[r] * dx[r] - xz) / x[r] - z[r];
        dw[r] = (aim - w[r] * ds[r] - sw) / s[r] - w[r];
      }
      fp = Math.min(1, BACK * Math.min(room(x, dx), room(s, ds)));
      fd = Math.min(1, BACK * Math.min(room(z, dz), room(w, dw)));
    }
    for (let r = 0; r < n; r++) {
      x[r] += fp * dx[r];
      s[r] += fp * ds[r];
      z[r] += fd * dz[r];
      w[r] += fd * dw[r];
      fit[r] += fd * step[r];
    }
    move.forEach((v, a) => (beta[a] += fd * v));
    const now = gap();
    if (!Number.isFinite(now)) break;
    mu = now;
  }
  // y = Xb + u, а здесь c = −y: знак меняется обратно
  return {
    beta: Array.from(beta, (b, a) => (-b * unit) / size[a]),
    resid: y0.map((v, r) => v + fit[r] * unit),
    converged: mu <= 1e-8 * n,
    iterations: it,
  };
}

/**
 * Одинаковы ли коэффициенты у двух квантилей (Koenker, Bassett, 1982). Оценки зависимы, поэтому нужна их общая ковариация:
 * Cov(b_s, b_t) = H_s^-1 · Σ_g s_g(s) s_g(t)' · H_t^-1. Без групп середина равна (min(s, t) − s·t)·X'X.
 */
export function sameSlopes(a: QuantileOut, b: QuantileOut, name: string[], cov: FitInput['cov']): { stat: number; df1: number; df2: number; p: number } | undefined {
  // Переменные во втором столбце могут стоять в другом порядке
  const order = a.names.map((x) => b.names.indexOf(x));
  const at = name.map((x) => a.names.indexOf(x)).filter((i) => i >= 0);
  if (!at.length || a.n !== b.n || name.some((x) => a.loose.includes(x) || b.loose.includes(x)) || order.includes(-1) || a.names.length !== b.names.length) return undefined;
  const K = a.names.length;
  const [bScore, bX] = [order.map((q) => b.score[q]), order.map((q) => b.X[q])];
  const both = [...a.score, ...bScore];
  let mid: Matrix;
  if (cov.kind === 'cluster') {
    mid = spreadOf(both, cov, a.used);
    mid = mid.map((row) => row.map((v) => v * a.factor));
  } else {
    const all = [...a.X, ...bX];
    const xx = cross(all, all);
    const [s, t] = [a.tau, b.tau];
    const weight = (i: number, j: number) => (i < K && j < K ? s * (1 - s) : i >= K && j >= K ? t * (1 - t) : Math.min(s, t) - s * t);
    mid = xx.map((row, i) => row.map((v, j) => v * weight(i, j)));
  }
  // Разность коэффициентов как линейная функция вкладов
  const second = pick(b.bread, order);
  const R: Matrix = Array.from({ length: K }, (_, i) => [...a.bread[i], ...second[i].map((v) => -v)]);
  const raw = times(times(R, mid), R[0].map((_, j) => R.map((row) => row[j])));
  const V = cov.kind === 'cluster' && cov.by.length > 1 ? positive(raw) : raw;
  const { keep, inv } = invert(pick(V, at), undefined, 1e-10);
  if (keep.length < at.length) return undefined;
  const diff = keep.map((q) => a.beta[at[q]] - b.beta[order[at[q]]]);
  const stat = quad(inv, diff) / keep.length;
  return { stat, df1: keep.length, df2: a.df, p: Number.isFinite(a.df) ? fTail(stat, keep.length, a.df) : chiTail(stat * keep.length, keep.length) };
}


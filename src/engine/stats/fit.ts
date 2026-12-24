import type { Column, FitInput, FitOut } from './api';
import { lnGamma } from './dist';
import { Absorber, groups, prune, type Groups } from './hdfe';
import { iv } from './iv';
import { absorbed, apply, covariance, cross, invert, jointZero, table, type Matrix, type Vec } from './regression';

/** Точность вычитания эффектов: групповые средние остатка к разбросу столбца */
const TIGHT = 1e-11;

/** Регрессия по договору api.ts: МНК, PPML или 2SLS, любое число фиксированных эффектов, любая ковариация. */
export function fit(input: FitInput): FitOut {
  const s = sample(input);
  if (input.method === 'iv') return iv(input, s);
  return input.method === 'ols' ? ols(input, s) : ppml(input, s);
}

/** Строки, которые остались в расчёте, и столбцы на них. */
export interface Sample {
  used: Int32Array;
  y: Vec;
  X: Column[];
  Z: Column[];
  fe: Groups[];
  singletons: number;
  separated: number;
  /** Константа в уравнении или внутри эффектов */
  level: boolean;
}

const CONST = 'const';

/**
 * Отбор строк: пропуски, затем одиночки (Correia, 2015), у PPML ещё нули, которые модель предсказывает точно
 * (Correia, Guimarães, Zylkin, 2020). Такие строки не меняют коэффициентов, но занижают ошибки.
 */
export function sample(input: FitInput): Sample {
  const n = input.y.length;
  const { cov } = input;
  const ids = [...(input.fe ?? []).map((f) => f.id), ...(cov.kind === 'cluster' ? cov.by : cov.kind === 'dk' ? [cov.time] : [])];
  const columns = [input.y, ...input.x.map((c) => c.v), ...(input.z ?? []).map((c) => c.v), ...ids];
  const keep = Uint8Array.from({ length: n }, (_, r) => (columns.every((c) => Number.isFinite(c[r])) ? 1 : 0));
  const poisson = input.method === 'ppml';
  if (poisson && input.y.some((v) => v < 0)) throw new Error('PPML не работает с отрицательными значениями зависимой переменной');
  const full = (input.fe ?? []).map((f) => groups(f.id));
  const out = { singletons: 0, separated: 0 };
  const level = full.length > 0 || input.constant !== false;
  const cut = (): Sample => {
    const used = Int32Array.from({ length: keep.reduce((s, v) => s + v, 0) });
    for (let r = 0, q = 0; r < n; r++) if (keep[r]) used[q++] = r;
    const take = (v: Vec) => Float64Array.from(used, (r) => v[r]);
    const X = input.x.map((c) => ({ name: c.name, v: take(c.v) }));
    if (level && !full.length) X.unshift({ name: CONST, v: new Float64Array(used.length).fill(1) });
    return { used, y: take(input.y), X, Z: (input.z ?? []).map((c) => ({ name: c.name, v: take(c.v) })), fe: full.map((f) => groups(f.id, used)), level, ...out };
  };
  for (;;) {
    const gone = prune(full, keep, poisson ? input.y : undefined);
    out.singletons += gone.singletons;
    out.separated += gone.separated;
    const s = cut();
    if (!s.used.length) throw new Error('После отбора не осталось наблюдений');
    const zeros = poisson ? rectify(s) : [];
    if (!zeros.length) return s;
    for (const r of zeros) keep[s.used[r]] = 0;
    out.separated += zeros.length;
  }
}

export const spread = (x: Vec, w?: Vec): number => {
  let sw = 0;
  let sx = 0;
  for (let r = 0; r < x.length; r++) {
    const v = w ? w[r] : 1;
    sw += v;
    sx += v * x[r];
  }
  const mean = sx / sw;
  let s = 0;
  for (let r = 0; r < x.length; r++) s += (w ? w[r] : 1) * (x[r] - mean) ** 2;
  return s;
};

/** Исходный разброс столбца: по нему видно, осталось ли что-то после вычитания эффектов. */
export const scales = (X: Column[], fe: Groups[], w?: Vec) => X.map((c) => (fe.length ? spread(c.v, w) : cross([c.v], [c.v], w)[0][0]));

export function residual(y: Vec, X: Vec[], beta: number[]): Vec {
  const e = y.slice();
  X.forEach((x, a) => {
    for (let r = 0; r < e.length; r++) e[r] -= beta[a] * x[r];
  });
  return e;
}

export const squares = (v: Vec) => v.reduce((s, x) => s + x * x, 0);

/** Столбцы за вычетом эффектов и отсев тех, что выражаются через предыдущие. */
export function within(X: Column[], fe: Groups[]): { X: Vec[]; keep: number[]; inv: Matrix } {
  const n = X[0]?.v.length ?? 0;
  const size = scales(X, fe);
  const all = X.map((c) => c.v.slice());
  if (fe.length) {
    const a = new Absorber(fe, n);
    all.forEach((x, q) => a.demean(x, size[q], TIGHT));
  }
  const { keep, inv } = invert(cross(all, all), size);
  return { X: keep.map((q) => all[q]), keep, inv };
}

export function demeaned(v: Vec, fe: Groups[]): Vec {
  const out = v.slice();
  if (fe.length) new Absorber(fe, v.length).demean(out, spread(v), TIGHT);
  return out;
}

interface Solved {
  names: string[];
  beta: number[];
  /** Для ковариации: очищенные столбцы, остаток счёта, (X'WX)^-1, веса */
  X: Vec[];
  u: Vec;
  bread: Matrix;
  w?: Vec;
  fitted: Vec;
  resid: Vec;
  ll: number;
  r2: number;
  r2within: number;
  r2pseudo?: number;
  converged: boolean;
  iterations: number;
}

/** Общий хвост всех оценщиков: ковариация, таблица, сводные показатели. */
export function report(input: FitInput, s: Sample, m: Solved): FitOut {
  const n = s.y.length;
  const normal = input.method === 'ppml';
  const k = m.X.length + absorbed(s.fe);
  if (n <= k) throw new Error(`Наблюдений (${n}) не больше, чем параметров (${k}): оценить ошибки нельзя`);
  const c = covariance({ X: m.X, u: m.u, bread: m.bread, w: m.w, fe: s.fe, rows: s.used }, input.cov, normal);
  const slopes = m.names.flatMap((name, a) => (name === CONST ? [] : [a]));
  return {
    ...table(m.names, m.beta, c),
    n,
    k,
    df: c.df,
    r2: m.r2,
    r2adj: 1 - ((1 - m.r2) * (n - (s.level ? 1 : 0))) / (n - k),
    r2within: m.r2within,
    r2pseudo: m.r2pseudo,
    ll: m.ll,
    aic: 2 * k - 2 * m.ll,
    bic: k * Math.log(n) - 2 * m.ll,
    ssr: squares(m.resid),
    wald: jointZero(m.beta, c.vcov, slopes, c.df),
    fitted: m.fitted,
    resid: m.resid,
    used: s.used,
    dropped: s.X.map((x) => x.name).filter((name) => !m.names.includes(name)),
    singletons: s.singletons,
    separated: s.separated,
    clusters: c.clusters,
    effects: s.fe.map((f, q) => ({ name: input.fe![q].name, size: f.size })),
    converged: m.converged,
    iterations: m.iterations,
  };
}

export const gaussian = (n: number, ssr: number) => (-n / 2) * (Math.log((2 * Math.PI * ssr) / n) + 1);

function ols(input: FitInput, s: Sample): FitOut {
  const n = s.y.length;
  const { X, keep, inv } = within(s.X, s.fe);
  const y = demeaned(s.y, s.fe);
  const beta = apply(inv, cross(X, [y]).map((r) => r[0]));
  const e = residual(y, X, beta);
  const ssr = squares(e);
  return report(input, s, {
    names: keep.map((a) => s.X[a].name),
    beta,
    X,
    u: e,
    bread: inv,
    fitted: s.y.map((v, r) => v - e[r]),
    resid: e,
    ll: gaussian(n, ssr),
    r2: 1 - ssr / (s.level ? spread(s.y) : squares(s.y)),
    r2within: s.fe.length ? 1 - ssr / squares(y) : NaN,
    converged: true,
    iterations: 1,
  });
}

/** Отклонение Пуассона: 2·Σ(y·ln(y/mu) - y + mu) */
function deviance(y: Vec, mu: Vec): number {
  let s = 0;
  for (let r = 0; r < y.length; r++) s += (y[r] > 0 ? y[r] * Math.log(y[r] / mu[r]) : 0) - y[r] + mu[r];
  return 2 * s;
}

function likelihood(y: Vec, mu: (r: number) => number): number {
  let s = 0;
  for (let r = 0; r < y.length; r++) s += (y[r] > 0 ? y[r] * Math.log(mu(r)) : 0) - mu(r) - lnGamma(y[r] + 1);
  return s;
}

/**
 * Начальное приближение: модель из одних эффектов. Группы по очереди умножаются так, чтобы сумма предсказаний
 * сошлась с фактом. От привычного (y + среднее)/2 шаг Ньютона спускается к малым mu не быстрее чем в e раз за шаг.
 */
function start(y: Vec, fe: Groups[]): Vec {
  const mu = new Float64Array(y.length).fill(1);
  const sum = (v: Vec, f: Groups) => {
    const out = new Float64Array(f.size);
    for (let r = 0; r < v.length; r++) out[f.id[r]] += v[r];
    return out;
  };
  const goal = fe.map((f) => sum(y, f));
  for (let sweep = 0, shift = Infinity; sweep < 50 && shift > 0.1; sweep++) {
    shift = 0;
    fe.forEach((f, q) => {
      const ratio = sum(mu, f).map((v, g) => goal[q][g] / v);
      for (const v of ratio) shift = Math.max(shift, Math.abs(Math.log(v)));
      for (let r = 0; r < mu.length; r++) mu[r] *= ratio[f.id[r]];
    });
  }
  return mu;
}

/**
 * Псевдомаксимальное правдоподобие Пуассона (Santos Silva, Tenreyro, 2006): взвешенный МНК повторяется, пока
 * отклонение не перестанет меняться. Очищенные столбцы прошлого шага служат началом следующего
 * (они отличаются от исходных только на комбинацию эффектов), поэтому поздние шаги почти бесплатны.
 */
function ppml(input: FitInput, s: Sample): FitOut {
  const { y, fe } = s;
  const n = y.length;
  const mean = y.reduce((t, v) => t + v, 0) / n;
  if (!(mean > 0)) throw new Error('PPML: зависимая переменная всюду равна нулю');
  let mu = input.start ? Float64Array.from(s.used, (r) => input.start![r]) : fe.length ? start(y, fe) : y.map((v) => (v + mean) / 2);
  let eta = mu.map(Math.log);
  const absorber = fe.length ? new Absorber(fe, n) : undefined;
  let columns = s.X;
  let X = columns.map((c) => c.v.slice());
  const z = new Float64Array(n);
  const zt = new Float64Array(n);
  let beta: number[] = [];
  let dev = Infinity;
  let gap = Infinity;
  let converged = false;
  let it = 0;
  /** Очистить столбцы на текущих весах; лишние столбцы выбрасываются на первом же шаге */
  const clean = (tol: number): Matrix => {
    absorber?.weigh(mu);
    const size = scales(columns, fe, mu);
    X.forEach((x, a) => absorber?.demean(x, size[a], tol));
    const { keep, inv } = invert(cross(X, X, mu), size);
    if (keep.length < X.length) {
      columns = keep.map((a) => columns[a]);
      X = keep.map((a) => X[a]);
    }
    return inv;
  };
  while (it < 200 && !converged) {
    it++;
    const tol = Math.max(TIGHT, Math.min(1e-4, 0.1 * gap));
    for (let r = 0; r < n; r++) {
      const next = eta[r] + y[r] / mu[r] - 1;
      zt[r] += next - z[r];
      z[r] = next;
    }
    const inv = clean(tol);
    absorber?.demean(zt, spread(z, mu), tol);
    beta = apply(inv, cross(X, [zt], mu).map((row) => row[0]));
    const e = residual(zt, X, beta);
    let ahead = z.map((v, r) => v - e[r]);
    let now = deviance(y, ahead.map(Math.exp));
    // Шаг вышел слишком длинным: вернуться на половину
    for (let half = 0; half < 30 && it > 1 && !(now <= dev * (1 + 1e-6) + 1e-6); half++) {
      ahead = ahead.map((v, r) => (v + eta[r]) / 2);
      now = deviance(y, ahead.map(Math.exp));
    }
    eta = ahead;
    mu = eta.map(Math.exp);
    gap = Math.abs(dev - now) / (0.1 + Math.abs(now));
    dev = now;
    converged = gap < 1e-11 && tol <= TIGHT * 1.01;
  }
  const bread = clean(TIGHT);
  const resid = y.map((v, r) => v - mu[r]);
  const ll = likelihood(y, (r) => mu[r]);
  return report(input, s, {
    names: columns.map((c) => c.name),
    beta,
    X,
    u: resid,
    bread,
    w: mu,
    fitted: mu,
    resid,
    ll,
    r2: correlation(y, mu) ** 2,
    r2within: NaN,
    r2pseudo: 1 - ll / likelihood(y, () => mean),
    converged,
    iterations: it,
  });
}

function correlation(a: Vec, b: Vec): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let ab = 0;
  for (let r = 0; r < a.length; r++) ab += (a[r] - ma) * (b[r] - mb);
  return ab / Math.sqrt(spread(a) * spread(b));
}

/**
 * Нули, которые точно предсказывает комбинация переменных и эффектов: у них mu уходит в ноль, а коэффициент в бесконечность.
 * Итерационное выпрямление (Correia, Guimarães, Zylkin, 2020, алгоритм 1): ищется комбинация, которая равна нулю
 * там, где торговля есть, и неотрицательна там, где её нет.
 */
export function rectify(s: Sample): number[] {
  const { y, fe } = s;
  const n = y.length;
  let zeros = 0;
  for (let r = 0; r < n; r++) if (y[r] === 0) zeros++;
  if (!zeros || (!fe.length && s.X.length < 2)) return [];
  const tol = 1e-4;
  const heavy = (n - zeros) / tol ** 2;
  const w = y.map((v) => (v > 0 ? heavy : 1));
  const absorber = fe.length ? new Absorber(fe, n).weigh(w) : undefined;
  const size = scales(s.X, fe, w);
  const all = s.X.map((c) => c.v.slice());
  all.forEach((x, a) => absorber?.demean(x, size[a], TIGHT));
  const { keep, inv } = invert(cross(all, all, w), size, 1e-16);
  const X = keep.map((a) => all[a]);
  const u = y.map((v) => (v > 0 ? 0 : 1));
  for (let it = 0; it < 100; it++) {
    const d = u.slice();
    absorber?.demean(d, spread(u), 1e-7);
    const e = residual(d, X, apply(inv, cross(X, [d], w).map((row) => row[0])));
    const fitted = u.map((v, r) => (y[r] > 0 || Math.abs(v - e[r]) < tol ? 0 : v - e[r]));
    if (fitted.every((v) => v >= 0)) return [...fitted.keys()].filter((r) => fitted[r] > 0);
    fitted.forEach((v, r) => {
      if (y[r] === 0) u[r] = Math.max(v, 0);
    });
  }
  return [];
}

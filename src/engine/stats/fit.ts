import type { Column, FitInput, FitOut } from './api';
import { lnGamma } from './dist';
import { Absorber, groups, prune, type Groups } from './hdfe';
import { iv } from './iv';
import { absorbed, apply, covariance, cross, invert, jointZero, positive, table, times, type Matrix, type Vec } from './regression';

/** Точность вычитания эффектов: групповые средние остатка к разбросу столбца */
const TIGHT = 1e-11;

/** Регрессия по договору api.ts: МНК, PPML или 2SLS, любое число фиксированных эффектов, любая ковариация. */
export function fit(input: FitInput): FitOut {
  if (input.method === 'ppml') return poisson(input);
  const s = sample(input);
  steady(s);
  return input.method === 'iv' ? iv(input, s) : ols(input, s);
}

/**
 * PPML вместе с поиском разделения. Предварительный отбор в sample сходится медленно и находит не всё, поэтому после подбора
 * проверяется сам его шаг: если нули всё ещё уходят вниз, они убираются, и модель считается заново.
 */
function poisson(input: FitInput): FitOut {
  const gone = new Set<number>();
  for (;;) {
    const s = sample(input, gone);
    steady(s);
    const m = ppml(input, s);
    if (Array.isArray(m)) {
      for (const r of m) gone.add(s.used[r]);
      continue;
    }
    if (s.apart.length) m.apart = s.apart;
    // Лишние и без отделённых строк сюда не входят: они выражаются через остальные переменные сами по себе
    if (s.apart.length && m.dropped.length) {
      const whole = sample({ ...input, method: 'ols' });
      const own = new Set(within(whole.X, whole.fe).keep.map((a) => whole.X[a].name));
      m.endless = m.dropped.filter((name) => own.has(name));
    }
    return m;
  }
}

/** Если y не меняется, ошибки и значимость не определены: на экран вышел бы шум округления. */
export function steady(s: Sample): void {
  if (s.level && spread(s.y) <= 1e-22 * squares(s.y)) throw new Error('Зависимая переменная у всех наблюдений одинаковая: объяснять нечего. Возьмите другую выборку или переменную');
  if (s.fe.length && squares(demeaned(s.y, s.fe)) <= 1e-20 * squares(s.y)) throw new Error('Фиксированные эффекты полностью описывают зависимую переменную: объяснять нечего. Уберите часть эффектов');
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
  /** Исходные номера нулей, которые отделили переменные */
  apart: number[];
  /** Константа в уравнении или внутри эффектов */
  level: boolean;
}

const CONST = 'const';

/**
 * Отбор строк: пропуски, затем одиночки (Correia, 2015), у PPML ещё нули, которые модель предсказывает точно
 * (Correia, Guimarães, Zylkin, 2020). Такие строки не меняют коэффициентов, но занижают ошибки.
 * gone: нули, о которых уже известно, что они отделены.
 */
export function sample(input: FitInput, gone: ReadonlySet<number> = new Set()): Sample {
  const n = input.y.length;
  const { cov } = input;
  const ids = [...(input.fe ?? []).map((f) => f.id), ...(cov.kind === 'cluster' ? cov.by : cov.kind === 'dk' ? [cov.time] : [])];
  const columns = [input.y, ...input.x.map((c) => c.v), ...(input.z ?? []).map((c) => c.v), ...ids];
  const keep = Uint8Array.from({ length: n }, (_, r) => (!gone.has(r) && columns.every((c) => Number.isFinite(c[r])) ? 1 : 0));
  const poisson = input.method === 'ppml';
  if (poisson && input.y.some((v) => v < 0)) throw new Error('PPML не работает с отрицательными значениями зависимой переменной');
  const full = (input.fe ?? []).map((f) => groups(f.id));
  const out = { singletons: 0, separated: gone.size, apart: [...gone] };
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
    const cutOff = prune(full, keep, poisson ? input.y : undefined);
    out.singletons += cutOff.singletons;
    out.separated += cutOff.separated;
    const s = cut();
    if (!s.used.length) throw new Error('После отбора не осталось наблюдений');
    const zeros = poisson ? rectify(s) : [];
    if (!zeros.length) return s;
    for (const r of zeros) keep[s.used[r]] = 0;
    out.apart = [...out.apart, ...zeros.map((r) => s.used[r])];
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
export const scales = (X: Column[], fe: Groups[], w?: Vec) =>
  X.map((c) => {
    const all = cross([c.v], [c.v], w)[0][0];
    // У постоянного столбца разброс это шум округления: он не должен пройти проверку
    return fe.length ? Math.max(spread(c.v, w), 1e-14 * all) : all;
  });

export function residual(y: Vec, X: Vec[], beta: number[]): Vec {
  const e = y.slice();
  X.forEach((x, a) => {
    for (let r = 0; r < e.length; r++) e[r] -= beta[a] * x[r];
  });
  return e;
}

export const squares = (v: Vec) => v.reduce((s, x) => s + x * x, 0);

/** Столбцы за вычетом эффектов и отсев тех, что выражаются через предыдущие. */
export function within(X: Column[], fe: Groups[], size = scales(X, fe)): { X: Vec[]; keep: number[]; inv: Matrix } {
  const n = X[0]?.v.length ?? 0;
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
  /** Средние, вычтенные из столбцов: первый столбец тогда константа, и в конце её надо вернуть к нулю переменных */
  mean?: number[];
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
  const c = covariance({ X: m.X, u: m.u, bread: m.bread, w: m.w, fe: s.fe, rows: s.used }, input.cov, normal, true);
  const J = m.mean && m.names.map((_, a) => m.names.map((_, b) => (a === b ? 1 : a === 0 ? -m.mean![b] : 0)));
  if (J) {
    c.vcov = times(times(J, c.vcov), J.map((_, a) => J.map((row) => row[a])));
  }
  if (input.cov.kind === 'cluster' && input.cov.by.length > 1) c.vcov = positive(c.vcov);
  for (const part of c.solo ?? []) {
    const own = J ? apply(J, part) : part;
    const top = Math.max(...own.map((v, a) => (v * v) / (c.vcov[a][a] || 1)));
    own.forEach((v, a) => (v * v) / (c.vcov[a][a] || 1) > 1e-12 * top && c.vcov.forEach((row, b) => (row[a] = c.vcov[a][b] = NaN)));
  }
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
  // Без эффектов из переменных вычитаются средние. Иначе у ВВП или населения вместе с их квадратом теряется точность,
  // и переменная, которую можно оценить, выглядит лишней
  const mean = !s.fe.length && input.constant !== false && s.X[0]?.name === CONST ? s.X.map((c, a) => (a ? c.v.reduce((t, v) => t + v, 0) / n : 0)) : undefined;
  const raw = mean ? s.X.map((c, a) => ({ name: c.name, v: a ? c.v.map((v) => v - mean[a]) : c.v })) : s.X;
  const { X, keep, inv } = within(raw, s.fe, mean && scales(s.X, []).map((v, a) => (a ? Math.max(spread(s.X[a].v), 1e-14 * v) : v)));
  const y = demeaned(s.y, s.fe);
  const beta = apply(inv, cross(X, [y]).map((r) => r[0]));
  const e = residual(y, X, beta);
  const shift = mean && keep.map((a) => mean[a]);
  if (shift) beta[0] -= beta.reduce((t, b, a) => t + b * shift[a], 0);
  const ssr = squares(e);
  return report(input, s, {
    names: keep.map((a) => s.X[a].name),
    beta,
    X,
    u: e,
    bread: inv,
    ...(shift ? { mean: shift } : {}),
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
 * Если нашлись отделённые нули, вместо оценки возвращаются их номера в s.
 */
function ppml(input: FitInput, s: Sample): FitOut | number[] {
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
  let sinking = false;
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
    const step = ahead.map((v, r) => v - eta[r]);
    if (it > 1) {
      const zeros = separating(y, step);
      if (zeros.length) return zeros;
    }
    // Отклонение уже не меняется, а предсказание для какого-то нуля всё ещё падает в e раз за шаг: это ещё не решение
    sinking = step.some((v, r) => y[r] === 0 && v < -0.1);
    eta = ahead;
    mu = eta.map(Math.exp);
    gap = Math.abs(dev - now) / (0.1 + Math.abs(now));
    dev = now;
    converged = gap < 1e-11 && tol <= TIGHT * 1.01 && !sinking;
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

/**
 * Доказательство разделения. Шаг подбора это комбинация переменных и эффектов. Если он не меняет ни одной строки с торговлей,
 * не поднимает ни одного нуля, а какие-то нули опускает, то вдоль него правдоподобие растёт без конца, и конечной оценки нет
 * (Correia, Guimarães, Zylkin, 2019). У отделённых нулей шаг Ньютона около -1, у остальных около нуля.
 */
function separating(y: Vec, step: Vec): number[] {
  const still = 1e-7;
  let least = 0;
  for (let r = 0; r < y.length; r++) {
    if (step[r] > still || (y[r] > 0 && step[r] < -still)) return [];
    least = Math.min(least, step[r]);
  }
  return least < -0.5 ? [...step.keys()].filter((r) => step[r] < 0.1 * least) : [];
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
  for (const tol of [1e-4, 1e-5]) {
    const found = straight(s, tol);
    if (found) return found;
  }
  return [];
}

/** Одна попытка с весом положительных строк 1/tol². null, если найденная комбинация на них нулю не равна: это не разделение. */
function straight(s: Sample, tol: number): number[] | null {
  const { y, fe } = s;
  const n = y.length;
  let zeros = 0;
  for (let r = 0; r < n; r++) if (y[r] === 0) zeros++;
  if (!zeros || (!fe.length && s.X.length < 2)) return [];
  const heavy = (n - zeros) / tol ** 2;
  const w = y.map((v) => (v > 0 ? heavy : 1));
  const absorber = fe.length ? new Absorber(fe, n).weigh(w) : undefined;
  const size = scales(s.X, fe, w);
  const all = s.X.map((c) => c.v.slice());
  all.forEach((x, a) => absorber?.demean(x, size[a], TIGHT));
  const { keep, inv } = invert(cross(all, all, w), size, 1e-16);
  const X = keep.map((a) => all[a]);
  const u = y.map((v) => (v > 0 ? 0 : 1));
  // Сходится это медленно, иногда за сотни шагов. На небольших выборках шаг почти ничего не стоит, на больших остаток найдёт проверка в ppml
  const most = Math.max(100, Math.min(5000, 2e6 / n));
  for (let it = 0; it < most; it++) {
    const d = u.slice();
    absorber?.demean(d, spread(u), 1e-7);
    const e = residual(d, X, apply(inv, cross(X, [d], w).map((row) => row[0])));
    const fitted = u.map((v, r) => (y[r] > 0 || Math.abs(v - e[r]) < tol ? 0 : v - e[r]));
    if (fitted.every((v) => v >= 0)) {
      const top = fitted.reduce((t, v) => Math.max(t, v), 0);
      if (!top) return [];
      const off = y.reduce((t, v, r) => (v > 0 ? Math.max(t, Math.abs(u[r] - e[r])) : t), 0);
      if (off > 1e-6 * top) return null;
      // Когда разделения нет, вся комбинация медленно сжимается к нулю, и её положительный остаток ещё ничего не доказывает:
      // рядом есть отрицательные числа того же размера. У настоящего разделения они исчезающе малы
      const under = y.reduce((t, v, r) => (v > 0 ? t : Math.max(t, e[r] - u[r])), 0);
      // Берём только явные нули: остальные, если они тоже отделены, найдутся в следующий заход
      if (under <= 1e-3 * top) return [...fitted.keys()].filter((r) => fitted[r] > 0.1 * top);
    }
    fitted.forEach((v, r) => {
      if (y[r] === 0) u[r] = Math.max(v, 0);
    });
  }
  return [];
}

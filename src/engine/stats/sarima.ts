import { normalQuantile, tTwoSided } from './dist';
import { SeriesError } from './matrix';

/**
 * Модель ARIMA(0,1,1)(0,1,1)₁₂, «модель авиалиний» Бокса и Дженкинса: сегодняшнее изменение к прошлому месяцу и к прошлому
 * году это случайная ошибка и часть двух прошлых ошибок. Без сезонности остаётся ARIMA(0,1,1), простое экспоненциальное сглаживание.
 * Оценка точным методом максимального правдоподобия: у разностей ковариация ленточная, поэтому хватает разложения Холецкого.
 */
export interface Sarima {
  /** Месячный и сезонный параметр, знаки как в R */
  theta: number;
  seasonal: number;
  /** Дисперсия ошибки с поправкой на два параметра */
  sigma2: number;
  loglik: number;
  aicc: number;
  /** Стандартизованные ошибки на один шаг */
  resid: Float64Array;
  y: Float64Array;
  /** Длина сезона или 0 */
  s: number;
}

const lead = (s: number) => (s ? s + 1 : 1);

/** Автоковариации (1+θB)(1+ΘB^s)e при единичной дисперсии ошибки */
function gamma(theta: number, seasonal: number, s: number): Float64Array {
  const q = lead(s);
  const b = new Float64Array(q + 1);
  b[0] = 1;
  b[1] += theta;
  if (s) {
    b[s] += seasonal;
    b[s + 1] += theta * seasonal;
  }
  return Float64Array.from({ length: q + 1 }, (_, k) => {
    let v = 0;
    for (let j = 0; j + k <= q; j++) v += b[j] * b[j + k];
    return v;
  });
}

/** Ленточное разложение Холецкого матрицы Тёплица: в строке t на месте k стоит элемент (t, t−k) */
function factor(g: Float64Array, n: number): Float64Array {
  const q = g.length - 1;
  const L = new Float64Array(n * (q + 1));
  for (let t = 0; t < n; t++) {
    const a = t * (q + 1);
    for (let k = Math.min(q, t); k >= 0; k--) {
      const j = t - k;
      const b = j * (q + 1);
      let v = g[k];
      for (let m = k + 1; m <= q && m <= t; m++) v -= L[a + m] * L[b + m - k];
      L[a + k] = k ? v / L[b] : Math.sqrt(Math.max(v, 1e-300));
    }
  }
  return L;
}

function innovations(w: Float64Array, theta: number, seasonal: number, s: number) {
  const g = gamma(theta, seasonal, s);
  const q = g.length - 1;
  const n = w.length;
  const L = factor(g, n);
  const z = new Float64Array(n);
  let ss = 0;
  let det = 0;
  for (let t = 0; t < n; t++) {
    let v = w[t];
    for (let k = 1; k <= q && k <= t; k++) v -= L[t * (q + 1) + k] * z[t - k];
    z[t] = v / L[t * (q + 1)];
    ss += z[t] ** 2;
    det += Math.log(L[t * (q + 1)]);
  }
  return { z, ss, det };
}

/** Прирост к прошлому месяцу и к тому же месяцу прошлого года */
function changes(y: Float64Array, s: number): Float64Array {
  const d = lead(s);
  return Float64Array.from({ length: y.length - d }, (_, i) => {
    const t = i + d;
    return s ? y[t] - y[t - 1] - y[t - s] + y[t - s - 1] : y[t] - y[t - 1];
  });
}

export function fitSarima(y: Float64Array, s = 12): Sarima {
  const w = changes(y, s);
  const n = w.length;
  if (n < Math.max(24, 2 * s)) throw new SeriesError('short', `Для прогноза нужно хотя бы ${Math.max(24, 2 * s) + lead(s)} месяцев подряд`);
  if (!w.every(Number.isFinite)) throw new SeriesError('missing', 'В ряду есть пропуски');
  if (w.every((v) => v === 0)) throw new SeriesError('constant', 'Ряд не меняется, прогнозировать нечего');
  const loss = (a: number, b: number) => {
    const { ss, det } = innovations(w, Math.tanh(a), s ? Math.tanh(b) : 0, s);
    return n * Math.log(ss / n) + 2 * det;
  };
  const start = [-1.5, -0.9, -0.4, 0, 0.5, 1.2];
  let best = [0, 0];
  let low = Infinity;
  for (const a of start)
    for (const b of s ? start : [0]) {
      const v = loss(a, b);
      if (v < low) [low, best] = [v, [a, b]];
    }
  const [a, b] = minimize(loss, best, s ? 2 : 1);
  const theta = Math.tanh(a);
  const seasonal = s ? Math.tanh(b) : 0;
  const { z, ss, det } = innovations(w, theta, seasonal, s);
  const k = s ? 3 : 2;
  const loglik = -0.5 * (n * Math.log((2 * Math.PI * ss) / n) + n) - det;
  const sigma2 = ss / (n - k + 1);
  return { theta, seasonal, sigma2, loglik, aicc: -2 * loglik + 2 * k + (2 * k * (k + 1)) / (n - k - 1), resid: z.map((v) => v / Math.sqrt(sigma2)), y, s };
}

/** Нелдер и Мид в одной или двух переменных. За ±6 гиперболический тангенс уже единица */
function minimize(f: (a: number, b: number) => number, at: number[], dim: number): number[] {
  const clip = (p: number[]) => p.map((v, i) => (i < dim ? Math.max(-6, Math.min(6, v)) : 0));
  const value = (p: number[]) => ({ p, v: f(p[0], p[1]) });
  let pts = [value(at), ...Array.from({ length: dim }, (_, i) => value(at.map((v, j) => (i === j ? v + 0.25 : v))))];
  for (let k = 0; k < 400; k++) {
    pts.sort((x, y) => x.v - y.v);
    const last = pts[dim];
    if (last.v - pts[0].v < 1e-11 && Math.max(...last.p.map((v, i) => Math.abs(v - pts[0].p[i]))) < 1e-7) break;
    const mid = [0, 1].map((i) => pts.slice(0, dim).reduce((t, x) => t + x.p[i], 0) / dim);
    const go = (t: number) => value(clip(mid.map((m, i) => m + t * (last.p[i] - m))));
    let next = go(-1);
    if (next.v < pts[0].v) {
      const far = go(-2);
      if (far.v < next.v) next = far;
    } else if (next.v >= pts[dim - 1].v) {
      next = next.v < last.v ? go(-0.5) : go(0.5);
      if (next.v >= last.v) {
        pts = pts.map((x, i) => (i ? value(x.p.map((v, j) => (v + pts[0].p[j]) / 2)) : x));
        continue;
      }
    }
    pts[dim] = next;
  }
  return pts.sort((x, y) => x.v - y.v)[0].p;
}

export interface Ahead {
  mean: Float64Array;
  se: Float64Array;
}

/** Прогноз на h месяцев вперёд и его стандартная ошибка. Неточность самих параметров в неё не входит, как и в R */
export function ahead(m: Sarima, h: number): Ahead {
  const { y, s } = m;
  const w = changes(y, s);
  const n = w.length;
  const g = gamma(m.theta, m.seasonal, s);
  const q = g.length - 1;
  const L = factor(g, n + h);
  const z = m.resid.map((v) => v * Math.sqrt(m.sigma2));
  const mean = new Float64Array(h);
  /** Во что превращается ошибка каждого будущего месяца */
  const A = Array.from({ length: h }, () => new Float64Array(h));
  const past = (k: number) => (k < 0 ? y[y.length + k] : mean[k]);
  for (let i = 0; i < h; i++) {
    const t = n + i;
    let v = 0;
    for (let k = 1; k <= q && k <= t; k++) {
      const e = L[t * (q + 1) + k];
      if (t - k < n) v += e * z[t - k];
      else A[i][t - k - n] += e;
    }
    A[i][i] += L[t * (q + 1)];
    for (const [k, sign] of s ? ([[1, 1], [s, 1], [s + 1, -1]] as const) : ([[1, 1]] as const)) {
      v += sign * past(i - k);
      if (i >= k) for (let j = 0; j < h; j++) A[i][j] += sign * A[i - k][j];
    }
    mean[i] = v;
  }
  return { mean, se: Float64Array.from(A, (r) => Math.sqrt(m.sigma2 * r.reduce((t, v) => t + v * v, 0))) };
}

export const Z80 = normalQuantile(0.9);
export const Z95 = normalQuantile(0.975);

/**
 * Проверка Диболда и Мариано: одинаково ли точны два прогноза на h шагов, потери квадратичные.
 * Поправка Харви, Лейборна и Ньюболда, распределение Стьюдента. Отрицательное значение: первый прогноз точнее.
 * Если обычная оценка дисперсии вышла отрицательной, берутся веса Бартлетта.
 */
export function dieboldMariano(a: ArrayLike<number>, b: ArrayLike<number>, h: number): { stat: number; p: number } {
  const n = a.length;
  const d = Float64Array.from({ length: n }, (_, t) => a[t] ** 2 - b[t] ** 2);
  const mean = d.reduce((s, v) => s + v, 0) / n;
  const acov = (k: number) => {
    let v = 0;
    for (let t = k; t < n; t++) v += (d[t] - mean) * (d[t - k] - mean);
    return v / n;
  };
  const total = (weight: (k: number) => number) => {
    let v = acov(0);
    for (let k = 1; k < h; k++) v += 2 * weight(k) * acov(k);
    return v / n;
  };
  let v = total(() => 1);
  if (v <= 0) v = total((k) => 1 - k / h);
  if (v <= 0) return { stat: NaN, p: NaN };
  const stat = (mean / Math.sqrt(v)) * Math.sqrt((n + 1 - 2 * h + (h * (h - 1)) / n) / n);
  return { stat, p: tTwoSided(stat, n - 1) };
}

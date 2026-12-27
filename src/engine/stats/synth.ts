import type { Vec } from './regression';

/**
 * Синтетический контроль (Abadie, Diamond, Hainmueller, 2010): веса доноров неотрицательны и в сумме дают единицу,
 * а подобраны так, чтобы взвешенная сумма доноров повторяла страну до события. Сравниваются все годы до события:
 * выбор отдельных лет и показателей даёт простор для подгонки (Ferman, Pinto, Possebom, 2020).
 */

/** Ближайшая к y точка выпуклой оболочки столбцов X: точный алгоритм Вулфа (1976), без подбора шага. */
export function simplexWeights(y: Vec, X: Vec[]): Float64Array {
  const J = X.length;
  const T = y.length;
  if (!J) throw new Error('Нет стран для сравнения');
  const P = X.map((x) => x.map((v, t) => v - y[t]));
  const dot = (a: Vec, b: Vec) => {
    let s = 0;
    for (let t = 0; t < T; t++) s += a[t] * b[t];
    return s;
  };
  const size = P.map((p) => dot(p, p));
  const top = Math.max(...size, 1e-300);
  let S = [size.indexOf(Math.min(...size))];
  let w = [1];
  const point = () => {
    const z = new Float64Array(T);
    S.forEach((j, k) => P[j].forEach((v, t) => (z[t] += w[k] * v)));
    return z;
  };
  let flat = false;
  for (let round = 0; !flat && round < 50 * (J + T); round++) {
    const z = point();
    const zz = dot(z, z);
    let best = -1;
    let low = Infinity;
    for (let j = 0; j < J; j++) {
      const v = dot(z, P[j]);
      if (v < low) [low, best] = [v, j];
    }
    if (zz - low <= 1e-13 * top || S.includes(best)) break;
    S.push(best);
    w.push(0);
    for (;;) {
      const a = affine(S.map((i) => S.map((j) => dot(P[i], P[j]))));
      if (!a) {
        // Новая точка лежит в той же плоскости: лишняя уходит
        S.pop();
        w.pop();
        flat = true;
        break;
      }
      if (a.every((v) => v > 1e-12)) {
        w = a;
        break;
      }
      let step = 1;
      a.forEach((v, k) => {
        if (v <= 1e-12) step = Math.min(step, w[k] / (w[k] - v));
      });
      w = w.map((v, k) => v + step * (a[k] - v));
      const keep = w.map((v) => v > 1e-12);
      S = S.filter((_, k) => keep[k]);
      w = w.filter((_, k) => keep[k]);
    }
  }
  const sum = w.reduce((s, v) => s + v, 0);
  const out = new Float64Array(J);
  S.forEach((j, k) => (out[j] = w[k] / sum));
  return out;
}

/** Ближайшая к нулю точка плоскости через выбранные точки: (11' + G)a = 1, затем сумма приводится к единице */
function affine(G: number[][]): number[] | null {
  const n = G.length;
  const scale = Math.max(...G.map((r, i) => r[i]), 1e-300);
  const A = G.map((r) => [...r.map((v) => v / scale + 1), 1]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-14) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      if (f) for (let q = c; q <= n; q++) A[r][q] -= f * A[c][q];
    }
  }
  const a = A.map((r, i) => r[n] / r[i]);
  const s = a.reduce((x, v) => x + v, 0);
  return Number.isFinite(s) && Math.abs(s) > 1e-300 ? a.map((v) => v / s) : null;
}

export interface SynthFit {
  w: Float64Array;
  /** Страна без события по весам доноров, все годы */
  twin: Float64Array;
  /** Факт минус расчёт */
  gap: Float64Array;
  /** Средняя ошибка до события и среднее расхождение после: корень из среднего квадрата */
  before: number;
  after: number;
  /** after / before: насколько расхождение выросло. NaN, если двойник совпал со страной все годы: делить нечего на нечего */
  ratio: number;
}

const rms = (v: Vec) => Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length);

/** y и X за все годы, событие начинается со строки pre. shift: сравнивать отклонения от среднего до события (Ferman, Pinto, 2021) */
export function synth(y: Vec, X: Vec[], pre: number, shift = false): SynthFit {
  const mean = (v: Vec) => (shift ? v.subarray(0, pre).reduce((s, x) => s + x, 0) / pre : 0);
  const own = mean(y);
  const base = X.map(mean);
  const w = simplexWeights(y.subarray(0, pre).map((v) => v - own), X.map((x, j) => x.subarray(0, pre).map((v) => v - base[j])));
  const twin = new Float64Array(y.length).fill(own);
  X.forEach((x, j) => w[j] && x.forEach((v, t) => (twin[t] += w[j] * (v - base[j]))));
  const gap = y.map((v, t) => v - twin[t]);
  const before = rms(gap.subarray(0, pre));
  const after = rms(gap.subarray(pre));
  // Разница меньше точности вычислений это ноль. Точность задают только страны двойника: у страны без веса величины могут быть любыми
  const size = X.reduce((m, v, j) => (w[j] ? v.reduce((s, x) => Math.max(s, Math.abs(x) * w[j]), m) : m), y.reduce((s, x) => Math.max(s, Math.abs(x)), 0)) * 1e-10;
  for (let t = 0; t < gap.length; t++) if (Math.abs(gap[t]) <= size) gap[t] = 0;
  return { w, twin, gap, before, after, ratio: before > size ? after / before : after > size ? Infinity : NaN };
}

export interface Placebo {
  /** Номер донора в X */
  j: number;
  fit: SynthFit;
}

/** То же самое для каждого донора, как будто событие было у него. Сама страна из доноров исключена. */
export const placebos = (X: Vec[], pre: number, shift = false): Placebo[] => X.map((x, j) => ({ j, fit: synth(x, X.filter((_, k) => k !== j), pre, shift) }));

/** Доля стран, вместе с самой страной, у которых расхождение выросло не меньше, чем у неё. Страны без определённого отношения не считаются */
export const rank = (own: SynthFit, others: Placebo[]) => {
  const known = others.filter((o) => !Number.isNaN(o.fit.ratio));
  if (Number.isNaN(own.ratio)) return { place: NaN, of: known.length + 1, p: NaN };
  const place = 1 + known.filter((o) => o.fit.ratio >= own.ratio).length;
  return { place, of: known.length + 1, p: place / (known.length + 1) };
};

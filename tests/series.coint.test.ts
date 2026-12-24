import { describe, expect, it } from 'vitest';
import { engleGranger, johansen, johansenP, vecm, type Deterministic } from '@/engine/stats/coint';
import { toRows } from '@/engine/stats/matrix';
import { seasonalDummies } from '@/engine/stats/series';
import type { LagRule, Trend } from '@/engine/stats/unitroot';
import data from './fixtures/series.json';
import ref from './fixtures/series_coint.json';

const S: Record<string, number[]> = { ...data, lx: data.x.map(Math.log), lm: data.m.map(Math.log), lusd: data.usd.map(Math.log), lbrent: data.brent.map(Math.log) };
const pick = (names: unknown) => (names as string[]).map((n) => S[n]);
const DET: Record<string, Deterministic> = { n: 'none', ci: 'rconst', co: 'const', coli: 'rtrend', colo: 'trend' };
const rule = (v: unknown): LagRule => (typeof v === 'number' ? v : v === 't-stat' ? 't' : (v as LagRule));
const near = (got: ArrayLike<number>, want: ArrayLike<number>, tol = 1e-7) => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(tol * (1 + Math.abs(want[i])));
};
const season = (n: number, on: unknown) => (on ? seasonalDummies(n, { period: 12, centered: true }) : []);

describe('Энгл-Грейнджер', () => {
  it('совпадает со statsmodels для одного, двух и трёх объясняющих рядов', () => {
    for (const [y, x, tr, auto, stat, p, crit] of ref.eg as [string, string[], Trend, string | number, number, number, (number | null)[]][]) {
      const r = engleGranger(S[y], pick(x), { trend: tr, lags: rule(auto) });
      near([r.stat, r.p], [stat, p]);
      if (tr === 'n') expect(r.crit).toEqual([]);
      else near(r.crit.map((c) => c.value), crit as number[], 1e-9);
    }
  });
});

describe('Йохансен', () => {
  it('без тренда совпадает с coint_johansen вместе с критическими значениями', () => {
    for (const [names, det, lags, want] of ref.johansen as unknown as [string[], number, number, Record<string, number[]> & { ct: number[][]; cm: number[][] }][]) {
      if (det === 1) continue;
      const r = johansen(pick(names), { det: det ? 'none' : 'const', lags });
      near(r.eig, want.eig);
      near(r.trace.map((t) => t.stat), want.trace);
      near(r.max.map((t) => t.stat), want.max);
      r.trace.forEach((t, i) => near(t.crit.map((c) => c.value), [...want.ct[i]].reverse(), 1e-12));
      r.max.forEach((t, i) => near(t.crit.map((c) => c.value), [...want.cm[i]].reverse(), 1e-12));
    }
  });
  it('пять вариантов константы и тренда, с сезонностью и без, совпадают с оценкой VECM', () => {
    for (const [names, det, lags, seasons, want] of ref.ml as unknown as [string[], string, number, number, { eig: number[]; trace: number[]; max: number[]; n: number }][]) {
      const y = pick(names);
      const r = johansen(y, { det: DET[det], lags, exog: season(y[0].length, seasons) });
      expect(r.n).toBe(want.n);
      near(r.eig, want.eig);
      near(r.trace.map((t) => t.stat), want.trace);
      near(r.max.map((t) => t.stat), want.max);
    }
  });
  it('p-value ровно 10, 5 и 1% на критических значениях и убывает со статистикой', () => {
    for (const det of Object.values(DET))
      for (const kind of ['trace', 'max'] as const)
        for (let k = 1; k <= 8; k++) {
          const at = [0.1, 0.05, 0.01].map((l) => johansenP(critOf(det, kind, k, l), k, det, kind));
          near(at, [0.1, 0.05, 0.01], 1e-9);
          let last = 1;
          for (let s = 0; s <= 400; s += 0.5) {
            const p = johansenP(s, k, det, kind);
            expect(p).toBeLessThanOrEqual(last + 1e-15);
            expect(p).toBeGreaterThanOrEqual(0);
            last = p;
          }
        }
  });
  const critOf = (det: Deterministic, kind: 'trace' | 'max', k: number, level: number) => {
    // Критические значения для k - r = k берём из ответа на системе случайных блужданий: рядов k, но не меньше двух
    const m = Math.max(2, k);
    const y = Array.from({ length: m }, (_, j) => {
      let s = 0;
      return Float64Array.from({ length: 80 }, (_, t) => (s += Math.sin((t + 1) * (j + 1.7) * 12.9898) * 1.3));
    });
    return johansen(y, { det, lags: 0 })[kind][m - k].crit.find((c) => c.level === level)!.value;
  };
  it('находит одну связь в ряду, где она заложена', () => {
    const r = johansen([S.ca, S.cb, S.cc], { det: 'rconst', lags: 1 });
    expect(r.rank).toEqual({ trace: 1, max: 1 });
  });
});

describe('VECM', () => {
  it('коэффициенты, ошибки и правдоподобие совпадают со statsmodels', () => {
    for (const [names, det, lags, rank, seasons, want] of ref.vecm as unknown as [string[], string, number, number, number, Record<string, number[][]> & { ll: number; n: number }][]) {
      const y = pick(names);
      const r = vecm(y, { det: DET[det], lags, rank, exog: season(y[0].length, seasons) });
      const same = (got: { rows: number; cols: number; d: Float64Array }, w: number[][], tol = 1e-6) => toRows(got).forEach((row, i) => near(row, w[i], tol));
      same(r.alpha, want.alpha);
      same(r.alphaSe, want.seAlpha);
      same(r.beta, want.beta);
      same(r.betaSe, want.seBeta);
      same(r.sigma, want.sigma);
      near([r.ll], [want.ll]);
      const cols = y.length * lags;
      same({ rows: y.length, cols, d: Float64Array.from(toRows(r.gamma).flatMap((row) => row.slice(0, cols))) }, want.gamma);
      same({ rows: y.length, cols, d: Float64Array.from(toRows(r.gammaSe).flatMap((row) => row.slice(0, cols))) }, want.seGamma);
    }
  });
});

describe('отказы', () => {
  const code = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return (e as { code: string }).code;
    }
  };
  it('понятные ошибки', () => {
    expect(code(() => johansen([S.lx], {}))).toBe('options');
    expect(code(() => johansen([S.lx, S.rw], {}))).toBe('options');
    expect(code(() => johansen([S.lx, S.lx.map((v) => 2 * v + 1)], {}))).toBe('collinear');
    expect(code(() => johansen([S.lx.slice(0, 12), S.lm.slice(0, 12)], { lags: 5 }))).toBe('short');
    expect(code(() => engleGranger(S.lx, [S.lx.map((v) => 3 * v - 1)]))).toBe('collinear');
    expect(code(() => vecm([S.lx, S.lm], { rank: 2 }))).toBe('options');
  });
});

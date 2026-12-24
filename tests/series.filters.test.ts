import { describe, expect, it } from 'vitest';
import { hamiltonCycle, hpTrend, stl, strength } from '@/engine/stats/filters';
import { type SeriesError } from '@/engine/stats/matrix';
import data from './fixtures/series.json';
import misc from './fixtures/series_misc.json';

const S: Record<string, number[]> = { tiny: data.tiny, lx: data.x.map(Math.log), lm: data.m.map(Math.log), lusd: data.usd.map(Math.log), lbrent: data.brent.map(Math.log) };
const near = (got: ArrayLike<number>, want: ArrayLike<number>, tol = 1e-9) => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(tol * (1 + Math.abs(want[i])));
};

describe('фильтры: совпадение со statsmodels', () => {
  it('Ходрик-Прескотт', () => {
    for (const lambda of [129600, 14400] as const) near(hpTrend(S.lbrent, lambda), misc.hp[lambda], 1e-8);
    near(hpTrend(S.tiny, 1600), misc.hpTiny);
  });

  it('Гамильтон', () => {
    for (const [h, p, , resid] of misc.hamilton as [number, number, number[], number[]][]) {
      const c = hamiltonCycle(S.lx, h, p);
      expect(c.slice(0, h + p - 1).every(Number.isNaN)).toBe(true);
      near(c.slice(h + p - 1), resid);
    }
  });

  it('STL, обычный и устойчивый к выбросам', () => {
    for (const [name, options, seasonal, trend, weights] of misc.stl as [string, { seasonal?: number; trend?: number; robust?: boolean }, number[], number[], number[] | null][]) {
      const r = stl(S[name], options);
      near(r.seasonal, seasonal);
      near(r.trend, trend);
      if (weights) near(r.weights, weights);
      else expect(r.weights.every((v) => v === 1)).toBe(true);
      r.resid.forEach((v, i) => expect(v + r.seasonal[i] + r.trend[i]).toBeCloseTo(S[name][i], 12));
    }
  });

  it('сила сезонности и тренда', () => {
    for (const [name, want] of Object.entries(misc.strength)) {
      const s = strength(stl(S[name], { seasonal: 13 }));
      near([s.seasonal, s.trend], want);
    }
  });

  it('понятные ошибки', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as SeriesError).code;
      }
    };
    expect(code(() => stl(S.lx.slice(0, 24)))).toBe('short');
    expect(code(() => stl(S.lx, { seasonal: 8 }))).toBe('options');
    expect(code(() => hamiltonCycle(S.lx.slice(0, 48)))).toBe('short');
  });
});

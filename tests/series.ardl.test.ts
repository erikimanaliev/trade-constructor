import { describe, expect, it } from 'vitest';
import { boundsTest, type Case, fitArdl, selectArdl } from '@/engine/stats/ardl';
import { type SeriesError } from '@/engine/stats/matrix';
import { seasonalDummies } from '@/engine/stats/series';
import data from './fixtures/series.json';
import ref from './fixtures/series_ardl.json';

const S: Record<string, number[]> = { ...data, lx: data.x.map(Math.log), lm: data.m.map(Math.log), lusd: data.usd.map(Math.log), lbrent: data.brent.map(Math.log) };
const near = (got: ArrayLike<number>, want: ArrayLike<number>, tol = 1e-7) => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(tol * (1 + Math.abs(want[i])));
};
interface Want {
  b: number[]; se: number[]; ll: number; n: number; ic: number[]; ub: number[]; use: number[]; ci: number[]; ciSe: number[]; nd: number; f: number; p: number[]; crit: number[][];
}
type Fit = [string, string[], number, number[], Case, boolean, Want];
const season = seasonalDummies(178, { centered: true });

describe('ARDL: совпадение со statsmodels', () => {
  it('уравнение в уровнях, вид с коррекцией ошибок, долгосрочные коэффициенты', () => {
    for (const [y, xs, p, q, kase, fixed, w] of ref.fits as unknown as Fit[]) {
      const m = fitArdl(S[y], xs.map((x) => S[x]), { p, q, kase, fixed: fixed ? season : [] });
      expect(m.n).toBe(w.n);
      near(m.fit.beta, w.b);
      near(m.fit.se, w.se);
      // В statsmodels критерии считают дисперсию ошибки ещё одним параметром
      near([m.fit.ll, m.fit.aic + 2, m.fit.bic + Math.log(m.n)], [w.ll, w.ic[0], w.ic[1]]);
      near(m.ecm.b, w.ub);
      near(Array.from(m.ecm.b, (_, i) => Math.sqrt(m.ecm.cov.d[i * m.ecm.cov.cols + i])), w.use);
      // statsmodels нормирует связь на y, поэтому коэффициенты при x там с обратным знаком
      near(m.longRun.map((e) => -e.b), w.ci.slice(w.nd + 1));
      near(m.longRun.map((e) => e.se), w.ciSe.slice(w.nd + 1));
      near([m.speed.b, m.speed.se], [w.ub[w.nd], w.use[w.nd]]);
    }
  });

  it('тест границ: F, p-value и критические значения', () => {
    for (const [y, xs, p, q, kase, fixed, w] of ref.fits as unknown as Fit[]) {
      const t = boundsTest(fitArdl(S[y], xs.map((x) => S[x]), { p, q, kase, fixed: fixed ? season : [] }));
      near([t.f], [w.f]);
      near(t.p, w.p, 1e-6);
      [0, 1].forEach((i) => near(t.crit.map((c) => c.value[i]).reverse(), w.crit[i], 1e-12));
      expect(t.tCrit.length).toBe(kase % 2 ? 3 : 0);
    }
  });

  it('границы близки к таблице CI статьи 2001 года', () => {
    for (const [k, kase, rows] of ref.pss as unknown as [number, Case, number[][]][]) {
      const n = 120;
      const walk = (s: number) => {
        let v = 0;
        return Array.from({ length: n }, (_, t) => (v += Math.sin((t + 1) * (s + 1.3) * 12.9898)));
      };
      const t = boundsTest(fitArdl(walk(0), Array.from({ length: k }, (_, j) => walk(j + 1)), { p: 1, q: Array(k).fill(1), kase }));
      t.crit.forEach((c, i) => c.value.forEach((v, s) => expect(Math.abs(v - rows[2 - i][s])).toBeLessThan(0.08)));
    }
  });

  it('перебор лагов находит те же модели', () => {
    for (const [y, xs, maxP, maxQ, ic, rows, tried] of ref.select as unknown as [string, string[], number, number, string, [number, number, number[]][], number][]) {
      const s = selectArdl(S[y], xs.map((x) => S[x]), { maxP, maxQ, ic: ic === 'hqic' ? 'hq' : (ic as 'aic' | 'bic') });
      expect(s.tried).toBe(tried);
      expect(s.top.map((t) => [t.p, t.q])).toEqual(rows.map((r) => [r[1], r[2]]));
      near(s.top.map((t) => t.value), rows.map((r) => r[0]), 1e-9);
      expect([s.p, s.q]).toEqual([rows[0][1], rows[0][2]]);
    }
  });
});

describe('ARDL: свойства и отказы', () => {
  it('без лагов x уровень стоит за текущий месяц, долгосрочный коэффициент b/(1 - φ)', () => {
    const m = fitArdl(S.lx, [S.lbrent], { p: 1, q: [0] });
    expect(m.longRun[0].b).toBeCloseTo(m.fit.beta[2] / (1 - m.fit.beta[1]), 12);
    expect(m.ecm.b).toHaveLength(3);
  });
  it('понятные ошибки', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as SeriesError).code;
      }
    };
    expect(code(() => fitArdl(S.lx, [], { p: 1, q: [] }))).toBe('options');
    expect(code(() => fitArdl(S.lx, [S.lm], { p: 0, q: [1] }))).toBe('options');
    expect(code(() => fitArdl(S.lx.slice(0, 14), [S.lm.slice(0, 14)], { p: 4, q: [4] }))).toBe('short');
    expect(code(() => fitArdl(S.lx, [S.lm, S.lm.map((v) => v + 1)], { p: 1, q: [1, 1] }))).toBe('collinear');
  });
});

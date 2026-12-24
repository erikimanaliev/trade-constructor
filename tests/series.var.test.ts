import { describe, expect, it } from 'vitest';
import { type Matrix, SeriesError, toRows } from '@/engine/stats/matrix';
import { seasonalDummies } from '@/engine/stats/series';
import { decompose, fitVar, generalized, granger, instant, irf, normality, selectVar, type Var, whiteness } from '@/engine/stats/var';
import data from './fixtures/series.json';
import ref from './fixtures/series_var.json';

type Num = number[];
interface Want {
  coef: Num[]; se: Num[]; sigma: Num[]; ll: number; n: number; df: number; ic: Num; roots: Num;
  irf: Num[][]; irfSe: Num[][]; orth: Num[][]; orthSe: Num[][]; cum: Num[][]; cumSe: Num[][]; gen: Num[][]; genSe: Num[][];
  fevd: Num[][]; granger: Num[]; joint: Num; inst: Num; white: Num; whiteAdj: Num; normal: Num;
}
type Fit = [string, number, 'n' | 'c' | 'ct', boolean, Want];

const near = (got: ArrayLike<number>, want: ArrayLike<number>, tol = 1e-8) => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(tol * (1 + Math.abs(want[i])));
};
const same = (got: Matrix, want: Num[], tol?: number) => toRows(got).forEach((r, i) => near(r, want[i], tol));
const path = (got: Matrix[], want: Num[][], tol?: number) => {
  expect(got.length).toBe(want.length);
  got.forEach((m, h) => same(m, want[h], tol));
};

const d = (v: number[]) => v.slice(1).map((x, i) => Math.log(x) - Math.log(v[i]));
const SETS: Record<string, number[][]> = { v: [data.v1, data.v2, data.v3], r: [d(data.x), d(data.m), d(data.usd)] };
const season = (n: number) => seasonalDummies(n, { first: 1, centered: true });
const fit = ([name, p, trend, exog]: Fit): Var => fitVar(SETS[name], { p, trend, exog: exog ? season(SETS[name][0].length) : [] });
const fits = ref.fits as unknown as Fit[];

describe('VAR: совпадение со statsmodels', () => {
  it('коэффициенты, ошибки, правдоподобие, критерии, корни', () => {
    for (const f of fits) {
      const v = fit(f);
      const w = f[4];
      expect([v.n, v.df]).toEqual([w.n, w.df]);
      w.coef.forEach((row, r) => near(v.coef.map((b) => b[r]), row));
      w.se.forEach((row, r) => near(v.se.map((b) => b[r]), row));
      same(v.sigma, w.sigma);
      near([v.ll, v.aic, v.bic, v.hq], [w.ll, w.ic[0], w.ic[1], w.ic[2]]);
      near(v.roots, w.roots, 1e-7);
    }
  });

  it('число лагов на общей выборке', () => {
    for (const [name, trend, exog, best, ics] of ref.select as unknown as [string, 'c' | 'ct', boolean, Record<string, number>, Record<string, number[]>][]) {
      const s = selectVar(SETS[name], 8, { trend, exog: exog ? season(SETS[name][0].length) : [] });
      near(s.table.aic, ics.aic);
      near(s.table.bic, ics.bic);
      near(s.table.hq, ics.hqic);
      expect(s.best).toEqual({ aic: best.aic, bic: best.bic, hq: best.hq });
    }
  });

  it('отклики: обычные, по Холецкому, накопленные, обобщённые, с ошибками', () => {
    for (const f of fits) {
      const v = fit(f);
      const w = f[4];
      const plain = irf(v, 8, { kind: 'plain' });
      path(plain.y, w.irf);
      path(plain.se, w.irfSe, 1e-7);
      const orth = irf(v, 8);
      path(orth.y, w.orth);
      path(orth.se, w.orthSe, 1e-7);
      const cum = irf(v, 8, { cumulative: true });
      path(cum.y, w.cum);
      path(cum.se, w.cumSe, 1e-7);
      const gen = generalized(v, 8);
      path(gen.y, w.gen);
      path(gen.se, w.genSe, 1e-7);
      // decomp: ряд × шаг × источник
      decompose(v, 9).forEach((m, h) => same(m, w.fevd.map((r) => r[h])));
    }
  });

  it('причинность по Грейнджеру и одновременная связь', () => {
    for (const f of fits) {
      const v = fit(f);
      const w = f[4];
      for (const [to, from, stat, p, df2, chi2, pChi2] of w.granger) {
        const g = granger(v, to, [from]);
        near([g.f, g.p, g.df2, g.chi2, g.pChi2], [stat, p, df2, chi2, pChi2], 1e-7);
      }
      const j = granger(v, 0, [1, 2]);
      near([j.f, j.p], w.joint, 1e-7);
      const i = instant(v, 0);
      near([i.stat, i.p], w.inst, 1e-7);
    }
  });

  it('Тода-Ямамото: лишний лаг оценивается, но не проверяется', () => {
    const logs = [data.x, data.m, data.usd].map((v) => v.map(Math.log));
    for (const [p, extra, to, from, stat, pv] of ref.ty) {
      const g = granger(fitVar(logs, { p: p + extra }), to, [from], p);
      near([g.chi2, g.pChi2], [stat, pv], 1e-6);
    }
  });

  it('остатки: автокорреляция и нормальность', () => {
    for (const f of fits) {
      const v = fit(f);
      const w = f[4];
      const a = whiteness(v, 10, false);
      const b = whiteness(v, 10);
      const c = normality(v);
      near([a.stat, a.p, b.stat, b.p, c.stat, c.p], [...w.white, ...w.whiteAdj, ...w.normal], 1e-7);
    }
  });
});

describe('VAR: свойства и отказы', () => {
  const v = fitVar(SETS.v, { p: 2 });
  it('доли в разложении дисперсии в сумме дают единицу', () => {
    for (const m of decompose(v, 12)) for (const r of toRows(m)) expect(r.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
  });
  it('обобщённый отклик не зависит от порядка рядов', () => {
    const [a, b, c] = SETS.v;
    const other = generalized(fitVar([c, a, b], { p: 2 }), 6);
    generalized(v, 6).y.forEach((m, h) => {
      const [x, y] = [toRows(m), toRows(other.y[h])];
      near([x[0][1], x[1][2], x[2][0]], [y[1][2], y[2][0], y[0][1]], 1e-10);
    });
  });
  it('понятные ошибки', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as SeriesError).code;
      }
    };
    expect(code(() => fitVar(SETS.v.map((x) => x.slice(0, 20)), { p: 6 }))).toBe('short');
    expect(code(() => fitVar([data.v1, data.v1.map((x) => x * 2)], { p: 1 }))).toBe('collinear');
    expect(code(() => whiteness(v, 2))).toBe('options');
    expect(code(() => fitVar(SETS.v, { p: 1.5 }))).toBe('options');
  });
});

import { describe, expect, it } from 'vitest';
import { ols, ones, SeriesError } from '@/engine/stats/matrix';
import { acf, archTest, breuschGodfrey, difference, durbinWatson, lag, ljungBox, pacf, seasonalDummies, solid } from '@/engine/stats/series';
import data from './fixtures/series.json';
import misc from './fixtures/series_misc.json';

const near = (got: ArrayLike<number>, want: ArrayLike<number | null>, tol = 1e-9) => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) {
    if (want[i] === null) expect(got[i]).toBeNaN();
    else expect(Math.abs(got[i] - want[i]!)).toBeLessThan(tol * (1 + Math.abs(want[i]!)));
  }
};

describe('автокорреляция: совпадение со statsmodels', () => {
  const lx = data.x.map(Math.log);
  const x = [ones(data.y.length), Float64Array.from(data.x1), Float64Array.from(data.x2)];
  const e = ols(data.y, x).resid;

  it('АКФ с полосой Бартлетта и с делителем n - k', () => {
    const a = acf(lx, 24);
    near(a.r, misc.acf.r);
    const z = 1.959963984540054;
    misc.acf.ci.forEach(([lo, hi], k) => {
      if (k) near([a.r[k] - z * a.se[k], a.r[k] + z * a.se[k]], [lo, hi]);
    });
    near(acf(lx, 24, true).r, misc.acf.adj);
  });

  it('частная АКФ: обычная и с делителем n - k', () => {
    near(pacf(lx, 24), misc.pacf.ywm);
    near(pacf(lx, 24), misc.pacf.ldb);
    near(pacf(lx, 24, true), misc.pacf.ywadjusted);
  });

  it('Льюнг-Бокс со степенями свободы за вычетом параметров', () => {
    const r = ljungBox(e, 12, 2);
    near(r.map((v) => v.stat), misc.lb.map((v) => v[0]));
    near(r.map((v) => v.p), misc.lb.map((v) => v[1]));
  });

  it('Дарбин-Уотсон, Бройш-Годфри, ARCH-LM', () => {
    near([durbinWatson(e)], [misc.dw]);
    [1, 4, 12].forEach((q, i) => {
      const r = breuschGodfrey(e, x, q);
      near([r.lm, r.p, r.f, r.pF], misc.bg[i]);
    });
    [1, 5].forEach((q, i) => {
      const r = archTest(e, q);
      near([r.lm, r.p, r.f, r.pF], misc.arch[i]);
    });
  });
});

describe('сдвиги и сезонность', () => {
  it('сезонные переменные начинаются с нужного месяца', () => {
    const rows = (c: Float64Array[], n: number) => Array.from({ length: n }, (_, t) => c.map((v) => v[t]));
    rows(seasonalDummies(30, { first: 3 }), 14).forEach((r, t) => near(r, misc.seasonal.plain[t]));
    rows(seasonalDummies(10, { period: 4, first: 1, centered: true }), 10).forEach((r, t) => near(r, misc.seasonal.centered[t]));
  });
  it('лаг и приросты стоят на своих местах', () => {
    const y = Float64Array.from([1, 4, 9, 16, 25]);
    expect([...lag(y, 1)]).toEqual([1, 4, 9, 16]);
    expect([...lag(y, 1, 3)]).toEqual([9, 16]);
    expect([...difference(y)]).toEqual([3, 5, 7, 9]);
    expect([...difference(y, 2)]).toEqual([2, 2, 2]);
    expect([...difference(y, 1, 3)]).toEqual([15, 21]);
  });
  it('самый длинный отрезок без пропусков', () => {
    const a = [NaN, 1, 2, 3, NaN, 5, 6, 7, 8, 9];
    const b = [1, 1, 1, 1, 1, 1, 1, 1, 1, NaN];
    expect(solid([a, b])).toEqual({ from: 5, to: 9, holes: 3 });
    expect(solid([[NaN, NaN]])).toEqual({ from: 0, to: 0, holes: 2 });
  });
  it('лагов не больше, чем позволяет ряд', () => {
    expect(() => acf([1, 2, 4, 3], 4)).toThrow(SeriesError);
  });
});

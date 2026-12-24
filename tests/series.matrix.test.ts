import { describe, expect, it } from 'vitest';
import { bisect, checkSeries, cholesky, determinant, eigenvalues, fromRows, identity, inverse, jointZero, leastSquares, multiply, ols, ones, SeriesError, symEigen, toRows, transpose, trend, wald } from '@/engine/stats/matrix';
import data from './fixtures/series.json';
import misc from './fixtures/series_misc.json';

const near = (got: ArrayLike<number>, want: ArrayLike<number>, tol = 1e-9) => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(tol * (1 + Math.abs(want[i])));
};
const flat = (a: { d: Float64Array }) => a.d;

/** Псевдослучайная матрица без библиотек: проверяем тождества, а не числа. */
function sample(n: number, m = n, seed = 1) {
  let s = seed;
  const next = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  return fromRows(Array.from({ length: n }, () => Array.from({ length: m }, next)));
}

describe('линейная алгебра', () => {
  it('обращает матрицу и считает определитель', () => {
    const a = sample(7);
    near(flat(multiply(a, inverse(a))), flat(identity(7)), 1e-12);
    expect(determinant(fromRows([[2, 1, 0], [1, 3, 1], [0, 1, 4]]))).toBeCloseTo(18, 12);
    expect(determinant(a) * determinant(inverse(a))).toBeCloseTo(1, 10);
  });

  it('раскладывает симметричную матрицу по Холецкому и по собственным векторам', () => {
    const g = sample(9, 6, 3);
    const a = multiply(transpose(g), g);
    const l = cholesky(a);
    near(flat(multiply(l, transpose(l))), flat(a), 1e-13);
    const { values, vectors } = symEigen(a);
    const back = multiply(multiply(vectors, fromRows(Array.from(values, (v, i) => Array.from(values, (_, j) => (i === j ? v : 0))))), transpose(vectors));
    near(flat(back), flat(a), 1e-12);
    expect([...values]).toEqual([...values].sort((x, y) => y - x));
  });

  it('находит комплексные собственные числа', () => {
    // Сопровождающая матрица многочлена (x-2)(x+3)(x²-2x+5)(x-0,5): корни известны заранее
    const roots = [2, -3, 0.5];
    let c = [1];
    const times = (q: number[]) => {
      const out = new Array(c.length + q.length - 1).fill(0);
      c.forEach((a, i) => q.forEach((b, j) => (out[i + j] += a * b)));
      c = out;
    };
    roots.forEach((r) => times([1, -r]));
    times([1, -2, 5]);
    const n = c.length - 1;
    const m = fromRows(Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === 0 ? -c[j + 1] : i === j + 1 ? 1 : 0))));
    const e = eigenvalues(m).sort((a, b) => a.re - b.re || a.im - b.im);
    near(e.map((v) => v.re), [-3, 0.5, 1, 1, 2], 1e-11);
    near(e.map((v) => v.im), [0, 0, -2, 2, 0], 1e-11);
  });

  it('сумма и произведение собственных чисел совпадают со следом и определителем', () => {
    for (const n of [2, 3, 5, 12, 30]) {
      const a = sample(n, n, n + 11);
      const e = eigenvalues(a);
      expect(e).toHaveLength(n);
      expect(e.reduce((s, v) => s + v.re, 0)).toBeCloseTo(toRows(a).reduce((s, r, i) => s + r[i], 0), 10);
      const prod = e.reduce((s, v) => ({ re: s.re * v.re - s.im * v.im, im: s.re * v.im + s.im * v.re }), { re: 1, im: 0 });
      expect(prod.re / determinant(a)).toBeCloseTo(1, 9);
      expect(e.reduce((s, v) => s + v.im, 0)).toBeCloseTo(0, 10);
    }
  });
});

describe('МНК', () => {
  const y = Float64Array.from(data.y);
  const x = [ones(y.length), Float64Array.from(data.x1), Float64Array.from(data.x2)];
  const f = misc.ols;

  it('совпадает со statsmodels', () => {
    const r = ols(y, x);
    near(r.beta, f.b, 1e-11);
    near(r.se, f.se, 1e-11);
    near(r.p, f.p, 1e-10);
    near([r.ll, r.aic, r.bic, r.r2, r.r2adj, r.s2], [f.ll, f.aic, f.bic, f.r2, f.adj, f.s2], 1e-11);
  });

  it('ошибки Ньюи-Веста совпадают со statsmodels', () => {
    const r = ols(y, x, { hac: 4 });
    near(r.se, f.hac, 1e-10);
    near(r.p, f.hacP, 1e-9);
    near(ols(y, x, { hac: 4, correct: true }).se, f.hacCorr, 1e-10);
  });

  it('совместная проверка одного коэффициента равна квадрату его t', () => {
    const r = ols(y, x);
    const w = jointZero(r, [1]);
    expect(w.f).toBeCloseTo(r.t[1] ** 2, 9);
    expect(w.p).toBeCloseTo(r.p[1], 10);
    // Проверка b1 = b1 даёт ноль
    expect(wald(r.beta, r.cov, fromRows([[0, 1, 0]]), r.df, [r.beta[1]]).f).toBeCloseTo(0, 12);
  });

  it('не теряет точность, когда масштабы столбцов различаются в миллиарды раз', () => {
    const a = ols(y, x);
    const b = ols(y, [x[0], x[1].map((v) => v * 1e9), x[2].map((v) => v * 1e-9)]);
    expect((b.beta[1] * 1e9) / a.beta[1]).toBeCloseTo(1, 11);
    expect((b.beta[2] * 1e-9) / a.beta[2]).toBeCloseTo(1, 11);
    expect(b.ssr / a.ssr).toBeCloseTo(1, 12);
  });

  it('остатки ортогональны всем столбцам, несколько рядов считаются разом', () => {
    const r = leastSquares(x, [y, x[1].map((v, i) => 2 - v + y[i])]);
    for (const e of r.resid) for (const c of x) expect(Math.abs(e.reduce((s, v, i) => s + v * c[i], 0))).toBeLessThan(1e-9);
    expect(r.coef[1][0]).toBeCloseTo(r.coef[0][0] + 2, 11);
    expect(r.coef[1][1]).toBeCloseTo(r.coef[0][1] - 1, 11);
  });
});

describe('понятные ошибки', () => {
  const code = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      expect(e).toBeInstanceOf(SeriesError);
      expect((e as SeriesError).message).toMatch(/[а-я]/);
      return (e as SeriesError).code;
    }
    return 'нет ошибки';
  };
  it('пропуск, постоянный ряд, короткий ряд, повтор переменных', () => {
    expect(code(() => checkSeries([1, NaN, 3]))).toBe('missing');
    expect(code(() => checkSeries([1, -Infinity, 3]))).toBe('missing');
    expect(code(() => checkSeries([2, 2, 2]))).toBe('constant');
    expect(code(() => checkSeries([1, 2], 5))).toBe('short');
    const t = trend(20);
    expect(code(() => ols(t, [ones(20), t, t.map((v) => 3 * v - 1)]))).toBe('collinear');
    expect(code(() => ols([1, 2], [ones(2), [1, 3]]))).toBe('short');
  });
  it('корень делением пополам', () => {
    expect(bisect((v) => v * v - 2, 0, 2)).toBeCloseTo(Math.SQRT2, 14);
    expect(bisect((v) => 1 - v, 0, 3)).toBeCloseTo(1, 14);
  });
});

import { describe, expect, it } from 'vitest';
import { argmaxTail, baiPerron, breakDates, chow, cusum, cusumOls, recursiveResiduals, supF, supFTail } from '@/engine/stats/breaks';
import { ols, ones, type SeriesError, trend } from '@/engine/stats/matrix';
import { seasonalDummies } from '@/engine/stats/series';
import ref from './fixtures/series_breaks.json';
import data from './fixtures/series.json';

const near = (got: ArrayLike<number>, want: ArrayLike<number>, tol = 1e-8) => {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(tol * (1 + Math.abs(want[i])));
};
const S: Record<string, number[]> = { ...data, lm: data.m.map(Math.log), nile: ref.nile, steps: ref.steps, yoy: ref.yoy };
const X = [ones(150), Float64Array.from(data.x1), Float64Array.from(data.x2)];
/** Модель для каждого ряда эталона: что меняется и что остаётся общим */
const model = (name: string) => {
  const n = S[name].length;
  if (name === 'y') return { x: X, fixed: [] };
  return name === 'lm' ? { x: [ones(n), trend(n)], fixed: seasonalDummies(n, { centered: true }) } : { x: [ones(n)], fixed: [] };
};

describe('разрыв в одну дату', () => {
  it('тест Чоу, обычный и с HAC', () => {
    for (const [at, f, p] of ref.chow) near([chow(data.y, X, at).f, chow(data.y, X, at).p], [f, p]);
    for (const [at, f, p] of ref.chowHac) near([chow(data.y, X, at, { cov: { hac: 4 } }).f, chow(data.y, X, at, { cov: { hac: 4 } }).p], [f, p]);
  });

  it('sup F: вся кривая, дата, p-value', () => {
    for (const [cols, hac, from, path, at, f, p] of ref.supf as [number[], boolean, number, number[], number, number, number][]) {
      const r = supF(data.y, cols.map((c) => X[c]), { fixed: X.filter((_, i) => !cols.includes(i)), cov: hac ? { hac: 4 } : 'classic' });
      near(r.path, path);
      expect([r.from, r.at]).toEqual([from, at]);
      near([r.f, r.p], [f, p], 1e-6);
    }
  });

  it('распределение sup F: точное решение и крайние случаи', () => {
    for (const [c, q, trim, p] of ref.supfDist) expect(Math.abs(supFTail(c, q, trim) - p)).toBeLessThan(2e-7);
    for (const [q, crit] of ref.supfCrit as [number, number[]][]) crit.forEach((c, i) => expect(Math.abs(supFTail(q * c, q) - [0.1, 0.05, 0.01][i])).toBeLessThan(2e-7));
    // Одна дата вместо перебора: обычный хи-квадрат с двумя степенями свободы
    expect(supFTail(6, 2, 0.5)).toBeCloseTo(Math.exp(-3), 8);
    expect(supFTail(5000, 3)).toBe(0);
    expect(supFTail(0.01, 1)).toBeCloseTo(1, 6);
  });
});

describe('Бай и Перрон', () => {
  it('разбиения, критерии и тесты совпадают с перебором всех вариантов', () => {
    for (const [name, hac, w] of ref.bp as unknown as [string, number, { h: number; parts: [number[], number, number, number][]; wald: number[]; steps: ([number, number, number] | null)[] }][]) {
      const { x, fixed } = model(name);
      const r = baiPerron(S[name], x, { fixed, cov: hac ? { hac } : 'classic' });
      expect(r.h).toBe(w.h);
      w.parts.forEach(([at, ssr, bic, lwz], m) => {
        expect(r.parts[m].at).toEqual(at);
        near([r.parts[m].ssr, r.parts[m].bic, r.parts[m].lwz], [ssr, bic, lwz]);
        if (m) near([r.parts[m].f], [w.wald[m - 1]], 1e-7);
      });
      w.steps.forEach((s, l) => {
        if (!s) return expect(r.steps[l]).toBeNull();
        expect(r.steps[l]!.at).toBe(s[1]);
        near([r.steps[l]!.f], [s[0]], 1e-7);
        expect(Math.abs(r.steps[l]!.p - s[2])).toBeLessThan(1e-6);
      });
      expect(r.ud.stat).toBe(x.length * Math.max(...r.parts.map((p) => p.f)));
    }
  });

  it('число разрывов: Нил один, ступени три', () => {
    const nile = baiPerron(ref.nile, [ones(100)]);
    expect(nile.count).toEqual({ test: 1, bic: 1, lwz: 1 });
    // Первый шаг с HAC два сдвига в разные стороны не видит, UDmax видит
    const steps = baiPerron(ref.steps, [ones(150)], { cov: { hac: 4 } });
    expect(steps.steps[0]!.p).toBeGreaterThan(0.1);
    expect(steps.count).toEqual({ test: 3, bic: 3, lwz: 3 });
    // Связь соседних месяцев похожа на разрывы: x1 это AR(1) с постоянным средним. Лаг в модели её снимает, HAC нет
    expect(baiPerron(data.x1, [ones(150)], { cov: { hac: 4 } }).count.test).toBeGreaterThan(0);
    expect(baiPerron(data.x1.slice(1), [ones(149)], { fixed: [data.x1.slice(0, -1)] }).count).toEqual({ test: 0, bic: 0, lwz: 0 });
  });

  it('место максимума блуждания: формула Бая против численного интеграла', () => {
    for (const [x, xi, phi, left, right] of ref.argmax) {
      near([argmaxTail(x, xi, phi)], [right], 1e-9);
      near([argmaxTail((x * xi * xi) / phi, 1 / xi, 1 / phi)], [left], 1e-9);
    }
    expect(argmaxTail(0, 0.4, 1.6)).toBeCloseTo(0.8, 12);
    // Большие показатели не переполняются, и на границе двух формул нет скачка
    const at = (a: number) => argmaxTail((2 * a) / 1.05, 0.05, 1);
    expect(Math.abs(at(499.99) - 2 * at(499.98) + at(499.97))).toBeLessThan(1e-9);
    expect(Math.abs(at(500.01) - 2 * at(500) + at(499.99))).toBeLessThan(1e-8);
  });

  it('интервалы для дат', () => {
    for (const [name, lags, rows] of ref.dates as [string, number, number[][]][]) {
      const { x, fixed } = model(name);
      const r = breakDates(S[name], x, rows.map((v) => v[0]), { fixed, lags });
      expect(r.map((d) => [d.at, d.lo, d.hi])).toEqual(rows.map((v) => v.slice(0, 3)));
    }
  });
});

describe('CUSUM', () => {
  it('рекурсивные остатки и граница', () => {
    near(recursiveResiduals(data.y, X), ref.cusum.w);
    const r = cusum(data.y, X);
    near(r.path, ref.cusum.path);
    // В statsmodels граница отстаёт на один месяц; у авторов в последнем месяце она равна утроенной начальной
    near(r.band.slice(0, -1), ref.cusum.bound.slice(1));
    expect(r.band[146] / (0.948 * Math.sqrt(147))).toBeCloseTo(3, 12);
    expect(r.stat).toBeGreaterThan(0);
  });
  it('первые месяцы, где сезонность ещё не определена, пропускаются', () => {
    const cols = [ones(178), ...seasonalDummies(178)];
    const w = recursiveResiduals(data.m, cols);
    expect(w).toHaveLength(178 - 12);
    const fit = ols(data.m, cols);
    expect(w.reduce((s, v) => s + v * v, 0) / fit.ssr).toBeCloseTo(1, 9);
  });
  it('по обычным остаткам', () => {
    const r = cusumOls(ols(data.y, X).resid, 3);
    near([r.stat, r.p], ref.cusumOls);
  });
});

describe('отказы', () => {
  it('понятные ошибки', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as SeriesError).code;
      }
    };
    expect(code(() => chow(data.y, X, 3))).toBe('short');
    expect(code(() => chow(data.y, X, 147))).toBe('short');
    expect(code(() => baiPerron(data.y.slice(0, 20), [ones(20)]))).toBe('short');
    expect(code(() => baiPerron(data.y.slice(0, 40), X.map((c) => c.slice(0, 40)), { fixed: seasonalDummies(40) }))).toBe('short');
    expect(code(() => baiPerron(ones(60), [ones(60)]))).toBe('constant');
  });
});

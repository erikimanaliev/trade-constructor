import { describe, expect, test } from 'vitest';
import { normalCdf, tQuantile, tTwoSided } from '@/engine/stats/dist';
import { fit } from '@/engine/stats/fit';
import ref from './fixtures/stats.json';

const { data } = ref;
const col = (a: number[]) => Float64Array.from(a);
const ly = Float64Array.from(data.y, Math.log);
const x = [{ name: 'x1', v: col(data.x1) }, { name: 'x2', v: col(data.x2) }];
const fe = [{ name: 'i', id: data.i }, { name: 'j', id: data.j }];
const cov = { kind: 'hc1' } as const;
const near = (got: ArrayLike<number>, want: number[], digits: number) =>
  want.forEach((w, n) => expect(got[n]).toBeCloseTo(w, digits));

describe('распределения', () => {
  test('функция нормального распределения совпадает со scipy', () => {
    for (const [z, p] of ref.normalCdf) expect(normalCdf(z)).toBeCloseTo(p, 9);
  });
  test('двусторонний p-value Стьюдента совпадает со scipy', () => {
    for (const [t, df, p] of ref.tTwoSided) expect(tTwoSided(t, df)).toBeCloseTo(p, 9);
  });
  test('квантиль Стьюдента для 95% интервала совпадает со scipy', () => {
    for (const [df, q] of ref.tQuantile) expect(tQuantile(0.975, df)).toBeCloseTo(q, 5);
  });
});

describe('МНК', () => {
  test('коэффициенты и робастные ошибки HC1 совпадают со statsmodels', () => {
    const r = fit({ y: ly, x, method: 'ols', cov });
    near(r.beta, ref.ols.beta, 9);
    near(r.se, ref.ols.se, 9);
    near(r.p, ref.ols.p, 9);
    expect(r.r2).toBeCloseTo(ref.ols.r2, 9);
    expect(r.ci[1][0]).toBeCloseTo(ref.ols.ci[1][0], 6);
  });
  test('фиксированные эффекты через центрирование дают то же, что фиктивные переменные', () => {
    const r = fit({ y: ly, x, method: 'ols', fe, cov });
    near(r.beta, ref.olsFe.beta, 8);
    near(r.se, ref.olsFe.se, 8);
    expect(r.r2).toBeCloseTo(ref.olsFe.r2, 8);
  });
  test('совпадающие столбцы не ломают расчёт: лишний выбрасывается и назван', () => {
    const r = fit({ y: ly, x: [{ name: 'a', v: col(data.x1) }, { name: 'b', v: col(data.x1) }], method: 'ols', cov });
    expect(r.dropped).toEqual(['b']);
    expect(r.names).toEqual(['const', 'a']);
  });
});

describe('PPML', () => {
  test('совпадает с пуассоновской GLM из statsmodels, нули участвуют', () => {
    const r = fit({ y: col(data.yz), x, method: 'ppml', cov });
    near(r.beta, ref.ppml.beta, 7);
    near(r.se, ref.ppml.se, 6);
    near(r.fitted, ref.ppml.mu, 5);
    expect(r.converged).toBe(true);
  });
  test('с фиксированными эффектами совпадает с GLM на фиктивных переменных', () => {
    const r = fit({ y: col(data.yz), x, method: 'ppml', fe, cov });
    near(r.beta, ref.ppmlFe.beta, 6);
    near(r.se, ref.ppmlFe.se, 5);
    near(r.fitted, ref.ppmlFe.mu, 4);
  });
});

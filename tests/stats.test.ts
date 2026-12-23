import { describe, expect, test } from 'vitest';
import { normalCdf, tQuantile, tTwoSided } from '@/engine/stats/dist';
import { ols, ppml } from '@/engine/stats/regression';
import ref from './fixtures/stats.json';

const { data } = ref;
const col = (a: number[]) => Float64Array.from(a);
const one = new Float64Array(data.y.length).fill(1);
const ly = Float64Array.from(data.y, Math.log);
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
    const r = ols(ly, [one, col(data.x1), col(data.x2)]);
    near(r.beta, ref.ols.beta, 9);
    near(r.se, ref.ols.se, 9);
    near(r.p, ref.ols.p, 9);
    expect(r.r2).toBeCloseTo(ref.ols.r2, 9);
    expect(r.ci[1][0]).toBeCloseTo(ref.ols.ci[1][0], 6);
  });
  test('фиксированные эффекты через центрирование дают то же, что фиктивные переменные', () => {
    const r = ols(ly, [col(data.x1), col(data.x2)], { fe: [data.i, data.j] });
    near(r.beta, ref.olsFe.beta, 8);
    near(r.se, ref.olsFe.se, 8);
    expect(r.r2).toBeCloseTo(ref.olsFe.r2, 8);
  });
  test('совпадающие столбцы не ломают расчёт: лишний выбрасывается и назван', () => {
    const r = ols(ly, [one, col(data.x1), col(data.x1)], { names: ['c', 'a', 'b'] });
    expect(r.dropped).toEqual(['b']);
    expect(r.names).toEqual(['c', 'a']);
  });
});

describe('PPML', () => {
  test('совпадает с пуассоновской GLM из statsmodels, нули участвуют', () => {
    const r = ppml(col(data.yz), [one, col(data.x1), col(data.x2)]);
    near(r.beta, ref.ppml.beta, 7);
    near(r.se, ref.ppml.se, 6);
    near(r.fitted, ref.ppml.mu, 5);
    expect(r.converged).toBe(true);
  });
  test('с фиксированными эффектами совпадает с GLM на фиктивных переменных', () => {
    const r = ppml(col(data.yz), [col(data.x1), col(data.x2)], { fe: [data.i, data.j] });
    near(r.beta, ref.ppmlFe.beta, 6);
    near(r.se, ref.ppmlFe.se, 5);
    near(r.fitted, ref.ppmlFe.mu, 4);
  });
});

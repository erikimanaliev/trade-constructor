import { describe, expect, test } from 'vitest';
import type { Cov } from '@/engine/stats/api';
import { quantile, sameSlopes } from '@/engine/stats/quantile';
import file from './fixtures/quantile.json';

const data = file.data as Record<string, number[]>;
const col = (name: string) => ({ name, v: Float64Array.from(data[name]) });
const near = (got: number, want: number, tol: number) => expect(Math.abs(got / want - 1), `${got} вместо ${want}`).toBeLessThan(tol);
const run = (tau: number, cov: Cov = { kind: 'hc1' }, fe: string[] = []) => quantile({ y: col('y').v, x: ['x', 'w', 'b'].map(col), tau, fe: fe.map((name) => ({ name, id: data[name] })), cov });
type Ref = { beta: Record<string, number>; se: Record<string, number>; r1: number; fe: Record<string, number>; cluster: Record<string, number> };
const ref = (tau: number) => (file.ref as unknown as Record<string, Ref>)[tau];

describe.each([0.1, 0.5, 0.9])('квантиль %f против quantreg и pyfixest', (tau) => {
  test('коэффициенты, ядерные ошибки и псевдо-R²', () => {
    const o = run(tau);
    expect(o.converged).toBe(true);
    o.names.forEach((name, k) => {
      const at = name === 'const' ? '(Intercept)' : name;
      near(o.beta[k], ref(tau).beta[at], 1e-7);
      near(o.se[k], ref(tau).se[at], 1e-6);
    });
    near(o.r2pseudo!, ref(tau).r1, 1e-9);
  });
  test('ошибки по группам', () => {
    const o = run(tau, { kind: 'cluster', by: [data.g] });
    o.names.forEach((name, k) => near(o.se[k], ref(tau).cluster[name === 'const' ? '(Intercept)' : name], 1e-6));
  });
  test('фиксированные эффекты дают то же, что отдельные переменные', () => {
    const o = run(tau, { kind: 'hc1' }, ['h']);
    o.names.forEach((name, k) => near(o.beta[k], ref(tau).fe[name], 1e-6));
  });
});

test('равенство коэффициентов на двух квантилях, как anova.rq', () => {
  const [a, b] = [run(0.1), run(0.9)];
  const { same } = file.ref;
  same.name.forEach((name, k) => {
    const o = sameSlopes(a, b, [name], { kind: 'hc1' })!;
    near(o.stat, same.stat[k], 1e-5);
  });
});

test('равенство коэффициентов с двумя группировками', () => {
  const cov: Cov = { kind: 'cluster', by: [data.g, data.h] };
  const [a, b] = [run(0.1, cov), run(0.9, cov)];
  for (const [name, want] of Object.entries(file.ref.both)) {
    const o = sameSlopes(a, b, [name], cov)!;
    near(o.stat, want.stat, 1e-5);
    near(o.p, want.p, 1e-5);
  }
});

test('квантиль вне отрезка и лишний вид ошибок не принимаются', () => {
  expect(() => run(1)).toThrow(/больше 0/);
  expect(() => run(0.5, { kind: 'classic' })).toThrow(/два вида ошибок/);
});

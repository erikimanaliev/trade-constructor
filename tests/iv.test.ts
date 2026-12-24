import { describe, expect, test } from 'vitest';
import type { Cov } from '@/engine/stats/api';
import { fit } from '@/engine/stats/fit';
import ref from './fixtures/iv.json';

const data = ref.data as Record<string, number[]>;
const col = (name: string) => ({ name, v: Float64Array.from(data[name]) });
const near = (got: number | undefined, want: number, tol: number) => expect(Math.abs(got! / want - 1), `${got} вместо ${want}`).toBeLessThan(tol);

const cov = (text: string): Cov => {
  const [kind, arg] = text.split(':');
  return (kind === 'cluster' ? { kind, by: [data[arg]] } : kind === 'hac' ? { kind, lags: +arg } : { kind }) as Cov;
};
const run = (c: { z: string[]; fe: string[]; cov: string }) => fit({ y: col('y').v, x: [col('x'), col('w')], endog: ['x'], z: c.z.map(col), fe: c.fe.map((name) => ({ name, id: data[name] })), method: 'iv', cov: cov(c.cov) });

describe('двухшаговый МНК против linearmodels, pyfixest и statsmodels', () => {
  test.each(ref.cases.map((c) => [`${c.z.join('+')} | ${c.fe.join('+')}, ${c.cov}`, c] as const))('%s', (_, c) => {
    const r = run(c);
    r.names.forEach((name, a) => {
      near(r.beta[a], (c.want.beta as Record<string, number>)[name], 1e-8);
      near(r.se[a], (c.want.se as Record<string, number>)[name], 1e-8);
    });
    near(r.first![0].f, c.want.f, 1e-7);
    near(r.endogeneity!.stat, c.want.dwh, 1e-6);
    const over = (c.want as { over?: number }).over;
    if (over === undefined) expect(r.overid).toBeUndefined();
    else near(r.overid!.stat, over, 1e-6);
  });

  test('инструмент, который выражается через другие переменные, не принимается', () => {
    expect(() => run({ z: ['w'], fe: [], cov: 'hc1' })).toThrow(/полностью выражаются/);
    expect(() => run({ z: ['z1'], fe: [], cov: 'hc3' })).toThrow(/HC3/);
  });
});

import { describe, expect, test } from 'vitest';
import type { Cov, FitInput } from '@/engine/stats/api';
import { fit } from '@/engine/stats/fit';
import old from './fixtures/stats.json';
import ref from './fixtures/fit.json';

/** Относительное расхождение с эталоном не больше tol */
export const close = (got: ArrayLike<number>, want: (number | null)[], tol: number) =>
  want.forEach((w, q) => {
    if (w === null) return;
    expect(Math.abs(got[q] - w) / Math.max(Math.abs(w), 1e-300), `№${q}: ${got[q]} вместо ${w}`).toBeLessThan(tol);
  });

const data = ref.data as Record<string, number[]>;
const col = (name: string) => Float64Array.from(data[name]);

function cov(text: string): Cov {
  const [kind, arg] = text.split(':');
  if (kind === 'cluster') return { kind, by: arg.split('+').map((c) => data[c]) };
  if (kind === 'hac') return { kind, lags: +arg };
  if (kind === 'dk') return { kind, time: data.t, lags: +arg };
  return { kind } as Cov;
}

const input = (c: (typeof ref.cases)[number]): FitInput => ({
  y: col(c.y),
  x: c.x.map((name) => ({ name, v: col(name) })),
  fe: c.fe.map((name) => ({ name, id: data[name] })),
  method: c.method as 'ols' | 'ppml',
  cov: cov(c.cov),
});

describe('fit() против pyfixest, statsmodels и linearmodels', () => {
  test.each(ref.cases.map((c) => [`${c.name}: ${c.method} ~ ${c.x.join(' + ')} | ${c.fe.join(' + ')}, ${c.cov}`, c] as const))('%s', (_, c) => {
    const r = fit(input(c));
    const w = c.want as Record<string, never> & { names: string[]; beta: number[]; se: (number | null)[]; p: number[]; ci: number[][]; n: number };
    expect(r.names).toEqual(w.names.map((x) => (x === 'Intercept' ? 'const' : x)));
    expect(r.n).toBe(w.n);
    const tol = c.method === 'ppml' ? 1e-7 : 1e-9;
    close(r.beta, w.beta, tol);
    close(r.se, w.se, tol);
  });
});

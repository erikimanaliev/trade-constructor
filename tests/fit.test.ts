import { describe, expect, test } from 'vitest';
import type { Cov, FitInput } from '@/engine/stats/api';
import { fit } from '@/engine/stats/fit';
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
    const w = c.want as unknown as { names: string[]; beta: number[]; se: (number | null)[]; p: number[]; ci: number[][]; n: number };
    expect(r.names).toEqual(w.names.map((x) => (x === 'Intercept' ? 'const' : x)));
    expect(r.n).toBe(w.n);
    const tol = c.method === 'ppml' ? 1e-7 : 1e-9;
    close(r.beta, w.beta, tol);
    close(r.se, w.se, tol);
  });
});

test('две группировки: все дисперсии больше нуля, а матрица нет', () => {
  // Без исправления ошибка при x была бы 0,184. Эталон: feols(y ~ x + z, vcov = ~ a + b), fixest 0.14.2 в R
  const id = (f: (r: number) => number) => Array.from({ length: 20 }, (_, r) => f(r));
  const v = (...a: number[]) => Float64Array.from(a);
  const r = fit({
    y: v(-3.1, 0.3, 0.1, 1, -1.3, 4.1, -0.3, -0.1, 0, 0.7, -1.1, 3.2, -2.8, 2.3, 0, -4.1, -1.2, 3, 1.4, 2.2),
    x: [
      { name: 'x', v: v(-0.9, 0.2, 1.6, -1.1, -0.1, 0.1, 0.7, -0.2, 2, -0.1, 0.4, 1, -0.4, -1, 1.8, -2.3, 0.9, 0, 1, 0.4) },
      { name: 'z', v: v(2.6, -0.2, 3.1, 4, 0.5, -1.5, 2, 1.4, 1.3, 1.3, 2.2, 2.3, 1.6, 0.7, 0.7, 1.4, -1.2, 0.1, 0.9, 1.8) },
    ],
    method: 'ols',
    cov: { kind: 'cluster', by: [id((q) => q % 4), id((q) => Math.floor(q / 4))] },
  });
  close(r.se, [1.226157091957, 0.40174652564, 0.584974175654], 1e-9);
});

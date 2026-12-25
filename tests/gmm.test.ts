import { describe, expect, test } from 'vitest';
import { gmm, type GmmInput } from '@/engine/stats/gmm';
import file from './fixtures/gmm.json';

const data = file.data as Record<string, number[]>;
const col = (name: string) => ({ name, v: Float64Array.from(data[name]) });
const near = (got: number, want: number, tol = 1e-6) => expect(Math.abs(got / want - 1), `${got} вместо ${want}`).toBeLessThan(tol);
const y = col('y');
const key = (i: number, t: number) => i * 10000 + t;
const at = new Map(data.id.map((i, r) => [key(i, data.year[r]), r]));
const past = Float64Array.from(data.id, (i, r) => y.v[at.get(key(i, data.year[r] - 1)) ?? -1] ?? NaN);

const run = (c: { depth: number; deep: string[]; years: boolean; system: boolean; wide: boolean }, more: Partial<GmmInput> = {}) =>
  gmm({
    y: y.v, x: [{ name: 'L.y', v: past }, col('x'), col('z')], unit: data.id, time: data.year, use: past.map((v) => (Number.isFinite(v) ? 1 : 0)),
    deep: c.deep.map(col), outer: ['x', 'z'].filter((n) => !c.deep.includes(n)), years: c.years, system: c.system, depth: c.depth, collapse: !c.wide, ...more,
  });

describe('динамическая панель против pydynpd и plm', () => {
  test.each(file.cases.map((c) => [`${c.system ? 'системный' : 'разностный'}, ${c.deep.join('+')}, глубина ${c.depth}${c.years ? ', годы' : ''}${c.wide ? ', инструмент на год' : ''}`, c] as const))('%s', (_, c) => {
    const o = run(c);
    ['L.y', 'x', 'z', ...(c.system ? ['const'] : [])].forEach((name, k) => {
      const q = o.names.indexOf(name);
      near(o.beta[q], c.want.beta[k]);
      near(o.se[q], c.want.se[k]);
    });
    expect(o.instruments).toBe(c.want.instruments);
    expect(o.hansen!.df).toBe(c.want.df);
    near(o.hansen!.stat, c.want.hansen);
    c.want.ar.forEach((v, k) => near(o.ar[k]!.stat, v));
    const { extra } = c.want as { extra?: { stat: number; df: number } };
    if (extra) {
      expect(o.extra!.df).toBe(extra.df);
      near(o.extra!.stat, extra.stat, 1e-5);
      // Хвосты хи-квадрат из scipy.stats.chi2.sf
      near(o.extra!.p, { 1: 0.8798880843760267, 2: 0.8293777046276821, 14: 0.2593874362382293 }[extra.df]!, 1e-5);
    } else expect(o.extra).toBeNull();
  });

  test('мало лет или инструментов: понятный отказ', () => {
    expect(() => run(file.cases[0], { use: data.year.map((t) => (t > 2006 ? 1 : 0)) })).toThrow(/три года/);
  });
});

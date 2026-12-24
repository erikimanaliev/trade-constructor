import { describe, expect, it } from 'vitest';
import { SeriesError } from '@/engine/stats/matrix';
import { adf, dfgls, kpss, mackinnonCrit, mackinnonP, phillipsPerron, zivotAndrews, type LagRule, type Trend } from '@/engine/stats/unitroot';
import data from './fixtures/series.json';
import ref from './fixtures/series_unitroot.json';

type Row = (string | number | number[] | null)[];
const S: Record<string, number[]> = { ...data, lx: data.x.map(Math.log), lm: data.m.map(Math.log), lusd: data.usd.map(Math.log), lbrent: data.brent.map(Math.log) };
const rule = (v: unknown): LagRule => (typeof v === 'number' ? v : v === 't-stat' ? 't' : (String(v).toLowerCase() as LagRule));
const near = (got: number, want: unknown, tol = 1e-8) => expect(Math.abs(got - Number(want))).toBeLessThan(tol * (1 + Math.abs(Number(want))));
const levels = (r: { crit: { level: number; value: number }[] }, want: unknown) => (want as number[]).forEach((v, i) => near(r.crit[i].value, v, 1e-9));

describe('единичный корень: совпадение со statsmodels и arch', () => {
  it('Дики-Фуллер: статистика, p-value, лаги и критические значения', () => {
    for (const [name, tr, auto, stat, p, lags, n, crit] of ref.adf as Row[]) {
      const r = adf(S[name as string], { trend: tr as Trend, lags: rule(auto) });
      expect([name, tr, auto, r.lags, r.n]).toEqual([name, tr, auto, lags, n]);
      near(r.stat, stat);
      near(r.p, p);
      levels(r, crit);
    }
    expect(ref.adf.length).toBe(160);
  });

  it('p-value и критические значения МакКиннона для одного и нескольких рядов', () => {
    for (const [tr, n, z, p, crit] of ref.mackinnon as Row[]) {
      near(mackinnonP(z as number, tr as Trend, n as number), p, 1e-9);
      if (crit) mackinnonCrit(tr as Trend, n as number, 120).forEach((c, i) => near(c.value, (crit as number[])[i], 1e-10));
    }
  });

  it('KPSS: длина окна трёх видов, интерполяция p-value и отметка о крае таблицы', () => {
    for (const [name, tr, lags, stat, p, used] of ref.kpss as Row[]) {
      const r = kpss(S[name as string], { trend: tr as 'c' | 'ct', lags: lags as 'auto' | 'legacy' | number });
      expect(r.lags).toBe(used);
      near(r.stat, stat);
      near(r.p, p);
      expect(r.edge).toBe(p === 0.01 ? 'below' : p === 0.1 ? 'above' : null);
    }
  });

  it('Филлипс-Перрон: Z-tau и Z-rho', () => {
    for (const [name, tr, kind, lags, stat, p, used, n, crit] of ref.pp as Row[]) {
      const r = phillipsPerron(S[name as string], { trend: tr as 'c', kind: kind as 'tau', lags: (lags as number | null) ?? undefined });
      expect([r.lags, r.n]).toEqual([used, n]);
      near(r.stat, stat, 1e-7);
      near(r.p, p, 1e-7);
      levels(r, crit);
    }
  });

  it('ДФ-ОМНК', () => {
    for (const [name, tr, method, stat, p, lags, n, crit] of ref.dfgls as Row[]) {
      const r = dfgls(S[name as string], { trend: tr as 'c', lags: rule(method) });
      expect([name, tr, method, r.lags, r.n]).toEqual([name, tr, method, lags, n]);
      near(r.stat, stat);
      near(r.p, p);
      levels(r, crit);
    }
  });

  it('Зивот-Эндрюс: статистика и место сдвига', () => {
    for (const [name, tr, lags, stat, p, used, n, crit, at] of ref.za as Row[]) {
      const r = zivotAndrews(S[name as string], { trend: tr as 'c', lags: (lags as number | null) ?? undefined });
      expect([name, tr, r.lags, r.n, r.at]).toEqual([name, tr, used, n, Number(at) - (tr === 't' ? 1 : 0)]);
      near(r.stat, stat, 1e-7);
      near(r.p, p, 1e-6);
      levels(r, crit);
    }
  });
});

describe('единичный корень: свойства и отказы', () => {
  it('сдвиг уровня и масштаб ряда ничего не меняют, если есть константа', () => {
    const y = S.lbrent;
    const z = y.map((v) => 1e6 + 1e4 * v);
    for (const f of [adf, phillipsPerron, dfgls, zivotAndrews]) expect(f(z).stat).toBeCloseTo(f(y).stat, 5);
    expect(kpss(z).stat).toBeCloseTo(kpss(y).stat, 6);
  });
  it('отказывается от коротких, постоянных и дырявых рядов', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as SeriesError).code;
      }
    };
    for (const f of [adf, kpss, phillipsPerron, dfgls, zivotAndrews] as ((y: number[]) => unknown)[]) {
      expect(code(() => f([1, 2, 1]))).toBe('short');
      expect(code(() => f(new Array(60).fill(4)))).toBe('constant');
      expect(code(() => f(S.rw.map((v, i) => (i === 30 ? NaN : v))))).toBe('missing');
    }
    expect(code(() => adf(S.tiny, { lags: 40 }))).toBe('short');
    expect(code(() => adf(S.tiny, { lags: -1 }))).toBe('options');
    expect(code(() => adf(S.tiny, { lags: 1.5 }))).toBe('options');
  });
});

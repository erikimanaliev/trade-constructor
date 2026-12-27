import { describe, expect, test } from 'vitest';
import { gravity } from '@/engine/calc/gravity';
import type { Columns, Store } from '@/engine/data/store';
import { BY_ISO } from '@/engine/refs';

/** Мир из восьми стран, где торговля точно подчиняется формуле. Модель обязана вернуть заложенные коэффициенты. */
const ISO = ['RUS', 'CHN', 'KAZ', 'DEU', 'USA', 'KGZ', 'BLR', 'TUR'];
const code = (i: string) => BY_ISO.get(i)!.c;
const GDP: Record<string, number> = { RUS: 2e12, CHN: 18e12, KAZ: 3e11, DEU: 4.5e12, USA: 28e12, KGZ: 1.5e10, BLR: 7e10, TUR: 1.2e12 };
const dist = (a: number, b: number) => 500 + ((a * 7 + b * 7 + a * b * 3) % 11) * 900;
const contig = (a: number, b: number) => ((a + b) % 5 === 0 ? 1 : 0);

function world(drop: [string, string][] = [], reported = ISO): Store {
  const m = { i: [] as number[], j: [] as number[], g: [] as number[], v: [] as number[] };
  const p = { i: [] as number[], j: [] as number[], dist: [] as number[], distw: [] as number[], contig: [] as number[], lang: [] as number[], lang9: [] as number[], colony: [] as number[], comcol: [] as number[], sibling: [] as number[], deals: [] as number[] };
  ISO.forEach((a, x) =>
    ISO.forEach((b, y) => {
      if (a === b) return;
      const d = dist(x, y);
      p.i.push(code(a)); p.j.push(code(b)); p.dist.push(d); p.distw.push(d); p.contig.push(contig(x, y));
      p.lang.push(0); p.lang9.push(0); p.colony.push(0); p.comcol.push(0); p.sibling.push(0); p.deals.push(0);
      if (drop.some(([q, w]) => q === a && w === b)) return;
      const v = Math.exp(-20 + 0.8 * Math.log(GDP[a]) + 0.7 * Math.log(GDP[b]) - 1.1 * Math.log(d) + 0.5 * contig(x, y));
      // Половина стоимости в продовольствии, половина в машинах
      for (const g of [0, 8]) { m.i.push(code(a)); m.j.push(code(b)); m.g.push(g); m.v.push(v / 2); }
    }),
  );
  const files: Record<string, unknown> = {
    'baci/w/matrix/2019.parquet': m,
    'gravity/pairs.parquet': p,
    'wb/NY.GDP.MKTP.CD.json': { from: 2012, to: 2019, v: Object.fromEntries(ISO.map((i) => [i, [...Array(7).fill(null), GDP[i]]])) },
    'refs/reporting.json': { years: { 2019: reported.map(code) } },
  };
  return { json: async <T,>(x: string) => files[x] as T, parquet: async (x) => files[x] as Columns, has: async (x) => x in files };
}

const base = { year: 2019, goods: [], method: 'ols' as const, fe: false, vars: ['dist', 'contig'] as ('dist' | 'contig')[] };

describe('гравитационная модель', () => {
  test('МНК возвращает заложенные коэффициенты', async () => {
    const r = await gravity(world(), base);
    expect(r.fit.names).toEqual(['const', 'gdp_o', 'gdp_d', 'dist', 'contig']);
    [-20, 0.8, 0.7, -1.1, 0.5].forEach((b, n) => expect(r.fit.beta[n]).toBeCloseTo(b, 6));
    expect(r.fit.n).toBe(56);
    expect(r.fit.r2).toBeCloseTo(1, 9);
  });
  test('PPML возвращает те же коэффициенты', async () => {
    const r = await gravity(world(), { ...base, method: 'ppml' });
    [0.8, 0.7, -1.1, 0.5].forEach((b, n) => expect(r.fit.beta[n + 1]).toBeCloseTo(b, 5));
  });
  test('нулевая пара выпадает из МНК и остаётся в PPML', async () => {
    const w = world([['KGZ', 'USA']]);
    const a = await gravity(w, base);
    const b = await gravity(w, { ...base, method: 'ppml' });
    expect([a.fit.n, a.zeros]).toEqual([55, 1]);
    expect([b.fit.n, b.zeros]).toEqual([56, 1]);
  });
  test('пара, о которой никто не отчитался, не считается нулём', async () => {
    const quiet = ISO.filter((i) => i !== 'RUS' && i !== 'BLR');
    const r = await gravity(world([['RUS', 'BLR'], ['BLR', 'RUS']], quiet), { ...base, method: 'ppml' });
    expect(r.fit.n).toBe(54);
    expect(r.unknown).toBe(2);
  });
  test('фиксированные эффекты убирают ВВП, расстояние остаётся', async () => {
    const r = await gravity(world(), { ...base, fe: true });
    expect(r.fit.names).toEqual(['dist', 'contig']);
    expect(r.fit.beta[0]).toBeCloseTo(-1.1, 6);
  });
  test('пары страны отсортированы по отклонению от модели', async () => {
    const r = await gravity(world(), { ...base, goods: ['food'] });
    const rus = r.pairs.filter((p) => p.from === 'RUS');
    expect(rus).toHaveLength(7);
    expect(rus[0].ratio).toBeCloseTo(1, 6);
  });
});

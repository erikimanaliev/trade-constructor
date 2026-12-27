import { describe, expect, test } from 'vitest';
import type { Columns, Store } from '@/engine/data/store';
import { runModel } from '@/engine/model';
import type { ModelSpec, Params, Recipe } from '@/engine/recipe';
import { BY_ISO } from '@/engine/refs';
import { runRecipe } from '@/engine/run';
import { diskStore } from '../scripts/node-store';

const pair = async (p: Partial<Params>) => (await runRecipe(diskStore(), { v: 1, mode: 'indicator', id: 'tariff-pair', p, view: {} } as Recipe)).outcome;

describe('пошлина на товары одной страны', () => {
  test('берёт ставки из файла и не путает продавца с покупателем', async () => {
    const o = await pair({ countries: ['RUS', 'KGZ'], partner: 'CHN', years: [2012, 2024] });
    expect(o.table!.axis.labels).toEqual(['2013', '2016', '2019']);
    [8.508, 6.836, 6.448, 4.584, 6.752, 6.384].forEach((v, k) => expect(o.table!.y[k]).toBeCloseTo(v, 3));
    const back = await pair({ countries: ['CHN'], partner: 'RUS', years: [2013, 2013] });
    expect(back.table!.y[0]).toBeCloseTo(9.515, 1);
  });
  test('внутри ЕАЭС ноль, а у убранных лет пропуск, не ноль', async () => {
    const o = await pair({ countries: ['KAZ', 'KGZ', 'ARM', 'BLR'], partner: 'RUS', years: [2016, 2019] });
    expect([...o.table!.y]).toEqual(Array(8).fill(0));
    const m = await pair({ countries: ['MDA', 'UZB'], partner: 'CHN', years: [2012, 2024] });
    expect([...m.table!.y].map(Number.isNaN)).toEqual([true, false, false, false, false, true]);
    expect(m.notes.some((n) => n.text.includes('Молдова за 2013'))).toBe(true);
  });
  test('говорит, чего нет', async () => {
    await expect(pair({ countries: ['RUS'], partner: 'ROU', years: [2012, 2024] })).rejects.toThrow('нет пошлин');
    await expect(pair({ countries: ['u:eaeu'], partner: 'CHN', years: [2012, 2024] })).rejects.toThrow('отдельные страны');
    // Пустой ответ ломал страницу (TC-347): теперь это отказ с подсказкой
    await expect(pair({ countries: ['RUS'], partner: 'CHN', years: [2020, 2024] })).rejects.toThrow('За эти годы пошлин нет');
  });
});

describe('пошлина в гравитационной модели', () => {
  const ISO = ['RUS', 'CHN', 'KAZ', 'DEU', 'USA', 'KGZ', 'BLR', 'TUR'];
  const code = ISO.map((i) => BY_ISO.get(i)!.c);
  const YEARS = [2012, 2013, 2014, 2015, 2016];
  const rate = (a: number, b: number, y: number) => ((a * 5 + b * 3 + a * b * 7 + y * (a + 2 * b)) % 13) + 1;

  /** Торговля точно равна (1 + пошлина)^−4 на размер стран. Для пары Россия–Турция пошлины неизвестны. */
  function world(): Store {
    const files: Record<string, unknown> = { 'baci/meta.json': { version: 't', hs: '12', years: [2012, 2016], baseYear: 2012 }, 'refs/reporting.json': { years: Object.fromEntries(YEARS.map((y) => [y, code])) } };
    const p: Record<string, number[]> = { i: [], j: [], dist: [], fta: [], ftab: [] };
    const t: Record<string, number[]> = { i: [], j: [], y: [], t: [] };
    const each = (f: (a: number, b: number) => void) => ISO.forEach((_, a) => ISO.forEach((_, b) => a !== b && f(a, b)));
    each((a, b) => { p.i.push(code[a]); p.j.push(code[b]); p.dist.push(1000); p.fta.push(0); p.ftab.push(0); });
    for (const y of YEARS) {
      const m: Record<string, number[]> = { i: [], j: [], g: [], v: [] };
      each((a, b) => {
        m.i.push(code[a]); m.j.push(code[b]); m.g.push(0); m.v.push(1000 * (a + 1) * (b + 2) * (1 + rate(a, b, y) / 100) ** -4);
        if ((y === 2013 || y === 2016) && !(a === 0 && b === 7)) { t.i.push(code[a]); t.j.push(code[b]); t.y.push(y); t.t.push(rate(a, b, y)); }
      });
      files[`baci/w/matrix/${y}.parquet`] = m;
    }
    files['gravity/pairs.parquet'] = p;
    files['macmap/tariffs.parquet'] = t;
    return { json: async <T,>(x: string) => files[x] as T, parquet: async (x) => files[x] as Columns, has: async (x) => x in files };
  }

  test('возвращает заложенную эластичность только по годам, где пошлина известна', async () => {
    const spec: ModelSpec = { data: 'pairs', sample: { years: [2012, 2016] }, cols: (['ols', 'ppml'] as const).map((method) => ({ y: { v: 'v', ln: method === 'ols' }, x: [{ v: 'tariff', ln: true }], method, fe: ['it', 'jt'], se: 'hc1' })) };
    const o = await runModel(world(), spec);
    for (const c of o.model!.cols) {
      expect(c.coefs[0].name).toBe('ln_tariff');
      expect(c.coefs[0].beta).toBeCloseTo(-4, 5);
      expect(c.n).toBe(2 * 55);
    }
    expect(o.sources).toContain('macmap');
    expect(o.notes.some((n) => n.title.includes('2013, 2016'))).toBe(true);
    expect(o.model!.cols[0].coefs[0].say).toContain('цена с пошлиной');
  });
});

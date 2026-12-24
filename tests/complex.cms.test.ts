import { describe, expect, it } from 'vitest';
import { cms as ind } from '@/engine/catalog/complex/cms';
import type { ColumnsResult } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import type { Row } from './helpers/mini';
import { trade, worldStore } from './helpers/world';

const at = (c: ColumnsResult, row: string, col: string) => c.y[c.rows.findIndex((r) => r.id === row) * c.cols.length + c.cols.findIndex((x) => x.id === col)];
const pair = (from: string, to: string, k: number, a: number, b: number): Row[] => [trade(from, to, k, 2012, a), trade(from, to, k, 2014, b)];

/**
 * Тот же пример, что в tests/complex.calc.test.ts, посчитан на бумаге. Мир растёт на 32,5 %, машины на 15 %, одежда на 50 %.
 * Казахстан вывозит в Россию и Германию машины (87) и одежду (61), остальное продают США.
 */
const ROWS = [
  ...pair('KAZ', 'RUS', 870323, 10, 15), ...pair('USA', 'RUS', 870323, 90, 105),
  ...pair('KAZ', 'DEU', 870323, 2, 1), ...pair('USA', 'DEU', 870323, 98, 109),
  ...pair('KAZ', 'RUS', 610910, 5, 6), ...pair('USA', 'RUS', 610910, 95, 194),
  ...pair('KAZ', 'DEU', 610910, 5, 8), ...pair('USA', 'DEU', 610910, 95, 92),
  // Свой рынок страны в расчёт не входит
  ...pair('USA', 'KAZ', 870323, 500, 5000),
];
const run = (more: Partial<Params> = {}, world = {}, rows = ROWS) => ind.compute!(worldStore(rows, world), { ...ind.defaults, countries: ['KAZ'], years: [2012, 2014], products: [], ...more });

describe('из чего сложился рост экспорта', () => {
  it('четыре части вместе дают весь прирост', async () => {
    const c = (await run()).columns!;
    expect(c.rows.map((r) => r.id)).toEqual(['total', 'world', 'goods', 'markets', 'rest']);
    expect(at(c, 'total', 'usd')).toBeCloseTo(8e3, 6);
    expect(at(c, 'world', 'usd')).toBeCloseTo(7.15e3, 6);
    expect(at(c, 'goods', 'usd')).toBeCloseTo(-0.35e3, 6);
    expect(at(c, 'markets', 'usd')).toBeCloseTo(0.4e3, 6);
    expect(at(c, 'rest', 'usd')).toBeCloseTo(0.8e3, 6);
    expect(at(c, 'world', 'pct')).toBeCloseTo(0.325, 12);
    expect(at(c, 'rest', 'part')).toBeCloseTo(0.1, 12);
  });

  it('по рынкам и по товарам вклады складываются в те же части', async () => {
    const m = (await run({ by: 'partner' })).columns!;
    expect(m.rows.map((r) => r.id)).toEqual(['RUS', 'DEU']);
    expect([at(m, 'RUS', 'world'), at(m, 'RUS', 'goods'), at(m, 'RUS', 'markets'), at(m, 'RUS', 'rest')].map((v) => Math.round(v * 1e6) / 1e9)).toEqual([4.875, -0.875, 3, -1]);
    expect(at(m, 'RUS', 'd')).toBeCloseTo(6e3, 6);
    const g = (await run({ by: 'product' })).columns!;
    for (const part of ['world', 'goods', 'markets', 'rest']) expect(at(g, '87', part) + at(g, '61', part)).toBeCloseTo(at(m, 'RUS', part) + at(m, 'DEU', part), 6);
    expect(at(g, '87', 'goods')).toBeCloseTo((0.15 - 0.325) * 12e3, 6);
  });

  it('несколько стран: строка на страну, части в процентах к экспорту первого года', async () => {
    const c = (await run({ countries: ['KAZ', 'KGZ'] }, {}, [...ROWS, ...pair('KGZ', 'RUS', 610910, 1, 2)])).columns!;
    expect(c.rows.map((r) => r.id).sort()).toEqual(['KAZ', 'KGZ']);
    // Для Кыргызстана мир это 401 -> 532 и ещё ввоз Казахстана 500 -> 5000. Рынок одежды в России вырос вдвое, со 101 до 202, как и вывоз из Кыргызстана
    expect(at(c, 'KGZ', 'growth')).toBeCloseTo(1, 12);
    expect(at(c, 'KGZ', 'world')).toBeCloseTo(5532 / 901 - 1, 12);
    expect(at(c, 'KGZ', 'rest')).toBeCloseTo(0, 12);
  });

  it('с конкурентами: из мира вычтен экспорт самой страны', async () => {
    const c = (await run({ variant: 'rivals' })).columns!;
    expect(at(c, 'world', 'usd')).toBeCloseTo(22e3 * (500 / 378 - 1), 6);
    const sum = ['world', 'goods', 'markets', 'rest'].reduce((s, r) => s + at(c, r, 'usd'), 0);
    expect(sum).toBeCloseTo(8e3, 6);
  });

  it('рынок, о котором в конце никто не отчитался, убран из обоих лет и назван', async () => {
    const rows = [...ROWS, ...pair('KAZ', 'BLR', 870323, 11, 0), ...pair('USA', 'BLR', 870323, 50, 60)];
    const r = await run({}, { reported: { 2014: ['RUS', 'DEU', 'USA'] } }, rows);
    // Казахстан и Беларусь молчат: их торговля в 2014 году это пропуск, а не ноль
    expect(at(r.columns!, 'total', 'usd')).toBeCloseTo(8e3, 6);
    expect(at(r.columns!, 'world', 'usd')).toBeCloseTo(7.15e3, 6);
    const n = r.notes.find((x) => /Беларусь/.test(x.text))!;
    expect(n.level).toBe('warn');
    expect(n.text).toContain('33');
  });

  it('товары можно исключить, страны вне СНГ считаются по укрупнённым группам', async () => {
    expect(at((await run({ exceptProducts: ['61'] })).columns!, 'total', 'usd')).toBeCloseTo(4e3, 6);
    const r = await run({ countries: ['USA'] });
    expect(r.notes.some((n) => /укрупнённ/.test(n.text))).toBe(true);
    // США: 87 в Россию и Германию 188 -> 214, 61 190 -> 286, в Казахстан 500 -> 5000
    expect(at(r.columns!, 'total', 'usd')).toBeCloseTo(4622e3, 3);
    await expect(run({ products: ['8703'] })).rejects.toThrow(/двух знаков/);
  });
});

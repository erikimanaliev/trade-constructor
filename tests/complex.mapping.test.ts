import { describe, expect, it } from 'vitest';
import { productMap as ind } from '@/engine/catalog/complex/mapping';
import type { ColumnsResult } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import type { Row } from './helpers/mini';
import { trade, worldStore } from './helpers/world';

const at = (c: ColumnsResult, row: string, col: string) => c.y[c.rows.findIndex((r) => r.id === row) * c.cols.length + c.cols.findIndex((x) => x.id === col)];
const word = (c: ColumnsResult, row: string, col: string) => c.texts!.find((t) => t.id === col)!.v[c.rows.findIndex((r) => r.id === row)];

/** 2014 год: вывоз Казахстана 30, 40, 20, 10; ввоз 10, 60, 5, 30; мировой экспорт 100, 100, 200, 600. */
const ROWS: Row[] = [
  trade('KAZ', 'RUS', 100199, 2014, 30), trade('DEU', 'KAZ', 100199, 2014, 10), trade('DEU', 'USA', 100199, 2014, 60),
  trade('KAZ', 'RUS', 851712, 2014, 40), trade('DEU', 'KAZ', 851712, 2014, 60),
  trade('KAZ', 'RUS', 610910, 2014, 20), trade('DEU', 'KAZ', 610910, 2014, 5), trade('DEU', 'USA', 610910, 2014, 175),
  trade('KAZ', 'RUS', 870323, 2014, 10), trade('DEU', 'KAZ', 870323, 2014, 30), trade('DEU', 'USA', 870323, 2014, 560),
  // 2012 год: машины с преимуществом и без ввоза, пшеница без преимущества
  trade('KAZ', 'RUS', 100199, 2012, 10), trade('DEU', 'KAZ', 100199, 2012, 30), trade('DEU', 'USA', 100199, 2012, 60),
  trade('KAZ', 'RUS', 870323, 2012, 90), trade('DEU', 'USA', 870323, 2012, 10),
];
const run = async (more: Partial<Params> = {}, reported?: Record<number, string[]>, rows = ROWS) => {
  const p: Params = { ...ind.defaults, countries: ['KAZ'], years: [2012, 2014], level: 4, products: [], ...more };
  const r = await ind.compute!(worldStore(rows, reported ? { reported } : {}), p);
  return { ...r, c: r.columns!, said: ind.say!(r, p).join(' ') };
};

describe('карта товаров', () => {
  it('две оси: преимущество RSCA и сальдо к обороту TBI', async () => {
    const { c } = await run();
    expect(['1001', '8517', '6109', '8703'].map((k) => at(c, k, 'rca'))).toEqual([3, 4, 1, 1 / 6].map((v) => expect.closeTo(v, 12)));
    expect(['1001', '8517', '6109', '8703'].map((k) => at(c, k, 'rsca'))).toEqual([0.5, 0.6, 0, -5 / 7].map((v) => expect.closeTo(v, 12)));
    expect(['1001', '8517', '6109', '8703'].map((k) => at(c, k, 'tbi'))).toEqual([0.5, -0.2, 0.6, -0.5].map((v) => expect.closeTo(v, 12)));
    expect(c.scatter).toEqual({ x: 'tbi', y: 'rsca', size: 'x' });
    // Крупный экспорт первым
    expect(c.rows.map((r) => r.id)).toEqual(['8517', '1001', '6109', '8703']);
    expect(at(c, '8517', 'part')).toBeCloseTo(0.4, 12);
  });

  it('товар, которым страна не торгует, остаётся в мировом экспорте', async () => {
    // Мировой экспорт 1000 + 1000 кофе, которого у Казахстана нет ни в вывозе, ни во ввозе
    const { c } = await run({}, undefined, [...ROWS, trade('BRA', 'USA', 90111, 2014, 1000)]);
    expect(c.rows.map((r) => r.id)).toEqual(['8517', '1001', '6109', '8703']);
    expect(at(c, '1001', 'rca')).toBeCloseTo(6, 12);
  });

  it('четыре группы сейчас и в первом году', async () => {
    const { c } = await run();
    expect(['1001', '8517', '6109', '8703'].map((k) => word(c, k, 'group').slice(0, 1))).toEqual(['A', 'B', 'н', 'D']);
    expect(['1001', '8517', '6109', '8703'].map((k) => word(c, k, 'was').slice(0, 1))).toEqual(['D', 'н', 'н', 'A']);
    expect((await run({ years: [2014, 2014] })).c.texts!.map((t) => t.id)).toEqual(['group']);
  });

  it('отбор товаров меняет только список, а не само преимущество', async () => {
    const { c } = await run({ products: ['10'] });
    expect(c.rows.map((r) => r.id)).toEqual(['1001']);
    expect(at(c, '1001', 'rca')).toBeCloseTo(3, 12);
    expect(at(c, '1001', 'part')).toBeCloseTo(0.3, 12);
    await expect(run({ products: ['100199'] })).rejects.toThrow(/шесть знаков/);
  });

  it('пересказывает, сколько экспорта в каждой группе и какие товары пришли и ушли', async () => {
    const { said } = await run();
    expect(said).toMatch(/группа A\): 1\u00a0товар, 30\u00a0%/);
    expect(said).toMatch(/\(B\): 1\u00a0товар, 40\u00a0%/);
    expect(said).toMatch(/Вошли[^.]*Пшеница/);
    expect(said).toMatch(/Вышли[^.]*Легковые автомобили/);
  });

  it('если не видна большая часть торговли, карты нет', async () => {
    // Вся продажа Беларуси шла в Россию
    const rows = [...ROWS, trade('BLR', 'RUS', 870323, 2012, 50), trade('DEU', 'BLR', 870323, 2012, 50), trade('DEU', 'BLR', 870323, 2014, 50), trade('BLR', 'DEU', 870323, 2014, 1)];
    const list = ['KAZ', 'DEU', 'USA', 'CHN', 'KGZ', 'ARM'];
    const told = { 2013: list, 2014: list };
    await expect(run({ countries: ['BLR'] }, told, rows)).rejects.toThrow(/Беларус/);
    expect((await run({ countries: ['BLR'], years: [2012, 2012] }, told, rows)).c.rows.length).toBe(1);
  });
});

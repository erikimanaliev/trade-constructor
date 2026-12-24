import { describe, expect, it } from 'vitest';
import { rounded, twoWay } from '@/engine/calc/iit';
import { iit as ind } from '@/engine/catalog/complex/iit';
import type { ColumnsResult, TableResult } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import { trade, worldStore } from './helpers/world';

const at = (c: ColumnsResult, row: string, col: string) => c.y[c.rows.findIndex((r) => r.id === row) * c.cols.length + c.cols.findIndex((x) => x.id === col)];
const line = (t: TableResult, row: string) => [...t.y.subarray(t.rows.findIndex((r) => r.id === row) * t.axis.labels.length)].slice(0, t.axis.labels.length);

// Оборот 500 млн в 2014 году: машины с одинаковой ценой, рубашки вдвое дороже, сыр вчетверо дешевле, золото без веса, нефть в одну сторону
const ROWS = [
  trade('KAZ', 'RUS', 870323, 2014, 100, 10000), trade('RUS', 'KAZ', 870323, 2014, 100, 10000),
  trade('KAZ', 'RUS', 610910, 2014, 100, 1000), trade('RUS', 'KAZ', 610910, 2014, 50, 1000),
  trade('KAZ', 'RUS', 40610, 2014, 10, 1000), trade('RUS', 'KAZ', 40610, 2014, 40, 1000),
  trade('KAZ', 'RUS', 710812, 2014, 30, 0), trade('RUS', 'KAZ', 710812, 2014, 30, 0),
  trade('RUS', 'KAZ', 270900, 2014, 40, 100000),
  // В 2013 году встречной торговли нет
  trade('KAZ', 'RUS', 870323, 2013, 100, 10000), trade('RUS', 'KAZ', 270900, 2013, 100, 100000),
  // С Китаем торговля в одну сторону по разным товарам
  trade('CHN', 'KAZ', 610910, 2014, 100, 1000), trade('KAZ', 'CHN', 270900, 2014, 100, 1000),
  trade('BLR', 'RUS', 40610, 2012, 10, 100), trade('RUS', 'BLR', 40610, 2012, 10, 100),
];
const run = (more: Partial<Params> = {}, world = {}) => ind.compute!(worldStore(ROWS, world), { ...ind.defaults, countries: ['KAZ'], partner: 'RUS', years: [2013, 2014], ...more });

describe('внутриотраслевая торговля', () => {
  it('делит встречную торговлю по цене, а части вместе дают индекс Грубеля-Ллойда', async () => {
    const t = (await run()).table!;
    expect(t.dim).toBe('part');
    expect(t.rows.map((r) => r.id)).toEqual(['same', 'high', 'low', 'unknown']);
    expect(line(t, 'same')).toEqual([0, 0.4]);
    expect(line(t, 'high')).toEqual([0, 0.2]);
    expect(line(t, 'low')).toEqual([0, 0.04]);
    expect(line(t, 'unknown')).toEqual([0, 0.12]);
    const gl = (await run({ variant: 'gl' })).table!;
    expect(gl.rows.map((r) => r.id)).toEqual(['KAZ']);
    expect(gl.y[1]).toBeCloseTo(0.76, 12);
  });

  it('порог меняет только деление, не сам индекс', async () => {
    const t = (await run({ n: 50 })).table!;
    // Рубашки дороже ровно вдвое: это всё ещё за порогом 50 %, сыр вчетверо дешевле тоже
    expect([line(t, 'same')[1], line(t, 'high')[1], line(t, 'low')[1]]).toEqual([0.4, 0.2, 0.04]);
  });

  it('вес округлён до тонны: если это меняет ответ, цену не сравниваем', () => {
    const two = (qx: number, qm: number) => twoWay([{ x: 5000, qx, m: 5000, qm }], 0.15, rounded);
    // 2 т это от 1,5 до 2,5: цены могут отличаться в 1,7 раза, а могут и совпасть
    expect(two(2, 2)).toMatchObject({ unknown: 1, same: 0 });
    expect(two(1000, 1000)).toMatchObject({ unknown: 0, same: 1 });
    // Втрое дороже при любом округлении
    expect(two(10, 40)).toMatchObject({ high: 1 });
    // Вес 0 это меньше полутонны
    expect(two(0, 10)).toMatchObject({ unknown: 1 });
    expect(twoWay([{ x: 5000, qx: 2, m: 5000, qm: 2 }], 0.15)).toMatchObject({ same: 1 });
  });

  it('по группам товаров: индекс, встречная торговля и её части', async () => {
    const c = (await run({ by: 'product' })).columns!;
    expect(c.rows[0]).toMatchObject({ id: '87', item: '87', country: 'KAZ' });
    expect(at(c, '61', 'gl')).toBeCloseTo(100 / 150, 12);
    expect(at(c, '61', 'two')).toBeCloseTo(100e3, 6);
    expect(at(c, '61', 'turn')).toBe(150e3);
    expect(at(c, '61', 'high')).toBeCloseTo(100 / 150, 12);
    expect(at(c, '27', 'gl')).toBe(0);
    expect(at(c, '87', 'gl0')).toBe(0);
  });

  it('со всем миром потоки по странам складываются, и об этом сказано', async () => {
    const r = await run({ partner: 'world', variant: 'gl' });
    // Рубашки: вывоз 100 в Россию, ввоз 50 из России и 100 из Китая; нефть: вывоз 100 в Китай, ввоз 40 из России
    expect(r.table!.y[1]).toBeCloseTo((200 + 200 + 20 + 60 + 80) / 700, 12);
    expect(r.notes.some((n) => /со всем миром/i.test(n.title + n.text))).toBe(true);
  });

  it('годы, о которых молчат обе стороны, остаются пропуском', async () => {
    const reported = { 2013: ['KAZ'], 2014: ['KAZ'] };
    const r = await run({ countries: ['BLR'], years: [2012, 2014], variant: 'gl' }, { reported });
    expect([...r.table!.y]).toEqual([1, NaN, NaN]);
    expect(r.notes.some((n) => /не ноль/.test(n.text))).toBe(true);
    await expect(run({ countries: ['BLR'], years: [2013, 2014] }, { reported })).rejects.toThrow(/Беларус/);
  });

  it('две страны вне СНГ и Китая: говорит, чего не хватает', async () => {
    await expect(run({ countries: ['DEU'], partner: 'USA' })).rejects.toThrow(/шести знакам/);
  });
});

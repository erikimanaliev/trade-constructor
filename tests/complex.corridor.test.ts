import { describe, expect, it } from 'vitest';
import { corridorIndicator as ind } from '@/engine/catalog/complex/corridor';
import type { ColumnsResult } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import type { Row } from './helpers/mini';
import { trade, worldStore } from './helpers/world';

const at = (c: ColumnsResult, row: string, col: string) => c.y[c.rows.findIndex((r) => r.id === row) * c.cols.length + c.cols.findIndex((x) => x.id === col)];
const word = (c: ColumnsResult, row: string) => c.texts!.find((t) => t.id === 'before')!.v[c.rows.findIndex((r) => r.id === row)];

/** «До» это 2012–2013 годы, «после» 2014–2015. Суммы в миллионах долларов. */
const each = (from: string, to: string, k: number, y: [number, number, number, number]): Row[] => y.flatMap((v, t) => (v ? [trade(from, to, k, 2012 + t, v)] : []));
const ROWS = [
  // Телефоны: ввоз из Китая 10 -> 110, вывоз в Россию 0 -> 70, раньше вывозили на 1 в год, половина ввоза ещё из Германии
  ...each('CHN', 'KGZ', 851712, [10, 10, 100, 120]), ...each('KGZ', 'RUS', 851712, [0, 0, 60, 80]), ...each('KGZ', 'KAZ', 851712, [2, 0, 0, 0]), ...each('DEU', 'KGZ', 851712, [0, 0, 100, 120]),
  // Футболки: ввоз из Китая упал, свой вывоз был и раньше
  ...each('CHN', 'KGZ', 610910, [50, 50, 40, 40]), ...each('KGZ', 'RUS', 610910, [20, 20, 90, 90]),
  // Золото: из Китая его не ввозят
  ...each('KGZ', 'RUS', 710812, [0, 0, 5, 5]),
  // Ввозят, но в Россию не везут
  ...each('CHN', 'KGZ', 870323, [0, 0, 30, 30]),
  ...each('CHN', 'KAZ', 851712, [100, 100, 130, 130]), ...each('KAZ', 'RUS', 851712, [4, 4, 100, 100]),
  // Прямые поставки
  ...each('CHN', 'RUS', 851712, [400, 400, 900, 900]),
  ...each('CHN', 'BLR', 851712, [1, 1, 9, 9]), ...each('BLR', 'RUS', 851712, [1, 1, 0, 0]),
];
const told = { 2014: ['CHN', 'KGZ', 'KAZ', 'DEU'], 2015: ['CHN', 'KGZ', 'KAZ', 'DEU'] };
const run = (more: Partial<Params> = {}, extra = {}) =>
  ind.compute!(worldStore(ROWS, { reported: told, extra }), { ...ind.defaults, countries: ['KGZ'], years: [2012, 2015], base: 2013, ...more });

describe('возможный реэкспорт', () => {
  it('сравнивает среднее «до» и «после» по каждому товару', async () => {
    const c = (await run()).columns!;
    expect(c.rows[0]).toMatchObject({ id: '8517', country: 'KGZ', item: '8517' });
    expect([at(c, '8517', 'in0'), at(c, '8517', 'in1'), at(c, '8517', 'out0'), at(c, '8517', 'out1')]).toEqual([10e3, 110e3, 0, 70e3]);
    expect([at(c, '8517', 'din'), at(c, '8517', 'dout'), at(c, '8517', 'both')]).toEqual([100e3, 70e3, 70e3]);
    expect(at(c, '8517', 'share')).toBeCloseTo(0.5, 12);
    expect(at(c, '8517', 'own')).toBe(1e3);
    expect(at(c, '8517', 'direct')).toBe(500e3);
    // Ввоз упал: вместе ничего не выросло
    expect(at(c, '6109', 'both')).toBe(0);
    expect(at(c, '6109', 'din')).toBe(-10e3);
    expect(at(c, '7108', 'share')).toBeNaN();
    // Товара, который в Россию не везут, в таблице нет
    expect(c.rows.map((r) => r.id)).toEqual(['8517', '6109', '7108']);
  });

  it('говорит, вывозила ли страна этот товар раньше', async () => {
    const c = (await run()).columns!;
    expect([word(c, '8517'), word(c, '6109'), word(c, '7108')]).toEqual(['почти нет', 'да', 'нет']);
  });

  it('никогда не выдаёт совпадение за доказательство', async () => {
    const r = await run();
    expect(r.notes[0]).toMatchObject({ level: 'warn' });
    expect(r.notes[0].text).toMatch(/не доказ|доказать/i);
    const said = ind.say!(r, { ...ind.defaults, countries: ['KGZ'], years: [2012, 2015], base: 2013 }).join(' ');
    expect(said).toMatch(/не доказательство/);
    expect(ind.what).toMatch(/не доказательство/);
    expect(ind.limits[0]).toMatch(/не доказывает/);
  });

  it('пара, о которой молчат обе стороны, это пропуск, а не ноль', async () => {
    const r = await run({ countries: ['KGZ', 'BLR'] });
    expect(r.columns!.rows.every((x) => x.country === 'KGZ')).toBe(true);
    expect(r.notes.some((n) => /Беларусь/.test(n.text) && /не ноль/.test(n.text))).toBe(true);
    await expect(run({ countries: ['BLR'] })).rejects.toThrow(/Беларус/);
  });

  it('если известна только часть лет, оба потока усредняются по одним и тем же годам', async () => {
    // Казахстан не отчитался за 2015 год: его вывоз в Россию за этот год не виден
    const store = worldStore(ROWS, { reported: { 2014: told[2014], 2015: ['CHN', 'KGZ', 'DEU'] } });
    const c = (await ind.compute!(store, { ...ind.defaults, countries: ['KAZ'], years: [2012, 2015], base: 2013 })).columns!;
    expect([at(c, '8517', 'in1'), at(c, '8517', 'out1'), at(c, '8517', 'both')]).toEqual([130e3, 100e3, 30e3]);
  });

  it('сравнивает страны: совпавший прирост, его доля в приросте вывоза и товары без прежнего вывоза', async () => {
    const c = (await run({ countries: ['KGZ', 'KAZ'], variant: 'countries' })).columns!;
    expect(c.rows.map((r) => r.id)).toEqual(['KGZ', 'KAZ']);
    expect([at(c, 'KGZ', 'both'), at(c, 'KAZ', 'both')]).toEqual([70e3, 30e3]);
    // Прирост вывоза Кыргызстана: телефоны 70, футболки 70, золото 5
    expect(at(c, 'KGZ', 'part')).toBeCloseTo(70 / 145, 12);
    expect(at(c, 'KGZ', 'fresh')).toBe(70e3);
    expect(at(c, 'KGZ', 'goods')).toBe(1);
    expect(at(c, 'KGZ', 'dout')).toBe(145e3);
    expect(at(c, 'KGZ', 'din')).toBe(120e3);
  });

  it('несколько стран: строка это страна и товар', async () => {
    const c = (await run({ countries: ['KGZ', 'KAZ'] })).columns!;
    expect(c.rows.slice(0, 2).map((r) => r.id)).toEqual(['KGZ|8517', 'KAZ|8517']);
    expect(c.rows[1].label).toMatch(/^Казахстан · /);
  });

  it('показывает, что источники расходятся: две версии BACI и отчёты двух сторон', async () => {
    const extra = {
      'baci/f/KGZ/m/partners-hs17.parquet': { p: [156], t: [3], v: [380e3] },
      'comtrade/annual.json': { axis: ['2014', '2015'], v: { CHN: { x: { KGZ: [500e3, 600e3] } }, KGZ: { m: { CHN: [100e3, 150e3] } } } },
    };
    const n = (await run({}, extra)).notes.find((x) => /расходятся/.test(x.title))!;
    // В BACI по кодам 2012 года за 2015 год 120 + 40 + 30 = 190 млн
    for (const s of ['190', '380', '150', '600']) expect(n.text).toContain(s);
    expect((await run({}, { 'comtrade/annual.json': { axis: ['2015'], v: {} } })).notes.some((x) => /расходятся/.test(x.title))).toBe(false);
  });

  it('товар можно выбрать, а базовый год держится внутри периода', async () => {
    const c = (await run({ products: ['61'], base: 2020 })).columns!;
    expect(c.rows.map((r) => r.id)).toEqual(['6109']);
    // «До» 2012–2014, «после» только 2015
    expect(at(c, '6109', 'out0')).toBeCloseTo(130e3 / 3, 6);
    expect(at(c, '6109', 'out1')).toBe(90e3);
  });
});

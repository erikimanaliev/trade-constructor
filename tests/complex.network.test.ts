import { describe, expect, it } from 'vitest';
import { network as ind } from '@/engine/catalog/complex/network';
import type { ColumnsResult } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import type { Row } from './helpers/mini';
import { trade, worldStore } from './helpers/world';

const at = (c: ColumnsResult, row: string, col: string) => c.y[c.rows.findIndex((r) => r.id === row) * c.cols.length + c.cols.findIndex((x) => x.id === col)];

/**
 * Треугольник: Китай продаёт Кыргызстану и Казахстану поровну, Кыргызстан Казахстану, Казахстан Китаю.
 * Те же три страны, что в tests/complex.calc.test.ts, поэтому вес покупателей там уже посчитан на бумаге.
 */
const a = 0.128625 / 0.3316875;
const BUYERS = { CHN: a, KGZ: 0.05 + 0.425 * a, KAZ: 0.0925 + 0.78625 * a };
const ROWS: Row[] = [
  trade('CHN', 'KGZ', 870323, 2014, 6), trade('CHN', 'KGZ', 870321, 2014, 4), trade('CHN', 'KAZ', 851712, 2014, 10),
  trade('KGZ', 'KAZ', 610910, 2014, 10), trade('KAZ', 'CHN', 270900, 2014, 10),
  // В 2012 году продавал один Казахстан
  trade('KAZ', 'CHN', 270900, 2012, 10), trade('KAZ', 'KGZ', 270900, 2012, 5),
];
const run = async (more: Partial<Params> = {}, reported?: Record<number, string[]>, rows = ROWS) => {
  const p: Params = { ...ind.defaults, countries: ['CHN', 'KGZ', 'KAZ'], flow: 'm', years: [2012, 2014], n: 1, products: [], ...more };
  const r = await ind.compute!(worldStore(rows, reported ? { reported } : {}), p);
  return { ...r, c: r.columns!, said: ind.say!(r, p).join(' ') };
};

describe('место в сети торговли', () => {
  it('вес покупателя это PageRank по деньгам от продавца к покупателю', async () => {
    const { c } = await run();
    for (const [iso, v] of Object.entries(BUYERS)) expect(at(c, iso, 'pr')).toBeCloseTo(v, 9);
    expect(c.rows.map((r) => r.id)).toEqual(['KAZ', 'CHN', 'KGZ']);
    expect(['KAZ', 'CHN', 'KGZ'].map((i) => at(c, i, 'place'))).toEqual([1, 2, 3]);
  });

  it('вес продавца считается по той же сети наоборот', async () => {
    const { c } = await run({ flow: 'x' });
    // Разворот меняет роли: Казахстан раздаёт поровну Китаю и Кыргызстану, те отдают всё назад
    expect(at(c, 'KAZ', 'pr')).toBeCloseTo(a, 9);
    expect(at(c, 'KGZ', 'pr')).toBeCloseTo(BUYERS.KGZ, 9);
    expect(at(c, 'CHN', 'pr')).toBeCloseTo(BUYERS.KAZ, 9);
  });

  it('связи, доля в мире и центральность', async () => {
    const { c } = await run({ flow: 'x' });
    expect(['CHN', 'KGZ', 'KAZ'].map((i) => at(c, i, 'links'))).toEqual([2, 1, 1]);
    expect(at(c, 'CHN', 'part')).toBeCloseTo(0.5, 12);
    // Обороты пар: КНР–КГ 10, КНР–КЗ 20, КГ–КЗ 10. Собственный вектор симметричной матрицы
    const l = 10 + Math.sqrt(300);
    expect(at(c, 'CHN', 'eig')).toBeCloseTo(1, 9);
    expect(at(c, 'KAZ', 'eig')).toBeCloseTo(1, 9);
    expect(at(c, 'KGZ', 'eig')).toBeCloseTo(20 / l, 9);
  });

  it('мелкие поставки связью не считаются, но в вес входят', async () => {
    const small = await run({ n: 11 });
    expect(['CHN', 'KGZ', 'KAZ'].map((i) => at(small.c, i, 'links'))).toEqual([0, 0, 0]);
    expect(at(small.c, 'KAZ', 'pr')).toBeCloseTo(BUYERS.KAZ, 9);
    // Две поставки машин в одну страну это одна связь на 10 млн
    expect(at((await run({ n: 10 })).c, 'KGZ', 'links')).toBe(1);
  });

  it('место в первом году', async () => {
    const { c } = await run({ flow: 'x' });
    expect(at(c, 'KAZ', 'was')).toBe(1);
    // Тогда Китай и Кыргызстан ничего не вывозили, их вес одинаков
    expect([at(c, 'CHN', 'was'), at(c, 'KGZ', 'was')]).toEqual([2, 2]);
    expect((await run({ years: [2014, 2014] })).c.cols.some((x) => x.id === 'was')).toBe(false);
  });

  it('группа товаров: своя сеть, а страны без такой торговли остаются без места', async () => {
    const { c, notes } = await run({ products: ['b:machines'], flow: 'x' });
    expect(at(c, 'CHN', 'part')).toBe(1);
    expect(at(c, 'CHN', 'place')).toBe(1);
    const all = await run({ countries: ['CHN', 'RUS'] });
    expect(at(all.c, 'RUS', 'pr')).toBeNaN();
    expect(all.notes.some((n) => /Россия/.test(n.text))).toBe(true);
    expect(notes.some((n) => /Россия/.test(n.text))).toBe(false);
    await expect(run({ products: ['8703'] })).rejects.toThrow(/укрупнённ/);
  });

  it('считает партнёров, о которых ничего не известно', async () => {
    const { c, notes } = await run({}, { 2014: ['CHN'] });
    expect(at(c, 'KGZ', 'dark')).toBe(1);
    expect(at(c, 'CHN', 'dark')).toBe(0);
    expect(notes.some((n) => n.level === 'warn' && /связ/.test(n.text))).toBe(true);
    expect((await run()).c.cols.some((x) => x.id === 'dark')).toBe(false);
  });

  it('если не видна большая часть торговли страны, места у неё нет', async () => {
    // Половину экспорта Беларусь вела с Россией, после 2012 года обе молчат
    const more = [trade('BLR', 'RUS', 40610, 2012, 5), trade('BLR', 'DEU', 40610, 2012, 5), trade('BLR', 'DEU', 40610, 2014, 5)];
    const told = { 2013: ['CHN', 'KAZ', 'KGZ', 'DEU'], 2014: ['CHN', 'KAZ', 'KGZ', 'DEU'] };
    const { c, notes, said } = await run({ countries: ['BLR', 'CHN'], flow: 'x' }, told, [...ROWS, ...more]);
    expect(['pr', 'place', 'links', 'part', 'eig'].map((k) => at(c, 'BLR', k))).toEqual(Array(5).fill(NaN));
    expect(at(c, 'BLR', 'was')).toBeGreaterThan(0);
    expect(notes.find((n) => /судить нельзя/.test(n.title))!.text).toMatch(/Беларусь \(50/);
    expect(said).not.toMatch(/Беларус/);
    await expect(run({ countries: ['BLR'], flow: 'x' }, told, [...ROWS, ...more])).rejects.toThrow(/Беларусь/);
    // Как покупатель она ничего не ввозила из России, и её место известно
    expect(at((await run({ countries: ['BLR'], flow: 'm' }, told, [...ROWS, ...more])).c, 'BLR', 'pr')).toBeGreaterThan(0);
  });

  it('пересказывает место и число стран', async () => {
    const { said } = await run({ flow: 'x' });
    expect(said).toMatch(/Китай/);
    expect(said).toMatch(/среди 3 стран/);
  });
});

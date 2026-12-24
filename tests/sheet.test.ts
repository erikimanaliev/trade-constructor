import { describe, expect, test } from 'vitest';
import { NotAvailable } from '@/engine/data/store';
import { runSheet } from '@/engine/sheet';
import type { Sheet, TradeBlock } from '@/engine/recipe';
import { miniStore } from './helpers/mini';

const block = (id: string, extra: Partial<TradeBlock> = {}): TradeBlock => ({
  id, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...extra,
});
const sheet = (countries: string[], blocks: Sheet['blocks'], expr: string, extra: Partial<Sheet> = {}): Sheet => ({ countries, years: [2012, 2014], blocks, expr, ...extra });
const rows = (r: Awaited<ReturnType<typeof runSheet>>) => {
  const w = r.table.axis.labels.length;
  return Object.fromEntries(r.table.rows.map((x, n) => [x.id, Array.from(r.table.y.subarray(n * w, (n + 1) * w), (v) => (Number.isNaN(v) ? null : Math.round(v * 1e6) / 1e6))]));
};
const run = async (s: Sheet) => rows(await runSheet(miniStore(), s));

describe('лист расчёта', () => {
  test('одна страна, доля по партнёрам: строки это партнёры', async () => {
    const r = await runSheet(miniStore(), sheet(['KGZ'], [block('A', { by: 'partner' })], 'ДОЛЯ(A)'));
    expect(rows(r)).toEqual({ RUS: [0.2, 0.230769, 0.75], KAZ: [0.8, 0.769231, 0.25] });
    expect(r.table.dim).toBe('partner');
    expect(r.table.rows[0]).toMatchObject({ country: 'KGZ', item: 'RUS', label: 'Россия' });
    expect(r.table.unit.k).toBe('share');
    expect(r.sources).toEqual(['baci']);
  });
  test('несколько стран, итог по каждой: строки это страны', async () => {
    const r = await runSheet(miniStore(), sheet(['KGZ', 'KAZ'], [block('A', { flow: 'm' })], 'РОСТ(A)'));
    expect(rows(r)).toEqual({ KGZ: [null, 75, 71.428571], KAZ: [null, 16.666667, -7.142857] });
    expect(r.table.dim).toBe('country');
    expect(r.table.rows.map((x) => x.label)).toEqual(['Кыргызстан', 'Казахстан']);
  });
  test('несколько стран с разбивкой: строка это страна и партнёр', async () => {
    const r = await runSheet(miniStore(), sheet(['KGZ', 'KAZ'], [block('A', { flow: 'm', by: 'partner' })], 'A'));
    expect(rows(r)).toEqual({ 'KGZ|CHN': [400, 700, 1200], 'KAZ|CHN': [200, 200, 400], 'KAZ|KGZ': [400, 500, 250] });
    expect(r.table.rows[0].label).toBe('Кыргызстан · Китай');
  });
  test('весь мир как знаменатель: индекс Баласса', async () => {
    const r = await run(sheet(['KGZ'], [block('A', { by: 'product' }), block('B', { who: 'world', by: 'product' })], 'ДОЛЯ(A)/ДОЛЯ(B)'));
    // 2014: машины 600 из 1000, в мире 4100 из 11 100
    expect(r['8703'][2]).toBeCloseTo(0.6 / (4100 / 11100), 5);
  });
  test('партнёр «эта страна»: сколько Китай вывозит в каждую из стран', async () => {
    expect(await run(sheet(['KGZ', 'KAZ'], [block('A', { who: 'CHN', partners: ['this'] })], 'A'))).toEqual({ KGZ: [400, 700, 1200], KAZ: [200, 200, 400] });
  });
  test('группа как одно целое складывает страны, группа по отдельности раскрывается', async () => {
    const own = [block('A', { flow: 'm', partners: ['CHN'] })];
    expect(await run(sheet(['u:eaeu'], own, 'A'))).toEqual({ 'u:eaeu': [1100, 1600, 3600] });
    const each = await run(sheet(['g:eaeu'], own, 'A'));
    expect(each.RUS).toEqual([500, 700, 2000]);
    expect(each.KGZ).toEqual([400, 700, 1200]);
  });
  test('промежуточные формулы считаются в порядке зависимостей', async () => {
    const r = await run(sheet(['KGZ'], [{ id: 'S', kind: 'calc', expr: 'R*2' }, { id: 'R', kind: 'calc', expr: 'A/B' }, block('A'), block('B', { flow: 'm' })], 'S+1'));
    expect(r.KGZ[2]).toBeCloseTo((1000 / 1200) * 2 + 1, 6);
  });
  test('цикл и неизвестный блок объясняются словами', async () => {
    await expect(run(sheet(['KGZ'], [{ id: 'R', kind: 'calc', expr: 'S' }, { id: 'S', kind: 'calc', expr: 'R' }], 'R'))).rejects.toThrow(/по кругу/);
    await expect(run(sheet(['KGZ'], [block('A')], 'A+Q'))).rejects.toThrow(/Q/);
  });
  test('торговля с макропоказателем: деньги в одних единицах', async () => {
    const r = await runSheet(miniStore(), sheet(['KGZ', 'KAZ'], [block('A'), { id: 'G', kind: 'macro', who: 'this', code: 'NY.GDP.MKTP.CD' }], 'A/G*100'));
    // ВВП Киргизии 20 млн и 40 млн долларов, вывоз 500 и 650 тыс.; за 2014 год ВВП ещё нет
    expect(rows(r)).toEqual({ KGZ: [2.5, 1.625, null], KAZ: [null, 0, null] });
    expect(r.table.unit.k).toBe('percent');
    expect(r.sources).toEqual(['baci', 'wb']);
  });
  test('месячный ряд без страны', async () => {
    const r = await runSheet(miniStore(), sheet([], [{ id: 'X', kind: 'series', code: 'cbr.x' }], 'ПОГОДАМ(X; "сумма")'));
    expect(rows(r)).toEqual({ total: [780000, 2220000, null] });
  });
  test('нет подробных данных: понятно, что поменять', async () => {
    const s = sheet(['DEU'], [block('A', { partners: ['USA'], by: 'product' })], 'A');
    await expect(run(s)).rejects.toThrow(NotAvailable);
    await expect(run(s)).rejects.toThrow(/СНГ|Китай/);
  });
  test('страна без торговли с самой собой выпадает из списка, остальные считаются', async () => {
    const r = await runSheet(miniStore(), sheet(['g:eaeu'], [block('A', { flow: 'm', partners: ['RUS'] })], 'A'));
    expect(r.table.rows.map((x) => x.id)).not.toContain('RUS');
  });
});

describe('месяцы, которые кончаются у стран по-разному', () => {
  const file = (last: string, v: (number | null)[]) => ({ axis: ['2025-01', '2025-02', '2025-03'], last, v: { m: { CHN: { TOTAL: v } } } });
  const store = () => ({
    json: async (path: string) => {
      if (path === 'comtrade/monthly/KAZ.json') return file('2025-02', [10, 20, null]);
      if (path === 'comtrade/monthly/KGZ.json') return file('2025-03', [1, 2, 3]);
      if (path === 'comtrade/monthly/UZB.json') return file('2025-01', [7, null, null]);
      return { sources: {} };
    },
    has: async () => true,
  }) as unknown as ReturnType<typeof miniStore>;
  const said: Sheet['blocks'][number] = { id: 'A', kind: 'reported', who: 'this', flow: 'm', partner: 'CHN', products: [], by: 'total', freq: 'month' };

  test('ось общая, у страны без последних месяцев там пропуск, а не ноль', async () => {
    const r = await runSheet(store(), { countries: ['KAZ', 'KGZ', 'UZB'], years: [2025, 2025], blocks: [said], expr: 'A' });
    expect(r.table.axis.labels).toEqual(['2025-01', '2025-02', '2025-03']);
    expect(rows(r)).toEqual({ KAZ: [10, 20, null], KGZ: [1, 2, 3], UZB: [7, null, null] });
  });
});

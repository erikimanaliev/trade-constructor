import { describe, expect, test } from 'vitest';
import { loadGrid } from '@/engine/data/trade';
import { miniStore } from './helpers/mini';

const get = (g: Awaited<ReturnType<typeof loadGrid>>, id: string) => {
  const n = g.items.findIndex((i) => i.id === id);
  return n < 0 ? null : Array.from(g.y.slice(n * g.axis.labels.length, (n + 1) * g.axis.labels.length));
};

describe('выборка торговли', () => {
  test('итог по годам берётся из самого маленького куска', async () => {
    const s = miniStore();
    const g = await loadGrid(s, { reporter: 'RUS', flow: 'm', years: [2012, 2014], by: 'total' });
    expect(get(g, 'total')).toEqual([2600, 2150, 3250]);
    expect(s.asked.filter((p) => p.endsWith('.parquet'))).toEqual(['baci/f/RUS/m/partners.parquet']);
  });
  test('разбивка по партнёрам', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'RUS', flow: 'm', years: [2013, 2014], by: 'partner' });
    expect(get(g, 'CHN')).toEqual([700, 2000]);
    expect(get(g, 'KGZ')).toEqual([150, 750]);
    expect(g.axis.labels).toEqual(['2013', '2014']);
  });
  test('разбивка по позициям с фильтром по партнёру берёт кусок этого партнёра', async () => {
    const s = miniStore();
    const g = await loadGrid(s, { reporter: 'KGZ', flow: 'x', years: [2012, 2014], by: 'product', level: 4, partners: ['RUS'] });
    expect(get(g, '8703')).toEqual([0, 50, 600]);
    expect(get(g, '7108')).toBeNull();
    expect(s.asked).toContain('baci/f/KGZ/x/p/RUS.parquet');
  });
  test('глава и партнёры вместе берутся из среднего куска, без субпозиций', async () => {
    const s = miniStore();
    const g = await loadGrid(s, { reporter: 'CHN', flow: 'x', years: [2012, 2014], by: 'partner', products: ['87'] });
    expect(get(g, 'RUS')).toEqual([500, 700, 2000]);
    expect(get(g, 'KAZ')).toBeNull();
    expect(s.asked.filter((p) => p.endsWith('.parquet'))).toEqual(['baci/f/CHN/x/partners-hs2.parquet']);
  });
  test('товарооборот складывает экспорт и импорт, сальдо вычитает', async () => {
    const a = await loadGrid(miniStore(), { reporter: 'KGZ', flow: 'turnover', years: [2014, 2014], by: 'total' });
    const b = await loadGrid(miniStore(), { reporter: 'KGZ', flow: 'balance', years: [2014, 2014], by: 'total' });
    expect(get(a, 'total')).toEqual([1000 + 1200]);
    expect(get(b, 'total')).toEqual([1000 - 1200]);
  });
  test('исключение главы уменьшает итог', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'KGZ', flow: 'x', years: [2012, 2012], by: 'total', exceptProducts: ['71'] });
    expect(get(g, 'total')).toEqual([100]);
  });
  test('если за год не отчитались обе стороны, это пропуск, а не ноль', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'RUS', flow: 'm', years: [2012, 2014], by: 'partner' });
    expect(get(g, 'BLR')).toEqual([500, NaN, NaN]);
    expect(g.gaps).toEqual([{ partner: 'BLR', years: [2013, 2014] }]);
  });
  test('если партнёр отчитался и торговли нет, это ноль', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'KGZ', flow: 'x', years: [2012, 2014], by: 'product', level: 6, partners: ['RUS'] });
    expect(get(g, '870323')).toEqual([0, 50, 600]);
  });
});

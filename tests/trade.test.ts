import { describe, expect, test } from 'vitest';
import { loadGrid, loadTrade, type TradeQuery } from '@/engine/data/trade';
import { NotAvailable } from '@/engine/data/store';
import type { TradeBlock } from '@/engine/recipe';
import { miniFiles, miniStore, type Row } from './helpers/mini';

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

const files = (s: ReturnType<typeof miniStore>) => s.asked.filter((p) => p.endsWith('.parquet'));
const table = (g: Awaited<ReturnType<typeof loadGrid>>) => Object.fromEntries(g.items.map((i) => [i.id, get(g, i.id)]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)));
const YEARS = [2012, 2014] as [number, number];

describe('страны без подробных данных', () => {
  test('товары по четырём знакам есть у любой страны', async () => {
    const s = miniStore();
    const g = await loadGrid(s, { reporter: 'USA', flow: 'x', years: YEARS, by: 'product', level: 4 });
    expect(table(g)).toEqual({ 2709: [5000, 5000, 6000] });
    expect(files(s)).toEqual(['baci/c/USA/products.parquet']);
    expect(g.counted).toBe(false);
  });
  test('партнёры по укрупнённым группам товаров', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'DEU', flow: 'x', years: YEARS, by: 'partner', products: ['b:machines'] });
    expect(table(g)).toEqual({ RUS: [1500, 1300, 500] });
  });
  test('зеркало: экспорт Германии в Россию берётся из импорта России', async () => {
    const s = miniStore();
    const g = await loadGrid(s, { reporter: 'DEU', flow: 'x', years: YEARS, by: 'product', level: 6, partners: ['RUS'], weight: true });
    expect(table(g)).toEqual({ 870323: [80, 70, 30] });
    expect(files(s)).toEqual(['baci/f/RUS/m/p/DEU.parquet']);
  });
  test('цену делят на вес только тех поставок, у которых он известен', async () => {
    const rows: Row[] = [['RUS', 'KAZ', 100119, 2012, 1000, 0], ['RUS', 'KGZ', 100119, 2012, 300, 1], ['RUS', 'KGZ', 100119, 2013, 400, 2], ['RUS', 'KGZ', 270900, 2013, 100, 0]];
    const ask = (q: Partial<TradeQuery>) => loadGrid(miniStore(miniFiles(rows)), { reporter: 'RUS', flow: 'x', years: [2012, 2013], by: 'product', level: 6, ...q });
    expect(table(await ask({}))).toEqual({ 100119: [1300, 400], 270900: [0, 100] });
    expect(table(await ask({ weight: true }))).toEqual({ 100119: [1, 2], 270900: [0, NaN] });
    const g = await ask({ weighed: true });
    expect(table(g)).toEqual({ 100119: [300, 400] });
    expect(g.cover!.map((x) => Array.from(x))).toEqual([[300, 400], [1300, 500]]);
    // То же по одному партнёру, где вес записан прямо в строке поставки
    const k = await ask({ weighed: true, partners: ['KGZ'] });
    expect(table(k)).toEqual({ 100119: [300, 400] });
    expect(k.cover!.map((x) => Array.from(x))).toEqual([[300, 400], [300, 500]]);
  });
  test('чего нет, о том сказано прямо', async () => {
    const ask = (q: Partial<TradeQuery>) => loadGrid(miniStore(), { reporter: 'DEU', flow: 'x', years: YEARS, by: 'total', ...q });
    await expect(ask({ weight: true })).rejects.toThrow(NotAvailable);
    await expect(ask({ by: 'product', level: 6 })).rejects.toThrow(/четыре знака/);
    await expect(ask({ partners: ['USA'], products: ['8703'] })).rejects.toThrow(/с США|со США/);
    await expect(ask({ reporter: 'RUS', by: 'partner', weight: true })).rejects.toThrow(/Назовите партнёров/);
  });
});

describe('весь мир', () => {
  test('мировой экспорт в страну это её импорт', async () => {
    const a = await loadGrid(miniStore(), { reporter: 'world', flow: 'x', years: YEARS, by: 'product', level: 4, partners: ['RUS'] });
    const b = await loadGrid(miniStore(), { reporter: 'RUS', flow: 'm', years: YEARS, by: 'product', level: 4 });
    expect(table(a)).toEqual(table(b));
  });
  test('мировой импорт по странам происхождения это их экспорт', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'world', flow: 'm', years: YEARS, by: 'partner', products: ['87'] });
    expect(table(g)).toEqual({ CHN: [600, 1100, 3000], DEU: [1500, 1300, 500], KGZ: [0, 50, 600] });
  });
  test('о недостающей торговле соседей сказано отдельно', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'world', flow: 'x', years: YEARS, by: 'total', partners: ['RUS'] });
    expect(g.gaps).toEqual([{ partner: 'BLR', years: [2013, 2014], hidden: true }]);
  });
});

describe('много стран сразу', () => {
  const asks: Partial<TradeQuery>[] = [
    { by: 'total' },
    { by: 'total', flow: 'balance' },
    { by: 'product', level: 2 },
    { by: 'product', level: 4 },
    { by: 'partner' },
    { by: 'partner', products: ['b:machines'] },
    { by: 'total', products: ['8703'] },
    { by: 'total', partners: ['RUS'] },
    { by: 'product', level: 6, partners: ['RUS'] },
    { by: 'total', partners: ['RUS', 'KAZ'], products: ['87'] },
    { by: 'total', partners: ['DEU'] },
    { by: 'total', exceptPartners: ['RUS'] },
  ];
  test.each(asks.map((a) => [JSON.stringify(a), a] as const))('общие файлы дают те же числа и пропуски: %s', async (_, ask) => {
    for (const reporter of ['RUS', 'KGZ', 'DEU', 'BLR', 'CHN'])
      for (const flow of ['x', 'm'] as const) {
        if (ask.partners?.every((p) => p === reporter)) continue;
        // Разбивка Германии и России по товарам есть только с партнёрами из СНГ и Китая
        const q = { reporter, flow, years: YEARS, by: 'total', ...ask } as TradeQuery;
        const [one, many] = await Promise.all([loadGrid(miniStore(), q), loadGrid(miniStore(), { ...q, many: 500 })]);
        expect(table(many), `${reporter} ${flow}`).toEqual(table(one));
        expect(many.gaps, `${reporter} ${flow}`).toEqual(one.gaps);
      }
  });
  test('берутся общие файлы, а не по файлу на страну', async () => {
    const s = miniStore();
    await loadGrid(s, { reporter: 'DEU', flow: 'x', years: [2014, 2014], by: 'product', level: 4, many: 226 });
    expect(files(s)).toEqual(['baci/w/hs4/2014.parquet']);
  });
});

describe('группы и пропуски', () => {
  const block = (e: Partial<TradeBlock>): TradeBlock => ({ id: 'A', kind: 'trade', who: 'this', flow: 'm', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...e });
  test('ЕАЭС как одно целое не покупает у самого себя дважды', async () => {
    // Из России в ЕАЭС: ни один участник ничего не ввозил, кроме самой России, а с собой страна не торгует
    const g = await loadTrade(miniStore(), block({ partners: ['KGZ'] }), { me: 'u:eaeu', years: YEARS });
    expect(get(g, 'total')).toEqual([500, 650, 1000]);
  });
  test('партнёр «группа как одно целое» это одна строка', async () => {
    const g = await loadTrade(miniStore(), block({ who: 'CHN', flow: 'x', by: 'partner', partners: ['u:eaeu', 'KGZ'] }), { me: '', years: YEARS });
    expect(table(g)).toEqual({ KGZ: [400, 700, 1200], 'u:eaeu': [700, 900, 2400] });
    // Киргизия стоит отдельной строкой, значит в группе её уже нет: иначе она вошла бы в сумму дважды
    expect(g.items.find((i) => i.id === 'u:eaeu')?.label).toBe('ЕАЭС, остальные страны');
    const all = await loadTrade(miniStore(), block({ who: 'CHN', flow: 'x', by: 'partner', partners: ['u:eaeu'] }), { me: '', years: YEARS });
    expect([all.items[0].label, table(all)['u:eaeu']]).toEqual(['ЕАЭС', [1100, 1600, 3600]]);
  });
  test('год без данных у BACI это пропуск, а не ноль', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'KGZ', flow: 'x', years: [2011, 2015], by: 'total' });
    expect(get(g, 'total')).toEqual([NaN, 500, 650, 1000, NaN]);
  });
  test('в общей сумме названы соседи, о торговле с которыми никто не сообщил', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'RUS', flow: 'm', years: YEARS, by: 'total' });
    expect(g.gaps).toEqual([{ partner: 'BLR', years: [2013, 2014], hidden: true }]);
    expect(get(g, 'total')).toEqual([2600, 2150, 3250]);
  });
  test('сосед без отчётности остаётся строкой с пропусками, даже если раньше торговли не было', async () => {
    const g = await loadGrid(miniStore(), { reporter: 'RUS', flow: 'x', years: [2013, 2014], by: 'partner' });
    expect(get(g, 'BLR')).toEqual([NaN, NaN]);
  });
});

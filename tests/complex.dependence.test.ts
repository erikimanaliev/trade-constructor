import { describe, expect, it } from 'vitest';
import { dependence as ind } from '@/engine/catalog/complex/dependence';
import type { ColumnsResult } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import type { Row } from './helpers/mini';
import { trade, worldStore } from './helpers/world';

const at = (c: ColumnsResult, row: string, col: string) => c.y[c.rows.findIndex((r) => r.id === row) * c.cols.length + c.cols.findIndex((x) => x.id === col)];
const who = (c: ColumnsResult) => c.texts!.find((t) => t.id === 'who')!.v;

/** Ввоз Казахстана и Беларуси, млн долларов. */
const ROWS: Row[] = [
  // Телефоны: 2012 год Китай 50 из 100, 2014 год 80 из 100
  trade('CHN', 'KAZ', 851712, 2012, 50), trade('DEU', 'KAZ', 851712, 2012, 50), trade('CHN', 'KAZ', 851712, 2014, 80), trade('DEU', 'KAZ', 851712, 2014, 20),
  // Рации: та же позиция 8517, но весь ввоз из Германии
  trade('DEU', 'KAZ', 851761, 2014, 40),
  // Автомобили: три поставщика, ни один не даёт половины
  trade('RUS', 'KAZ', 870323, 2012, 90), trade('RUS', 'KAZ', 870323, 2014, 40), trade('DEU', 'KAZ', 870323, 2014, 30), trade('CHN', 'KAZ', 870323, 2014, 30),
  // Пшеница: один поставщик, но сам Казахстан вывозит её намного больше
  trade('RUS', 'KAZ', 100199, 2012, 10), trade('RUS', 'KAZ', 100199, 2014, 60), trade('KAZ', 'KGZ', 100199, 2014, 500),
  // Беларусь: половина ввоза из России, с 2013 года обе молчат
  trade('RUS', 'BLR', 270900, 2012, 50), trade('DEU', 'BLR', 870323, 2012, 50), trade('DEU', 'BLR', 870323, 2014, 50),
  // Россия: каждый десятый доллар приходится на Беларусь
  trade('BLR', 'RUS', 40610, 2012, 10), trade('CHN', 'RUS', 40610, 2012, 5), trade('CHN', 'RUS', 851712, 2012, 85),
  trade('CHN', 'RUS', 40610, 2014, 10), trade('CHN', 'RUS', 851712, 2014, 90),
];
const told = ['CHN', 'KGZ', 'KAZ', 'DEU', 'USA', 'ARM'];
const store = () => worldStore(ROWS, { reported: { 2013: told, 2014: told } });
const run = async (more: Partial<Params> = {}) => {
  const p: Params = { ...ind.defaults, countries: ['KAZ'], partner: 'world', by: 'product', level: 6, years: [2012, 2014], n: 50, variant: 'share', ...more };
  const s = store();
  const r = await ind.compute!(s, p);
  return { ...r, said: ind.say!(r, p).join(' '), asked: s.asked };
};

describe('зависимость от поставщиков', () => {
  it('оставляет товары, где одна страна даёт не меньше порога, и ставит первыми крупные', async () => {
    const c = (await run()).columns!;
    expect(c.rows.map((r) => r.id)).toEqual(['851712', '100199', '851761']);
    expect(who(c)).toEqual(['Китай', 'Россия', 'Германия']);
    expect(at(c, '851712', 'v')).toBe(100e3);
    // Весь ввоз за 2014 год: 100 + 40 + 100 + 60
    expect(at(c, '851712', 'part')).toBeCloseTo(1 / 3, 12);
    expect(at(c, '851712', 'share')).toBeCloseTo(0.8, 12);
    expect(at(c, '851712', 'hhi')).toBeCloseTo(6800, 8);
    expect(at(c, '851712', 'n')).toBe(2);
    expect(at(c, '851712', 'own')).toBe(0);
    expect(at(c, '100199', 'own')).toBe(500e3);
  });

  it('показывает долю той же страны в первом году', async () => {
    const c = (await run()).columns!;
    expect(at(c, '851712', 'was')).toBeCloseTo(0.5, 12);
    expect(at(c, '100199', 'was')).toBe(1);
    // В 2012 году этот товар не ввозили
    expect(at(c, '851761', 'was')).toBeNaN();
  });

  it('порог можно поднять, а поставщика назвать', async () => {
    expect((await run({ n: 90 })).columns!.rows.map((r) => r.id)).toEqual(['100199', '851761']);
    expect((await run({ partner: 'CHN' })).columns!.rows.map((r) => r.id)).toEqual(['851712']);
    await expect(run({ partner: 'USA' })).rejects.toThrow(/США/);
  });

  it('правило Еврокомиссии: HHI больше 4 000 и ввоз больше своего вывоза', async () => {
    const c = (await run({ variant: 'ec' })).columns!;
    // Пшеница выпала: её вывозят в восемь раз больше, чем ввозят. У автомобилей HHI 3 400
    expect(c.rows.map((r) => r.id)).toEqual(['851712', '851761']);
  });

  it('четыре знака складывают соседние товары', async () => {
    const c = (await run({ level: 4 })).columns!;
    // 8517: Китай 80, Германия 60
    expect(at(c, '8517', 'share')).toBeCloseTo(80 / 140, 12);
    expect(c.rows.map((r) => r.id)).toEqual(['8517', '1001']);
  });

  it('по годам: доля ввоза с одним главным поставщиком, разделённая по странам', async () => {
    const { table: t } = await run({ by: 'total' });
    expect(t!.axis.labels).toEqual(['2012', '2013', '2014']);
    // 2014: Китай 100 из 300, Россия 60, Германия 40. 2012: Россия 90 + 10 из 200, телефоны 50 на 50 считаются
    const row = (id: string) => [...t!.y.slice(t!.rows.findIndex((r) => r.id === id) * 3, t!.rows.findIndex((r) => r.id === id) * 3 + 3)];
    expect(row('CHN')[2]).toBeCloseTo(100 / 300, 12);
    expect(row('RUS')[2]).toBeCloseTo(60 / 300, 12);
    expect(row('DEU')[2]).toBeCloseTo(40 / 300, 12);
    expect(row('RUS')[0]).toBeCloseTo(100 / 200, 12);
    // В 2013 году ввоза в примере нет: доли посчитать не из чего
    expect(row('CHN')[1]).toBeNaN();
    expect(t!.dim).toBe('part');
  });

  it('по годам для нескольких стран: одна строка на страну', async () => {
    const { table: t } = await run({ by: 'total', countries: ['KAZ', 'RUS'] });
    expect(t!.rows.map((r) => r.id)).toEqual(['KAZ', 'RUS']);
    expect(t!.y[2]).toBeCloseTo(200 / 300, 12);
    expect(t!.y[5]).toBe(1);
    const china = (await run({ by: 'total', partner: 'CHN' })).table!;
    expect([china.rows.length, china.y[2]]).toEqual([1, 100 / 300]);
  });

  it('поставщик, о котором молчат обе стороны: говорит, сколько на него приходилось, и сравнивает без него', async () => {
    const r = await run({ countries: ['RUS'], years: [2012, 2014] });
    const n = r.notes.find((x) => /Беларусь/.test(x.text) && /завыш/.test(x.text))!;
    expect(n.level).toBe('warn');
    expect(n.text).toMatch(/10\u00a0%/);
    // Весь сыр в 2012 году: 10 из Беларуси, 5 из Китая. Теперь видно только Китай, и его доля обманчива
    expect(at(r.columns!, '040610', 'share')).toBe(1);
    expect(at(r.columns!, '040610', 'gone')).toBeCloseTo(10 / 15, 12);
    expect(at(r.columns!, '851712', 'gone')).toBe(0);
    expect(r.said).toMatch(/Сыр[^;]*видны не все поставщики/);
    // Молчащих поставщиков нет, и столбца нет
    expect((await run()).columns!.cols.some((c) => c.id === 'gone')).toBe(false);
  });

  it('если молчит крупный поставщик, доли не считает', async () => {
    // На Россию приходилась половина ввоза Беларуси
    await expect(run({ countries: ['BLR'] })).rejects.toThrow(/Беларус.*Россия/s);
    await expect(run({ countries: ['BLR'] })).rejects.toMatchObject({ hint: expect.stringMatching(/2012/) });
    const { table: t, notes } = await run({ countries: ['BLR'], by: 'total' });
    expect([...t!.y].filter((v) => !Number.isNaN(v)).length).toBeGreaterThan(0);
    expect(t!.rows.every((_, i) => Number.isNaN(t!.y[i * 3 + 2]))).toBe(true);
    expect(notes.some((x) => /2013–2014/.test(x.text))).toBe(true);
  });

  it('грузит только нужные группы товаров', async () => {
    const { asked, columns } = await run({ products: ['85'] });
    expect(asked.filter((f) => f.includes('/m/h/'))).toEqual(['baci/f/KAZ/m/h/85.parquet']);
    // Доля во ввозе тоже считается внутри отбора
    expect(at(columns!, '851712', 'part')).toBeCloseTo(100 / 140, 12);
  });

  it('пересказывает главное и не обещает лишнего', async () => {
    const { said } = await run();
    expect(said).toMatch(/66,7\u00a0% ввоза Казахстана/);
    expect(said).toMatch(/Китай/);
    expect(ind.limits.join(' ')).toMatch(/производств/);
  });

  it('стран вне СНГ и Китая здесь нет', async () => {
    await expect(run({ countries: ['DEU'] })).rejects.toThrow(/Герман/);
  });
});

import { describe, expect, it } from 'vitest';
import { eci, eciYears, pci, space } from '@/engine/catalog/complex/complexity';
import { marginsIndicator, theilParts } from '@/engine/catalog/complex/margins';
import { expy, expyYears, prody } from '@/engine/catalog/complex/prody';
import type { ColumnsResult } from '@/engine/outcome';
import { trade, worldStore } from './helpers/world';

/** Значение по строке и столбцу готовой таблицы. */
export const at = (c: ColumnsResult, row: string, col: string) => c.y[c.rows.findIndex((r) => r.id === row) * c.cols.length + c.cols.findIndex((x) => x.id === col)];

/**
 * Три страны и пять товаров. Германия: машины, телефоны, лекарства. Китай: телефоны и футболки. Кыргызстан: футболки и золото.
 * Армения вывозит меньше миллиарда долларов, в Беларуси здесь меньше миллиона жителей: в индекс обе не входят.
 */
const ROWS = [
  trade('DEU', 'USA', 870323, 2014, 1000), trade('DEU', 'USA', 851712, 2014, 1000), trade('DEU', 'USA', 300490, 2014, 1000),
  trade('CHN', 'USA', 851712, 2014, 1000), trade('CHN', 'USA', 610910, 2014, 1000),
  trade('KGZ', 'RUS', 610910, 2014, 1000), trade('KGZ', 'RUS', 710812, 2014, 1000),
  trade('ARM', 'RUS', 220820, 2014, 90), trade('BLR', 'RUS', 40610, 2014, 1100),
];
const people = { RUS: 144e6, CHN: 1400e6, KGZ: 7e6, KAZ: 20e6, BLR: 0.9e6, DEU: 83e6, USA: 330e6, ARM: 3e6 };
const store = () => worldStore(ROWS, { people });

// Собственное число и вектор этой матрицы: λ = (13 + √37) / 24
const L = (13 + Math.sqrt(37)) / 24;
const K = [1, -6 * (5 / 6 - L), (-6 * (5 / 6 - L)) / (4 * (L - 0.75))];
const avg = (K[0] + K[1] + K[2]) / 3;
const sd = Math.sqrt(K.reduce((s, v) => s + (v - avg) ** 2, 0) / 3);
const ECI = K.map((v) => (v - avg) / sd);

describe('рейтинг сложности', () => {
  it('ECI, место, разнообразие и распространённость совпадают с расчётом на бумаге', async () => {
    const r = await eci.compute!(store(), { ...eci.defaults, countries: ['all'], years: [2014, 2014] });
    const c = r.columns!;
    expect(c.rows.map((x) => x.id)).toEqual(['DEU', 'CHN', 'KGZ']);
    ['DEU', 'CHN', 'KGZ'].forEach((iso, i) => {
      expect(at(c, iso, 'eci')).toBeCloseTo(ECI[i], 6);
      expect(at(c, iso, 'rank')).toBe(i + 1);
    });
    expect(at(c, 'DEU', 'div')).toBe(3);
    expect(at(c, 'DEU', 'ubi')).toBeCloseTo(4 / 3, 6);
    expect(at(c, 'KGZ', 'x')).toBe(2e6);
    expect(r.records).toBe(9);
  });

  it('место считается среди всех стран, даже если показаны не все, а выпавшие названы', async () => {
    const r = await eci.compute!(store(), { ...eci.defaults, countries: ['KGZ', 'BLR'], years: [2014, 2014] });
    expect(r.columns!.rows.map((x) => x.id)).toEqual(['KGZ']);
    expect(at(r.columns!, 'KGZ', 'rank')).toBe(3);
    expect(r.notes.map((n) => n.text).join(' ')).toContain('Беларусь');
  });

  it('по годам индекс берётся из готовой таблицы стран', async () => {
    const panel = { c: [417, 417, 156], t: [0, 1, 1], eci: [-1, -0.5, 0.7] };
    const r = await eciYears.compute!(worldStore(ROWS, { people, extra: { 'baci/w/panel.parquet': panel } }), { countries: ['KGZ', 'CHN'], years: [2012, 2013] });
    expect(r.table!.axis.labels).toEqual(['2012', '2013']);
    expect([...r.table!.y]).toEqual([-1, -0.5, NaN, 0.7]);
  });
});

describe('сложность товаров', () => {
  it('PCI в одной шкале с ECI', async () => {
    const c = (await pci.compute!(store(), { ...pci.defaults, years: [2014, 2014] })).columns!;
    expect(c.rows.map((x) => x.id).sort()).toEqual(['3004', '6109', '7108', '8517', '8703']);
    const mean = (at(c, '8703', 'pci') + at(c, '8517', 'pci') + at(c, '3004', 'pci')) / 3;
    expect(mean).toBeCloseTo(ECI[0], 6);
    expect(at(c, '8517', 'ubi')).toBe(2);
    expect(at(c, '8517', 'w')).toBe(2e6);
  });

  it('отбор товаров сужает список, но не меняет сами индексы', async () => {
    const all = (await pci.compute!(store(), { ...pci.defaults, years: [2014, 2014] })).columns!;
    const some = (await pci.compute!(store(), { ...pci.defaults, years: [2014, 2014], products: ['61'] })).columns!;
    expect(some.rows.map((x) => x.id)).toEqual(['6109']);
    expect(at(some, '6109', 'pci')).toBe(at(all, '6109', 'pci'));
    expect(at(some, '6109', 'rank')).toBe(at(all, '6109', 'rank'));
  });
});

describe('что страна могла бы вывозить', () => {
  it('близость Кыргызстана к товарам, которых у него ещё нет', async () => {
    const r = await space.compute!(store(), { ...space.defaults, countries: ['KGZ'], years: [2014, 2014] });
    const c = r.columns!;
    // Близки к телефонам: сами телефоны 1, машины 1/2, лекарства 1/2, футболки 1/2. Из них у Кыргызстана футболки
    expect(at(c, '8517', 'density')).toBeCloseTo(0.5 / 2.5, 6);
    expect(at(c, '8703', 'density')).toBeCloseTo(0, 6);
    expect(at(c, '8517', 'distance')).toBeCloseTo(0.8, 6);
    expect(c.rows.map((x) => x.id).sort()).toEqual(['3004', '8517', '8703']);
    expect(c.scatter).toMatchObject({ x: 'density', y: 'pci' });
  });

  it('говорит, что близость не совет', async () => {
    const r = await space.compute!(store(), { ...space.defaults, countries: ['KGZ'], years: [2014, 2014] });
    expect(r.notes.some((n) => n.level === 'warn' && /не совет/.test(n.text))).toBe(true);
  });

  it('страну вне расчёта называет прямо', async () => {
    await expect(space.compute!(store(), { ...space.defaults, countries: ['ARM'], years: [2014, 2014] })).rejects.toThrow(/Армени/);
  });
});

describe('PRODY и EXPY на маленьком мире', () => {
  // Германия: доля машин, телефонов и лекарств по 1/3, доход 60 000. Китай 1/2 и 1/2, 20 000. Кыргызстан 1/2 и 1/2, 6 000
  const income = { DEU: 60000, CHN: 20000, KGZ: 6000, ARM: 15000, BLR: 25000 };
  const phones = (60000 / 3 + 20000 / 2) / (1 / 3 + 1 / 2);
  const shirts = (20000 + 6000) / 2;

  it('доход товаров и корзин', async () => {
    const goods = (await prody.compute!(worldStore(ROWS, { people, income }), { ...prody.defaults, years: [2014, 2014] })).columns!;
    expect(at(goods, '8517', 'prody')).toBeCloseTo(phones, 6);
    expect(at(goods, '6109', 'prody')).toBeCloseTo(shirts, 6);
    expect(at(goods, '7108', 'prody')).toBeCloseTo(6000, 6);
    const c = (await expy.compute!(worldStore(ROWS, { people, income }), { ...expy.defaults, countries: ['all'], years: [2014, 2014] })).columns!;
    expect(at(c, 'DEU', 'expy')).toBeCloseTo((60000 + phones + 60000) / 3, 6);
    expect(at(c, 'KGZ', 'expy')).toBeCloseTo((shirts + 6000) / 2, 6);
    expect(at(c, 'KGZ', 'income')).toBe(6000);
    // Отклонения от прямой по методу наименьших квадратов в логарифмах в сумме дают ноль
    expect(c.rows.reduce((s, r) => s + Math.log(1 + at(c, r.id, 'gap')), 0)).toBeCloseTo(0, 9);
  });

  it('по годам оценка товаров не меняется', async () => {
    const rows = [...ROWS, trade('KGZ', 'RUS', 610910, 2013, 3000), trade('KGZ', 'RUS', 710812, 2013, 1000)];
    const t = (await expyYears.compute!(worldStore(rows, { people, income }), { countries: ['KGZ'], years: [2013, 2014], base: 2014 })).table!;
    expect(t.y[0]).toBeCloseTo((shirts * 3 + 6000) / 4, 6);
    expect(t.y[1]).toBeCloseTo((shirts + 6000) / 2, 6);
  });
});

describe('ширина и глубина', () => {
  // Китай: рубашки 100 из 400 в мире. Германия: рубашки 300 и машины 600
  const rows = [
    trade('CHN', 'USA', 610910, 2013, 100), trade('DEU', 'USA', 610910, 2013, 300), trade('DEU', 'USA', 870323, 2013, 600),
    trade('CHN', 'USA', 610910, 2014, 100), trade('CHN', 'USA', 870323, 2014, 100), trade('DEU', 'USA', 610910, 2014, 300), trade('DEU', 'USA', 870323, 2014, 600),
  ];

  it('рост веса раскладывается на ширину и глубину без остатка', async () => {
    const base = { ...marginsIndicator.defaults, countries: ['CHN'], years: [2013, 2014] as [number, number] };
    const ext = (await marginsIndicator.compute!(worldStore(rows), { ...base, variant: 'ext' })).table!;
    const int = (await marginsIndicator.compute!(worldStore(rows), { ...base, variant: 'int' })).table!;
    expect([...ext.y]).toEqual([300 / 900, 1]);
    expect(int.y[0]).toBeCloseTo(100 / 300, 12);
    expect(int.y[1]).toBeCloseTo(200 / 900, 12);
    const c = (await marginsIndicator.compute!(worldStore(rows), { ...base, variant: 'growth' })).columns!;
    expect(at(c, 'CHN', 'share')).toBeCloseTo(1, 12);
    expect((1 + at(c, 'CHN', 'dext')) * (1 + at(c, 'CHN', 'dint'))).toBeCloseTo(2, 12);
  });

  it('на рынке одной страны сравнивает с остальными её поставщиками', async () => {
    const more = [...rows, trade('DEU', 'KAZ', 610910, 2014, 40), trade('CHN', 'KAZ', 610910, 2014, 10), trade('DEU', 'KAZ', 870323, 2014, 60)];
    const p = { ...marginsIndicator.defaults, countries: ['CHN'], partner: 'KAZ', years: [2014, 2014] as [number, number] };
    expect((await marginsIndicator.compute!(worldStore(more), { ...p, variant: 'ext' })).table!.y[0]).toBeCloseTo(0.4, 12);
    expect((await marginsIndicator.compute!(worldStore(more), { ...p, variant: 'int' })).table!.y[0]).toBeCloseTo(0.25, 12);
  });

  it('страна без шести знаков переводит всех на четыре и говорит об этом', async () => {
    const r = await marginsIndicator.compute!(worldStore(rows), { ...marginsIndicator.defaults, countries: ['CHN', 'DEU'], years: [2013, 2014] });
    expect(r.notes.some((n) => /четыр/.test(n.title))).toBe(true);
  });

  it('части индекса Тейла складываются в целый', async () => {
    const run = async (variant: string) => (await theilParts.compute!(worldStore(rows), { ...theilParts.defaults, countries: ['CHN'], years: [2013, 2014], variant })).table!;
    const [parts, total] = [await run('parts'), await run('total')];
    expect(parts.rows.map((r) => r.id)).toEqual(['ext', 'int']);
    expect([...parts.y]).toEqual([Math.log(5199), Math.log(5199 / 2), 0, 0]);
    expect([...total.y]).toEqual([Math.log(5199), Math.log(5199 / 2)]);
  });
});

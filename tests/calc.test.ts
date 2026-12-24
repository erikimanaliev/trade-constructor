import { describe, expect, test } from 'vitest';
import { cagr, growth, hhi, rca, shareOf } from '@/engine/calc/indicators';
import { corridor } from '@/engine/calc/corridor';
import { loadGrid } from '@/engine/data/trade';
import { row, totals } from '@/engine/data/grid';
import { loadWorldProducts } from '@/engine/data/world';
import { miniStore } from './helpers/mini';

const near = (got: ArrayLike<number> | null, want: number[], d = 3) => {
  expect(got).not.toBeNull();
  want.forEach((w, i) => (Number.isNaN(w) ? expect(got![i]).toBeNaN() : expect(got![i]).toBeCloseTo(w, d)));
};
const rus = () => loadGrid(miniStore(), { reporter: 'RUS', flow: 'm', years: [2012, 2014], by: 'partner' });

describe('доли', () => {
  test('доля Китая в сумме зеркальных потоков', async () => {
    const g = await rus();
    near(row(shareOf(g, totals(g)), 'CHN'), [19.231, 32.558, 61.538]);
  });
  test('внешний знаменатель, например официальный итог, меняет долю', async () => {
    const g = await rus();
    near(row(shareOf(g, Float64Array.from([5000, 7000, NaN])), 'CHN'), [10, 10, NaN]);
  });
  test('пропуск остаётся пропуском, а не нулевой долей', async () => {
    const g = await rus();
    near(row(shareOf(g, totals(g)), 'BLR'), [19.231, NaN, NaN]);
  });
});

describe('темпы роста', () => {
  const q = { reporter: 'KGZ', flow: 'x' as const, years: [2012, 2014] as [number, number], partners: ['RUS'] };
  test('к предыдущему году', async () => {
    near(row(growth(await loadGrid(miniStore(), { ...q, by: 'total' }), 'yoy'), 'total'), [NaN, 50, 400]);
  });
  test('индекс к выбранному году', async () => {
    near(row(growth(await loadGrid(miniStore(), { ...q, by: 'total' }), 'index', 1), 'total'), [66.667, 100, 500]);
  });
  test('от нуля темп роста не считается', async () => {
    near(row(growth(await loadGrid(miniStore(), { ...q, by: 'product', level: 6 }), 'yoy'), '870323'), [NaN, NaN, 1100]);
  });
  test('среднегодовой темп', async () => {
    const g = await loadGrid(miniStore(), { ...q, by: 'total' });
    expect(cagr(row(g, 'total')!, 0, 2)).toBeCloseTo(173.861, 3);
    expect(cagr(Float64Array.from([0, 1, 2]), 0, 2)).toBeNaN();
  });
  test('месяцы сравниваются с тем же месяцем год назад', () => {
    const y = Float64Array.from({ length: 13 }, (_, i) => (i === 12 ? 150 : 100));
    const labels = y.reduce<string[]>((a, _, i) => [...a, `${2021 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`], []);
    const g = growth({ axis: { kind: 'month', labels }, dim: 'total', items: [{ id: 'total', label: '' }], y, rest: y, unit: { k: 'money', cur: 'usd' }, gaps: [], rows: 0 }, 'yoy');
    expect(g.y[12]).toBeCloseTo(50, 6);
    expect(g.y[11]).toBeNaN();
  });
});

describe('RCA', () => {
  const load = async (exceptProducts: string[] = []) => {
    const s = miniStore();
    const x = await loadGrid(s, { reporter: 'KGZ', flow: 'x', years: [2014, 2014], by: 'product', level: 2, exceptProducts });
    return rca(x, await loadWorldProducts(s, { years: [2014, 2014], level: 2, exceptProducts }));
  };
  test('индекс Балассы совпадает с расчётом на бумаге', async () => {
    const r = await load();
    near(row(r.index, '87'), [1.62439], 5);
    near(row(r.index, '61'), [4.75714], 5);
    near(row(r.index, '71'), [11.1], 5);
  });
  test('симметричный индекс лежит между -1 и 1', async () => {
    const r = await load();
    near(row(r.symmetric, '87'), [(1.62439 - 1) / (1.62439 + 1)], 5);
  });
  test('исключённые товары уходят и из числителя, и из мирового итога', async () => {
    near(row((await load(['71', '27'])).index, '87'), [0.946341], 5);
  });
});

describe('HHI', () => {
  test('концентрация импорта по странам, нормированный индекс и число равных партнёров', async () => {
    const h = hhi(await rus());
    expect(h.index[2]).toBeCloseTo(4556.2, 1);
    expect(h.normalized[2]).toBeCloseTo(1834.3, 1);
    expect(h.equivalent[2]).toBeCloseTo(2.1948, 4);
    expect(h.count[2]).toBe(3);
  });
  test('один партнёр даёт 10 000', () => {
    const h = hhi({ axis: { kind: 'year', labels: ['2020'] }, dim: 'partner', items: [{ id: 'A', label: 'A' }], y: Float64Array.from([5]), rest: Float64Array.of(0), unit: { k: 'money', cur: 'usd' }, gaps: [], rows: 1 });
    expect(h.index[0]).toBe(10000);
    expect(h.normalized[0]).toBeNaN();
  });
});

describe('возможный реэкспорт', () => {
  const run = (base: [number, number], now: [number, number]) =>
    corridor(miniStore(), { origin: 'CHN', via: 'KGZ', dest: 'RUS', base, now, products: [], exceptProducts: [], minValue: 100, minGrowth: 2 });
  test('совпавший прирост: меньшая из двух прибавок по каждому товару', async () => {
    const r = await run([2012, 2012], [2014, 2014]);
    const car = r.rows.find((x) => x.id === '870323')!;
    expect(car.into).toEqual([100, 1000]);
    expect(car.out).toEqual([0, 600]);
    expect(car.matched).toBe(600);
    expect(r.rows.find((x) => x.id === '610910')!.matched).toBe(0);
    expect(r.matched).toBe(600);
    expect(r.outGrowth).toBe(650);
  });
  test('за несколько лет берётся среднее', async () => {
    const r = await run([2012, 2013], [2014, 2014]);
    expect(r.rows.find((x) => x.id === '870323')!.matched).toBe(575);
  });
  test('товар помечен, только если выросли оба потока и ввезли не меньше, чем вывезли', async () => {
    const r = await run([2012, 2012], [2014, 2014]);
    expect(r.rows.filter((x) => x.flagged).map((x) => x.id)).toEqual(['870323']);
  });
  test('прямые поставки видны рядом: рост может быть общим', async () => {
    const r = await run([2012, 2012], [2014, 2014]);
    expect(r.rows.find((x) => x.id === '870323')!.direct).toEqual([500, 2000]);
  });
});

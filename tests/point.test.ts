import { expect, test } from 'vitest';
import type { Outcome } from '@/engine/outcome';
import type { Recipe, View } from '@/engine/recipe';
import { pointOf } from '@/pages/build/point';

/** Выдуманные числа: у А нет 2021 года, у Б нет 2023, в 2020 пусто у обеих. */
const out = {
  title: '',
  table: { dim: 'country', axis: { kind: 'year', labels: ['2020', '2021', '2022', '2023'] }, rows: [{ id: 'A' }, { id: 'B' }], y: Float64Array.from([NaN, NaN, 5, 6, NaN, 2, 3, NaN]), unit: { k: 'num' } },
} as unknown as Outcome;
const recipe = (view: View) => ({ v: 1, view, mode: 'formula' }) as unknown as Recipe;
const bar = (at?: string) => recipe({ chart: 'bar', at });

test('у столбцов расчёт стоит за выбранный год', () => {
  expect(pointOf(out, bar('2022'), null)).toEqual({ row: 'A', period: '2022' });
  expect(pointOf(out, bar(), null)).toEqual({ row: 'A', period: '2023' });
});

test('выбранная строка остаётся при смене года', () => {
  expect(pointOf(out, bar('2022'), { row: 'B', period: '2021' })).toEqual({ row: 'B', period: '2022' });
});

test('нет числа за этот год: берём строку, где оно есть, а год не меняем', () => {
  expect(pointOf(out, bar('2021'), { row: 'A', period: '2022' })).toEqual({ row: 'B', period: '2021' });
  expect(pointOf(out, bar('2020'), null)?.period).toBe('2020');
});

test('у линий всё как прежде', () => {
  expect(pointOf(out, recipe({ chart: 'line', at: '2022' }), null)).toEqual({ row: 'A', period: '2023' });
  expect(pointOf(out, recipe({ chart: 'line' }), { row: 'B', period: '2021' })).toEqual({ row: 'B', period: '2021' });
});

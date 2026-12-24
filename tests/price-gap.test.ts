import { describe, expect, test } from 'vitest';
import { INDICATOR } from '@/engine/catalog';
import { runRecipe } from '@/engine/run';
import type { Params } from '@/engine/recipe';
import { trade, worldStore } from './helpers/world';

/** Казахстан продаёт России два товара по той же цене, что и другим. Во втором другим досталась тысячная доля, и по дикой цене. */
const rows = (dust: number) => [
  trade('KAZ', 'RUS', 870321, 2012, 100, 50_000),
  trade('KAZ', 'CHN', 870321, 2012, 80, 40_000),
  trade('KAZ', 'RUS', 270900, 2012, 10, 1_000_000),
  trade('KAZ', 'CHN', 270900, 2012, dust * 5, dust * 1000),
];
const gap = async (dust: number, variant: Params['variant']) => {
  const p = { ...INDICATOR.get('price-gap')!.defaults, countries: ['KAZ'], partner: 'RUS', years: [2012, 2012] as [number, number], variant };
  return (await runRecipe(worldStore(rows(dust)), { v: 1, view: {}, mode: 'indicator', id: 'price-gap', p })).outcome.table!.y[0];
};

describe('наценка для партнёра', () => {
  test('цена, взятая по крохам для остальных, в расчёт не входит', async () => {
    expect(await gap(1, 'sum')).toBeCloseTo(100, 6);
    expect(await gap(1, 'median')).toBeCloseTo(100, 6);
  });
  test('если остальные купили заметно, товар входит', async () => {
    // 110 млн против 100 млн + 1 млн т по 5 $ за кг
    expect(await gap(20, 'sum')).toBeCloseTo((110 / (100 + 5000)) * 100, 6);
  });
});

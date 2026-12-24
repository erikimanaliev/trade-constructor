import { describe, expect, test } from 'vitest';
import { INDICATOR, INDICATORS } from '@/engine/catalog';
import { yearAxis } from '@/engine/data/grid';
import { LoadError, type Store } from '@/engine/data/store';
import type { TableResult } from '@/engine/outcome';
import { paramsOf, runRecipe } from '@/engine/run';
import type { Broken } from '@/engine/say';

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('настройки показателя', () => {
  test('без страны и с группой вместо одной страны расчёт не начинается', () => {
    expect(() => paramsOf(INDICATOR.get('mapping')!, { countries: [] })).toThrow(/Страна не выбрана/);
    expect(() => paramsOf(INDICATOR.get('mapping')!, { countries: ['g:cis'] })).toThrow(/нужна одна страна/);
    expect(() => paramsOf(INDICATOR.get('cms')!, { countries: [] })).toThrow(/Страна не выбрана/);
  });
  test('неизвестная разновидность заменяется обычной', () => expect(paramsOf(INDICATOR.get('theil-parts')!, { variant: 'tons' }).variant).toBe(INDICATOR.get('theil-parts')!.defaults.variant));
  test('настройки по умолчанию у всех показателей подходят', () => INDICATORS.forEach((d) => expect(() => paramsOf(d, {})).not.toThrow()));
  test('нет файла за год: сказано, какого года нет', async () => {
    const none = (path: string) => Promise.reject(new LoadError(path, 404));
    const store = { json: none, has: async () => true, parquet: () => none('baci/w/hs4/2010.parquet') } as unknown as Store;
    const real = INDICATOR.get('pci')!;
    const compute = real.compute;
    real.compute = () => none('baci/w/hs4/2010.parquet') as never;
    try {
      await expect(runRecipe(store, { v: 1, view: {}, mode: 'indicator', id: 'pci', p: { ...real.defaults, years: [2010, 2010] } })).rejects.toThrow(/за 2010 год нет/);
    } finally {
      real.compute = compute;
    }
  });
});

describe('цены или объём: текст', () => {
  const table = (rows: number[][]): TableResult => ({ axis: yearAxis(2020, 2023), dim: 'total', unit: { k: 'index' }, rows: ['value', 'price', 'volume'].map((id) => ({ id, label: id })), y: Float64Array.from(rows.flat()) });
  const p = { countries: ['BLR'], years: [2020, 2024] as [number, number], flow: 'x' as const };
  const say = (rows: number[][], broken?: Broken) => INDICATOR.get('price-volume')!.say!({ table: table(rows), broken }, p).map(plain).join(' ');
  test('берётся последний год с числами, пропуск не выдаётся за снижение', () => {
    const s = say([[100, 120, 150, NaN], [100, 110, 120, NaN], [100, 109, 125, NaN]]);
    expect(s).toContain('С 2020 по 2022 год');
    expect(s).toContain('вырос на 50 %');
    expect(s).not.toContain('нет данных');
  });
  test('один год: сравнивать не с чем', () => expect(say([[100, NaN, NaN, NaN], [100, NaN, NaN, NaN], [100, NaN, NaN, NaN]])).toMatch(/Сравнить не с чем/));
  test('пропал крупный партнёр: падение не называется падением торговли', () => {
    const s = say([[100, 120, 30, 20], [100, 110, 120, 130], [100, 109, 25, 15]], new Map([['', { same: (a, b) => Number(a) >= 2022 === Number(b) >= 2022, what: 'неизвестна торговля с Россией', without: 'без торговли с Россией' }]]));
    expect(s).toMatch(/Сравнивать 2023 год с 2020 нельзя/);
  });
});

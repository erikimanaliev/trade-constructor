import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { absent, heard, silentYears } from '@/engine/data/reporting';
import { WIDER } from '@/engine/long';
import { sheetNotes } from '@/engine/notes';
import type { Recipe, Sheet, TradeBlock } from '@/engine/recipe';
import { runSheet } from '@/engine/sheet';
import { INDICATOR } from '@/engine/catalog';
import { REFS } from '@/engine/catalog/refs';
import { productLabel } from '@/engine/refs';
import { seriesCodes, sourceLines } from '@/export/sources';
import { miniFiles, miniStore } from './helpers/mini';

const json = (p: string) => JSON.parse(readFileSync(`data/${p}`, 'utf8'));
const block = (id: string, e: Partial<TradeBlock> = {}): TradeBlock => ({ id, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...e });

/** Случаи из аудита 24.12.2026 о данных и источниках. */
describe('данные: случаи из аудита', () => {
  test('кто отчитался после выхода BACI, в расчёте молчит', () => {
    const r = heard(json('refs/reporting.json'));
    // Алжир прислал отчёт за 2024 год в марте 2026 года, а BACI вышла в январе
    expect(silentYears(r, 'DZA', [2024])).toEqual([2024]);
    // Грузия свой отчёт перевыложила: прежний в BACI есть
    expect(silentYears(r, 'GEO', [2023, 2024])).toEqual([]);
  });
  test('Майотты в BACI нет с 2014 года: это пропуск, а не ноль', async () => {
    expect([2013, 2014, 2024].map((y) => absent('MYT', y))).toEqual([false, true, true]);
    expect(heard(json('refs/reporting.json')).within?.('MYT', 2020)).toBe(true);
  });
  test('Гонконг пошлин не берёт, и 2019 год у него не пропал', () => {
    const d = json('wb/TM.TAX.MRCH.WM.FN.ZS.json');
    expect([2018, 2019, 2020].map((y) => d.v.HKG[y - d.from])).toEqual([0, 0, 0]);
    expect(d.v.USA[2019 - d.from]).toBeNull();
  });
  test('в длинном ряду код 850780 шире, чем в справочнике 2012 года', () => {
    expect(WIDER().has('850780')).toBe(true);
    expect(productLabel('8473')).toMatch(/офисных машин/);
  });
  test('у каждого источника свой ключ', () => {
    const urls = [...INDICATOR.values()].filter((i) => i.refs.includes('wdi' as never)).map((i) => i.id);
    expect(urls.length).toBeGreaterThan(0);
    expect(JSON.stringify((REFS as unknown as Record<string, unknown>).wdi)).not.toMatch(/Tariff rate/);
  });
  test('в источниках только те ряды Банка России, что взяты в расчёт', () => {
    const p = { sources: json('sources.json').sources };
    const names = (id: string, extra = {}) => {
      const ind = INDICATOR.get(id)!;
      const r = { v: 1, view: {}, mode: 'indicator', id, p: { ...ind.defaults, ...extra } } as unknown as Recipe;
      return sourceLines(['cbr'], p, seriesCodes(r)).map((s) => s.name.split(': ')[1]);
    };
    expect(names('rates', { variant: 'cny' })).toEqual(['курсы и ключевая ставка']);
    expect(names('ru-trade-month')).toEqual(['экспорт и импорт']);
    expect(names('settlement')).toEqual(['валюта расчётов']);
  });
});

describe('две версии кодов: случаи из аудита', () => {
  test('порядок блоков не меняет предупреждение, а исключённый партнёр в нём не назван', async () => {
    const f = miniFiles();
    const col = (rows: number[][]) => ({ p: rows.map((r) => r[0]), t: rows.map((r) => r[1]), v: rows.map((r) => r[2]) });
    // Год 2014: Россия совпадает, Италия расходится, записи о Таджикистане в кодах 2017 года нет
    f.set('baci/f/KAZ/x/partners.parquet', col([[643, 2, 1000], [380, 2, 5000], [762, 2, 900]]));
    f.set('baci/f/KAZ/x/partners-hs17.parquet', col([[643, 2, 1000], [380, 2, 18000]]));
    const say = async (blocks: Sheet['blocks'], expr: string) => {
      const store = miniStore(f);
      const s: Sheet = { countries: ['KAZ'], years: [2012, 2014], blocks, expr };
      return (await sheetNotes(store, s, await runSheet(store, s))).find((n) => /версии кодов/.test(n.title))?.text;
    };
    const [r, i] = [block('A', { partners: ['RUS'] }), block('B', { partners: ['ITA'] })];
    const a = await say([r, i], 'A+B');
    expect(a).toMatch(/в Италию/);
    expect(await say([{ ...i, id: 'A' }, { ...r, id: 'B' }], 'A+B')).toBe(a);
    expect(await say([block('A', { exceptPartners: ['ITA'] })], 'A')).toMatch(/в Таджикистан.*ни одной записи по кодам 2017 года/);
    expect(await say([r], 'A')).toBeUndefined();
  });
});

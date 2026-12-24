import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { INDICATOR } from '@/engine/catalog';
import type { Store } from '@/engine/data/store';
import { loadGrid } from '@/engine/data/trade';
import type { Params, Recipe, Sheet, TradeBlock } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { lostPairs } from '@/engine/unseen';
import { PRESET } from '@/presets';
import { diskStore } from '../scripts/node-store';
import { trade, worldStore } from './helpers/world';

/**
 * Россия и Беларусь с 2013 года не отчитываются, поэтому их торговля друг с другом неизвестна.
 * Всё остальное растёт. Ни один ответ не должен назвать этот пропуск падением.
 */
const YEARS = [2012, 2013, 2014];
const ALL = ['RUS', 'CHN', 'KGZ', 'KAZ', 'BLR', 'DEU', 'USA', 'ARM'];
const grow = (from: string, to: string, list: number[], k = 870321) => list.map((v, i) => trade(from, to, k, YEARS[i], v));
const ROWS = [
  trade('RUS', 'BLR', 270900, 2012, 50),
  trade('BLR', 'RUS', 870321, 2012, 50),
  ...grow('BLR', 'DEU', [20, 22, 24], 270900),
  ...grow('BLR', 'KAZ', [20, 24, 28]),
  ...grow('RUS', 'KAZ', [10, 14, 20]),
  ...grow('RUS', 'CHN', [100, 101, 102], 270900),
  ...grow('KAZ', 'KGZ', [5, 7, 9]),
  ...grow('KAZ', 'CHN', [60, 61, 62], 270900),
];
const reported = { 2013: ALL.filter((i) => i !== 'RUS' && i !== 'BLR'), 2014: ALL.filter((i) => i !== 'RUS' && i !== 'BLR') };
const store = worldStore(ROWS, { reported });
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const say = async (r: Recipe, s: Store = store) => (await runRecipe(s, r)).outcome.say.map(plain).join(' ');
const block = (e: Partial<TradeBlock> = {}): TradeBlock => ({ id: 'A', kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...e });
const formula = (expr: string, e: Partial<TradeBlock> = {}, more: Partial<Sheet> = {}): Recipe => ({ v: 1, view: {}, mode: 'formula', sheet: { countries: ['BLR'], years: [2012, 2014], blocks: [block(e)], expr, ...more } });
const indicator = (id: string, p: Partial<Params>): Recipe => ({ v: 1, view: {}, mode: 'indicator', id, p: { ...INDICATOR.get(id)!.defaults, years: [2012, 2014], ...p } });

describe('союз, внутри которого не видна крупная пара', () => {
  test('пресет eaeu-inside: снижение не названо, дана доля без этой пары', async () => {
    const r = PRESET.get('eaeu-inside')!.recipe;
    if (r.mode !== 'indicator') throw new Error('ждали показатель');
    const s = await say({ ...r, p: { ...r.p, countries: ['u:eaeu'], years: [2012, 2014] } });
    expect(s).toContain('Годы нельзя сравнивать между собой: неизвестна торговля Беларуси с Россией за 2013–2014 годы');
    // Без пары: (20 + 10 + 5) / 215 и (28 + 20 + 9) / 245
    expect(s).toContain('Без торговли Беларуси с Россией во всех годах: 16,3 % в 2012 году и 23,3 % в 2014, рост на 7 п. п.');
    expect(s).not.toContain('снижение');
  });
  test('союз и страна в одном списке: союз не попадает в снижение', async () => {
    const s = await say(formula('ДОЛЯ(A; B)', {}, { countries: ['u:eaeu', 'KAZ', 'ARM', 'CHN'], blocks: [block({ partners: ['u:eaeu'] }), { ...block(), id: 'B' }] }));
    expect(s).not.toMatch(/снижение: ЕАЭС/);
    expect(s).toMatch(/ЕАЭС без торговли Беларуси с Россией во всех годах: 16,3 %/);
    expect(s).toContain('ЕАЭС: годы нельзя сравнивать между собой, неизвестна торговля Беларуси с Россией за 2013–2014 годы.');
  });
  test('причина не повторяется, если она уже названа у строки', async () => {
    const s = await say(formula('A', {}, { countries: ['BLR', 'KAZ'] }));
    expect(s.match(/неизвестна торговля/g)).toHaveLength(1);
  });
});

describe('пропуск в начале ряда, а сравниваем поздние годы', () => {
  const Y = [2020, 2021, 2022];
  const rows = (from: string, to: string, list: number[]) => list.flatMap((v, i) => (v ? [trade(from, to, 870321, Y[i], v)] : []));
  const late = worldStore(['KAZ', 'ARM', 'KGZ', 'DEU'].flatMap((i, n) => rows(i, 'CHN', [20 + n, 24 + n, 28 + n])).concat([trade('ARM', 'RUS', 870321, 2019, 50)], rows('ARM', 'RUS', [0, 50, 60])), {
    reported: { 2020: ALL.filter((i) => i !== 'RUS' && i !== 'ARM') },
  });
  test('рост с 2021 года остаётся, про 2020 год сказано отдельно', async () => {
    const s = await say(formula('A', {}, { countries: ['KAZ', 'ARM', 'KGZ', 'DEU'], years: [2020, 2022] }), late);
    expect(s).toMatch(/С 2021 года наибольший рост: Армения/);
    expect(s).toContain('Армения: не все годы можно сравнивать между собой, неизвестна торговля с Россией за 2020 год.');
    expect(s).not.toContain('во всех годах');
  });
});

describe('сумма за годы, когда у крупной строки есть пропуск', () => {
  test('по партнёрам: лидеры названы среди известных, пропавший партнёр назван', async () => {
    const s = await say(formula('СУММА_ЗА(A)', { by: 'partner' }));
    expect(s).toMatch(/^Среди известных больше всего: Казахстан/);
    expect(s).toContain('В списке нет России: за 2013–2014 годы данных об этой торговле нет, а в 2012 году это было 55,6 % её объёма');
    expect(s).toContain('в ответ не вошли и известные 50 млн $');
  });
  test('сумма строк не выдана за полную', async () => {
    const s = await say(formula('СУММА(СУММА_ЗА(A))', { by: 'partner' }));
    expect(s).toContain('Результат: 138 млн $');
    expect(s).toContain('В этом числе нет России');
    expect(s).toContain('известные 50 млн $');
  });
  test('сумма по годам, где часть лет без крупного партнёра', async () => {
    const s = await say(formula('СУММА_ЗА(A)'));
    expect(s).toContain('Результат: 188 млн $. Это число искажено пропуском: неизвестна торговля с Россией за 2013–2014 годы');
    expect(s).toContain('Без торговли с Россией во всех годах: 138 млн $');
  });
  test('обычная сумма остаётся без оговорок', async () => expect(await say(formula('СУММА_ЗА(A)', { by: 'partner' }, { countries: ['KAZ'] }))).toBe('Больше всего: Китай (183 млн $) и Кыргызстан (21 млн $).'));
});

describe('год для сравнения берётся отдельно для каждого партнёра', () => {
  // Узбекистан, мелкий партнёр, не виден с самого начала, а крупный, Россия, с 2013 года
  const partial = { 2012: ALL.filter((i) => i !== 'BLR' && i !== 'ARM'), 2013: reported[2013], 2014: reported[2014] };
  const s = worldStore([...ROWS, ...grow('BLR', 'ARM', [0, 1, 1])], { reported: partial });
  test('пропуск мелкого партнёра в первом году не отключает правило', async () => {
    expect(await say(formula('A'), s)).toContain('неизвестна торговля с Россией за 2013–2014 годы');
  });
  test('доля берётся из ближайшего года, когда партнёр был виден', async () => {
    const lost = (await lostPairs(s, block(), 'BLR', YEARS))!;
    expect(lost.get(2012)!.get('ARM|BLR')).toMatchObject({ at: 2013 });
    expect(lost.get(2013)!.get('BLR|RUS')!.at).toBe(2012);
    expect(lost.get(2014)!.get('BLR|RUS')!.share).toBeCloseTo(50 / 90, 5);
  });
});

describe('мировая торговля без одной пары', () => {
  const world = (e: object) => loadGrid(store, { reporter: 'world', flow: 'x', years: [2012, 2014], by: 'total', ...e });
  test('вычтены оба потока пары, остальное на месте', async () => {
    const [all, cut] = [await world({}), await world({ without: [['BLR', 'RUS']] })];
    expect(cut.y[0]).toBeCloseTo(all.y[0] - 100_000, 0);
    expect([...cut.y].slice(1)).toEqual([...all.y].slice(1));
  });
  test('по товарам вычитается свой товар', async () => {
    const [all, cut] = [await world({ by: 'product', level: 4 }), await world({ by: 'product', level: 4, without: [['RUS', 'BLR']] })];
    all.items.forEach((_, i) => expect(cut.y[i * 3]).toBeCloseTo(all.y[i * 3] - 50_000, 0));
  });
  test('мир и несколько стран: вычтены только потоки в эти страны', async () => {
    const e = { partners: ['RUS', 'KAZ'] };
    expect((await world({ ...e, without: [['BLR', 'RUS']] })).y[0]).toBeCloseTo((await world(e)).y[0] - 50_000, 0);
  });
});

describe('ответ без оси лет и показатели со своим текстом', () => {
  test('CAGR через пропуск: сказано, что число искажено, и дано сравнимое', async () => {
    const s = await say(formula('CAGR(A; 2012; 2014)'));
    expect(s).toMatch(/Результат: −24 %\. Это число искажено пропуском: неизвестна торговля с Россией за 2014 год/);
    expect(s).toContain('Без торговли с Россией во всех годах: 14 %');
  });
  test('CAGR между годами, которые сравнимы, остаётся без оговорок', async () => expect(await say(formula('CAGR(A; 2013; 2014)'))).toBe('Результат: 13 %.'));
  test('товары по темпу роста: предупреждение есть', async () => expect(await say(indicator('cagr', { countries: ['BLR'], flow: 'x' }))).toMatch(/искажен[оы] пропуском/));
  test.each(['theil-parts', 'margins'])('%s: направление не названо', async (id) => {
    const s = await say(indicator(id, { countries: ['BLR'], level: 4 }));
    expect(s).toContain('Беларусь: годы нельзя сравнивать между собой, неизвестна торговля с Россией за 2013–2014 годы');
    expect(s).not.toMatch(/разнообразнее|изменилась вверх|в 2012 году/);
  });
  test.each([
    ['eci-years', 'Индекс Казахстана: с 0,2 в 2012 до 0,3 в 2013.'],
    ['expy-years', 'EXPY Казахстана: 0 $ в 2012 году и 0 $ в 2013.'],
  ])('%s: у страны с пропуском нет «было и стало», у остальных есть', (id, first) => {
    const d = INDICATOR.get(id)!;
    const row = (id: string) => ({ id, label: id, country: id });
    const table = { axis: { kind: 'year' as const, labels: ['2012', '2013'] }, dim: 'country' as const, rows: [row('BLR'), row('KAZ')], y: Float64Array.from([1, 0.5, 0.2, 0.3]), unit: { k: 'num' as const, label: '', digits: 2 } };
    const broken = new Map([['BLR', { same: () => false, what: 'неизвестна торговля с Россией за 2013 год', without: 'без торговли с Россией' }]]);
    const s = d.say!({ table, broken }, { ...d.defaults, years: [2012, 2013] }).map(plain).join(' ');
    expect(s).toBe(`${first} Беларусь: годы нельзя сравнивать между собой, неизвестна торговля с Россией за 2013 год.`);
  });
});

// Настоящие данные BACI есть при сборке сайта. Без них эти проверки пропускаются
describe.skipIf(!existsSync('.baci'))('на данных BACI', () => {
  test('eaeu-inside: ЕАЭС и СНГ не названы среди снижения, без пары доля ЕАЭС выросла', async () => {
    const s = await say(PRESET.get('eaeu-inside')!.recipe, diskStore());
    expect(s).not.toMatch(/снижение:[^.]*(ЕАЭС|СНГ)/);
    expect(s).toMatch(/ЕАЭС без торговли Беларуси с Россией во всех годах: [\d,]+ % в 2021 году и [\d,]+ % в 2024, рост/);
    expect(s).toContain('ЕАЭС и СНГ: годы нельзя сравнивать между собой, неизвестна торговля Беларуси с Россией за 2022–2024 годы.');
  }, 60_000);
  test('импорт Туркменистана: мелкие партнёры, невидимые с 2012 года, правило не отключают', async () => {
    expect(await say(indicator('trade', { countries: ['TKM'], flow: 'm', years: [2012, 2024] }), diskStore())).toMatch(/Годы нельзя сравнивать между собой: неизвестна торговля/);
  }, 60_000);
});

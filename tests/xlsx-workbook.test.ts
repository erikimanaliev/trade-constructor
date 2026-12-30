import { describe, expect, test } from 'vitest';
import { frac, id, num, op, row, sum, sub } from '@/engine/formula';
import type { Outcome } from '@/engine/outcome';
import type { Recipe, Sheet as Calc, TradeBlock } from '@/engine/recipe';
import { runSheet } from '@/engine/sheet';
import { columnsBook, sheetBook, tableBook, type Book } from '@/export/workbook';
import type { ExportMeta } from '@/export/sources';
import { miniStore } from './helpers/mini';

const META: ExportMeta = {
  link: 'https://example.org/#/k/abc', site: 'https://example.org/', date: '2026-12-24',
  passports: { sources: { wb: { released: '2026-12-16', checked: '2026-12-23', period: ['1990', '2025'] } }, baci: { version: '202601', hs: 'HS2012', years: [2012, 2024] } },
};
const block = (bid: string, extra: Partial<TradeBlock> = {}): TradeBlock => ({ id: bid, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...extra });

async function book(countries: string[], blocks: Calc['blocks'], expr: string, cap?: number, view: Recipe['view'] = {}): Promise<Book> {
  const sheet: Calc = { countries, years: [2012, 2014], blocks, expr };
  const run = await runSheet(miniStore(), sheet);
  const o: Outcome = {
    title: 'Доля партнёров', say: ['Больше всего уходит в Россию.'], notes: [{ level: 'warn', title: 'Мало лет', text: 'Всего три года.' }],
    steps: { data: { text: '' }, filter: { text: '' }, calc: { text: '' }, view: { text: '' } }, sources: run.sources,
    method: { formulas: [{ f: row(id('d'), op('='), frac(sub(id('A'), id('i')), sum(id('i'), sub(id('A'), id('i')))), op('·'), num('100')) }], where: [['A', 'экспорт']], text: ['Сложили экспорт по партнёрам.'], limits: ['Это не причина.'], refs: [] },
    gaps: run.gaps, records: run.records, table: run.table,
  };
  return sheetBook(o, run, { v: 1, view, mode: 'formula', sheet }, META, cap);
}
const names = (b: Book) => b.sheets.map((s) => s.name);
const get = (b: Book, name: string) => b.sheets.find((s) => s.name === name)!;
/** Все ячейки листа как «адрес -> формула или значение» */
const bare = (f?: string) => f?.replace(/^IFERROR\((.*),"н\/д"\)$/, '$1');
const line = (b: Book, name: string, r: number) => (get(b, name).rows[r - 1] ?? []).map((c) => (c?.f ? `=${bare(c.f)}` : c?.v));
const texts = (b: Book, name: string) => get(b, name).rows.flatMap((r) => (r ?? []).map((c) => String(c?.v ?? ''))).join('\n');

describe('книга с живыми формулами', () => {
  test('листы: о расчёте, ответ, график, данные', async () => {
    const b = await book(['KGZ'], [block('A', { by: 'partner' })], 'ДОЛЯ(A)');
    expect(names(b)).toEqual(['О расчёте', 'Результат', 'График', 'Данные A']);
  });
  test('ответ ссылается на лист данных, все числа живые', async () => {
    const b = await book(['KGZ'], [block('A', { by: 'partner' })], 'ДОЛЯ(A)');
    expect(line(b, 'Результат', 5)).toEqual(['Партнёр', 'Код', '2012', '2013', '2014']);
    // Порядок строк: сначала крупные за последний год
    expect(line(b, 'Результат', 6)).toEqual(['Россия', 'RUS', "='Данные A'!C5/'Данные A'!C$8", "='Данные A'!D5/'Данные A'!D$8", "='Данные A'!E5/'Данные A'!E$8"]);
    expect(line(b, 'Данные A', 5)).toEqual(['Россия', 'RUS', 100, 150, 750]);
    expect(line(b, 'Данные A', 8)).toEqual(['Сумма', undefined, '=SUM(C5:C6)', '=SUM(D5:D6)', '=SUM(E5:E6)']);
    expect(get(b, 'Результат').get(6, 5)!.v).toBeCloseTo(0.75, 9);
    expect(b).toMatchObject({ live: 6, fixed: 0 });
  });
  test('несколько стран: у каждой свой кусок листа, мировой блок один', async () => {
    const b = await book(['KGZ', 'KAZ'], [block('A', { flow: 'm', by: 'partner' }), block('W', { who: 'world', flow: 'm', by: 'partner' })], 'ДОЛЯ(A)/ДОЛЯ(W)');
    expect(line(b, 'Данные A', 4).slice(0, 3)).toEqual(['Страна', 'Партнёр', 'Код']);
    expect(line(b, 'Данные W', 4).slice(0, 2)).toEqual(['Партнёр', 'Код']);
    const a = get(b, 'Данные A');
    const n = a.rows.findIndex((r) => r?.[0]?.v === 'Казахстан') + 1;
    // Строки блоков совпадают по порядку: второй кусок сдвинут ровно на число строк мирового листа
    const world = get(b, 'Данные W');
    expect(a.get(n, 3)!.v).toBe(world.get(5, 2)!.v);
    const kaz = get(b, 'Результат').rows.find((r) => r?.[0]?.v === 'Казахстан' && r[2]?.v === 'CHN')!;
    expect(bare(kaz[3]!.f)).toMatch(/^'Данные A'!D\d+\/'Данные A'!D\$\d+\/\('Данные W'!C\d+\/'Данные W'!C\$\d+\)$/);
    expect(b.fixed).toBe(0);
  });
  test('промежуточная формула живёт на своём листе', async () => {
    const b = await book(['KGZ', 'KAZ'], [block('A'), block('B', { flow: 'm' }), { id: 'R', kind: 'calc', expr: 'A/B', name: 'Покрытие' }], 'R*100');
    expect(names(b)).toContain('Формула R');
    expect(line(b, 'Формула R', 5)).toEqual(['Кыргызстан', 'KGZ', "='Данные A'!C5/'Данные B'!C5", "='Данные A'!D5/'Данные B'!D5", "='Данные A'!E5/'Данные B'!E5"]);
    expect(line(b, 'Результат', 6)[2]).toBe("='Формула R'!C5*100");
  });
  test('пропуск: в ответе «н/д», но формула есть, и после правки данных ответ появится', async () => {
    const b = await book(['KGZ', 'KAZ'], [block('A'), { id: 'G', kind: 'macro', who: 'this', code: 'NY.GDP.MKTP.CD' }], 'A/G*100');
    const kaz = get(b, 'Результат').rows.find((r) => r?.[1]?.v === 'KAZ')!;
    expect(kaz.slice(2).map((c) => [bare(c?.f), c?.v])).toEqual(['C', 'D', 'E'].map((c) => [`'Данные A'!${c}6/'Данные G'!${c}6*100`, c === 'D' ? 0 : 'н/д']));
  });
  test('чего формулой не записать, стоит числом, и на листе сказано почему', async () => {
    const b = await book(['KGZ'], [block('A', { by: 'partner' })], 'РАНГ(СКОЛЬЗ(A; 2))');
    expect(b.live).toBe(0);
    expect(b.fixed).toBe(4);
    expect(texts(b, 'Результат')).toMatch(/4 .*числ/);
  });
  test('данные не поместились: книга остаётся, об этом сказано', async () => {
    const b = await book(['KGZ'], [block('A', { by: 'partner' })], 'ДОЛЯ(A)', 5);
    expect(names(b)).toEqual(['О расчёте', 'Результат', 'График']);
    expect(b.live).toBe(0);
    expect(texts(b, 'О расчёте')).toMatch(/не поместил/);
  });
  test('индекс цен: шаги на отдельном листе, ответ ссылается на них', async () => {
    const b = await book(['KGZ'], [block('V', { flow: 'm', by: 'product', level: 6 }), block('Q', { flow: 'm', by: 'product', level: 6, weight: true })], 'ФИШЕР(V; Q)');
    expect(names(b)).toContain('Индекс цен');
    expect(line(b, 'Результат', 6)[2]).toMatch(/^='Индекс цен'!C\d+$/);
    expect(b.fixed).toBe(0);
  });
});

describe('лист «О расчёте»', () => {
  test('вопрос, формула, источники с версией, предупреждения, ссылка на модель', async () => {
    const b = await book(['KGZ'], [block('A', { by: 'partner' })], 'ДОЛЯ(A)');
    const t = texts(b, 'О расчёте');
    for (const s of ['Доля партнёров', 'Больше всего уходит в Россию.', 'ДОЛЯ(A)', 'Экспорт Кыргызстана; все товары; по партнёрам', 'версия 202601', 'Etalab', 'Мало лет', 'Это не причина.']) expect(t).toContain(s);
    expect(get(b, 'О расчёте').rows.flat().some((c) => c?.link === META.link)).toBe(true);
  });
});

describe('график', () => {
  test('ряды это строки ответа, числа ссылаются на лист «Результат»', async () => {
    const b = await book(['KGZ'], [block('A', { by: 'partner' })], 'A', undefined, { chart: 'line' });
    const s = get(b, 'График');
    expect(s.charts).toHaveLength(1);
    expect(s.charts[0].series.map((x) => x.name.v[0])).toEqual(['Россия', 'Казахстан']);
    const at = s.rows.findIndex((r) => r?.[0]?.v === 'Россия') + 1;
    expect(s.get(at, 2)!.f).toMatch(/^'Результат'!C6/);
  });
});

describe('ответы без листа расчёта', () => {
  const o: Outcome = {
    title: 'Сложность товаров', say: [], notes: [], steps: { data: { text: '' }, filter: { text: '' }, calc: { text: '' }, view: { text: '' } }, sources: ['baci'],
    method: { formulas: [], where: [], text: [], limits: [], refs: [] }, gaps: [], records: 0,
  };
  const r: Recipe = { v: 1, view: {}, mode: 'indicator', id: 'eci', p: { countries: ['RUS'], years: [2012, 2014] } };
  test('таблица по годам', () => {
    const b = tableBook({ ...o, table: { axis: { kind: 'year', labels: ['2012', '2013'] }, dim: 'country', rows: [{ id: 'RUS', label: 'Россия' }], y: Float64Array.of(1.5, NaN), unit: { k: 'num' } } }, r, META);
    expect(names(b)).toEqual(['О расчёте', 'Результат', 'График']);
    expect(line(b, 'Результат', 6)).toEqual(['Россия', 'RUS', 1.5, null]);
  });
  test('несколько разных показателей: у каждого столбца своя единица', () => {
    const b = columnsBook({ ...o, columns: { rows: [{ id: '87', label: 'Машины' }, { id: '27', label: 'Топливо' }], cols: [{ id: 'v', label: 'Экспорт', unit: { k: 'money', cur: 'usd' }, what: 'за 2024 год' }, { id: 'rca', label: 'RCA', unit: { k: 'ratio' } }], y: Float64Array.of(100, 0.5, 200, 2), sort: 'v', scatter: { x: 'v', y: 'rca' } } }, { ...r, view: { chart: 'scatter' } }, META);
    expect(line(b, 'Результат', 5)).toEqual(['Строка', 'Код', 'Экспорт', 'RCA']);
    expect(line(b, 'Результат', 7)).toEqual(['Машины', '87', 100, 0.5]);
    expect(get(b, 'График').charts[0].kind).toBe('scatter');
  });
  test('столбцы по срезу: знаков столько, сколько нужно своему показателю, а не соседним миллионам', () => {
    const b = columnsBook({ ...o, columns: { rows: [{ id: 'JPN', label: 'Япония' }, { id: 'DEU', label: 'Германия' }], cols: [{ id: 'eci', label: 'ECI', unit: { k: 'num' } }, { id: 'v', label: 'Экспорт', unit: { k: 'money', cur: 'usd' } }], y: Float64Array.of(2.19, 765e6, 1.84, 1520e6), sort: 'eci' } }, { ...r, view: { chart: 'bar' } }, META);
    const row = get(b, 'График').rows.find((x) => x?.[0]?.v === 'Япония')!;
    expect(row[1]!.s!.num).toBe('#,##0.00');
  });
});

import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import type { Outcome } from '@/engine/outcome';
import type { Recipe, Sheet, TradeBlock } from '@/engine/recipe';
import { runSheet } from '@/engine/sheet';
import { fileName, kindsFor, makeFile, type ExportInput, type FileKind } from '@/export/index';
import { latexTables } from '@/export/latex';
import { markdown } from '@/export/markdown';
import type { Grid, Part } from '@/export/article';
import { miniStore } from './helpers/mini';
import { META, MODEL_RECIPE, modelOutcome } from './helpers/model';

const block = (id: string, p: Partial<TradeBlock> = {}): TradeBlock => ({ id, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...p });
const EMPTY = { steps: { data: { text: '' }, filter: { text: '' }, calc: { text: '' }, view: { text: '' } }, notes: [], gaps: [], say: ['Ответ.'] };

async function sheetInput(): Promise<ExportInput> {
  const store = miniStore();
  const sheet: Sheet = { countries: ['KGZ'], years: [2012, 2014], blocks: [block('A', { by: 'partner' })], expr: 'ДОЛЯ(A)' };
  const run = await runSheet(store, sheet);
  const outcome: Outcome = { ...EMPTY, title: 'Доля партнёров', sources: run.sources, method: { formulas: [], where: [], text: ['Сложили.'], limits: [], refs: ['balassa1965'] }, records: run.records, table: run.table };
  return { store, recipe: { v: 1, view: {}, mode: 'formula', sheet }, outcome, sheet, run, meta: META };
}
const model = (): ExportInput => ({ store: miniStore(), recipe: MODEL_RECIPE, outcome: modelOutcome(), meta: META });
const special = (): ExportInput => {
  const recipe: Recipe = { v: 1, view: {}, mode: 'indicator', id: 'eci', p: { countries: ['RUS'], years: [2012, 2013] } };
  const table: Outcome['table'] = { axis: { kind: 'year', labels: ['2012', '2013'] }, dim: 'country', rows: [{ id: 'RUS', label: 'Россия' }], y: Float64Array.of(1.5, NaN), unit: { k: 'num' } };
  return { store: miniStore(), recipe, outcome: { ...EMPTY, title: 'Сложность экономики', sources: ['baci'], method: { formulas: [], where: [], text: [], limits: [], refs: [] }, records: 0, table }, meta: META };
};

describe('имя файла', () => {
  test('заголовок латиницей и дата', () => {
    expect(fileName('Доля Китая в импорте России', '2026-12-24', 'xlsx')).toBe('dolya-kitaya-v-importe-rossii-2026-12-24.xlsx');
    expect(fileName('Щит, объём и «подъезд»: 5 %!', '2026-12-24', 'md')).toBe('shchit-obem-i-podezd-5-2026-12-24.md');
    expect(fileName('RCA / A:B*?"<>|\\', '2026-12-24', 'csv')).toBe('rca-a-b-2026-12-24.csv');
  });
  test('длинный заголовок обрезан по слову, пустой заменён', () => {
    const long = fileName('Очень длинный заголовок показателя о доле партнёров в импорте стран Евразийского союза за все годы', '2026-12-24', 'xlsx');
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long).toMatch(/[a-z]-2026-12-24\.xlsx$/);
    expect(fileName('«»', '2026-12-24', 'bib')).toBe('raschet-2026-12-24.bib');
  });
});

describe('makeFile', () => {
  test('Excel: архив с листами и живыми формулами', async () => {
    const f = await makeFile('xlsx', await sheetInput());
    expect(f.name).toBe('dolya-partnerov-2026-12-24.xlsx');
    expect(f.mime).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const z = unzipSync(f.data as Uint8Array);
    expect(strFromU8(z['xl/worksheets/sheet2.xml'])).toContain('<f>');
  });
  test('Excel есть и у модели, и у показателя со своим алгоритмом', async () => {
    for (const x of [model(), special()]) expect(Object.keys(unzipSync((await makeFile('xlsx', x)).data as Uint8Array))).toContain('xl/workbook.xml');
  });
  test('Word: с картинкой и без неё', async () => {
    const x = await sheetInput();
    const plain = unzipSync((await makeFile('docx', x)).data as Uint8Array);
    expect(strFromU8(plain['word/document.xml'])).toContain('Доля партнёров');
    const chart = { png: Uint8Array.of(1, 2, 3), width: 800, height: 400 };
    expect(Object.keys(unzipSync((await makeFile('docx', { ...x, chart })).data as Uint8Array))).toContain('word/media/chart.png');
  });
  test('Markdown, LaTeX и BibTeX это текст', async () => {
    const x = await sheetInput();
    expect((await makeFile('md', x)).data).toContain('# Доля партнёров');
    expect((await makeFile('tex', x)).data).toContain('\\toprule');
    expect((await makeFile('bib', x)).data).toContain('@article{balassa1965,');
  });
  test('каких файлов нет, сказано заранее и словами', async () => {
    const x = await sheetInput();
    expect(kindsFor(x)).not.toContain('stata');
    await expect(makeFile('stata' as FileKind, x)).rejects.toThrow(/Stata/);
  });
});

describe('Markdown', () => {
  const g: Grid = { caption: 'Доля | вес', head: [['', '(1)'], ['Метод', 'МНК']], rows: [['x_1', '0,5***'], ['', '(0,1)']], align: 'lc', widths: [0.5, 0.5], notes: ['* p < 0,1'] };
  const md = (p: Part[]) => markdown('Доля *Китая*', p);
  test('таблица, знаки разметки экранированы', () => {
    expect(md([{ k: 'grid', g }])).toBe(
      ['# Доля \\*Китая\\*', '', '**Таблица 1.** Доля \\| вес', '', '|  | (1) |', '| :-- | :-: |', '| Метод | МНК |', '| x\\_1 | 0,5\\*\\*\\* |', '|  | (0,1) |', '', '\\* p \\< 0,1', ''].join('\n'),
    );
  });
  test('обозначения списком, формула с номером, адреса рабочие', () => {
    const t = md([
      { k: 'formula', f: { t: 'id', v: 'X' }, title: 'Столбец 1' },
      { k: 'grid', g: { head: [], rows: [[{ f: { t: 'id', v: 'X' } }, 'торговля, тыс. $']], align: 'll', widths: [0.2, 0.8] } },
      { k: 'list', ordered: true, items: [['Смотри https://a.org/b_c. DOI: 10.1/x.'], ['DOI: 10.1162/rest_a.88.4.']] },
    ]);
    expect(t).toContain('Столбец 1:\n\n$$\nX \\tag{1}\n$$');
    expect(t).toContain('- $X$: торговля, тыс. \\$');
    expect(t).toContain('1. Смотри <https://a.org/b_c>. DOI: 10.1/x.');
    expect(t).toContain('2. DOI: [10.1162/rest\\_a.88.4](https://doi.org/10.1162/rest_a.88.4).');
  });
});

describe('LaTeX', () => {
  const g: Grid = { caption: 'Доля 5 % & рост', head: [['', '(1)', '(2)']], rows: [['ln(расстояние)', '−1,161***', ''], ['', '(0,021)', ''], ['Наблюдений', '28\u202f607', 'χ²(6) = 3']], rules: [2], align: 'lcc', widths: [0.4, 0.3, 0.3], notes: ['* p < 0,1.'] };
  const tex = latexTables('Модель', [g], '2026-12-24');
  test('booktabs, линия перед статистикой, знаки экранированы', () => {
    expect(tex).toContain('\\begin{tabular}{lcc}');
    expect(tex).toContain('\\caption{Доля 5 \\% \\& рост}');
    expect(tex).toContain('ln(расстояние) & $-$1,161$^{***}$ &  \\\\');
    expect(tex).toContain('Наблюдений & 28\\,607 & $\\chi$$^2$(6) = 3 \\\\');
    expect(tex.split('\n').map((l) => l.trim()).filter((l) => /rule$/.test(l))).toEqual(['\\toprule', '\\midrule', '\\midrule', '\\bottomrule']);
  });
  test('широкая таблица повёрнута, длинный текст в столбце переносится', () => {
    const t = latexTables('М', [{ ...g, wide: true, align: 'lll', rows: [['а', 'б', 'длинный вывод, который не помещается в одну строку таблицы']] }], '2026-12-24');
    expect(t).toContain('\\begin{sidewaystable}');
    expect(t).toMatch(/\\begin\{tabular\}\{llp\{0\.\d+\\textwidth\}\}/);
  });
});

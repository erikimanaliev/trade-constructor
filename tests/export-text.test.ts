import { describe, expect, test } from 'vitest';
import type { ColumnsResult, Outcome, TableResult } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import { article, results, symbol, type Grid, type Part } from '@/export/article';
import { paperOf } from '@/export/paper';
import { META, MODEL_RECIPE, modelOutcome } from './helpers/model';

const RECIPE: Recipe = { v: 1, view: {}, mode: 'indicator', id: 'share', p: { countries: ['RUS'], years: [2012, 2024] } };
const base: Outcome = {
  title: 'Доли партнёров', say: ['Китай первый.', 'Доля выросла.'],
  notes: [{ level: 'info', title: 'Год предварительный', text: 'Часть стран не отчиталась.' }, { level: 'stop', title: 'Мало данных', text: 'Известен один год.' }],
  steps: { data: { text: '' }, filter: { text: '' }, calc: { text: '' }, view: { text: '' } }, sources: ['baci'],
  method: { formulas: [], where: [['X_ij', 'экспорт']], text: ['Сложили.', 'Разделили.'], limits: ['Это не причина.'], refs: ['balassa1965'] }, gaps: [], records: 1200,
};
const table = (rows: number, from: number, to: number, y: (r: number, t: number) => number, extra: Partial<TableResult> = {}): TableResult => {
  const labels = Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
  return { axis: { kind: 'year', labels }, dim: 'partner', rows: Array.from({ length: rows }, (_, i) => ({ id: `P${i}`, label: `Страна ${i}` })), y: Float64Array.from({ length: rows * labels.length }, (_, k) => y(Math.floor(k / labels.length), k % labels.length)), unit: { k: 'share' }, ...extra };
};
const first = (t: TableResult, view: Recipe['view'] = {}): Grid => results({ ...base, table: t }, view)[0];
const heads = (parts: Part[]) => parts.flatMap((p) => (p.k === 'head' ? [p.t] : []));

describe('содержание методики', () => {
  const o = { ...base, table: table(2, 2022, 2024, (r, t) => (r + 1) * 0.1 + t * 0.01) };
  const parts = article(o, paperOf(o, RECIPE, META), {}, META);
  test('разделы по порядку, пустых нет', () => {
    expect(heads(parts)).toEqual(['Что считали', 'Ответ', 'Формулы', 'Порядок расчёта', 'Данные', 'Предупреждения и ограничения', 'Результаты', 'Как сослаться', 'Как сверены формулы', 'Список источников']);
    expect(heads(article({ ...o, method: { ...o.method, text: [], where: [] }, records: 0 }, paperOf(o, RECIPE, META), {}, META))).not.toContain('Порядок расчёта');
  });
  test('запрет на вывод стоит сразу под ответом, самое важное предупреждение первое', () => {
    const at = parts.findIndex((p) => p.k === 'head' && p.t === 'Ответ');
    expect(parts[at + 1]).toEqual({ k: 'text', s: ['Китай первый. Доля выросла.'] });
    expect(JSON.stringify(parts[at + 2])).toContain('Вывод делать нельзя. Мало данных.');
    const list = parts.find((p) => p.k === 'list' && !p.ordered) as Extract<Part, { k: 'list' }>;
    expect(list.items.map((x) => JSON.stringify(x))).toEqual([expect.stringContaining('Мало данных'), expect.stringContaining('Год предварительный'), expect.stringContaining('Это не причина.')]);
  });
  test('в списке источников и статьи, и данные с версией и датой обращения', () => {
    const list = parts.filter((p) => p.k === 'list').at(-1) as Extract<Part, { k: 'list' }>;
    const text = list.items.map((x) => String(x[0]));
    expect(text.some((t) => t.startsWith('Balassa B. Trade Liberalisation'))).toBe(true);
    expect(text.at(-1)).toMatch(/BACI.*версия 202601.*дата обращения: 24\.12\.2026/);
  });
});

describe('обозначения', () => {
  test('символы с индексом становятся формулой, слова остаются словами', () => {
    expect(symbol('X_ij')).toEqual({ f: { t: 'sub', a: { t: 'id', v: 'X' }, b: { t: 'id', v: 'ij' } } });
    expect(symbol('X_k, M_k')).toMatchObject({ f: { t: 'row' } });
    expect(symbol('n_1')).toMatchObject({ f: { b: { t: 'num', v: '1' } } });
    expect(symbol('GROWTHPC_it')).toEqual({ f: { t: 'sub', a: { t: 'id', v: 'GROWTHPC' }, b: { t: 'id', v: 'it' } } });
    expect(symbol('Прибавка к простору')).toBe('Прибавка к простору');
    expect(symbol('среднее, станд. отклонение')).toBe('среднее, станд. отклонение');
  });
});

describe('таблица результатов', () => {
  test('несколько лет: строки как есть, доля в процентах, пропуск назван', () => {
    const g = first(table(2, 2022, 2024, (r, t) => (r === 1 && t === 0 ? NaN : (r + 1) * 0.1)));
    expect(g.caption).toBe('Доли партнёров, %');
    expect(g.head).toEqual([['Партнёр', '2022', '2023', '2024']]);
    expect(g.rows).toEqual([['Страна 1', 'н/д', '20,0', '20,0'], ['Страна 0', '10,0', '10,0', '10,0']]);
    expect(g.notes).toEqual(['н/д: нет данных.']);
    expect(g.wide).toBe(false);
  });
  test('мало строк и много лет: годы идут вниз', () => {
    const g = first(table(2, 2012, 2024, (r) => (r + 1) / 10));
    expect(g.head).toEqual([['Год', 'Страна 1', 'Страна 0']]);
    expect(g.rows).toHaveLength(13);
    expect(g.rows[0]).toEqual(['2012', '20,0', '10,0']);
    expect(g.wide).toBe(false);
  });
  test('много строк и много лет: альбомный лист, 25 крупнейших, остальное названо', () => {
    const g = first(table(40, 2012, 2024, (r) => r / 1000));
    expect(g.wide).toBe(true);
    expect(g.rows).toHaveLength(25);
    expect(g.rows[0][0]).toBe('Страна 39');
    expect(g.notes!.join(' ')).toMatch(/В таблице 25\sстрок из 40, самые крупные за 2024\..*книге Excel/);
  });
  test('длинные названия занимают две строки: таблица всё равно помещается на один лист', () => {
    const t = table(40, 2012, 2024, (r) => r / 1000);
    t.rows.forEach((r) => (r.label = 'Прочие продукты животного происхождения, несъедобные'));
    expect(first(t).rows).toHaveLength(12);
  });
  test('длинный ряд лет обрезан с начала, и об этом сказано', () => {
    const g = first(table(8, 1990, 2024, () => 0.5));
    expect(g.head[0]).toHaveLength(15);
    expect(g.head[0].at(-1)).toBe('2024');
    expect(g.notes!.join(' ')).toMatch(/В таблице 14\sпериодов из 35/);
  });
  test('деньги в одном масштабе на всю таблицу', () => {
    const g = first(table(2, 2023, 2024, (r) => (r ? 2.5e6 : 4e3), { unit: { k: 'money', cur: 'usd' } }));
    expect(g.caption).toBe('Доли партнёров, млрд\u00a0$');
    expect(g.rows.map((r) => r[1])).toEqual(['2,5', '0,0']);
    expect(g.notes).toEqual(['0,0: меньше 0,05, но не ноль.']);
  });
  test('точный ноль записан иначе, чем очень малое число', () => {
    const g = first(table(1, 2022, 2024, (_, t) => [0, 0.0001, 0.5][t]));
    expect(g.rows).toEqual([['Страна 0', '0', '0,0', '50,0']]);
  });
  test('срез: у каждого столбца своя единица, порядок строк как на экране', () => {
    const c: ColumnsResult = { rows: [{ id: '87', label: 'Машины' }, { id: '27', label: 'Топливо' }], cols: [{ id: 'v', label: 'Экспорт', unit: { k: 'money', cur: 'usd' }, what: 'за 2024 год' }, { id: 'rca', label: 'RCA', unit: { k: 'ratio' } }], y: Float64Array.of(1e6, 0.5, 5e6, NaN), sort: 'v', texts: [{ id: 'top', label: 'Покупатель', v: ['Китай', 'Индия'] }] };
    const [g] = results({ ...base, columns: c }, {});
    expect(g.head).toEqual([['Строка', 'Экспорт, млрд\u00a0$', 'RCA', 'Покупатель']]);
    expect(g.rows).toEqual([['Машины', '1,0', '0,50', 'Китай'], ['Топливо', '5,0', 'н/д', 'Индия']]);
    expect(g.notes).toEqual(['Экспорт: за 2024 год.', 'н/д: нет данных.']);
  });
  test('модель: коэффициент со звёздочками, под ним ошибка, линия перед статистикой, потом проверки', () => {
    const o = modelOutcome();
    const [r, t] = results(o, MODEL_RECIPE.view);
    expect(r.rows[0]).toEqual(['ln(расстояние)', '−1,161***', '−0,625***']);
    expect(r.rows[1]).toEqual(['', '(0,021)', '(0,053)']);
    expect(r.rules).toEqual([6]);
    expect(r.rows[6][0]).toBe('Наблюдений');
    expect(t.caption).toBe('Проверки модели');
    expect(t.rows.map((x) => x[3])).toEqual(['0,024', 'н/д']);
    expect(t.notes!.join(' ')).toContain('Единичный корень, критические значения: 5\u00a0%: −2,86');
  });
});

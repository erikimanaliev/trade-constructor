import { describe, expect, test } from 'vitest';
import { modelBook } from '@/export/workbook';
import { regTable } from '@/export/regtable';
import { META, MODEL, MODEL_RECIPE, modelOutcome } from './helpers/model';

const book = (m = {}) => modelBook(modelOutcome(m), MODEL_RECIPE, META);
const sheet = (name: string, m = {}) => book(m).sheets.find((s) => s.name === name)!;
const row = (name: string, first: string, m = {}) => sheet(name, m).rows.find((r) => r?.[0]?.v === first)!;

describe('таблица регрессии', () => {
  const t = regTable(MODEL.cols);
  test('константа последняя, переменные в порядке первого столбца', () => {
    expect(t.rows.map((r) => r.label)).toEqual(['ln(расстояние)', 'Торговое соглашение', 'Константа']);
  });
  test('знаков после запятой столько, чтобы у самой малой ошибки было два значащих', () => {
    expect(t.rows.map((r) => r.digits)).toEqual([3, 5, 3]);
  });
  test('звёздочки по p-value, пустая клетка у переменной, которой нет в столбце', () => {
    expect(t.rows[1].cells.map((c) => c?.stars)).toEqual([2, 1]);
    expect(t.rows[2].cells[1]).toBeNull();
  });
  test('строки статистики сведены по названиям, исключённые переменные названы', () => {
    expect(t.stats).toEqual([
      { label: 'Наблюдений', values: ['28\u202f607', '45\u202f144'] },
      { label: 'R²', values: ['0,658', ''] },
      { label: 'Стандартные ошибки', values: ['устойчивые к разному разбросу (HC1)', ''] },
      { label: 'Псевдо-R²', values: ['', '0,940'] },
    ]);
    expect(t.notes.join(' ')).toContain('Столбец (2): не вошли ln(ВВП)');
  });
  test('несошедшийся расчёт назван прямо', () => {
    expect(regTable([{ ...MODEL.cols[0], converged: false }]).notes.join(' ')).toContain('расчёт не сошёлся');
  });
});

describe('книга модели', () => {
  test('листы', () => {
    expect(book().sheets.map((s) => s.name)).toEqual(['О расчёте', 'Модель', 'Подробно', 'Проверки', 'Во времени', 'Факт и модель', 'Данные', 'Код']);
  });
  test('коэффициент остаётся числом: звёздочки в формате, ошибка под ним в скобках', () => {
    const s = sheet('Модель');
    const at = s.rows.findIndex((r) => r?.[0]?.v === 'ln(расстояние)') + 1;
    expect(s.get(at, 2)).toMatchObject({ v: -1.1607, s: { num: '#,##0.000"***"' } });
    expect(s.get(at + 1, 2)).toMatchObject({ v: 0.0206, s: { num: '"("#,##0.000")"_*_*' } });
    expect(s.get(at + 3 - 1, 3)).toMatchObject({ v: 0.3312, s: { num: '#,##0.00000"*"_*_*' } });
  });
  test('число наблюдений и R² записаны числами, слова остались словами', () => {
    expect(row('Модель', 'Наблюдений').slice(1).map((c) => c?.v)).toEqual([28607, 45144]);
    expect(row('Модель', 'R²')[1]).toMatchObject({ v: 0.658, s: { num: '#,##0.000' } });
    expect(row('Модель', 'Стандартные ошибки')[1]!.v).toBe('устойчивые к разному разбросу (HC1)');
  });
  test('проверки: критические значения вместо p, где p точно не считается', () => {
    expect(row('Проверки', 'Форма уравнения')[4]!.v).toBe(0.0237);
    expect(row('Проверки', 'Единичный корень').slice(4, 6).map((c) => c?.v)).toEqual([null, '5\u00a0%: −2,86']);
  });
  test('данные без заголовков: шапка в первой строке, пропуск пустой', () => {
    const s = sheet('Данные');
    expect(s.rows[0].map((c) => c!.v)).toEqual(MODEL.data.cols);
    expect(s.get(3, 4)).toBeUndefined();
    expect(s.get(3, 5)!.v).toBe(8.1);
  });
  test('таблица обрезана: лист назван иначе, и об этом сказано на первом листе', () => {
    const cut = { data: { ...MODEL.data, total: 45144 } };
    expect(book(cut).sheets.map((s) => s.name)).toContain('Данные, начало');
    expect(sheet('О расчёте', cut).rows.flat().map((c) => c?.v).join(' ')).toMatch(/начало таблицы: 2\sстроки из 45\s144/);
  });
  test('графики: событие с границами, факт против модели с линией под 45 градусов', () => {
    expect(sheet('Во времени').charts[0].series.map((x) => x.vals.v)).toEqual([[-1, 0, 52], [-5, 0, 27], [3, 0, 81]]);
    const fit = sheet('Факт и модель').charts[0];
    expect([fit.kind, fit.log]).toEqual(['scatter', true]);
    expect(fit.series[1].xs!.v).toEqual([0.5, 2500]);
    expect(fit.series[1].vals.v).toEqual([0.5, 2500]);
  });
  test('код построчно, пустого языка нет', () => {
    const v = sheet('Код').rows.flat().map((c) => c?.v);
    expect(v).toEqual(expect.arrayContaining(['Python', 'print("a < b")', 'R', 'library(fixest)']));
    expect(v).not.toContain('Stata');
  });
  test('ничего лишнего: без проверок, путей и кода нет и листов', () => {
    expect(book({ tests: [], paths: undefined, fit: undefined, code: { py: '', r: '', stata: '' } }).sheets.map((s) => s.name)).toEqual(['О расчёте', 'Модель', 'Подробно', 'Данные']);
  });
});

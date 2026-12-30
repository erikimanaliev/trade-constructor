import { describe, expect, test } from 'vitest';
import type { Val } from '@/engine/data/grid';
import { toPlain } from '@/engine/formula';
import { evaluate, parse, type Env } from '@/engine/lang';
import { excelCell, type Sheets } from '@/engine/lang/excel';
import { explain, symbolic } from '@/engine/lang/explain';

const years = { kind: 'year' as const, labels: ['2020', '2021', '2022', '2023'] };
const months = { kind: 'month' as const, labels: Array.from({ length: 24 }, (_, t) => `${2020 + Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`) };
const row = (y: number[], unit: Val['unit'] = { k: 'money', cur: 'usd' }, axis: Val['axis'] = years): Val => ({ axis, dim: 'total', items: [{ id: 'total', label: '' }], y: Float64Array.from(y), rest: Float64Array.from(y), unit });
const byPartner = (rows: Record<string, number[]>): Val => ({ axis: years, dim: 'partner', items: Object.keys(rows).map((id) => ({ id, label: id })), y: Float64Array.from(Object.values(rows).flat()), rest: new Float64Array(4), unit: { k: 'money', cur: 'usd' } });
const tons = (rows: Record<string, number[]>): Val => ({ ...byPartner(rows), unit: { k: 'tons' } });
const env: Env = {
  A: row([10e6, 20e6, 40e6, 60e6]),
  B: row([1e6, 2e6, 3e6, 4e6]),
  C: row([5e6, 6e6, 7e6, 8e6]),
  /** Россия и Беларусь: с 2022 года неизвестно */
  G: row([10, 20, NaN, NaN]),
  P: byPartner({ CHN: [1, 2, 3, 0], DEU: [1, 2, 3, 0] }),
  Q: tons({ CHN: [1, 2, 3, 0], DEU: [1, 2, 3, 0] }),
  M: row(months.labels.map((_, t) => 100 + t), { k: 'num' }, months),
};
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const numbers = (e: string, t = 3, item = 'total') => plain(toPlain(explain(parse(e), env, item, t).formula));
const letters = (e: string) => plain(toPlain(symbolic(parse(e), env)));
const value = (e: string) => [...evaluate(parse(e), env).y];

describe('скобки в формуле на экране', () => {
  test('сумма и разность справа от минуса', () => {
    expect(letters('A - (B + C)')).toBe('A − (B + C)');
    expect(letters('A - (B - C)')).toBe('A − (B − C)');
    expect(letters('A - B - C')).toBe('A − B − C');
    expect(letters('A + (B - C)')).toBe('A + B − C');
    expect(numbers('A - (B + C)')).toBe('60 млрд $ − (4 млрд $ + 8 млрд $) = 48 млрд $');
  });
  test('минус и процент перед суммой', () => {
    expect(letters('-(A + B)')).toBe('− (A + B)');
    expect(letters('(A + B)%')).toBe('(A + B) %');
    expect(letters('СУММА(P - 1)')).toBe('Σ_i (P_i − 1)');
  });
});

describe('пропуск не становится числом', () => {
  test('неизвестное в степени 0 неизвестно', () => expect(value('G ^ 0')).toEqual([1, 1, NaN, NaN]));
  test('сумма за годы с пропуском неизвестна', () => {
    expect(value('СУММА_ЗА(G)')).toEqual([NaN]);
    expect(value('СУММА_ЗА(G; 2020; 2021)')).toEqual([30]);
  });
  test('индекс цен не равен 100 за год, о котором ничего не известно', () => {
    const [v, q] = [byPartner({ CHN: [NaN, 2, 3, 4] }), tons({ CHN: [NaN, 1, 1, 1] })];
    expect([...evaluate(parse('ФИШЕР(V; Q)'), { V: v, Q: q }).y]).toEqual([NaN, NaN, NaN, NaN]);
    expect(value('ФИШЕР(P; Q)')[0]).toBe(100);
  });
  test('среднее за годы пропуск не считает нулём', () => expect(value('СРЕДНЕЕ_ЗА(G)')).toEqual([15]));
});

describe('объяснение повторяет расчёт', () => {
  const sheets: Sheets = { A: { name: 'A', row: new Map(), first: 5, last: 5, col: new Map(years.labels.map((l, t) => [l, 'CDEF'[t]])) } };
  test('лаг, записанный выражением', () => {
    expect(value('ЛАГ(A; 1 + 1)')[3]).toBe(20e6);
    expect(numbers('ЛАГ(A; 1 + 1)')).toBe('20 млрд $ = 20 млрд $');
    expect(numbers('РОСТ(A; 1 + 1)')).toBe('((60 млрд $ / 20 млрд $) − 1) · 100 = 200 %');
    const n = parse('ЛАГ(A; 1 + 1)');
    const memo = new Map();
    evaluate(n, env, memo);
    expect(excelCell(n, { sheets, env, memo }, 'total', 3)).toBe('A!D5');
  });
  test('рост по месяцам сравнивает с тем же месяцем прошлого года', () => {
    expect(letters('РОСТ(M)')).toContain('t−12');
    expect(letters('РОСТ(A)')).toContain('t−1 ');
  });
  test('логарифм и сравнение показаны в тех единицах, в которых считаются', () => {
    expect(numbers('LN(A)')).toBe('ln (60 000 000 тыс. $) = 17,91');
    expect(numbers('B > 1000')).toBe('4 000 000 тыс. $ > 1 000 = 1');
  });
  test('ноль в доле и индексе не выдаётся за пропуск', () => {
    expect(numbers('ДОЛЯ(P)', 3, 'CHN')).toBe('0 тыс. $ / 0 тыс. $ = нет данных');
    expect(numbers('ДОЛЯ(P)', 2, 'CHN')).toBe('3 тыс. $ / 6 тыс. $ = 50 %');
    expect(plain(toPlain(explain(parse('ИНДЕКС(P; 2021)'), env, 'CHN', 3).formula))).toBe('0 тыс. $ / 2 тыс. $ · 100 = 0');
  });
  test('годы пишутся слитно', () => expect(letters('CAGR(A; 2020; 2023)')).toBe('CAGR (A ; 2020 ; 2023)'));
});

describe('неподходящие аргументы дают понятное сообщение', () => {
  test.each([
    ['СКОЛЬЗ(A; 2,5)', /целым/],
    ['СКОЛЬЗ(A; 0)', /целым/],
    ['ЛАГ(A; 0,5)', /целым/],
    ['ЛАГ(A; -1)', /целым/],
    ['CR(P; 1,5)', /число строк/],
    ['ОКРУГЛ(A; 0,5)', /целым/],
    ['ПОГОДАМ(M; "медиана")', /"сумма" или "среднее"/],
    ['ФИШЕР(P; Q; 0,5)', /больше 1/],
  ])('%s', (e, message) => expect(() => value(e)).toThrow(message));
  test('верные слова работают как раньше', () => {
    expect(value('ПОГОДАМ(M; "среднее")')).toEqual([105.5, 117.5]);
    expect(value('ПОГОДАМ(M)')).toEqual([1266, 1410]);
  });
});

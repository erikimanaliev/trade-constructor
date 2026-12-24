import { describe, expect, test } from 'vitest';
import type { Val } from '@/engine/data/grid';
import { toPlain } from '@/engine/formula';
import { evaluate, parse, type Env } from '@/engine/lang';
import { explain, symbolic } from '@/engine/lang/explain';
import { excelCell, type Sheets } from '@/engine/lang/excel';

const axis = { kind: 'year' as const, labels: ['2021', '2022', '2023'] };
const val = (dim: Val['dim'], rows: Record<string, number[]>): Val => ({
  axis,
  dim,
  items: Object.keys(rows).map((id) => ({ id, label: `имя ${id}` })),
  y: Float64Array.from(Object.values(rows).flat()),
  unit: { k: 'money', cur: 'usd' },
  rest: dim === 'total' ? Float64Array.from(Object.values(rows).flat()) : new Float64Array(3),
});
const env: Env = {
  A: val('partner', { CHN: [20e6, 30e6, 60e6], DEU: [30e6, 30e6, 20e6], KAZ: [0, 20e6, 20e6] }),
  B: val('partner', { CHN: [1, 2, 3], USA: [4, 5, 6] }),
  T: val('total', { total: [100, 200, 400] }),
};
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('объяснение числа', () => {
  test('шаги идут от данных к ответу, последний шаг это ответ', () => {
    const e = explain(parse('A/СУММА(A)*100'), env, 'CHN', 2);
    expect(e.value).toBeCloseTo(60, 9);
    expect(e.steps.map((s) => s.text)).toEqual(['A', 'СУММА(A)', 'A / СУММА(A)', 'A / СУММА(A) * 100']);
    expect(e.steps.map((s) => s.value)).toEqual([60e6, 100e6, 0.6, 60]);
  });
  test('в формулу подставлены настоящие числа', () => {
    expect(plain(toPlain(explain(parse('A/СУММА(A)*100'), env, 'CHN', 2).formula))).toBe('60 млрд $ / 100 млрд $ · 100 = 60 %');
    expect(plain(toPlain(explain(parse('РОСТ(A)'), env, 'CHN', 2).formula))).toBe('((60 млрд $ / 30 млрд $) − 1) · 100 = 100 %');
  });
  test('для итога видно, из каких строк он сложился', () => {
    const e = explain(parse('HHI(A)'), env, 'total', 2);
    expect(e.value).toBeCloseTo(4400, 6);
    expect(e.parts!.of).toBe('A');
    expect(e.parts!.list[0]).toMatchObject({ label: 'имя CHN', value: 60e6, share: 0.6 });
  });
  test('общий вид формулы', () => {
    expect(toPlain(symbolic(parse('A/СУММА(A)'), env))).toBe('A_i / Σ_i A_i');
  });
});

describe('формулы Excel', () => {
  // Блок A: строки 5–7, блок B в тех же строках, T в строке 5; годы в столбцах C, D, E
  const sheets: Sheets = {
    A: { name: 'A', row: new Map([['CHN', 5], ['DEU', 6], ['KAZ', 7]]), first: 5, last: 8, col: new Map([['2021', 'C'], ['2022', 'D'], ['2023', 'E']]) },
    B: { name: 'B', row: new Map([['CHN', 5], ['USA', 8]]), first: 5, last: 8, col: new Map([['2021', 'C'], ['2022', 'D'], ['2023', 'E']]) },
    T: { name: 'T', row: new Map([['total', 5]]), first: 5, last: 5, col: new Map([['2021', 'C'], ['2022', 'D'], ['2023', 'E']]) },
  };
  const xl = (s: string, item = 'CHN', t = 2) => {
    const n = parse(s);
    const memo = new Map();
    evaluate(n, env, memo);
    return excelCell(n, { sheets, env, memo }, item, t);
  };
  test('ссылки на ячейки данных', () => {
    expect(xl('A/СУММА(A)*100')).toBe('A!E5/SUM(A!E$5:E$8)*100');
    expect(xl('ДОЛЯ(A)')).toBe('A!E5/SUM(A!E$5:E$8)');
    expect(xl('A+T')).toBe('A!E5+T!E5');
  });
  test('время', () => {
    expect(xl('ЛАГ(A)')).toBe('A!D5');
    expect(xl('РОСТ(A)')).toBe('(A!E5/A!D5-1)*100');
    expect(xl('ИНДЕКС(T; 2021)', 'total')).toBe('T!E5/T!C5*100');
  });
  test('свёртка строк', () => {
    expect(xl('HHI(A)', 'total')).toBe('SUMSQ(A!E$5:E$8)/SUM(A!E$5:E$8)^2*10000');
    expect(xl('СУММА(МОДУЛЬ(A-B))/2', 'total')).toBe('SUMPRODUCT(ABS(A!E$5:E$8-B!E$5:E$8))/2');
    expect(xl('СУММА(МИН(ДОЛЯ(A); ДОЛЯ(B)))', 'total')).toBe(
      'SUMPRODUCT((A!E$5:E$8/SUM(A!E$5:E$8)+B!E$5:E$8/SUM(B!E$5:E$8)-ABS(A!E$5:E$8/SUM(A!E$5:E$8)-B!E$5:E$8/SUM(B!E$5:E$8)))/2)',
    );
  });
  test('чего Excel одной ячейкой не умеет, остаётся числом', () => {
    expect(xl('ДЖИНИ(A)', 'total')).toBeNull();
  });
});

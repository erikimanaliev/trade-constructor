import { describe, expect, test } from 'vitest';
import type { Dimension, Val } from '@/engine/data/grid';
import { evaluate, FormulaError, parse, type Env } from '@/engine/lang';
import { explain, symbolic } from '@/engine/lang/explain';
import { toPlain } from '@/engine/formula';
import { USD, type Unit } from '@/engine/unit';

/** Случаи из аудита 24.12.2026: на каждый был неверный ответ. */
const val = (dim: Dimension, rows: Record<string, number[]>, extra: Partial<Val> = {}, labels = ['2022', '2023', '2024']): Val => {
  const y = Float64Array.from(Object.values(rows).flat());
  return { axis: { kind: 'year', labels }, dim, items: Object.keys(rows).map((id) => ({ id, label: id })), y, unit: USD, rest: dim === 'total' ? y : new Float64Array(labels.length), ...extra };
};
const tons: Unit = { k: 'tons' };
const env: Env = {
  A: val('partner', { BWA: [0, 5, 0], CHN: [10, 20, 40], RUS: [30, 40, 60] }, { named: true }),
  C: val('partner', { CHN: [1, 2, 3] }),
  T: val('total', { total: [100, 100.4, 110] }),
  Z: val('total', { total: [100, 50, 0] }),
  L: val('total', { total: [NaN, NaN, 7] }),
  E: val('total', { total: [1, 2] }, {}, ['2020', '2021']),
  P: val('total', { total: [5, 6, 7] }, { unit: { k: 'people' } }),
  N: val('total', { total: [2, 3] }, { unit: { k: 'num' } }, ['2023', '2024']),
  H: val('product', { '2709': [1, 1, 1] }),
  G: val('product', { '27': [2, 2, 2] }),
  V: val('product', { '01': [10, 10, 20], '02': [10, 10, 10] }),
  Q: val('product', { '01': [1, 1], '02': [1, 1] }, { unit: tons }, ['2023', '2024']),
  M: val('total', { total: Array.from({ length: 22 }, () => 1) }, { axis: { kind: 'month', labels: Array.from({ length: 22 }, (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`) } }),
};
const run = (s: string) => evaluate(parse(s), env);
const all = (s: string) => Array.from(run(s).y, (x) => (Number.isNaN(x) ? null : Math.round(x * 1e6) / 1e6));

describe('язык формул: случаи из аудита', () => {
  test('5% сравнивается с приростом в процентах, а не с числом 0,05', () => {
    expect(all('ЕСЛИ(РОСТ(T)>5%;1;0)')).toEqual([null, 0, 1]);
    expect(all('РОСТ(T)/5%').at(-1)).toBeCloseTo(9.561753 / 5, 5);
  });
  test('единица доли не зависит от порядка множителей', () => {
    expect([run('ДОЛЯ(A)*100').unit.k, run('100*ДОЛЯ(A)').unit.k, run('ДОЛЯ(A)/2').unit.k, run('РОСТ(T)/100').unit.k]).toEqual(['percent', 'percent', 'share', 'share']);
  });
  test('доллары с людьми и доллары в знаменателе не выдаются за доллары', () => {
    expect([run('СУММА(T;P)').unit.mixed, run('T/(P*T)').unit.mixed, run('T*T').unit.mixed]).toEqual([true, true, true]);
    expect(run('СУММА(T;Z)').unit).toEqual(USD);
  });
  test('названный партнёр без торговли входит в сумму и счёт, если формула дала ему не ноль', () => {
    expect(all('СУММА(ЕСЛИ(A=0;1;0))')).toEqual([1, 0, 1]);
    expect(all('СЧЁТ(ЕСЛИ(A=0;1;0))')).toEqual([1, 0, 1]);
  });
  test('шкала от 0 до 1 не выходит за свои границы', () => {
    expect(all('МИНМАКС(A)')).toEqual([null, 0, null, 0, 0.428571, 0, 1, 1, 1]);
  });
  test('лаг переносит вместе с числом и то, была ли торговля', () => {
    expect(all('СРЕДНЕЕ(ЛАГ(A))')).toEqual(all('ЛАГ(СРЕДНЕЕ(A))'));
  });
  test('ноль за отрезок остаётся строкой, если внутри него была торговля', () => {
    expect(all('МИН(СУММА_ЗА(A-A))')).toEqual([0]);
  });
  test('чужая ветвь условия строк не добавляет', () => {
    expect(all('СРЕДНЕЕ(ЕСЛИ(1;C;A))')).toEqual([1, 2, 3]);
  });
  test('запасной ряд сохраняет годы, которых нет в основном', () => {
    expect(run('ЕСЛИПУСТО(N;E)').axis.labels).toEqual(['2020', '2021', '2023', '2024']);
    expect(all('ЕСЛИПУСТО(N;E)')).toEqual([1, 2, 2, 3]);
  });
  test('товары разной подробности не складываются построчно', () => {
    expect(() => run('СУММА(H+G)')).toThrow(FormulaError);
    expect(all('СУММА(H)+СУММА(G)')).toEqual([3, 3, 3]);
  });
  test('индекс цен стоит на годах, где есть и стоимость, и вес', () => {
    const v = run('ФИШЕР(V;Q)');
    expect(v.axis.labels).toEqual(['2023', '2024']);
    expect(all('ФИШЕР(V;Q)')).toEqual([100, 150]);
  });
  test('без третьего числа действует порог 5, как написано в справке', () => {
    const wild: Env = { V: val('product', { '01': [1, 10], '02': [1, 1] }, {}, ['2023', '2024']), Q: val('product', { '01': [1, 1], '02': [1, 1] }, { unit: tons }, ['2023', '2024']) };
    expect(Array.from(evaluate(parse('ФИШЕР(V;Q)'), wild).y)).toEqual([100, 100]);
    expect(evaluate(parse('ФИШЕР(V;Q;10,5)'), wild).y[1]).toBeCloseTo(550, 6);
  });
  test('число позиций берётся за тот же год и бывает только целым', () => {
    expect(all('HHIН(C;N)')).toEqual([10000, 10000]);
    expect(run('HHIН(A;N+1)').axis.labels).toEqual(['2023', '2024']);
    expect(() => run('ДЖИНИ(A;3,4)')).toThrow(FormulaError);
  });
  test('торговля, упавшая до нуля, это −100 %, а не пропуск', () => {
    expect(all('CAGR(Z)')).toEqual([-100]);
    expect(() => run('CAGR(Z;2023;2023)')).toThrow(FormulaError);
  });
  test('один год это тоже отрезок, а неполный год нет', () => {
    const one: Env = { A: val('total', { total: [7] }, {}, ['2024']) };
    expect(Array.from(evaluate(parse('СУММА_ЗА(A)'), one).y)).toEqual([7]);
    expect(all('СУММА_ЗА(M;2025;2025)')).toEqual([12]);
    expect(all('СУММА_ЗА(M;2026;2026)')).toEqual([null]);
    expect(all('СУММА_ЗА(M;"2026-01";"2026-10")')).toEqual([10]);
  });
  test('в объяснении скобки вокруг прироста и лаг в годах после свёртки месяцев', () => {
    expect(toPlain(explain(parse('T-РАЗНОСТЬ(T)'), env, 'total', 2).formula)).toMatch(/− \(.+ − .+\)/);
    expect(toPlain(symbolic(parse('РОСТ(ПОГОДАМ(M)*1)'), env))).toContain('t−1');
    expect(toPlain(symbolic(parse('РОСТ(ПОГОДАМ(M)*1)'), env))).not.toContain('t−12');
  });
});

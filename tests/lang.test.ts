import { describe, expect, test } from 'vitest';
import type { Dimension, Val } from '@/engine/data/grid';
import { evaluate, FormulaError, parse, type Env } from '@/engine/lang';
import type { Unit } from '@/engine/unit';

const YEARS = ['2019', '2020', '2021', '2022'];
const usd: Unit = { k: 'money', cur: 'usd' };

function val(dim: Dimension, rows: Record<string, number[]>, extra: Partial<Val> = {}): Val {
  const ids = Object.keys(rows);
  const first = rows[ids[0]];
  const y = Float64Array.from(ids.flatMap((id) => rows[id]));
  return {
    axis: { kind: 'year', labels: YEARS.slice(0, first.length) },
    dim,
    items: ids.map((id) => ({ id, label: id })),
    y,
    unit: usd,
    rest: dim === 'total' ? y : new Float64Array(first.length),
    ...extra,
  };
}

const env: Env = {
  A: val('partner', { CHN: [10, 20, 30, 60], DEU: [30, 30, 30, 0], KAZ: [10, 0, 20, 20] }),
  B: val('partner', { CHN: [100, 100, 200, 300], USA: [100, 100, 100, 100] }),
  T: val('total', { total: [200, 100, 400, 800] }),
  P: val('product', { '27': [1, 2, 3, 4], '87': [4, 3, 2, 1] }),
  M: val('total', { total: Array.from({ length: 14 }, (_, i) => i + 1) }, { axis: { kind: 'month', labels: Array.from({ length: 14 }, (_, i) => `${2021 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`) } }),
};
const run = (s: string) => evaluate(parse(s), env);
const line = (s: string, id = 'total') => {
  const v = run(s);
  const n = v.items.findIndex((i) => i.id === id);
  const w = v.axis.labels.length;
  return Array.from(v.y.subarray(n * w, (n + 1) * w), (x) => (Number.isNaN(x) ? null : Math.round(x * 1e6) / 1e6));
};
const fail = (s: string) => {
  try {
    run(s);
  } catch (e) {
    if (e instanceof FormulaError) return e;
    throw e;
  }
  throw new Error('ошибки не было');
};

describe('разбор', () => {
  test('порядок действий как в Excel, запятая внутри числа и знак процента', () => {
    expect(line('2+3*4^2/8')).toEqual([8]);
    expect(line('-2^2')).toEqual([4]);
    expect(line('0,5*(1+3)')).toEqual([2]);
    expect(line('50%*8')).toEqual([4]);
  });
  test('русские и латинские имена, регистр, знак равенства в начале, похожие буквы', () => {
    expect(line('=сумма(A)')).toEqual([50, 50, 80, 80]);
    expect(line('SUM(a)')).toEqual([50, 50, 80, 80]);
    expect(line('СУММА(А)')).toEqual([50, 50, 80, 80]); // кириллическая А
    expect(line('СЧЕТ(A)')).toEqual(line('СЧЁТ(A)'));
  });
  test('ошибки объясняют, что исправить, и показывают место', () => {
    expect(fail('СУМА(A)').message).toContain('СУММА');
    expect(fail('СУММА(A').message).toContain('скобк');
    expect(fail('A+Z').message).toContain('Z');
    expect(fail('A+Z').at).toBe(2);
    expect(fail('').message).toBeTruthy();
    expect(fail('ЛАГ()').message).toContain('ЛАГ');
    expect(fail('A B').message).toBeTruthy();
    expect(fail('A+P').message).toContain('СУММА');
  });
});

describe('действия с таблицами', () => {
  test('строки совмещаются по кодам, отсутствующая строка торговли это ноль', () => {
    expect(line('A+B', 'CHN')).toEqual([110, 120, 230, 360]);
    expect(line('A+B', 'USA')).toEqual([100, 100, 100, 100]);
    expect(line('B-A', 'DEU')).toEqual([-30, -30, -30, 0]);
  });
  test('итог сочетается с любой разбивкой, деление на ноль это пропуск', () => {
    expect(line('A/T*100', 'CHN')).toEqual([5, 20, 7.5, 7.5]);
    expect(line('A/B', 'DEU')).toEqual([null, null, null, null]);
  });
  test('единица измерения выводится сама', () => {
    expect(run('A').unit).toEqual(usd);
    expect(run('A/T').unit.k).toBe('ratio');
    expect(run('A/T*100').unit.k).toBe('percent');
    expect(run('ДОЛЯ(A)').unit.k).toBe('share');
    expect(run('A-B').unit).toEqual(usd);
    expect(run('HHI(A)').unit.k).toBe('hhi');
  });
  test('сравнения и ЕСЛИ', () => {
    expect(line('ЕСЛИ(A>=30; 1; 0)', 'CHN')).toEqual([0, 0, 1, 1]);
    expect(line('СУММА(A>0)')).toEqual([3, 2, 3, 2]);
  });
});

describe('функции по строкам', () => {
  test('итоги', () => {
    // В 2020 году нет торговли с KAZ, в 2022 с DEU: среднее по двум оставшимся
    expect(line('СРЕДНЕЕ(A)')).toEqual([16.666667, 25, 26.666667, 40]);
    expect(line('МЕДИАНА(A)')).toEqual([10, 25, 30, 40]);
    expect(line('МАКС(A)')).toEqual([30, 30, 30, 60]);
    expect(line('МИН(A; 15)', 'CHN')).toEqual([10, 15, 15, 15]);
    expect(line('СЧЁТ(A)')).toEqual([3, 2, 3, 2]);
  });
  test('доли и концентрация', () => {
    expect(line('ДОЛЯ(A)', 'CHN')).toEqual([0.2, 0.4, 0.375, 0.75]);
    expect(line('ДОЛЯ(A; T)', 'CHN')).toEqual([0.05, 0.2, 0.075, 0.075]);
    expect(line('HHI(A)')).toEqual([4400, 5200, 3437.5, 6250]);
    // (0,44 - 1/3) / (1 - 1/3)
    expect(line('HHIН(A)')[0]).toBeCloseTo(1600, 6);
    expect(line('CR(A; 2)')).toEqual([80, 100, 75, 100]);
    // Доли 0,2 0,6 0,2: энтропия 0,950271, индекс Тейла ln3 - 0,950271
    expect(line('ЭНТРОПИЯ(A)')[0]).toBeCloseTo(0.950271, 5);
    expect(line('ТЕЙЛ(A)')[0]).toBeCloseTo(Math.log(3) - 0.950271, 5);
    expect(line('ТЕЙЛ(A; 10)')[0]).toBeCloseTo(Math.log(10) - 0.950271, 5);
    // Упорядочено 10, 10, 30: G = 2*(1*10+2*10+3*30)/(3*50) - 4/3
    expect(line('ДЖИНИ(A)')[0]).toBeCloseTo(240 / 150 - 4 / 3, 6);
    expect(line('РАНГ(A)', 'CHN')).toEqual([2, 2, 1, 1]);
  });
});

describe('строки, которых в блоке нет, и пустые клетки', () => {
  test('партнёр без торговли входит с нулевой долей, а не пропуском', () => {
    // В A нет США: доля 0, и вся разница долей равна доле в B
    expect(line('A/СУММА(A)', 'CHN')).toEqual([0.2, 0.4, 0.375, 0.75]);
    expect(line('A/СУММА(A) - B/СУММА(B)', 'USA')).toEqual([-0.5, -0.5, -0.333333, -0.25]);
    expect(line('(A/СУММА(A))/(B/СУММА(B))', 'USA')).toEqual([0, 0, 0, 0]);
    expect(line('ДОЛЯ(A) - ДОЛЯ(B)', 'USA')).toEqual([-0.5, -0.5, -0.333333, -0.25]);
    expect(line('СУММА(МОДУЛЬ(ДОЛЯ(A) - ДОЛЯ(B)))')[0]).toBeCloseTo(0.3 + 0.6 + 0.2 + 0.5, 6);
  });
  test('лаг и разность тоже знают про отсутствующие строки', () => {
    expect(line('B - ЛАГ(A)', 'USA')).toEqual([null, 100, 100, 100]);
    expect(line('МИН(МОДУЛЬ(РАЗНОСТЬ(A)); МОДУЛЬ(РАЗНОСТЬ(B)))', 'KAZ')).toEqual([null, 0, 0, 0]);
    // Места нет у того, кто в этом году не торговал: иначе он делил бы место с настоящими строками
    expect(line('РАНГ(A) + 0*B', 'USA')).toEqual([null, null, null, null]);
  });
  test('ответ за год не зависит от того, какие ещё годы выбраны', () => {
    // Те же данные за один 2022 год: DEU в них просто нет
    const one = { A: val('partner', { CHN: [60], KAZ: [20] }), B: val('partner', { CHN: [300], USA: [100] }) };
    for (const f of ['СРЕДНЕЕ(A)', 'МЕДИАНА(A)', 'МИН(A)', 'СТОТКЛ(A)', 'СЧЁТ(A)', 'СРЕДНЕЕ(ЕСЛИ(A>30; 1; 0))', 'СУММА(A+1)', 'МАКС(-A)', 'СУММА(МОДУЛЬ(ДОЛЯ(A)-ДОЛЯ(B)))']) {
      const short = evaluate(parse(f), one).y[0];
      expect([f, line(f)[3]]).toEqual([f, Math.round(short * 1e6) / 1e6]);
    }
  });
  test('год совсем без торговли это ноль, а год без данных пропуск', () => {
    const none = { A: val('product', { '27': [5, 0, NaN] }), Z: { ...val('product', { '27': [0, 0, 0] }), items: [], y: new Float64Array(0), rest: Float64Array.of(0, 0, NaN) } };
    const of = (f: string) => Array.from(evaluate(parse(f), none).y, (x) => (Number.isNaN(x) ? null : x));
    expect(of('СУММА(A)')).toEqual([5, 0, null]);
    expect(of('СУММА(Z)')).toEqual([0, 0, null]);
    expect(of('СЧЁТ(Z)')).toEqual([0, 0, null]);
    expect(of('СРЕДНЕЕ(A)')).toEqual([5, null, null]);
  });
});

describe('функции по времени', () => {
  test('лаг, разность, рост, индекс', () => {
    expect(line('ЛАГ(T)')).toEqual([null, 200, 100, 400]);
    expect(line('ЛАГ(T; 2)')).toEqual([null, null, 200, 100]);
    expect(line('РАЗНОСТЬ(T)')).toEqual([null, -100, 300, 400]);
    expect(line('РОСТ(T)')).toEqual([null, -50, 300, 100]);
    expect(line('ИНДЕКС(T; 2020)')).toEqual([200, 100, 400, 800]);
    expect(line('БАЗА(T; 2020)')).toEqual([100, 100, 100, 100]);
    expect(line('НАКОП(T)')).toEqual([200, 300, 700, 1500]);
    expect(line('СКОЛЬЗ(T; 2)')).toEqual([null, 150, 250, 600]);
    expect(line('CAGR(T)')[0]).toBeCloseTo((4 ** (1 / 3) - 1) * 100, 5);
    expect(line('CAGR(T; 2020; 2022)')[0]).toBeCloseTo((8 ** 0.5 - 1) * 100, 5);
    expect(line('СРЕДНЕЕ_ЗА(T; 2020; 2021)')).toEqual([250]);
    expect(line('СУММА_ЗА(T; 2020; 2021)')).toEqual([500]);
  });
  test('для месяцев рост считается к тому же месяцу прошлого года', () => {
    expect(line('РОСТ(M)').slice(11)).toEqual([null, 1200, 600]);
    expect(line('РОСТ(M; 1)').slice(0, 3)).toEqual([null, 100, 50]);
    expect(line('ПОГОДАМ(M; "сумма")')).toEqual([78, null]);
    expect(line('ПОГОДАМ(M; "среднее")')).toEqual([6.5, null]);
  });
  test('год вне периода объясняется словами', () => {
    expect(fail('ИНДЕКС(T; 1999)').message).toContain('1999');
  });
});

describe('цены и объёмы', () => {
  const e: Env = {
    V: val('product', { a: [100, 120], b: [50, 90] }),
    Q: val('product', { a: [10, 10], b: [10, 15] }, { unit: { k: 'tons' } }),
  };
  const last = (s: string) => evaluate(parse(s), e).y[1];
  test('Ласпейрес, Пааше, Фишер по удельным стоимостям', () => {
    // Цены: a 10 -> 12, b 5 -> 6
    expect(last('ЛАСПЕЙРЕС(V; Q)')).toBeCloseTo((100 * (12 * 10 + 6 * 10)) / 150, 9);
    expect(last('ПААШЕ(V; Q)')).toBeCloseTo((100 * 210) / (10 * 10 + 5 * 15), 9);
    expect(last('ФИШЕР(V; Q)')).toBeCloseTo(120, 9);
    // Стоимость выросла в 1,4 раза, цены в 1,2: физический объём в 1,1667
    expect(last('ФИЗОБЪЁМ(V; Q)')).toBeCloseTo(116.6666667, 6);
  });
  test('цена, которая выросла или упала ровно в пять раз, остаётся в индексе при любом округлении', () => {
    // 2/6 -> 10/6: по правилам арифметики ровно 5, а процессор даёт 5,000000000000001; 96/2 -> 192/20 даёт 0,19999999999999998
    const edge: Env = { V: val('product', { a: [100, 100], up: [2, 10], down: [96, 192] }), Q: val('product', { a: [10, 10], up: [6, 6], down: [2, 20] }, { unit: { k: 'tons' } }) };
    expect(evaluate(parse('СОПОСТ(V; Q; 5)'), edge).y[1]).toBe(1);
    expect(evaluate(parse('СОПОСТ(V; Q; 4,9)'), edge).y[1]).toBeCloseTo(100 / 302, 12);
  });
  test('корреляция двух рядов', () => {
    expect(evaluate(parse('КОРРЕЛ(T; T)'), env).y[0]).toBeCloseTo(1, 12);
  });
});

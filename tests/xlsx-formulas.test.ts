import { describe, expect, test } from 'vitest';
import type { Val } from '@/engine/data/grid';
import { evaluate, parse, type Env } from '@/engine/lang';
import { excelFormula, excelPriceSums, type Sheets } from '@/engine/lang/excel';

const LABELS = ['2021', '2022', '2023'];
const val = (dim: Val['dim'], rows: Record<string, number[]>, fill = 0, labels = LABELS): Val => ({
  axis: { kind: 'year', labels },
  dim,
  items: Object.keys(rows).map((id) => ({ id, label: id })),
  y: Float64Array.from(Object.values(rows).flat()),
  unit: { k: 'num' },
  rest: dim === 'total' ? Float64Array.from(Object.values(rows).flat()) : new Float64Array(labels.length).fill(fill),
});
const env: Env = {
  A: val('partner', { CHN: [20, 30, 60], DEU: [30, 30, 20], KAZ: [0, 20, 20] }),
  B: val('partner', { CHN: [1, 2, 3], USA: [4, 5, 6] }),
  // Сальдо: есть отрицательные строки
  S: val('partner', { CHN: [5, 5, 5], DEU: [-3, -3, -3], KAZ: [1, 1, 1] }),
  // Есть пропуск
  H: val('partner', { CHN: [1, 2, NaN], DEU: [3, 4, 5], KAZ: [1, 1, 1] }, NaN),
  R: val('total', { total: [100, 200, 400] }),
  // Торговля с пропуском: Беларусь молчит
  N: val('partner', { CHN: [1, 2, 3], BLR: [1, 1, NaN] }),
};
const cols = new Map([['2021', 'C'], ['2022', 'D'], ['2023', 'E']]);
const rowsOf = (...ids: string[]) => new Map(ids.map((id) => [id, { CHN: 5, DEU: 6, KAZ: 7, USA: 8 }[id]!]));
const sheets: Sheets = {
  A: { name: 'Данные A', row: rowsOf('CHN', 'DEU', 'KAZ'), first: 5, last: 8, col: cols },
  B: { name: 'B', row: rowsOf('CHN', 'USA'), first: 5, last: 8, col: cols },
  S: { name: 'S', row: rowsOf('CHN', 'DEU', 'KAZ'), first: 5, last: 8, col: cols },
  H: { name: 'H', row: rowsOf('CHN', 'DEU', 'KAZ'), first: 5, last: 8, col: cols },
  R: { name: 'R', row: new Map([['total', 5]]), first: 5, last: 5, col: cols },
  N: { name: 'N', row: new Map([['CHN', 5], ['BLR', 9]]), first: 5, last: 9, col: cols },
};
function xl(s: string, item = 'CHN', t = 2) {
  const n = parse(s);
  const memo = new Map();
  evaluate(n, env, memo);
  return excelFormula(n, { sheets, env, memo }, item, t);
}
const plain = (f: string) => ({ f, array: false });
const array = (f: string) => ({ f, array: true });

describe('формулы Excel: листы и строки', () => {
  test('имя листа с пробелом или похожее на адрес берётся в кавычки', () => {
    expect(xl('A/R')).toEqual(plain("'Данные A'!E5/'R'!E5"));
  });
  test('строки нет в блоке: торговли не было, это ноль; у показателя без нуля формулы нет', () => {
    expect(xl('A+B', 'USA')).toEqual(plain('0+B!E8'));
    expect(xl('H+B', 'USA')).toBeNull();
  });
  test('условие записано так, как его написал бы человек', () => {
    expect(xl('ЕСЛИ(A>25; A; 0)')).toEqual(plain("IF('Данные A'!E5+0>25,'Данные A'!E5,0)"));
    expect(xl('ЕСЛИПУСТО(H; 0)')).toEqual(plain('IF(ISNUMBER(H!E5),H!E5,0)'));
  });
});

describe('формулы Excel: свёртка строк', () => {
  test('по одному блоку хватает обычной функции', () => {
    expect(xl('СРЕДНЕЕ(H)', 'total')).toEqual(plain('AVERAGE(H!E$5:E$8)'));
    // У торговли условие стоит, даже если нулей сейчас нет: они могут появиться после правки
    const B = (f: string) => `${f}(IF(ISNONTEXT(B!E$5:E$8),IF(B!E$5:E$8<>0,B!E$5:E$8,""),""))`;
    expect(xl('НОРМ(B)')).toEqual(array(`IF(B!E5<>0,(B!E5-AVERAGEIF(B!E$5:E$8,"<>0"))/${B('STDEV')},NA())`));
    expect(xl('МИНМАКС(B)')).toEqual(array(`IF(B!E5<>0,(B!E5-${B('MIN')})/(${B('MAX')}-${B('MIN')}),NA())`));
  });
  test('строки без торговли не входят в среднее и медиану', () => {
    // В 2021 году у KAZ ноль
    expect(xl('СРЕДНЕЕ(A)', 'total', 0)).toEqual(plain(`AVERAGEIF('Данные A'!C$5:C$8,"<>0")`));
    expect(xl('СРЕДНЕЕ(A)', 'total', 2)).toEqual(plain(`AVERAGEIF('Данные A'!E$5:E$8,"<>0")`));
    expect(xl('СУММА(A+1)', 'total', 0)).toEqual(array(`SUM(IF(ISNONTEXT('Данные A'!C$5:C$8),IF('Данные A'!C$5:C$8<>0,'Данные A'!C$5:C$8+1,""),""))`));
  });
  test('деление по строкам: нули в знаменателе пропускаются, формула массива', () => {
    expect(xl('СРЕДНЕЕ(B/S)', 'total')).toEqual(array('AVERAGE(IF(ISNONTEXT(B!E$5:E$8),IF(ISNONTEXT(S!E$5:E$8),IF(S!E$5:E$8<>0,IF((B!E$5:E$8<>0)+(S!E$5:E$8<>0)>0,B!E$5:E$8/S!E$5:E$8,""),""),""),""))'));
  });
  test('пропуск в данных не превращается в ноль', () => {
    expect(xl('СУММА(S-H)', 'total')).toEqual(array('SUM(IF(ISNONTEXT(S!E$5:E$8),IF(ISNUMBER(H!E$5:E$8),S!E$5:E$8-H!E$5:E$8,""),""))'));
  });
  test('пропуск в торговле и строка, которой нет, различаются: первый исключаем, вторая это ноль', () => {
    expect(xl('СУММА(N*2)', 'total', 1)).toEqual(array('SUM(IF(ISNONTEXT(N!D$5:D$9),N!D$5:D$9*2,""))'));
    expect(xl('СУММА(N*2)', 'total', 2)).toEqual(array('SUM(IF(ISNONTEXT(N!E$5:E$9),N!E$5:E$9*2,""))'));
    expect(xl('СУММА(N)', 'total', 2)).toEqual(plain('SUM(N!E$5:E$9)'));
    expect(xl('ЭНТРОПИЯ(N)', 'total', 2)!.f).toContain('IF(ISNONTEXT(N!E$5:E$9),');
  });
  test('строка, которой нет ни в одном из блоков, в среднем не участвует', () => {
    // В листе четыре строки, а у S их три: USA пустая
    expect(xl('СРЕДНЕЕ(S*2)', 'total')).toEqual(array('AVERAGE(IF(ISNONTEXT(S!E$5:E$8),IF(S!E$5:E$8<>0,S!E$5:E$8*2,""),""))'));
  });
  test('концентрация берёт только положительные строки', () => {
    expect(xl('HHI(S)', 'total')).toEqual(array('SUMSQ(IF(ISNONTEXT(S!E$5:E$8),IF(S!E$5:E$8>0,S!E$5:E$8,""),""))/SUM(IF(ISNONTEXT(S!E$5:E$8),IF(S!E$5:E$8>0,S!E$5:E$8,""),""))^2*10000'));
    expect(xl('CR(B; 3)', 'total')).toEqual(plain('(IFERROR(LARGE(B!E$5:E$8,1),0)+IFERROR(LARGE(B!E$5:E$8,2),0))/SUM(B!E$5:E$8)*100'));
  });
  test('готовая сумма под таблицей заменяет повторное сложение', () => {
    const n = parse('ДОЛЯ(A)*HHI(A)');
    const memo = new Map();
    evaluate(n, env, memo);
    const own = { ...sheets, A: { ...sheets.A, sum: 10 } };
    expect(excelFormula(n, { sheets: own, env, memo }, 'CHN', 2)).toEqual(plain("'Данные A'!E5/'Данные A'!E$10*(SUMSQ('Данные A'!E$5:E$8)/'Данные A'!E$10^2*10000)"));
  });
  test('Джини записывается через попарные разности', () => {
    const all = 'B!E$5:E$8';
    const r = `IF(ISNUMBER(${all}),${all},0)`;
    expect(xl('ДЖИНИ(B)', 'total')).toEqual(array(`SUM((${r}>0)*(TRANSPOSE(${r})>0)*ABS(${r}-TRANSPOSE(${r})))/(2*COUNTIF(${all},">0")*SUM(${all}))`));
  });
});

describe('формулы Excel: время и цены', () => {
  test('отрезок времени пропускает пустые годы', () => {
    expect(xl('СРЕДНЕЕ_ЗА(H*2; 2021; 2023)', 'CHN', 0)).toEqual(plain('(IFERROR(H!C5*2,0)+IFERROR(H!D5*2,0)+IFERROR(H!E5*2,0))/(ISNUMBER(H!C5*2)+ISNUMBER(H!D5*2)+ISNUMBER(H!E5*2))'));
    expect(xl('СРЕДНЕЕ_ЗА(H; 2021; 2023)', 'CHN', 0)).toEqual(plain('AVERAGE(H!C5:E5)'));
  });
  test('корреляция берёт общие годы', () => {
    expect(xl('КОРРЕЛ(A; R)', 'CHN', 0)).toEqual(plain("IF(SUMPRODUCT(ISNUMBER('Данные A'!C5:E5)*ISNUMBER('R'!C5:E5))<3,NA(),CORREL('Данные A'!C5:E5,'R'!C5:E5))"));
  });
  test('индекс цен ссылается на лист с промежуточными суммами', () => {
    const n = parse('ФИШЕР(A; B; 5)');
    const memo = new Map();
    evaluate(n, env, memo);
    const prices = new Map([[n, { name: 'Индекс цен', level: 12, cover: 13, col: cols }]]);
    expect(excelFormula(n, { sheets, env, memo, prices }, 'total', 2)).toEqual(plain("'Индекс цен'!E12"));
    expect(excelFormula(n, { sheets, env, memo }, 'total', 2)).toBeNull();
  });
  test('суммы индекса цен берут товары, у которых всё известно в обоих периодах', () => {
    const s = excelPriceSums('V0', 'V1', 'Q0', 'Q1', Infinity);
    expect(s.p0q0).toBe('SUMPRODUCT((V0>0)*(V1>0)*(Q0>0)*(Q1>0)*V0)');
    expect(s.p1q0).toBe('SUMPRODUCT((V0>0)*(V1>0)*(Q0>0)*(Q1>0)*V1/(Q1+(Q1<=0))*Q0)');
    expect(excelPriceSums('V0', 'V1', 'Q0', 'Q1', 5).p0q0).toContain('<=5.000005)');
  });
});

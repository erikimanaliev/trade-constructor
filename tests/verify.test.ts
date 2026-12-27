import { describe, expect, it } from 'vitest';
import { checked, differs, outside } from '../verify/compare';
import { correlation, ranks } from '../verify/rank';

/** Автосверка обязана замечать ошибку, а не засчитывать её. Остальные её тесты лежат в verify/tests */
describe('сверка с публикациями', () => {
  it('равные числа получают один ранг, у постоянного ряда порядка нет (TC-279)', () => {
    expect(ranks([5, 1, 5, 9])).toEqual([1.5, 0, 1.5, 3]);
    expect(correlation(Array(10).fill(1), [...Array(10).keys()])).toBeNaN();
    expect(correlation([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 12);
  });
});

describe('законы', () => {
  it('сломанная граница и бесконечность не засчитываются (TC-281)', () => {
    expect(outside(100, 0, NaN)).toBe('граница не посчиталась');
    expect(outside(Infinity, 0, Infinity)).toBe('бесконечность');
    expect(outside(NaN, 0, 1)).toBeNull();
    expect(outside(5, 0, Infinity)).toBe('');
    expect(outside(1.1, 0, 1)).toBe('вне границ');
  });
});

describe('испорченные формулы', () => {
  const model = (p: number[], se = [0.1, 0.2]) => ({ names: ['const', 'x'], n: 50, beta: [1, 2], se, p, col: { method: 'ols', se: 'hc1' } });
  it('вероятность константы второй расчёт не сверяет, поэтому её порча не считается пойманной (TC-282)', () => {
    expect(differs(checked(model([0.5, 0.03])), checked(model([0.4, 0.03])))).toBe('');
    expect(differs(checked(model([0.4, 0.04])), checked(model([0.4, 0.03])))).not.toBe('');
  });
  it('порча мельче точности второго расчёта тоже не поймана', () => {
    expect(differs(checked(model([0, 0], [0.1, 0.2])), checked(model([0, 0], [0.1, 0.200002])))).toBe('');
    expect(differs(checked(model([0, 0], [0.1, 0.2])), checked(model([0, 0], [0.1, 0.2002])))).not.toBe('');
  });
});

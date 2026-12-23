import { describe, expect, test } from 'vitest';
import { count, fmt, money, pickScale, years } from '@/engine/format';

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('числа по-русски', () => {
  test('запятая, пробел между тысячами, без лишних нулей', () => {
    expect(plain(fmt(1234567.891, 1))).toBe('1 234 567,9');
    expect(plain(fmt(0.5, 2))).toBe('0,5');
    expect(plain(fmt(12, 1, true))).toBe('12,0');
    expect(fmt(NaN, 1)).toBe('нет данных');
  });
  test('минус типографский', () => {
    expect(fmt(-3.2, 1)).toBe('−3,2');
  });
  test('деньги хранятся в тысячах, показываются в удобном масштабе', () => {
    expect(plain(money(5450, 'usd'))).toBe('5,45 млн $');
    expect(plain(money(201_800_000, 'usd'))).toBe('201,8 млрд $');
    expect(plain(money(1_250_000_000, 'rub'))).toBe('1,25 трлн ₽');
    expect(plain(money(320, 'usd'))).toBe('320 тыс. $');
  });
  test('масштаб оси выбирается по самому большому числу', () => {
    const s = (list: number[]) => pickScale(list, 'usd');
    expect([s([1200, 90_000_000]).div, plain(s([1200, 90_000_000]).label)]).toEqual([1e6, 'млрд $']);
    expect([s([1200, 800_000]).div, plain(s([1200, 800_000]).label)]).toEqual([1e3, 'млн $']);
  });
  test('склонения', () => {
    expect([1, 2, 5, 11, 21, 104].map((n) => plain(count(n, 'страна', 'страны', 'стран')))).toEqual(['1 страна', '2 страны', '5 стран', '11 стран', '21 страна', '104 страны']);
  });
  test('список лет сворачивается в промежутки', () => {
    expect(years([2022, 2023, 2024])).toBe('2022–2024');
    expect(years([2013, 2015, 2016])).toBe('2013, 2015–2016');
  });
});

import { describe, expect, test } from 'vitest';
import { countLines, makeProductFilter, parentsOf } from '@/engine/products';

describe('фильтр товаров', () => {
  test('без выбора пропускает всё и не требует разбивки по товарам', () => {
    const f = makeProductFilter([], []);
    expect(f.level).toBe(0);
    expect(f.test(870323)).toBe(true);
  });
  test('код группы, позиции и субпозиции отбирают свои товары', () => {
    expect(makeProductFilter(['87'], []).test(870323)).toBe(true);
    expect(makeProductFilter(['8703'], []).test(870323)).toBe(true);
    expect(makeProductFilter(['8703'], []).test(870410)).toBe(false);
    expect(makeProductFilter(['870323'], []).test(870322)).toBe(false);
  });
  test('ведущий ноль в коде не теряется', () => {
    const f = makeProductFilter(['04'], []);
    expect(f.test(40610)).toBe(true);
    expect(f.test(400211)).toBe(false);
  });
  test('укрупнённая группа раскрывается в главы', () => {
    const f = makeProductFilter(['b:food'], []);
    expect(f.test(10121)).toBe(true);
    expect(f.test(270900)).toBe(false);
    expect(f.level).toBe(2);
  });
  test('исключения сильнее включений, уровень равен самому подробному коду', () => {
    const f = makeProductFilter(['87'], ['870323']);
    expect(f.test(870323)).toBe(false);
    expect(f.test(870390)).toBe(true);
    expect(f.level).toBe(6);
  });
  test('знает, каких глав достаточно для расчёта', () => {
    expect(makeProductFilter(['8703', '85'], []).chapters).toEqual([85, 87]);
    expect(makeProductFilter([], ['27']).chapters).toBeNull();
  });
  test('группа для кода на нужном уровне', () => {
    expect(parentsOf(40610, 2)).toBe('04');
    expect(parentsOf(40610, 4)).toBe('0406');
    expect(parentsOf(40610, 6)).toBe('040610');
  });
});

describe('сколько товаров в справочнике', () => {
  test('столько же, сколько в BACI HS2012: 5199, 1224 и 96', () => {
    expect([countLines(6), countLines(4), countLines(2)]).toEqual([5199, 1224, 96]);
  });
  test('выбор и исключение товаров учитываются', () => {
    expect(countLines(4, ['01'])).toBe(6);
    expect(countLines(4, ['01'], ['0101'])).toBe(5);
    expect(countLines(6, ['100119'])).toBe(1);
  });
});

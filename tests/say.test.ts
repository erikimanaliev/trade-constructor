import { describe, expect, test } from 'vitest';
import { yearAxis, type Axis, type Dimension } from '@/engine/data/grid';
import type { TableResult } from '@/engine/outcome';
import type { TradeBlock } from '@/engine/recipe';
import { change, describeBlock, sayTable } from '@/engine/say';
import type { Unit } from '@/engine/unit';

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const table = (dim: Dimension, unit: Unit, rows: Record<string, number[]>, axis: Axis = yearAxis(2020, 2024)): TableResult => ({
  axis, dim, unit, rows: Object.keys(rows).map((label) => ({ id: label, label })), y: Float64Array.from(Object.values(rows).flat()),
});
const say = (t: TableResult) => sayTable(t).map(plain);
const USD: Unit = { k: 'money', cur: 'usd' };

describe('изменение словами', () => {
  const ch = (a: number, b: number, k: Unit['k']) => plain(change(a, b, { k, cur: k === 'money' ? 'usd' : undefined }) ?? 'нельзя');
  test('доли и проценты меняются в процентных пунктах', () => {
    expect(ch(0.157, 0.564, 'share')).toBe('рост на 40,7 п. п.');
    expect(ch(12.5, 10, 'percent')).toBe('снижение на 2,5 п. п.');
  });
  test('деньги меняются в процентах, а при больших изменениях в разах', () => {
    expect(ch(100, 135, 'money')).toBe('рост на 35 %');
    expect(ch(100, 470, 'money')).toBe('рост в 4,7 раза');
    expect(ch(100, 500, 'money')).toBe('рост в 5 раз');
    expect(ch(100, 200, 'money')).toBe('рост в 2 раза');
    expect(ch(500, 100, 'money')).toBe('снижение в 5 раз');
    expect(ch(100, 88, 'money')).toBe('снижение на 12 %');
    expect(ch(1, 1000, 'money')).toBe('рост больше чем в 100 раз');
  });
  test('индекс концентрации меняется на пункты', () => {
    expect(ch(611, 3277, 'hhi')).toBe('рост на 2 666 пунктов');
    expect(ch(1000, 999, 'hhi')).toBe('снижение на 1 пункт');
  });
  test('если не изменилось или сравнивать нельзя, так и сказано', () => {
    expect(ch(0.2, 0.20001, 'share')).toBe('почти без изменений');
    expect(ch(-5, 10, 'money')).toBe('нельзя');
    expect(ch(0, 10, 'money')).toBe('нельзя');
  });
});

/** Россия не видна с 2022 года */
const since2022 = { same: (a: string, b: string) => Number(a) >= 2022 === Number(b) >= 2022, what: 'неизвестна торговля с Россией за 2022–2024 годы', without: 'без торговли с Россией' };

describe('чтение таблицы словами', () => {
  test('одна строка: последнее значение, изменения, максимум', () => {
    expect(say(table('country', { k: 'share' }, { Россия: [0.2, 0.256, 0.383, 0.6, 0.564] }))).toEqual([
      'В 2024 году 56,4 %. С 2020 года рост на 36,4 п. п. (было 20 %), с 2021 года рост на 30,8 п. п.',
      'Максимум 60 % в 2023 году, минимум 20 % в 2020 году.',
    ]);
  });
  test('последний год самый большой: об этом сказано прямо', () => {
    expect(say(table('total', USD, { Всего: [1e6, 2e6, 1.5e6, 2.5e6, 3e6] }))).toEqual([
      'В 2024 году 3 млрд $. С 2020 года рост в 3 раза (было 1 млрд $), с 2021 года рост на 50 %.',
      'Это максимум за весь период.',
    ]);
  });
  test('страна, у которой пропал крупный партнёр, не попадает в «наибольшее снижение»', () => {
    const t = table('country', USD, { Беларусь: [9e6, 9e6, 2e6, 2e6, 2e6], Армения: [1e6, 1e6, 2e6, 3e6, 4e6], Молдова: [3e6, 3e6, 3e6, 3e6, 2.5e6], Грузия: [1e6, 1e6, 1e6, 1e6, 1e6] });
    t.rows.forEach((r) => (r.country = r.id));
    expect(say(t)[1]).toMatch(/снижение: Беларусь/);
    const honest = sayTable(t, new Map([['Беларусь', since2022]])).map(plain);
    expect(honest[1]).toBe('С 2021 года наибольший рост: Армения (+3 млрд $), наибольшее снижение: Молдова (−500 млн $).');
  });
  test('одна страна без крупного партнёра: ни роста, ни снижения, ни рекордов', () => {
    const t = table('country', USD, { Беларусь: [28e6, 35e6, 11e6, 8e6, 6e6] });
    const lost = new Map([['', since2022]]);
    expect(say(t)[0]).toContain('снижение в');
    expect(sayTable(t, lost).map(plain)).toEqual(['В 2024 году 6 млрд $.', 'Годы нельзя сравнивать между собой: неизвестна торговля с Россией за 2022–2024 годы.']);
    // Годы до пропуска между собой сравнивать можно
    expect(sayTable(table('country', USD, { Беларусь: [28e6, 35e6, NaN, NaN, NaN] }), lost).map(plain)[0]).toMatch(/рост на 25 %/);
  });
  test('товары страны без крупного партнёра: лидеры года названы, изменения нет', () => {
    const t = table('product', { k: 'ratio' }, { Масло: [1, 1, 5, 6, 7], Сыр: [3, 3, 1, 1, 1] });
    const lost = new Map([['', since2022]]);
    expect(sayTable(t, lost)[1]).toMatch(/искажены пропуском: неизвестна торговля с Россией/);
  });
  test('последние данные старше конца периода', () => {
    expect(say(table('country', USD, { Беларусь: [1e6, 2e6, NaN, NaN, NaN] }))[0]).toBe('Последние данные за 2021 год: 2 млрд $. С 2020 года рост в 2 раза (было 1 млрд $).');
  });
  test('много строк: лидеры, их доля в сумме и у кого сильнее всего изменилось', () => {
    const t = table('partner', USD, { Китай: [2e6, 3e6, 5e6, 6e6, 6e6], Германия: [5e6, 4e6, 2e6, 1e6, 1e6], Турция: [1e6, 1e6, 2e6, 2e6, 2e6], Индия: [1e6, 1e6, 1e6, 1e6, 1e6] });
    expect(say(t)).toEqual([
      'В 2024 году больше всего: Китай (6 млрд $), Турция (2 млрд $) и Германия (1 млрд $), вместе 90 % суммы.',
      'С 2021 года наибольший рост: Китай (+3 млрд $) и Турция (+1 млрд $), наибольшее снижение: Германия (−3 млрд $).',
    ]);
  });
  test('несколько стран: у каждой своё предложение', () => {
    expect(say(table('country', { k: 'hhi' }, { Россия: [600, 897, 1638, 2698, 3277], Казахстан: [2000, 2235, 1619, 1490, 1582] }))).toEqual([
      'Россия: 3 277 в 2024 году, с 2020 года рост на 2 677 пунктов.',
      'Казахстан: 1 582 в 2024 году, с 2020 года снижение на 418 пунктов.',
    ]);
  });
  test('темпы прироста: важнее лучший и худший год, чем разница между ними', () => {
    expect(say(table('country', { k: 'percent' }, { Россия: [NaN, 25, -10, 5, 2] }))).toEqual(['В 2024 году 2 %.', 'Максимум 25 % в 2021 году, минимум −10 % в 2022 году.']);
  });
  test('месяцы сравниваются с тем же месяцем год назад', () => {
    const labels = Array.from({ length: 13 }, (_, i) => (i < 12 ? `2025-${String(i + 1).padStart(2, '0')}` : '2026-01'));
    const t = table('total', USD, { Всего: [100, 90, 95, 97, 99, 101, 99, 98, 97, 96, 120, 95, 110].map((v) => v * 1e4) }, { kind: 'month', labels });
    expect(say(t)).toEqual(['В январе 2026 года 1,1 млрд $, к январю 2025 года рост на 10 %.', 'Максимум 1,2 млрд $ в ноябре 2025 года, минимум 900 млн $ в феврале 2025 года.']);
  });
  test('одно число на строку, без времени', () => {
    const t = table('partner', { k: 'percent' }, { Китай: [12], Турция: [30], Индия: [-4] }, { kind: 'none', labels: [''] });
    expect(say(t)).toEqual(['Больше всего: Турция (30 %), Китай (12 %) и Индия (−4 %).']);
  });
  test('сдвиг, которого не видно в числах, ростом не называется', () => {
    expect(say(table('partner', { k: 'share' }, { Китай: [0.5, 0.5, 0.5, 0.5, 0.5001], Турция: [0.3, 0.3, 0.3, 0.3, 0.2], Индия: [0.1, 0.1, 0.1, 0.1, 0.1], Иран: [0.1, 0.1, 0.1, 0.1, 0.1] }))[1]).toBe('С 2021 года наибольшее снижение: Турция (−10 п. п.).');
  });
  test('данных нет совсем', () => {
    expect(say(table('country', USD, { Россия: [NaN, NaN, NaN, NaN, NaN] }))).toEqual(['За выбранные годы данных нет.']);
  });
});

describe('блок данных словами', () => {
  const b = (e: Partial<TradeBlock>): TradeBlock => ({ id: 'A', kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...e });
  test('кто, что, с кем и чем торгует', () => {
    expect(describeBlock(b({ who: 'CHN', partners: ['KGZ'] }))).toBe('экспорт Китая в Кыргызстан');
    expect(describeBlock(b({ flow: 'm', partners: ['CHN'] }), 'RUS')).toBe('импорт России из Китая');
    expect(describeBlock(b({ flow: 'turnover', partners: ['CHN'] }), 'RUS')).toBe('товарооборот России с Китаем');
    expect(describeBlock(b({ who: 'world' }))).toBe('мировой экспорт');
    expect(describeBlock(b({ flow: 'm', partners: ['CHN', 'TUR'], products: ['87'] }), 'RUS')).toBe('импорт России из Китая и Турции, 87 «Автомобили и другой наземный транспорт»');
    expect(describeBlock(b({ by: 'product', level: 2, weight: true }), 'u:eaeu')).toBe('экспорт ЕАЭС, по группам товаров, в тоннах');
    expect(describeBlock(b({ exceptPartners: ['g:eaeu'], exceptProducts: ['27'], by: 'partner' }), 'RUS')).toMatch(/^экспорт России, кроме стран ЕАЭС, без 27 «.+», по партнёрам$/);
    expect(describeBlock(b({}))).toBe('экспорт выбранной страны');
  });
});

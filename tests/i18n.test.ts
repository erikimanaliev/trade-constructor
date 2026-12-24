import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dictionary, keys } from '../scripts/i18n';
import { told, toldAll } from '../src/i18n/data';
import { f, t, use } from '../src/i18n/t';

const dict = dictionary();
const names = JSON.parse(readFileSync('src/i18n/names.en.json', 'utf8')) as Record<string, string>;
const CYR = /[А-Яа-яЁё]/;
const holes = (s: string) => new Set(s.match(/\{\d+\}/g) ?? []);

describe('английский словарь', () => {
  it('в коде нет строк без перевода', () => {
    // Новые строки допишите в src/i18n/en.json, список покажет npx tsx scripts/i18n.ts
    expect([...keys().keys()].filter((k) => !(k in dict))).toEqual([]);
  });

  it('в переводе нет подстановок, которых нет в исходной строке', () => {
    expect(Object.entries(dict).filter(([k, v]) => [...holes(v)].some((h) => !holes(k).has(h)))).toEqual([]);
  });

  it('в переводе не осталось русских слов, кроме имён функций языка формул', () => {
    const left = Object.entries(dict).filter(([k, v]) => CYR.test(v.replace(/[A-ZА-ЯЁ_]{2,}/g, '')) && v !== k);
    expect(left.map(([, v]) => v).filter((v) => v.length > 1)).toEqual(['ую', 'юю'].filter((x) => left.some(([, v]) => v === x)));
  });

  it('у каждой страны, группы и товарной позиции есть английское имя', () => {
    const { countries, groups, broad } = JSON.parse(readFileSync('data/refs/countries.json', 'utf8'));
    const { chapters, headings } = JSON.parse(readFileSync('data/refs/products.json', 'utf8'));
    expect(countries.filter((c: { e: string }) => !c.e || CYR.test(c.e))).toEqual([]);
    expect(groups.filter((g: { id: string; note?: string }) => !names[`g:${g.id}`] || (g.note && !names[`gn:${g.id}`]))).toEqual([]);
    expect(broad.filter((b: { id: string }) => !names[`b:${b.id}`])).toEqual([]);
    expect([...chapters, ...headings].filter(([c]: [string]) => !names[c])).toEqual([]);
  });
});

describe('английский текст', () => {
  beforeAll(() => use('en', dict, names));
  afterAll(() => use('ru'));

  it('кавычки, проценты, предлоги и имена функций', () => {
    expect(f('«{0}» {1}\u00a0%', 'Trade', 5)).toBe('“Trade” 5%');
    expect(t('СУММА(A)')).toBe('SUM(A)');
  });

  it('слова внутри формулы понятны на обоих языках', async () => {
    const { parse, print } = await import('../src/engine/lang/parse');
    const n = parse('TO_YEARS(A; "average")');
    expect(n).toMatchObject({ f: 'ПОГОДАМ', args: [{}, { v: 'среднее' }] });
    expect(print(n)).toMatch(/^TO_YEARS\(A; "\S+"\)$/);
  });

  it('строки из файлов данных: годы меняются, перевод остаётся', () => {
    expect(told('Импорт России, 2031')).toBe('Imports of Russia, 2031');
    expect(toldAll({ a: '3 588,28 млрд $', b: '0,658', c: '2024', d: 'https://x/1,2' })).toEqual({ a: '$3,588.28\u00a0bn', b: '0.658', c: '2024', d: 'https://x/1,2' });
  });

  it('таблица сверки: разница со знаком тоже с точкой', () => {
    expect(toldAll({ a: '+0,29 %', b: '−1,3 %' })).toEqual({ a: '+0.29%', b: '−1.3%' });
    expect(JSON.stringify(toldAll(JSON.parse(readFileSync('data/checks.json', 'utf8'))).groups).match(/"[+−-]?\d+,\d{1,2}(?!\d)[^"]*"/g)).toBeNull();
  });

  it('таблица сверки переведена целиком', () => {
    expect(JSON.stringify(toldAll(JSON.parse(readFileSync('data/checks.json', 'utf8')))).match(/"[^"]*[А-Яа-яЁё][^"]*"/g)).toBeNull();
  });
});

describe('ссылка на расчёт при смене языка', () => {
  afterAll(() => use('ru'));
  it('слова сайта переходят на другой язык, слова человека остаются', async () => {
    use('en', dict, names);
    const { back, t: tr } = await import('../src/i18n/t');
    expect(back(tr('Экспорт на одного жителя'))).toBe('Экспорт на одного жителя');
    expect(back('SUM(A) / IFNA(B; 0)')).toBe('СУММА(A) / ЕСЛИПУСТО(B; 0)');
    expect(back('My own title')).toBe('My own title');
  });
});

import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { addr, column, quoteSheet, Sheet, sheetName, writeXlsx, type Style } from '@/export/xlsx';

const open = (b: Uint8Array) => {
  const files = unzipSync(b);
  return { names: Object.keys(files), get: (p: string) => strFromU8(files[p]) };
};
const PROPS = { title: 'Проверка', date: '2026-12-24' };

describe('адреса и имена', () => {
  test('столбцы после Z', () => {
    expect([1, 26, 27, 52, 53, 702, 703].map(column)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
    expect(addr(5, 3)).toBe('C5');
    expect(addr(5, 3, true)).toBe('$C$5');
  });
  test('имя листа в ссылке: кавычки нужны пробелам, кириллице и тому, что похоже на ячейку', () => {
    expect(quoteSheet('A')).toBe('A');
    expect(quoteSheet('Данные A')).toBe("'Данные A'");
    expect(quoteSheet('R')).toBe("'R'");
    expect(quoteSheet('C')).toBe("'C'");
    expect(quoteSheet('AB12')).toBe("'AB12'");
    expect(quoteSheet("д'Ивуар")).toBe("'д''Ивуар'");
  });
  test('имя листа: не длиннее 31 знака, без запрещённых знаков, без повторов', () => {
    const used = new Set<string>();
    expect(sheetName('Доля: A/B [тест]?', used)).toBe('Доля A B тест');
    const long = sheetName('Очень длинное название листа для проверки', used);
    expect(long.length).toBeLessThanOrEqual(31);
    const again = sheetName('Очень длинное название листа для проверки', used);
    expect(again).not.toBe(long);
    expect(again.length).toBeLessThanOrEqual(31);
  });
});

describe('книга Excel', () => {
  const head: Style = { font: { b: true }, fill: 'E4F1EA' };
  const s = new Sheet('Данные A', { widths: [30, 12], freeze: [1, 1] });
  s.set(1, 1, { v: 'Страна & <товар>', s: head });
  s.set(1, 2, { v: '2024', s: head });
  s.set(2, 1, { v: 'Китай' });
  s.set(2, 2, { v: 1234.5, s: { num: '#,##0' } });
  s.set(3, 1, { v: 'Китай' });
  s.set(3, 2, { v: 2469, f: "'Данные A'!B2*2", s: { num: '#,##0' } });
  s.set(4, 2, { v: NaN });
  s.set(5, 2, { v: 7, f: 'SUM(IF(B2:B3>0,1,0))', array: true });
  s.set(6, 1, { v: 'Открыть расчёт', link: 'https://example.org/#/k/abc?x=1&y=2' });
  const x = open(writeXlsx([s], PROPS));
  const sheet = x.get('xl/worksheets/sheet1.xml');

  test('все части на месте и описаны в [Content_Types].xml', () => {
    expect(x.names[0]).toBe('[Content_Types].xml');
    for (const p of ['xl/workbook.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/theme/theme1.xml', 'docProps/core.xml', 'docProps/app.xml']) {
      expect(x.names).toContain(p);
      expect(x.get('[Content_Types].xml')).toContain(`PartName="/${p}"`);
    }
  });
  test('одинаковые строки хранятся один раз, спецсимволы экранированы', () => {
    const ss = x.get('xl/sharedStrings.xml');
    expect(ss).toContain('Страна &amp; &lt;товар&gt;');
    expect(ss.match(/Китай/g)).toHaveLength(1);
    expect(ss).toContain('count="5" uniqueCount="4"');
  });
  test('формула лежит рядом с посчитанным значением', () => {
    expect(sheet).toMatch(/<c r="B3" s="\d+"><f>'Данные A'!B2\*2<\/f><v>2469<\/v><\/c>/);
    expect(sheet).toMatch(/<c r="B5"[^>]*><f t="array" ref="B5">SUM\(IF\(B2:B3&gt;0,1,0\)\)<\/f><v>7<\/v><\/c>/);
  });
  test('нет данных: пустая ячейка, а не ноль', () => {
    expect(sheet).not.toContain('NaN');
    expect(sheet).not.toMatch(/r="B4"[^>]*><v>/);
  });
  test('ссылка наружу идёт через файл связей', () => {
    // Часть после решётки Excel держит отдельно
    expect(sheet).toContain('<hyperlink ref="A6" r:id="rId1" location="/k/abc?x=1&amp;y=2"/>');
    expect(x.get('xl/worksheets/_rels/sheet1.xml.rels')).toContain('Target="https://example.org/" TargetMode="External"');
  });
  test('закреплены шапка и первый столбец', () => {
    expect(sheet).toContain('<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/>');
  });
  test('в свойствах файла нет имени автора', () => {
    expect(x.get('docProps/core.xml')).toContain('<dc:creator>Конструктор внешней торговли</dc:creator>');
  });
});

describe('график Excel', () => {
  const s = new Sheet('График');
  ['2022', '2023', '2024'].forEach((y, i) => s.set(1, i + 2, { v: y }));
  s.set(2, 1, { v: 'Китай' });
  [1, NaN, 3].forEach((v, i) => s.set(2, i + 2, { v }));
  s.charts.push({
    kind: 'line', title: 'Импорт', at: [4, 1, 24, 10], yTitle: 'млрд $', yFormat: '0.0',
    series: [{ name: s.text('A2'), cats: s.text('B1:D1'), vals: s.numbers('B2:D2'), color: '257DE0' }],
  });
  const x = open(writeXlsx([s], PROPS));
  const c = x.get('xl/charts/chart1.xml');
  test('ссылается на ячейки и хранит копию чисел', () => {
    expect(c).toContain("<c:f>'График'!$B$2:$D$2</c:f>");
    expect(c).toContain('<c:ptCount val="3"/><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="2"><c:v>3</c:v></c:pt>');
    expect(c).toContain('<c:dispBlanksAs val="gap"/>');
  });
  test('связи: лист, рисунок, график', () => {
    expect(x.get('xl/worksheets/sheet1.xml')).toContain('<drawing r:id="rId1"/>');
    expect(x.get('xl/worksheets/_rels/sheet1.xml.rels')).toContain('../drawings/drawing1.xml');
    expect(x.get('xl/drawings/_rels/drawing1.xml.rels')).toContain('../charts/chart1.xml');
    expect(x.get('[Content_Types].xml')).toContain('PartName="/xl/charts/chart1.xml"');
  });
});

import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { eq, frac, id, sub } from '@/engine/formula';
import type { Grid, Part } from '@/export/article';
import { writeDocx } from '@/export/docx';

const open = (parts: Part[], chart?: Parameters<typeof writeDocx>[3]) => {
  const files = unzipSync(writeDocx('Доля Китая', parts, '2026-12-24', chart));
  return { names: Object.keys(files), get: (p: string) => strFromU8(files[p]) };
};
const body = (parts: Part[], chart?: Parameters<typeof writeDocx>[3]) => open(parts, chart).get('word/document.xml');
const grid: Grid = { caption: 'Доля Китая, %', head: [['Год', 'Россия']], rows: [['2023', '53,1'], ['2024', '56,4']], align: 'lr', widths: [0.3, 0.7], notes: ['н/д: нет данных.'] };

describe('документ Word', () => {
  test('состав архива и описание файла', () => {
    const d = open([]);
    expect(d.names).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/settings.xml', 'word/footer1.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml']));
    expect(d.get('docProps/core.xml')).toContain('<dc:title>Доля Китая</dc:title>');
    expect(d.get('word/styles.xml')).toContain('Times New Roman');
  });
  test('формулы настоящие: OMML, номер справа, счёт сквозной', () => {
    const x = body([{ k: 'formula', f: eq(id('d'), frac(id('a'), id('b'))) }, { k: 'formula', title: 'Столбец 2', f: id('z') }]);
    expect(x.match(/<m:oMathPara>/g)).toHaveLength(2);
    expect(x).toContain('<m:f><m:num>');
    expect(x).toContain('Столбец 2');
    expect(x.replace(/<[^>]+>/g, '')).toMatch(/\(1\).*\(2\)/);
  });
  test('символ в тексте и в таблице это формула в строке', () => {
    const x = body([{ k: 'grid', g: { head: [], rows: [[{ f: sub(id('X'), id('ij')) }, 'торговля']], align: 'll', widths: [0.2, 0.8] } }]);
    expect(x).toContain('<m:oMath><m:sSub>');
    expect(x).not.toContain('<m:oMathPara>');
  });
  test('таблица: подпись с номером, повтор шапки, выравнивание, примечание', () => {
    const x = body([{ k: 'grid', g: grid }]);
    expect(x).toContain('SEQ Таблица');
    expect(x.replace(/<[^>]+>/g, '')).toContain('Таблица 1. Доля Китая, %');
    expect(x.match(/<w:tblHeader\/>/g)).toHaveLength(1);
    expect(x.match(/<w:jc w:val="right"\/>/g)!.length).toBeGreaterThanOrEqual(3);
    expect(x).toContain('н/д: нет данных.');
  });
  test('широкая таблица ложится на альбомный лист вместе с заголовком, потом лист снова книжный', () => {
    const x = body([{ k: 'text', s: ['до'] }, { k: 'head', t: 'Результаты' }, { k: 'grid', g: { ...grid, wide: true } }, { k: 'text', s: ['после'] }]);
    const sizes = [...x.matchAll(/<w:pgSz ([^/]*)\/>/g)].map((m) => m[1].includes('landscape'));
    expect(sizes).toEqual([false, true, false]);
    const breaks = x.split('<w:sectPr');
    expect(breaks[0]).toContain('до');
    expect(breaks[0]).not.toContain('Результаты');
    expect(breaks[1]).toContain('Результаты');
    expect(breaks[2]).toContain('после');
  });
  test('у каждого списка свой счёт, маркированный список один на всех', () => {
    const d = open([{ k: 'list', ordered: true, items: [['а'], ['б']] }, { k: 'list', items: [['в']] }, { k: 'list', ordered: true, items: [['г']] }]);
    expect([...d.get('word/document.xml').matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1])).toEqual(['2', '2', '1', '3']);
    expect(d.get('word/numbering.xml').match(/<w:startOverride w:val="1"\/>/g)).toHaveLength(2);
  });
  test('адреса и DOI становятся ссылками, точка в конце в адрес не попадает', () => {
    const d = open([{ k: 'text', s: ['Смотри https://example.org/a?b=1&c=2. DOI: 10.1162/rest.88.4.641.'] }]);
    const rels = d.get('word/_rels/document.xml.rels');
    expect(rels).toContain('Target="https://example.org/a?b=1&amp;c=2" TargetMode="External"');
    expect(rels).toContain('Target="https://doi.org/10.1162/rest.88.4.641"');
    expect(d.get('word/document.xml').replace(/<[^>]+>/g, '')).toContain('Смотри https://example.org/a?b=1&amp;c=2. DOI: 10.1162/rest.88.4.641.');
  });
  test('картинка есть: файл внутри, размеры по ширине страницы, подпись снизу; нет: места не занимает', () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
    const d = open([{ k: 'chart' }], { png, width: 1600, height: 800 });
    expect(d.names).toContain('word/media/chart.png');
    expect(d.get('word/document.xml')).toContain('<wp:extent cx="5940000" cy="2970000"/>');
    expect(d.get('word/document.xml').replace(/<[^>]+>/g, '')).toContain('Рисунок 1. Доля Китая');
    expect(d.get('[Content_Types].xml')).toContain('Extension="png"');
    const none = open([{ k: 'chart' }]);
    expect(none.names).not.toContain('word/media/chart.png');
    expect(none.get('word/document.xml')).not.toContain('Рисунок');
  });
  test('спецсимволы и моноширинный текст', () => {
    const x = body([{ k: 'text', s: ['A & B < C ', { t: 'ДОЛЯ(A)', mono: true }, { t: 'важно', b: true }] }]);
    expect(x).toContain('A &amp; B &lt; C ');
    expect(x).toContain('<w:b/>');
    expect(x).toMatch(/w:val="Code"[\s\S]*ДОЛЯ\(A\)/);
  });
  test('одинаковый расчёт даёт одинаковый файл', () => {
    expect(writeDocx('А', [{ k: 'grid', g: grid }], '2026-12-24')).toEqual(writeDocx('А', [{ k: 'grid', g: grid }], '2026-12-24'));
  });
});

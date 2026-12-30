import { describe, expect, test } from 'vitest';
import { diskStore } from '../scripts/node-store';
import { toPlain } from '@/engine/formula';
import type { Recipe } from '@/engine/recipe';
import { explainPoint, runRecipe } from '@/engine/run';
import { checkRecipe } from '@/engine/share';
import { planSheet } from '@/engine/sheet';
import { makeFile, type FileKind } from '@/export/index';
import type { ExportMeta } from '@/export/sources';
import { sheetBook } from '@/export/workbook';
import { tickText, ticksOf } from '@/ui/charts/common';
import { reporters } from '@/ui/view';
import cases from './fixtures/audit3-export.json';
import codes from './fixtures/audit3-code.json';

/**
 * Формулы, единицы и файлы, третий аудит. Настройки взяты из реестра, эталоны посчитаны отдельно по исходным данным
 * BACI, Всемирного банка, EIA и Банка России. Живые формулы Excel после правки данных проверяет scripts/xlsx-recalc.ts.
 */
const META: ExportMeta = {
  link: 'https://example.org/#/k/abc', site: 'https://example.org/', date: '2026-12-30',
  passports: { sources: { wb: { released: '2026-12-16', checked: '2026-12-23', period: ['1990', '2025'] } }, baci: { version: '202601', hs: 'HS2012', years: [2012, 2024] } },
};
const all = cases as unknown as Record<string, Recipe[]>;
type Formula = Extract<Recipe, { mode: 'formula' }>;
const text = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const get = (id: string, k = 0, expr?: string): Recipe => {
  const r = all[id][k];
  return expr && r.mode === 'formula' ? { ...r, sheet: { ...r.sheet, expr } } : r;
};
const store = diskStore();
const run = (id: string, k = 0, expr?: string) => runRecipe(store, get(id, k, expr));
const last = async (id: string, expr?: string, k = 0) => {
  const t = (await run(id, k, expr)).outcome.table!;
  return { v: t.y[t.axis.labels.length - 1], unit: t.unit, t };
};
const file = async (kind: FileKind, id: string, k = 0, expr?: string) => {
  const recipe = get(id, k, expr);
  const d = await runRecipe(store, recipe);
  return String((await makeFile(kind, { store, recipe, outcome: d.outcome, run: d.run, meta: META } as never)).data);
};
const book = async (recipe: Recipe) => {
  const d = await runRecipe(store, recipe);
  return sheetBook(d.outcome, d.run!, recipe, META);
};
const sheetOf = (b: Awaited<ReturnType<typeof book>>, name: string) => b.sheets.find((s) => s.name === name)!;
const close = (got: number, want: number, tol = 1e-6) => expect(Math.abs(got / want - 1), `${got} вместо ${want}`).toBeLessThan(tol);

describe('единицы и масштаб', () => {
  test('TC-389: разность долей в CSV не подписана обычной долей', async () => {
    expect(await file('csv', 'TC-389')).toContain('share difference (1 = 100 percentage points)');
    expect(await file('csv', 'TC-389', 0, 'ДОЛЯ(A; B)')).toContain('share (0 to 1)');
  });
  test('TC-404: очень малое число не превращается в ноль', async () => {
    const o = (await run('TC-404')).outcome;
    expect(text(o.say.join(' '))).toContain('3,41·10⁻¹¹');
    const cell = sheetOf(await book(get('TC-404')), 'Результат').get(6, 5)!;
    expect(cell.s?.num).toBe('0.00E+00');
    const { ticks, digits } = ticksOf(0, 5.4e-11, 5);
    const marks = ticks.map((t) => tickText(t, digits));
    expect(new Set(marks).size).toBe(ticks.length);
    // Обычные деления пишутся как раньше
    expect(tickText(0.25, 2)).toBe('0,25');
  });
  test('таблица регрессии: очень малый коэффициент не становится нулём', async () => {
    // Настройки TC-505: квадрат импорта в тысячах долларов
    const recipe = { v: 1, view: {}, mode: 'model', model: codes['TC-505'][0] } as unknown as Recipe;
    const d = await runRecipe(store, recipe);
    const tex = String((await makeFile('tex', { store, recipe, outcome: d.outcome, run: d.run, meta: META } as never)).data);
    expect(tex).toContain('2,73$\\cdot$10$^{-14}$');
    expect(tex).not.toContain('0,0000000000');
  });
  test('TC-411: 100 и 50+50 дают один ответ в одной единице', async () => {
    const [a, b, c] = [await last('TC-411'), await last('TC-411', 'ДОЛЯ(A;БАЗА(A;2022))*100'), await last('TC-411', '(50+50)*ДОЛЯ(A;БАЗА(A;2022))')];
    expect([a.unit, c.unit]).toEqual([b.unit, b.unit]);
    close(a.v, 129.26164964, 1e-5);
    expect((await last('TC-411', 'РОСТ(A)/(50+50)')).unit).toEqual((await last('TC-411', 'РОСТ(A)/100')).unit);
    // Другое число единицу не меняет
    expect((await last('TC-411', 'ДОЛЯ(A;БАЗА(A;2022))*(50+51)')).unit.k).toBe('share');
  });
  test('TC-470: ДОЛЯ приводит проценты и доли к одному масштабу', async () => {
    for (const e of ['ДОЛЯ(B; A)', 'ДОЛЯ(B; A/100)', 'ДОЛЯ(B/100; A)']) close((await last('TC-470', e)).v, 0.5478903343, 1e-6);
  });
  test('TC-473: у реального ВВП виден год цен, с номинальным он не складывается', async () => {
    expect(await file('csv', 'TC-473')).toContain('thousand USD, constant 2015 prices');
    expect(await file('md', 'TC-473')).toContain('в ценах 2015 года');
    const r = get('TC-473') as Formula;
    const both: Recipe = { ...r, sheet: { ...r.sheet, blocks: [...r.sheet.blocks, { id: 'B', kind: 'macro', who: 'this', code: 'NY.GDP.MKTP.CD' }], expr: 'A+B' } };
    const o = (await runRecipe(store, both)).outcome;
    expect(o.table!.unit.mixed).toBe(true);
    expect(o.notes.map((n) => n.title)).toContain('Смешаны текущие и постоянные цены');
    // Один и тот же показатель складывается сам с собой как раньше
    expect((await last('TC-473', 'A+A')).unit).toMatchObject({ k: 'money', base: 2015 });
  });
});

describe('числа', () => {
  test('TC-413: нулевое сальдо при живой торговле это число, а не пропуск', async () => {
    // BACI: 292122 вывезли и ввезли по 570 т, 292129 +2,542 т, 292121 −3,596 т
    close((await last('TC-413')).v, 1.271, 1e-4);
    const r = get('TC-413') as Formula;
    const of = async (products: string[], expr: string) => (await runRecipe(store, { ...r, sheet: { ...r.sheet, blocks: [{ ...r.sheet.blocks[0], products } as never], expr } })).outcome.table!;
    expect((await of(['292122', '292121'], 'МАКС(A)')).y[0]).toBe(0);
    close((await of(['292122', '292129', '292121'], 'СРЕДНЕЕ(A)')).y[0], -0.351333, 1e-3);
    expect([...(await of(['292122', '292129'], 'РАНГ(A)')).y].sort()).toEqual([1, 2]);
    // Товар, которым не торговали совсем, в среднее не входит
    close((await of(['292122', '292129', '010110'], 'СРЕДНЕЕ(A)')).y[0], 1.271, 1e-4);
  });
  test('TC-456: разброс и корреляция не зависят от большого сдвига', async () => {
    const same = async (expr: string, want: number, tol: number) => close((await last('TC-456', expr)).v, want, tol);
    await same('СТОТКЛ_ЗА(A+100000000000000)', 12.62753326776736, 1e-4);
    await same('СТОТКЛ_ЗА(A)', 12.62753326776736, 1e-7);
    await same('КОРРЕЛ(A+100000000000000;ЛАГ(A))', 0.8292042316, 1e-6);
    // Постоянный ряд остаётся постоянным
    expect((await last('TC-456', 'СТОТКЛ_ЗА(A/A*0,1)')).v).toBe(0);
    expect((await last('TC-456', 'КОРРЕЛ(A/A*0,1;A)')).v).toBeNaN();
  });
  test('TC-480: доли в экспорте разных стран вместе не складываются', async () => {
    const o = (await run('TC-480')).outcome;
    expect(o.say.join(' ')).not.toContain('вместе');
    // Целое общее: доли в мировом экспорте складывать можно
    const r = get('TC-480') as Formula;
    const world = { ...r, sheet: { ...r.sheet, blocks: r.sheet.blocks.map((b) => (b.id === 'B' ? { ...b, who: 'world', partners: [] } : b)) } } as Recipe;
    expect((await runRecipe(store, world)).outcome.table!.unit.apart).toBeUndefined();
  });
});

describe('объяснение числа', () => {
  const plain = async (id: string, k = 0, expr?: string) => {
    const e = explainPoint(await run(id, k, expr), 'KAZ', '2024');
    return text(toPlain(e.formula));
  };
  test('TC-392: вычисляемый лаг в индексе времени стоит в скобках', async () => {
    const f = (await run('TC-392')).outcome.method.formulas[0].f;
    expect(toPlain(f)).toContain('t−(1 + 1)');
  });
  test('TC-431: доля и прирост в расшифровке в одном масштабе', async () => {
    const s = await plain('TC-431');
    expect(s.match(/· 100/g)).toHaveLength(2);
    // Отношение без процентов умножать не на что
    expect((await plain('TC-431', 0, 'ДОЛЯ(A;БАЗА(A;2022))')).includes('· 100')).toBe(false);
  });
  test('TC-432: состав прошлой суммы взят из прошлого года', async () => {
    const parts = async (expr?: string) => explainPoint(await run('TC-432', 0, expr), 'ARM', '2024').parts!;
    for (const e of [undefined, 'БАЗА(СУММА(A);2023)']) {
      const p = await parts(e);
      expect(p.when).toBe('2023');
      expect(p.list.map((x) => x.id)).toEqual(['RUS', 'BWA']);
      close(p.list[0].share, 0.968402738, 1e-6);
    }
    const now = await parts('СУММА(A)');
    expect(now.when).toBeUndefined();
    expect(now.list.map((x) => x.id)).toEqual(['RUS', 'DZA']);
  });
});

describe('книга Excel', () => {
  test('TC-393: пустая строка второго блока остаётся в формуле', async () => {
    const b = await book(get('TC-393'));
    const data = sheetOf(b, 'Данные A');
    const row = data.rows.findIndex((r) => r?.[1]?.v === '03') + 1;
    expect(data.get(row, 3)?.v ?? null).toBeNull();
    const at = sheetOf(b, 'Результат').rows.find((r) => r?.[1]?.v === '03')!;
    expect(at[2]!.f).toContain(`'Данные A'!C${row}`);
    close(at[2]!.v as number, 58369.73980046809);
  });
  test('TC-403: пропуск на графике записан формулой', async () => {
    const chart = sheetOf(await book(get('TC-403')), 'График');
    const cells = chart.rows.slice(27).flatMap((r) => (r ?? []).slice(1)).filter((c) => c);
    expect(cells.length).toBeGreaterThan(9);
    expect(cells.slice(9).every((c) => c!.f)).toBe(true);
    expect(cells.some((c) => c!.v === '#N/A' && c!.f!.startsWith('IF(ISNUMBER('))).toBe(true);
  });
  test('TC-439: среднее пропускает строку, где торговля обнулилась', async () => {
    expect(sheetOf(await book(get('TC-439')), 'Результат').get(6, 3)!.f).toContain('AVERAGEIF(');
    expect(sheetOf(await book(get('TC-439', 0, 'МЕДИАНА(A)')), 'Результат').get(6, 3)!.f).toContain('<>0');
  });
  test('TC-423: слишком большая экспонента выпадает, а не ломает сумму', async () => {
    expect(sheetOf(await book(get('TC-423')), 'Результат').get(6, 3)!.f).toContain('ISNUMBER(EXP(');
  });
  test('TC-479: число периодов, посчитанное по данным, стоит в формуле', async () => {
    const b = await book(get('TC-479'));
    const c = sheetOf(b, 'Результат').get(6, 26)!;
    close(c.v as number, 90.76586, 1e-6);
    expect(c.f).toContain('CHOOSE(');
    expect(c.f).toContain("'Данные B'!");
  });
  test('TC-481: у второй страны есть все месяцы и живые формулы', async () => {
    const b = await book(get('TC-481'));
    const data = sheetOf(b, 'Данные A');
    const head = data.rows[3].filter((c) => c?.v).length;
    const own = data.rows.slice(4).map((r) => (r ?? []).filter((c) => typeof c?.v === 'number').length);
    expect(head - 2).toBe(10);
    // У Армении нет июня, у Узбекистана августа и дальше
    expect(own.sort((a, b) => a - b)).toEqual([7, 9]);
    expect(b.fixed).toBe(0);
    expect(data.rows.slice(4).map((r) => r?.[0]?.v)).toEqual(expect.arrayContaining(['Узбекистан', 'Армения']));
  });
});

describe('Word, LaTeX, BibTeX и ссылки', () => {
  test('TC-422: порядок строк назван честно', async () => {
    const md = await file('md', 'TC-422');
    expect(md).toContain('порядок тот, в котором таблица открывается на сайте');
    expect(md).not.toContain('порядок тот же, что на сайте');
  });
  test('TC-462: знак ^ в названии не ломает BibTeX', async () => {
    const bib = await file('bib', 'TC-462');
    expect(bib).toContain('A\\textasciicircum{}2');
    expect(bib.split('\n').find((l) => l.includes('title ='))).not.toContain('^');
  });
  test('TC-466: знака рубля в LaTeX нет', async () => {
    const tex = await file('tex', 'TC-466');
    expect(tex).not.toMatch(/[₽¥⁰-⁹⁻]/);
    expect(tex).toContain('руб.');
  });
  test('TC-467: длинная таблица переносится на следующую страницу целиком', async () => {
    const tex = await file('tex', 'TC-467');
    expect(tex).toContain('\\usepackage{longtable}');
    expect(tex).toMatch(/\\begin\{longtable\}[\s\S]*\\endfirsthead[\s\S]*\\endlastfoot[\s\S]*\\end\{longtable\}/);
    expect(tex).not.toContain('\\begin{table}');
    // Последний месяц стоит внутри таблицы
    const inside = tex.slice(tex.indexOf('\\endlastfoot'), tex.indexOf('\\end{longtable}'));
    expect(inside.match(/ \\\\/g)!.length).toBe(60);
    expect(await file('tex', 'TC-389')).toContain('\\begin{table}');
    // Длинные заголовки переносятся по словам, иначе таблица уходит за край страницы
    expect(tex).toContain('\\usepackage{array}');
    expect(tex.match(/arraybackslash\}p\{/g)).toHaveLength(4);
  });
  test('TC-471: ссылка на 21 блок открывается, а 41 блок сделать нельзя', () => {
    expect(all['TC-471'].every((r) => checkRecipe(r))).toBe(true);
    const r = all['TC-471'].find((x) => (x as Formula).sheet.blocks.length === 21) as Formula;
    expect(r).toBeDefined();
    const many = { ...r, sheet: { ...r.sheet, blocks: Array.from({ length: 41 }, (_, k) => ({ ...r.sheet.blocks[0], id: `X${k}` })) } };
    expect(checkRecipe(many)).toBeNull();
  });
  test('TC-472: два блока с одним именем это ошибка, а не другой ответ', () => {
    const s = (get('TC-472') as Formula).sheet;
    expect(() => planSheet({ ...s, blocks: [...s.blocks, { ...s.blocks[1], id: s.blocks[1].id }] })).toThrow(/Два блока с одним именем/);
    expect(() => planSheet(s)).not.toThrow();
  });
  test('TC-500: лишний блок не добавляет страну к отметкам графика', () => {
    expect(reporters(all['TC-500'][0])).toEqual(['KAZ']);
    expect(reporters(all['TC-500'][1])).toEqual(['KAZ']);
    expect(reporters(all['TC-500'][2])).toEqual(expect.arrayContaining(['KAZ', 'RUS']));
  });
});

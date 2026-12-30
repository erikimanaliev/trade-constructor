import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { diskStore } from '../scripts/node-store';
import { INDICATOR } from '@/engine/catalog';
import { toPlain } from '@/engine/formula';
import { runModel } from '@/engine/model';
import * as recipes from '@/engine/recipe';
import type { ModelSpec, Recipe } from '@/engine/recipe';
import { explainPoint, runRecipe } from '@/engine/run';
import { makeFile, type FileKind } from '@/export/index';
import { vif } from '@/engine/stats/panel';
import { loadPassports, seriesCodes, sourceLines } from '@/export/sources';
import { PRESET } from '@/presets';

/**
 * Старые причины, к которым просил вернуться третий аудит: у них есть номера меньше 379, но они проявились ещё раз.
 * Эталоны посчитаны отдельно по файлам BACI, ООН, Всемирного банка и Банка России. Ворота загрузчиков (TC-162, TC-357, TC-362)
 * проверяют pipeline/tests, живые формулы Excel (TC-264, TC-334) пересчитывает LibreOffice в scripts/xlsx-recalc.ts.
 */
const store = diskStore();
const NB = /[\u00a0\u202f]/g;
const trade = (id: string, p = {}) => ({ id, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 2, ...p });
const macro = (id: string, code: string) => ({ id, kind: 'macro', who: 'this', code });
const series = (id: string, code: string) => ({ id, kind: 'series', code });
const reported = (id: string, p = {}) => ({ id, kind: 'reported', who: 'this', flow: 'x', partner: 'world', products: [], by: 'total', freq: 'year', ...p });
const formula = (iso: string, years: number[], blocks: object[], expr: string) => ({ v: 1, mode: 'formula', view: {}, sheet: { countries: [iso], years, blocks, expr } }) as unknown as Recipe;
const indicator = (id: string, p: object) => ({ v: 1, mode: 'indicator', view: {}, id, p: { ...INDICATOR.get(id)!.defaults, ...p } }) as unknown as Recipe;
const out = async (r: Recipe) => {
  const { outcome: o } = await runRecipe(store, r);
  return { o, y: [...(o.table?.y ?? [])], unit: o.table?.unit, say: o.say.join(' ').replace(NB, ' '), notes: o.notes.map((n) => `${n.level}: ${n.title}. ${n.text}`.replace(NB, ' ')) };
};
const near = (got: number, want: number, tol = 1e-9) => expect(Math.abs(got - want), `${got} вместо ${want}`).toBeLessThan(tol * Math.max(1, Math.abs(want)));
const file = async (kind: FileKind, recipe: Recipe) => {
  const d = await runRecipe(store, recipe);
  const meta = { link: 'https://example.org/#/k/abc', site: 'https://example.org/', date: '2026-12-30', passports: { sources: {} } };
  return String((await makeFile(kind, { store, recipe, outcome: d.outcome, sheet: d.sheet, run: d.run, meta } as never)).data);
};

describe('единицы в формулах', () => {
  const kaz = (expr: string) => out(formula('KAZ', [2022, 2024], [macro('A', 'NY.GDP.MKTP.CD')], expr));
  test('TC-244: 5 % рядом с темпом роста это пять пунктов при любой записи', async () => {
    const want = (await kaz('РОСТ(A)+5%')).y[2];
    near((await kaz('СУММА(РОСТ(A);5%)')).y[2], want);
    near((await kaz('СРЕДНЕЕ(РОСТ(A);5%)')).y[2], want / 2);
    expect((await kaz('МИН(РОСТ(A);5%)')).y[2]).toBe(5);
    expect((await kaz('ЕСЛИПУСТО(РОСТ(A);5%)')).y[0]).toBe(5);
    expect((await kaz('ЕСЛИ(A>0;5%;РОСТ(A))')).y[2]).toBe(5);
    near((await kaz('ДОЛЯ(РОСТ(A);5%)')).y[2], (want - 5) / 5);
  });
  test('TC-029: доля и отношение вычитаются и сравниваются в одних единицах', async () => {
    expect((await kaz('(A/ЛАГ(A;1)-1)-РОСТ(A)')).y[2]).toBeCloseTo(0, 9);
    expect((await kaz('ЕСЛИ(A/ЛАГ(A;1)-1>РОСТ(A)+1;1;0)')).y[2]).toBe(0);
    expect((await kaz('ЕСЛИ(A/ЛАГ(A;1)-1>РОСТ(A)-1;1;0)')).y[2]).toBe(1);
  });
  test('TC-016: разность долей в процентных пунктах, как и при вычитании', async () => {
    const go = (expr: string) => out(formula('KAZ', [2022, 2024], [trade('A', { partners: ['CHN'] }), trade('B')], expr));
    const [a, b] = [await go('РАЗНОСТЬ(ДОЛЯ(A;B))'), await go('ДОЛЯ(A;B)-ЛАГ(ДОЛЯ(A;B);1)')];
    expect(a.unit).toEqual(b.unit);
    expect(a.say).toContain('1,5 п. п.');
  });
  test('TC-377: доли от разных строк в сумме не читаются', async () => {
    const { say } = await out(formula('KAZ', [2024, 2024], [trade('A', { products: ['01'] }), trade('B', { by: 'product', products: ['71', '84', '85', '87'] })], 'ДОЛЯ(A;B)'));
    expect(say).not.toMatch(/вместе/);
  });
  test('TC-132: сдвиг у годового ответа на год, хотя внутри есть месячный ряд', async () => {
    const d = await runRecipe(store, formula('KAZ', [2022, 2024], [series('A', 'brent'), macro('B', 'NY.GDP.MKTP.CD')], 'РОСТ(B/СРЕДНЕЕ_ЗА(A;"2022-01";"2022-12"))'));
    const plain = JSON.stringify(d.outcome.method.formulas.map((f) => toPlain(f.f))) + JSON.stringify(explainPoint(d, d.outcome.table!.rows[0].id, '2024'));
    expect(plain).toMatch(/t−1[^0-9]/);
    expect(plain).not.toMatch(/t−12/);
    near(d.outcome.table!.y[2], 11.319962068453226);
  });
});

describe('нули и пропуски', () => {
  test('TC-049: товар, которого страна не вывозила, это строка с нулём', async () => {
    const { y } = await out(formula('ARM', [2024, 2024], [trade('A', { by: 'product', level: 4, products: ['2709', '7108'] })], 'СУММА(ЕСЛИ(A=0;1;0))'));
    expect(y).toEqual([1]);
  });
  test('TC-252: индекс Лафея у товара без торговли равен нулю', async () => {
    expect((await out(indicator('lafay', { countries: ['ARM'], years: [2024, 2024], products: ['7401'], level: 4 }))).y).toEqual([0]);
    // А у обычного товара формула та же, что в статье: 100·(NTB_k − NTB)·вес
    const o = (await out(indicator('lafay', { countries: ['ARM'], years: [2024, 2024], products: [], level: 2 }))).y;
    expect(Math.abs(o.reduce((s, v) => s + v, 0))).toBeLessThan(1e-6);
  });
  test('TC-152: страна отчиталась, а такой поставки в отчёте нет: ноль, а не пропуск', async () => {
    for (const freq of ['year', 'month']) {
      const { y } = await out(formula('AZE', [2024, 2024], [reported('A', { partner: 'RUS', products: ['80'], by: 'product', freq })], 'СУММА(A)'));
      expect(y.every((v) => v === 0), freq).toBe(true);
    }
  });
  test('TC-150: ряд начинается позже выбранных лет, ЕСЛИПУСТО берёт запасной', async () => {
    const { y } = await out(formula('RUS', [1995, 1996], [series('A', 'cbr.m'), macro('B', 'TM.VAL.MRCH.CD.WT')], 'ЕСЛИПУСТО(ПОГОДАМ(A;"сумма");B)'));
    expect(y).toEqual([62_603_000, 68_092_000]);
    await expect(runRecipe(store, formula('RUS', [1995, 1996], [series('A', 'cbr.m')], 'ПОГОДАМ(A;"сумма")'))).rejects.toThrow();
  });
  test('TC-134, TC-231: порог в тысячу долларов включает саму тысячу, ноль рынков показан нулём', async () => {
    const go = async (products: string[], n: number) => (await out(indicator('penetration', { countries: ['KAZ'], years: [2024, 2024], products, n }))).o.columns!;
    const none = await go(['1008'], 1000);
    expect([...none.y].slice(0, 3)).toEqual([0, 0, 87]);
    const edge = await go(['8459'], 14);
    expect([...edge.y].slice(1, 3)).toEqual([7, 185]);
  });
});

describe('территории, которых раньше не считали отдельно', () => {
  const go = (partner: string, year: number) => out(indicator('orientation', { countries: ['CHN'], partner, years: [year, year], long: true }));
  test('TC-008: Бельгия, ЮАР и Кюрасао названы и тогда, когда они партнёры', async () => {
    for (const [iso, year, what] of [['BEL', 1998, 'Бельгия вместе с Люксембургом'], ['ZAF', 1998, 'Южноафриканский таможенный союз'], ['CUW', 2005, 'Нидерландские Антильские острова']] as const) {
      const { notes } = await go(iso, year);
      expect(notes.some((n) => n.includes('считалась вместе с соседями') && n.includes(what)), iso).toBe(true);
      expect(notes.join()).not.toMatch(/ВВП, население/);
    }
    expect((await go('BEL', 2005)).notes.join()).not.toMatch(/с соседями/);
  });
  test('TC-008: у Люксембурга и Ботсваны причина не в молчании сторон', async () => {
    for (const iso of ['LUX', 'BWA']) {
      const text = (await go(iso, 1998)).notes.join('\n');
      expect(text, iso).toMatch(/считались вместе с другими/);
      expect(text, iso).not.toMatch(/не отчиталась|не передали/);
    }
  });
  test('TC-212: рост экспорта не раскладывают через год, когда Люксембург отделился', async () => {
    await expect(runRecipe(store, indicator('cms', { countries: ['BEL'], years: [1998, 1999], long: true }))).rejects.toThrow(/1998 год/);
    expect((await out(indicator('cms', { countries: ['BEL'], years: [1999, 2005], long: true }))).o.table ?? 1).toBeTruthy();
    expect((await out(indicator('trade', { countries: ['BEL'], years: [1997, 2002], long: true }))).notes.join()).toMatch(/warn: .*рост или спад на этом стыке/);
  });
  test('TC-044: позиция 8517 в кодах 1992 года без мобильных телефонов, и это сказано', async () => {
    const note = async (g: string) => (await out(indicator('trade', { countries: ['CHN'], years: [2024, 2024], products: [g], long: true }))).notes.find((n) => n.includes('в кодах 1992 года другая'));
    // Мировая торговля под этим кодом за 2012–2024 годы посчитана отдельно по файлам обоих рядов
    expect(await note('8517')).toMatch(/8517 2,13 трлн \$ и 7,58 трлн \$.*8525, а не 8517/);
    expect(await note('2709')).toBeUndefined();
  });
});

describe('подписи и файлы', () => {
  test('TC-011: у каждого варианта своя формула', async () => {
    const plain = async (id: string, variant: string) => JSON.stringify((await runRecipe(store, indicator(id, { variant }))).outcome.method.formulas.slice(0, 1).map((f) => toPlain(f.f)));
    for (const [id, list] of [['lafay', ['lafay', 'michaely']], ['tot', ['price', 'income', 'gross']], ['price-gap', ['sum', 'median']], ['intensity', ['own', 'wits']]] as const) {
      const all = await Promise.all(list.map((v) => plain(id, v)));
      expect(new Set(all).size, id).toBe(list.length);
    }
  }, 60_000);
  test('TC-101: новое название попадает в файл без пересчёта, числа остаются от готового расчёта', async () => {
    const done = { ...formula('KAZ', [2022, 2024], [trade('A')], 'A'), title: 'Старое' } as Recipe;
    const now = { ...done, title: 'Новое', view: { chart: 'line' } } as Recipe;
    const shown = recipes.asShown(done, now);
    expect(shown).toMatchObject({ title: 'Новое', view: { chart: 'line' } });
    expect(await file('md', shown)).toContain('Новое');
    // Пока считается другая формула, на экране прежний ответ, и название у него прежнее
    const other = { ...formula('KAZ', [2022, 2024], [trade('A')], 'A*2'), title: 'Другое' } as Recipe;
    expect(recipes.asShown(done, other)).toMatchObject({ title: 'Старое', sheet: { expr: 'A' } });
  });
  test('TC-259: у годовых отчётов ООН в источнике стоят их годы, а не начало месячного ряда', async () => {
    const passports = await loadPassports(store);
    const line = (r: Recipe) => sourceLines(['comtrade'], passports, seriesCodes(r))[0].period;
    const at = (freq: string) => formula('KAZ', [2012, 2020], [reported('A', { freq })], 'A');
    const { axis } = await store.json<{ axis: string[] }>('comtrade/annual.json');
    expect(line(at('year'))).toBe(`${axis[0]}–${axis[axis.length - 1]}`);
    expect(line(at('month'))).toMatch(/^янв 2021–/);
    expect(line(indicator('corridor', {}))).toMatch(/^по годам 2012–2025, по месяцам янв 2021–/);
  });
  test('TC-307: период CAGR в CSV это годы из формулы', async () => {
    const csv = await file('csv', formula('KAZ', [2018, 2024], [series('A', 'brent')], 'CAGR(A;2020;2021)'));
    expect(csv).toContain('8.3076326149');
    expect(csv).not.toMatch(/2018|2024/);
    expect(csv).toMatch(/2020.*2021/);
  });
  test('TC-264: год без двенадцати месяцев в живой формуле остаётся пропуском', async () => {
    const { sheetBook } = await import('@/export/workbook');
    const recipe = formula('RUS', [2024, 2026], [series('A', 'cbr.x')], 'ПОГОДАМ(A;"сумма")');
    const d = await runRecipe(store, recipe);
    const book = sheetBook(d.outcome, d.run!, recipe as never, { link: '', site: '', date: '2026-12-30', passports: { sources: {} } } as never);
    const row = book.sheets.find((s) => s.name === 'Результат')!.rows.find((r) => r?.[0]?.v === 'Всего')!;
    expect(row[2]!.f).toMatch(/COUNT\(.*\)=12/);
    // Прежняя формула складывала десять известных месяцев 2026 года и при пересчёте выдавала их за год
    expect(row[4]!.v).toBe('н/д');
    expect(row[4]!.f).not.toContain('SUM(');
  });
  test('TC-009, TC-054: у пошлин названы Гонконг и Макао, где ноль за 2019 год оставлен', async () => {
    const { VARS } = await import('@/engine/model/vars');
    expect(JSON.stringify(VARS)).not.toMatch(/в том числе весь 2019/);
  });
});

describe.runIf(existsSync('.baci/meta.json'))('модели', () => {
  const panel = (sample: object, col: object) => ({ data: 'panel', sample: { minPop: 0, ...sample }, cols: [{ method: 're', fe: [], se: 'hc1', cluster: [], ...col }] }) as unknown as ModelSpec;
  test('TC-194: VIF случайных эффектов на неполной панели считается без общей константы', async () => {
    const o = await runModel(store, panel({ years: [1990, 2024], countries: ['SOM', 'ERI', 'SDN', 'SSD', 'AFG', 'IRQ', 'SYR', 'YEM', 'ARM', 'GEO', 'KGZ', 'MDA'] }, { y: { v: 'NE.TRD.GNFS.ZS' }, x: [{ v: 'SP.POP.TOTL', ln: true }, { v: 'SL.TLF.TOTL.IN', ln: true }] }));
    expect(o.model!.cols[0].stats.find((s) => /Наблюден/.test(s.label))!.value).toBe('312');
    // Верный VIF 8,85, ниже порога 10. Прежний 88,4 давал ложное предупреждение
    expect(o.notes.map((n) => `${n.title} ${n.text}`).join()).not.toMatch(/VIF/);
  });
  test('TC-194: константа, своя у каждой страны, убрана регрессией, а не вычитанием среднего', () => {
    const q = Float64Array.from({ length: 40 }, (_, i) => 0.3 + 0.1 * Math.floor(i / 10));
    const a = q.map((v, i) => v * (5 + Math.sin(i)));
    const b = q.map((v, i) => v * (3 + Math.sin(i) + 0.4 * Math.cos(3 * i)));
    // Вспомогательная регрессия a на q и b, посчитанная через определители
    const dot = (x: Float64Array, y: Float64Array) => x.reduce((s, v, i) => s + v * y[i], 0);
    const [qq, qb, bb, qa, ba, aa] = [dot(q, q), dot(q, b), dot(b, b), dot(q, a), dot(b, a), dot(a, a)];
    const det = qq * bb - qb * qb;
    const [cq, cb] = [(qa * bb - ba * qb) / det, (ba * qq - qa * qb) / det];
    const want = (aa - (qa * qa) / qq) / (aa - cq * qa - cb * ba);
    near(vif([{ name: 'a', v: a }, { name: 'b', v: b }], [], q)[0].v, want, 1e-8);
  });
  test('TC-245, TC-251: код двойника не падает, когда доноры одинаковые, и не выдумывает p', async () => {
    const base = (PRESET.get('armenia-twin')!.recipe as { model: ModelSpec }).model;
    const spec = { ...base, sample: { years: [2012, 2024], countries: ['FRA', 'DEU', 'NLD', 'AUT', 'BEL', 'ESP', 'ITA'] }, cols: [{ ...base.cols[0], y: { v: 'PA.NUS.FCRF' } }], event: { ...base.event!, year: 2020, countries: ['FRA'] } } as ModelSpec;
    const { py, r } = (await runModel(store, spec)).model!.code!;
    expect(py).toContain('(np.abs(P).max() or 1.0)');
    expect(py).toContain('np.nan if np.isnan(ratio) else');
    expect(r).toContain('if (top > 0) P <- P / top');
  });
});

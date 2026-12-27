import { existsSync, readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import type { Dimension, Val } from '@/engine/data/grid';
import { evaluate, parse, type Env } from '@/engine/lang';
import { modelCsv, runModel } from '@/engine/model';
import { kindOf } from '@/ui/view';
import type { Outcome } from '@/engine/outcome';
import type { ModelSpec, Recipe, Sheet, TradeBlock } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { decodeRecipe } from '@/engine/share';
import { runSheet } from '@/engine/sheet';
import { makeFile, type ExportInput } from '@/export/index';
import { inputPeriod } from '@/export/paper';
import type { Unit } from '@/engine/unit';
import { diskStore } from '../scripts/node-store';
import { miniStore } from './helpers/mini';
import { META } from './helpers/model';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Случаи из второго аудита (R02–R12, TC-260…TC-378). Проверки автосверки лежат в verify/tests, загрузчиков в pipeline/tests. */
const real = existsSync('.baci');
const CASES = JSON.parse(readFileSync('tests/fixtures/audit2.json', 'utf8')) as { id: string; baci: boolean; key: string; want: Record<string, unknown> }[];
const at = (o: any, path: string) => path.split(/[/[\]]+/).filter(Boolean).reduce((x, k) => x?.[k], o);

describe('расчёты по ссылкам из аудита', () => {
  test.each(CASES)('$id: $key', async ({ baci, key, want }) => {
    if (baci && !real) return;
    const run = runRecipe(diskStore(), decodeRecipe(key) as Recipe);
    if ('/ERR' in want) return expect(run).rejects.toThrow(String(want['/ERR']));
    const { outcome } = await run;
    for (const [path, v] of Object.entries(want)) {
      const got = at(outcome, path);
      if (typeof v === 'number') expect(Math.abs(got - v), `${path}: ${got} вместо ${v}`).toBeLessThanOrEqual(2e-5 * Math.abs(v) + 1e-12);
      else expect(got, path).toEqual(v);
    }
  });
});

const usd: Unit = { k: 'money', cur: 'usd' };
const val = (dim: Dimension, rows: Record<string, number[]>, extra: Partial<Val> = {}): Val => {
  const ids = Object.keys(rows);
  const y = Float64Array.from(ids.flatMap((id) => rows[id]));
  const w = rows[ids[0]].length;
  return { axis: { kind: 'year', labels: Array.from({ length: w }, (_, k) => String(2019 + k)) }, dim, items: ids.map((id) => ({ id, label: id })), y, unit: usd, rest: dim === 'total' ? y : new Float64Array(w), ...extra };
};
const line = (s: string, env: Env) => Array.from(evaluate(parse(s), env).y);

describe('язык формул', () => {
  test('TC-268: доля доллара в людях отказ, а не проценты', () => {
    const env: Env = { A: val('total', { total: [10, 20] }), B: val('total', { total: [2, 4] }, { unit: { k: 'people' } as Unit }) };
    expect(() => evaluate(parse('ДОЛЯ(A; B)'), env)).toThrow(/разные единицы/);
    expect(line('A / B', env)).toEqual([5, 5]);
  });
  test('TC-316: у постоянного ряда корреляции и разброса нет', () => {
    const env: Env = { A: val('total', { total: [0.376, 0.376, 0.376] }), B: val('total', { total: [1, 2, 3] }) };
    expect(line('КОРРЕЛ(A; A)', env)[0]).toBeNaN();
    expect(line('КОРРЕЛ(A; B)', env)[0]).toBeNaN();
    expect(line('КОРРЕЛ(B; B)', env)[0]).toBeCloseTo(1, 12);
  });
  test('TC-265: место есть только у тех, кто торговал', () => {
    expect(line('РАНГ(A)', { A: val('partner', { CHN: [10], DEU: [30], KAZ: [0] }) })).toEqual([2, 1, NaN]);
  });
});

const block = (id: string, p: Partial<TradeBlock> = {}): TradeBlock => ({ id, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...p });
const input = async (sheet: Sheet, view = {}): Promise<ExportInput> => {
  const store = miniStore();
  const recipe: Recipe = { v: 1, view, mode: 'formula', sheet };
  const { outcome, ...rest } = await runRecipe(store, recipe);
  return { store, recipe, outcome, sheet, run: (rest as any).run ?? (await runSheet(store, sheet)), meta: META };
};
const book = async (i: ExportInput) => Object.entries(unzipSync((await makeFile('xlsx', i)).data as Uint8Array)).map(([k, v]) => [k, strFromU8(v)] as const);

describe('выгрузки', () => {
  test('TC-266: логарифмическая шкала остаётся и в Excel', async () => {
    const files = await book(await input({ countries: ['KGZ'], years: [2012, 2014], blocks: [block('A')], expr: 'A' }, { log: true, chart: 'line' }));
    expect(files.filter(([k]) => /charts\/chart/.test(k)).map(([, x]) => x).join()).toContain('logBase');
  });
  test('TC-307: период в файле тот, что задан в формуле', async () => {
    const run = await runSheet(miniStore(), { countries: ['KGZ'], years: [2012, 2014], blocks: [block('A')], expr: 'СУММА_ЗА(A; 2013; 2014)' });
    expect(inputPeriod(run)).toMatch(/2013.*2014/);
    expect(inputPeriod(run)).not.toMatch(/2012/);
  });
  test('TC-289, TC-347: пустую таблицу показываем таблицей', () => {
    const empty = { table: { axis: { kind: 'year', labels: [] }, dim: 'total', rows: [], y: new Float64Array(0), unit: { k: 'num' } } } as unknown as Outcome;
    expect(kindOf(empty, {}, 'line')).toBe('table');
  });
});

const series = (o: Partial<ModelSpec['cols'][number]>, years: [number, number] = [2014, 2024]): ModelSpec => ({ data: 'series', sample: { years }, cols: [{ y: { v: 'cbr.m', ln: true, d: true }, x: [{ v: 'fx.USD', ln: true, d: true }], method: 'ols', fe: [], se: 'hac', ...o }] }) as ModelSpec;
const model = async (spec: ModelSpec) => (await runModel(diskStore(), spec)) as Outcome;

describe('модели по месяцам', () => {
  test('TC-303, TC-283: код PPML считает дисперсию так же, как сайт', async () => {
    const spec = (se: string) => series({ y: { v: 'cbr.m' }, x: [{ v: 'fx.USD', ln: true }], method: 'ppml', se } as any);
    const classic = (await model(spec('classic'))).model!.code;
    expect(classic.r).toContain('cov.unscaled');
    expect(classic.py).toContain('m.nobs - 1');
    const hc3 = (await model(spec('hc3'))).model!.code;
    expect(hc3.py).toContain('(1 - h)');
    expect(hc3.stata).toContain('Ошибок HC3 для PPML в Stata нет');
  });
  test('TC-354: три доли валют с суммой 100 % вместе не берутся', async () => {
    const y = { v: 'cbr.m', ln: true };
    const x = (...ids: string[]) => ids.map((v) => ({ v }));
    await expect(model(series({ y, x: x('set.m.rub', 'set.m.unf', 'set.m.oth') }, [2020, 2024]))).rejects.toThrow(/100/);
    expect((await model(series({ y, x: x('set.m.rub', 'set.m.unf') }, [2020, 2024]))).model!.cols[0].coefs.length).toBe(3);
  });
  test('TC-331: в CSV те же месяцы, что в расчёте', async () => {
    const spec = { ...series({ y: { v: 'cbr.b', ln: true }, x: [] }, [1997, 2005]), task: 'unitroot' } as ModelSpec;
    const rows = (await modelCsv(diskStore(), spec)).join('').trim().split('\n').length - 1;
    expect((await model(spec)).model!.data!.rows.length).toBe(rows);
    expect(rows).toBe(94); // дальше в ряду есть месяц с отрицательным балансом, и отрезок после него в проверку не входит
  });
});

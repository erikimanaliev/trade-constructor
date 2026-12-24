import { describe, expect, test } from 'vitest';
import type { ModelColumn, ModelSpec } from '@/engine/recipe';
import { checkSpec, runModel } from '@/engine/model';
import { usualCluster } from '@/engine/model/estimate';
import type { Store } from '@/engine/data/store';

const col = (o: Partial<ModelColumn>): ModelColumn => ({ y: { v: 'v', ln: true }, x: [{ v: 'dist', ln: true }], method: 'ols', fe: [], se: 'hc1', ...o });
const spec = (o: Partial<ModelColumn>): ModelSpec => ({ data: 'pairs', sample: { years: [2020, 2021] }, cols: [col(o)] });

describe('настройки модели, с которыми считать нельзя', () => {
  test('нет объясняющих переменных', () => expect(() => checkSpec(spec({ x: [] }))).toThrow(/нет объясняющих/));
  test('одна и та же переменная слева и справа', () => expect(() => checkSpec(spec({ x: [{ v: 'v', ln: true }] }))).toThrow(/и слева, и справа/));
  test('PPML с логарифмом', () => expect(() => checkSpec(spec({ method: 'ppml' }))).toThrow(/саму величину/));
  test('обычные настройки проходят', () => expect(() => checkSpec(spec({}))).not.toThrow());
});

describe('«не доказано» не подменено на «нет»', () => {
  /** Два независимых ряда без перелома и без связи */
  const rand = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5;
  const store = (): Store => {
    const [a, b] = [rand(5), rand(17)];
    const m = Array.from({ length: 120 }, () => 20_000 * Math.exp(0.1 * a()));
    const file: Record<string, unknown> = { 'cbr/trade.json': { from: '2013-01', x: m, m }, 'cbr/fx.json': { from: '2013-01', cur: { USD: { m: m.map(() => 60 * Math.exp(0.1 * b())) } } } };
    return { json: async <T,>(p: string) => file[p] as T, parquet: async () => ({}), has: async (p) => p in file };
  };
  const run = async (task: ModelSpec['task'], x = true) => {
    const o = await runModel(store(), { data: 'series', task, sample: { years: [2013, 2022] }, cols: [{ y: { v: 'cbr.m', ln: true }, x: x ? [{ v: 'fx.USD', ln: true }] : [], method: 'ols', fe: [], se: 'hac' }] });
    return [...o.say, ...o.model!.tests.map((t) => t.say)].join(' ');
  };
  test('перелом', async () => {
    const s = await run('break', false);
    expect(s).toMatch(/Перелом не доказан/);
    expect(s).not.toMatch(/не видно|можно считать/);
  });
  test('перелом, который видит тест, но не видят критерии, назван спорным', async () => {
    // Ряд с памятью и без перелома: устойчивые ошибки занижены, и тест ошибается
    const r = rand(37);
    let e = 0;
    const m = Array.from({ length: 120 }, () => 20_000 * Math.exp((e = 0.4 * e + 0.1 * r())));
    const file: Record<string, unknown> = { 'cbr/trade.json': { from: '2013-01', x: m, m } };
    const s: Store = { json: async <T,>(p: string) => file[p] as T, parquet: async () => ({}), has: async (p) => p in file };
    const o = await runModel(s, { data: 'series', task: 'break', sample: { years: [2013, 2022] }, cols: [{ y: { v: 'cbr.m', ln: true }, x: [], method: 'ols', fe: [], se: 'hac' }] });
    expect(o.model!.tests[0].p!).toBeLessThan(0.05);
    expect(o.say[0]).toMatch(/^Перелом под вопросом: тест указывает на/);
    expect([...o.say, ...o.model!.tests.map((t) => t.say)].join(' ')).not.toMatch(/Перелом есть|один перелом есть/);
  });
  test('связь Грейнджера и остатки системы', async () => {
    const s = await run('granger');
    expect(s).toMatch(/Не доказано, что/);
    expect(s).not.toMatch(/Не помогают|не осталось/);
  });
});

describe('ошибки по группам без явного выбора', () => {
  test('экран и расчёт берут одни и те же группы', () => {
    expect(usualCluster('pairs', [2022, 2022])).toEqual(['i', 'j']);
    expect(usualCluster('pairs', [2015, 2022])).toEqual(['ij']);
    expect(usualCluster('panel', [2015, 2015])).toEqual(['c']);
  });
});

import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { modelCsv, runModel } from '@/engine/model';
import { rolling } from '@/engine/model/forecast';
import type { ModelSpec } from '@/engine/recipe';
import { decodeRecipe, encodeRecipe } from '@/engine/share';
import { ahead, dieboldMariano, fitSarima } from '@/engine/stats/sarima';
import { PRESET } from '@/presets';
import { diskStore } from '../scripts/node-store';
import file from './fixtures/sarima.json';

const near = (got: number, want: number, tol: number) => expect(Math.abs(got - want), `${got} вместо ${want}`).toBeLessThan(tol);

describe('прогноз против statsmodels и пакета forecast', () => {
  test.each(file.cases.map((c) => [`${c.s ? 'с сезонностью' : 'без сезонности'}, ${c.y.length} месяцев`, c] as const))('%s', (_, c) => {
    const m = fitSarima(Float64Array.from(c.y), c.s);
    const got = [m.theta, ...(c.s ? [m.seasonal] : [])];
    got.forEach((v, k) => {
      near(v, c.params[k], 2e-4);
      near(v, c.r.params[k], 2e-2);
    });
    near(m.sigma2 / c.params[got.length], 1, 2e-4);
    near(m.loglik, c.loglik, 1e-4);
    const f = ahead(m, 12);
    c.mean.forEach((v, h) => near(f.mean[h], v, 1e-4));
    c.se.forEach((v, h) => near(f.se[h] / v, 1, 1e-3));
    c.r.mean.forEach((v, h) => near(f.mean[h], v, 5e-3));
  });
  test.each(file.dm)('Диболд и Мариано, срок $h', ({ h, stat, p }) => {
    const r = dieboldMariano(file.a, file.b, h);
    near(r.stat, stat, 1e-9);
    near(r.p, p, 1e-9);
  });
  test('проверка на прошлом не заглядывает вперёд: будущее не меняет прошлых прогнозов', () => {
    const y = Float64Array.from(file.cases[0].y);
    const changed = y.slice();
    changed[y.length - 1] += 5;
    const [a, b] = [rolling(y, 24, 12), rolling(changed, 24, 12)];
    a.forEach((r, k) => expect(b[k].mean).toEqual(r.mean));
    expect(a.every((r) => r.model.length === 24)).toBe(true);
  });
  test('ряд, который не меняется, и слишком короткий ряд дают понятный отказ', () => {
    expect(() => fitSarima(new Float64Array(80).fill(2), 12)).toThrow('не меняется');
    expect(() => fitSarima(Float64Array.from({ length: 20 }, (_, i) => i % 3), 12)).toThrow('месяцев подряд');
  });
});

describe.runIf(existsSync('.baci/meta.json'))('на данных сайта', () => {
  const { recipe } = PRESET.get('import-forecast')!;
  const spec = (recipe as { model: ModelSpec }).model;
  const run = (v: ModelSpec['cols'][0]['y'], patch: Partial<ModelSpec> = {}) => runModel(diskStore(), { ...spec, ...patch, cols: [{ ...spec.cols[0], y: v }] });

  test('ссылка хранит настройки', () => {
    const r = { ...recipe, model: { ...spec, forecast: { hold: 24, plain: true } } } as typeof recipe;
    expect(decodeRecipe(encodeRecipe(r))).toEqual(r);
  });
  test('импорт до конца 2024 года: таблица точности, графики и CSV согласованы', async () => {
    const at = { sample: { years: [2012, 2024] as [number, number] } };
    const o = await run({ v: 'cbr.m', ln: true }, at);
    const [accuracy, future] = o.model!.tables!;
    expect(accuracy.t.rows).toHaveLength(4);
    expect(future.t.rows[0].id).toBe('2025-01');
    const [main, month, year] = o.model!.paths!;
    expect(main.x.at(-1)).toBe('2025-12');
    expect(main.also![0].y.at(-1)).toBeCloseTo(future.t.y[11 * 5], 9);
    expect(main.lo.at(-1)!).toBeLessThan(main.also![0].y.at(-1)!);
    const rmse = (p: typeof month) => 100 * Math.sqrt(p.y.reduce((s, v, k) => s + Math.log(v / p.also![0].y[k]) ** 2, 0) / p.y.length);
    expect(rmse(month)).toBeCloseTo(accuracy.t.y[0], 9);
    expect(rmse(year)).toBeCloseTo(accuracy.t.y[3 * 6], 9);
    const csv = (await modelCsv(diskStore(), { ...spec, ...at })).join('').trim().split('\n');
    expect(csv[0]).toBe('month,ln_imports');
    expect(csv).toHaveLength(1 + 13 * 12);
  });
  test('курс доллара: преимущество не доказано, так и сказано', async () => {
    const o = await run({ v: 'fx.USD', ln: true }, { sample: { years: [2012, 2024] }, forecast: { plain: true } });
    expect(o.say[0]).toContain('Не доказано');
    expect(o.notes[0].level).toBe('warn');
  });
  test('изменения ряда и короткий ряд не прогнозируются', async () => {
    await expect(run({ v: 'cbr.m', ln: true, d: true })).rejects.toThrow('для самого ряда');
    await expect(run({ v: 'cbr.m', ln: true }, { sample: { years: [2020, 2024] }, forecast: { hold: 48 } })).rejects.toThrow('мало');
  });
});

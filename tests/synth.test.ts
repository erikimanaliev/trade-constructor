import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { modelCsv, runModel } from '@/engine/model';
import type { ModelSpec } from '@/engine/recipe';
import { decodeRecipe, encodeRecipe } from '@/engine/share';
import { placebos, rank, simplexWeights, synth } from '@/engine/stats/synth';
import { PRESET } from '@/presets';
import { diskStore } from '../scripts/node-store';
import file from './fixtures/synth.json';

const [y, ...X] = file.y.map((v) => Float64Array.from(v));

describe('синтетический контроль против scipy и пакета Synth', () => {
  test.each(file.cases.map((c) => [c.shift ? 'со сдвигом уровня' : 'обычный', c] as const))('%s: веса, разрыв и плацебо', (_, c) => {
    const f = synth(y, X, file.pre, c.shift);
    c.w.forEach((w, j) => expect(f.w[j]).toBeCloseTo(w, 5));
    c.gap.forEach((g, t) => expect(f.gap[t]).toBeCloseTo(g, 6));
    expect(f.ratio).toBeCloseTo(c.ratio, 4);
    const fake = placebos(X, file.pre, c.shift);
    c.fake.forEach((r, j) => expect(fake[j].fit.ratio / r).toBeCloseTo(1, 4));
    expect(rank(f, fake).p).toBeCloseTo(c.p, 12);
  });
  test('пакет Synth: те же веса, подгонка не лучше нашей', () => {
    const f = synth(y, X, file.pre);
    file.synth.w.forEach((w, j) => expect(Math.abs(f.w[j] - w)).toBeLessThan(2e-3));
    expect(f.before ** 2).toBeLessThanOrEqual(file.synth.mspe[0] * (1 + 1e-9));
  });
});

describe('веса', () => {
  test('страна, которая сама есть среди доноров, получает весь вес', () => {
    const w = simplexWeights(X[3], X);
    expect(w[3]).toBeCloseTo(1, 9);
  });
  test('точное среднее двух стран находится, веса не отрицательны и в сумме единица', () => {
    const w = simplexWeights(X[2].map((v, t) => 0.3 * v + 0.7 * X[5][t]), X);
    expect(w[2]).toBeCloseTo(0.3, 6);
    expect(w[5]).toBeCloseTo(0.7, 6);
    expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
    expect(w.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 12);
  });
  test('страна выше всех остальных: берётся ближайшая, а не отрицательные веса', () => {
    const w = simplexWeights(Float64Array.from([10, 10]), [Float64Array.from([1, 1]), Float64Array.from([3, 3])]);
    expect([...w]).toEqual([0, 1]);
  });
  test('одинаковые доноры не ломают расчёт', () => {
    const w = simplexWeights(y, [X[0], X[0], X[1], X[1]]);
    expect(w.every(Number.isFinite)).toBe(true);
    expect(w.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 12);
  });
});

describe.runIf(existsSync('.baci/meta.json'))('на данных сайта', () => {
  const { recipe } = PRESET.get('armenia-twin')!;
  const spec = (recipe as { model: ModelSpec }).model;
  const run = (patch: Partial<ModelSpec> = {}) => runModel(diskStore(), { ...spec, ...patch });
  const test1 = (o: Awaited<ReturnType<typeof run>>, id: string) => o.model!.tests.find((t) => t.id === id)!;

  test('ссылка хранит настройки метода', () => {
    expect(decodeRecipe(encodeRecipe(recipe))).toEqual(recipe);
    expect(decodeRecipe(encodeRecipe({ ...recipe, model: { ...spec, control: { shift: 'да' } } } as never))).toBeNull();
  });
  test('Армения: разрыв, место среди стран и веса те же, что даёт nnls в R и scipy', async () => {
    const o = await run();
    expect(test1(o, 'place').stat).toBeCloseTo(18.06967, 4);
    expect(test1(o, 'place').p).toBeCloseTo(1 / 142, 12);
    expect(o.model!.paths![1].y.slice(-3).map((v) => Math.log1p(v / 100))).toEqual([expect.closeTo(0.2575, 4), expect.closeTo(0.6274, 4), expect.closeTo(0.8533, 4)]);
    const { t } = o.model!.tables![0];
    expect(t.rows.slice(0, 3).map((r) => r.id)).toEqual(['MNG', 'GNB', 'BEN']);
    expect(t.y[0]).toBeCloseTo(0.2861, 4);
    expect(o.say[2]).toContain('ни одна из 141');
    expect(test1(o, 'time').ok).toBe(true);
  });
  test('исключённых стран среди доноров нет, в таблице для кода лежат все годы', async () => {
    const csv = (await modelCsv(diskStore(), spec)).join('').trim().split('\n');
    expect(csv[0]).toBe('country,year,ln_m_wto');
    expect(csv.length).toBe(1 + 142 * 29);
    expect(csv.some((l) => /^(RUS|KAZ|UKR|GEO)/.test(l))).toBe(false);
    expect(csv.slice(1).every((l) => l.split(',')[2] !== '')).toBe(true);
  });
  test('влияние не доказано: так и сказано', async () => {
    const o = await run({ event: { ...spec.event!, countries: ['RUS'] } });
    expect(test1(o, 'place').p).toBeGreaterThan(0.1);
    expect(o.say.join(' ')).toContain('не доказано');
  });
  test('мало лет: подгонка точная, p-value не показано', async () => {
    const o = await run({ sample: { ...spec.sample, years: [2012, 2024] } });
    expect(test1(o, 'place').p).toBeNull();
    expect(o.say.join(' ')).toContain('сказать нельзя');
    expect(o.notes[0].title).toBe('Мало лет до события');
  });
  test('плохая подгонка: разрыву верить нельзя, даже если p-value маленькое', async () => {
    const o = await run({ cols: [{ ...spec.cols[0], y: { v: 'NE.IMP.GNFS.ZS' } }] });
    expect(o.say.join(' ')).toContain('верить нельзя');
    expect(test1(o, 'place').ok).toBeNull();
  });
  test('понятные отказы', async () => {
    await expect(run({ event: { ...spec.event!, countries: [] } })).rejects.toThrow('для одной страны');
    await expect(run({ event: { ...spec.event!, year: 1999 } })).rejects.toThrow('нужно хотя бы 5');
    await expect(run({ sample: { ...spec.sample, countries: ['ARM', 'BLR', 'POL'] } })).rejects.toThrow('этого мало');
  });
});

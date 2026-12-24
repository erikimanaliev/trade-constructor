import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { modelCsv, runModel } from '@/engine/model';
import type { Outcome } from '@/engine/outcome';
import type { ModelColumn, ModelSpec } from '@/engine/recipe';
import { kindsFor } from '@/export';
import { diskStore } from '../scripts/node-store';

/**
 * Сами числа кода сверяют pipeline/crosscheck/run_code.py и run_code.R: они запускают его в Python и R.
 * Здесь проверяется, что код есть у каждой модели и читает те столбцы, которые сайт выгружает.
 */
const code = (py: string) => ({ model: { code: { py, r: py, stata: py } } }) as unknown as Outcome;
test('пустой код не предлагается', () => {
  expect(kindsFor({ outcome: code('') })).not.toContain('py');
  expect(kindsFor({ outcome: code('x') })).toEqual(expect.arrayContaining(['py', 'r', 'stata']));
});

const panel = (o: Partial<ModelColumn>): ModelSpec => ({ data: 'panel', sample: { years: [2005, 2015], minPop: 5 }, cols: [{ y: { v: 'NY.GDP.PCAP.KD.ZG' }, x: [{ v: 'NE.TRD.GNFS.ZS' }, { v: 'NE.GDI.FTOT.ZS' }], method: 'ols', fe: [], se: 'cluster', ...o }] });
const pairs = (o: Partial<ModelColumn>): ModelSpec => ({ data: 'pairs', sample: { years: [2019, 2019], minPop: 20 }, cols: [{ y: { v: 'v' }, x: [{ v: 'dist', ln: true }], method: 'ppml', fe: ['i', 'j'], se: 'cluster', ...o }] });
const CASES: [string, ModelSpec][] = [
  ...(['ols', 're', 'be', 'fd'] as const).flatMap((method) => (method === 'be' ? (['hc1', 'classic'] as const) : (['cluster', 'classic', 'dk'] as const)).map((se): [string, ModelSpec] => [`${method} ${se}`, panel({ method, se })])),
  ['эффекты стран и лет', panel({ fe: ['c', 't'] })],
  ['ppml с эффектами', pairs({})],
  ['ppml без эффектов', pairs({ fe: [], se: 'hc1' })],
];
describe.skipIf(!existsSync('.baci'))('код модели', () => {
  test.each(CASES)('%s: столбцы из CSV, число наблюдений, все переменные', async (_, spec) => {
    const store = diskStore();
    const o = await runModel(store, spec);
    const { py, r, stata } = o.model!.code;
    const head = (await modelCsv(store, spec))[0].trim().split(',');
    for (const text of [py, r, stata]) {
      expect(text).toContain(`На сайте наблюдений ${o.model!.cols[0].n}`);
      for (const c of head.filter((x) => !['country', 'exporter', 'importer', 'year'].includes(x))) expect(text).toContain(c);
      expect(text).not.toMatch(/undefined|NaN|\[object/);
    }
    expect(stata).toContain('Код для Stata не запускался');
    expect(r.includes('fixest')).toBe(spec.cols[0].fe.includes('i'));
    if (r.includes('fixest')) expect(r).toContain('Пакет fixest при проверке не запускался');
  }, 60_000);
});

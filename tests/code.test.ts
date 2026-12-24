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
  ['квантильная с годами', panel({ method: 'qr', tau: 0.25, fe: ['t'] })],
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
    expect(r.includes('library(fixest)')).toBe(spec.cols[0].fe.includes('i'));
    expect(r).not.toContain('Пакет fixest при проверке не запускался');
  }, 60_000);

  const all = async (spec: ModelSpec) => (await runModel(diskStore(), spec)).model!.code;
  test('Python, эффект пары: без iwls_tol, с которым pyfixest не сходится', async () => {
    const years = { sample: { years: [2018, 2019] as [number, number], minPop: 40 } };
    const x = [{ v: 'dist', ln: true }, { v: 'gdp_o', ln: true }];
    expect((await all({ ...pairs({ x, fe: ['ij', 't'], cluster: ['ij'] }), ...years })).py).not.toContain('iwls_tol');
    expect((await all({ ...pairs({ x }), ...years })).py).toContain('iwls_tol=1e-10');
  }, 60_000);
  test('метод инструментов не теряет инструменты ни при каких ошибках и заменах', async () => {
    const L = (v: string, lag = 0) => ({ v, ln: true, ...(lag ? { lag } : {}) });
    const col = { y: L('NY.GDP.PCAP.PP.KD'), x: [L('NE.TRD.GNFS.ZS'), L('SP.POP.TOTL')], method: 'iv' as const, fe: ['c' as const], instruments: [L('NE.TRD.GNFS.ZS', 1), L('SP.POP.TOTL', 1)] };
    const spec = (more: object): ModelSpec => ({ data: 'panel', sample: { years: [2010, 2020] }, cols: [{ ...col, se: 'dk', endogenous: ['NE.TRD.GNFS.ZS'], ...more }] });
    const dk = await all(spec({}));
    // Раньше Python и Stata молча считали здесь обычный МНК
    for (const text of [dk.py, dk.r, dk.stata]) expect(text.slice(text.indexOf('(1)'))).toContain('l1_ln_open');
    expect(dk.stata).not.toContain('xtscc ln');
    // pyfixest принимает только одну заменяемую переменную
    const two = await all(spec({ se: 'hc1', endogenous: ['NE.TRD.GNFS.ZS', 'SP.POP.TOTL'] }));
    expect(two.py).not.toMatch(/pf\.feols\("[^"]*\| ln_open \+ ln_pop ~/);
    expect(two.py).toContain('.predict()');
  }, 60_000);
  test.each(['hc1', 'dk', 'cluster', 'classic'] as const)('Stata, случайные эффекты, %s: ошибки не подменяются группировкой по стране', async (se) => {
    const { stata } = await all(panel({ method: 're', se }));
    expect(stata).not.toMatch(/xtreg .*vce\(/);
    expect(stata).toContain('gen double theta_ = 1 - sqrt(s2e / (_N * s2u + s2e))');
    expect(stata).toMatch({ hc1: /regress .* one_, noconstant vce\(robust\)/, dk: /ivreg2 .* one_, noconstant dkraay\(\d+\) small/, cluster: /regress .* one_, noconstant vce\(cluster country_id\)/, classic: /regress .* one_, noconstant\n/ }[se]);
  }, 60_000);
  test('первые разности: после «п. п.» одна точка', async () => {
    const say = (await runModel(diskStore(), panel({ method: 'fd', se: 'classic', x: [{ v: 'NE.GDI.FTOT.ZS' }, { v: 'NE.TRD.GNFS.ZS' }] }))).model!.cols[0].coefs.map((k) => k.say).join(' ');
    expect(say).toMatch(/п\.\sп\./);
    expect(say).not.toContain('..');
  }, 60_000);
  test('Stata, HC3: у reghdfe таких ошибок нет, эффект идёт переменными', async () => {
    const { stata } = await all(panel({ fe: ['c'], se: 'hc3' }));
    expect(stata).toMatch(/regress .* i\.country_id, vce\(hc3\)/);
    expect(stata).not.toMatch(/reghdfe .*hc3/);
  }, 60_000);
  test('Stata, первые разности с годами и Дрисколл-Край: эффекты года не теряются', async () => {
    expect((await all(panel({ method: 'fd', fe: ['t'], se: 'dk' }))).stata).toMatch(/ivreg2 D\..* i\.year, dkraay\(\d+\) small/);
  }, 60_000);
});

/**
 * Считает на сайте набор моделей всех видов и складывает для каждой таблицу CSV, код и ответ.
 * Дальше код запускается так, как его запустит человек, и числа сравниваются:
 *
 *   npx tsx scripts/dump-code.ts out/ [имя]
 *   python pipeline/crosscheck/run_code.py out/
 *   Rscript pipeline/crosscheck/run_code.R out/
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { runRecipe } from '../src/engine/run';
import { modelCsv } from '../src/engine/model';
import { diskStore } from './node-store';
import { PRESETS } from '../src/presets';
const read = (name: string): Record<string, any[]> => JSON.parse(readFileSync(new URL(`../tests/fixtures/${name}.json`, import.meta.url), 'utf8'));
const [AUDIT, MODELS] = [read('audit3-code'), read('audit3-models')];
const store = diskStore();
const P = (cols: any[], more: any = {}) => ({ data: 'panel', sample: { years: [2000, 2023], minPop: 1 }, cols, ...more });
const y = { v: 'NY.GDP.PCAP.KD.ZG' }, X = [{ v: 'NE.TRD.GNFS.ZS' }, { v: 'NE.GDI.FTOT.ZS' }];
const c = (o: any) => ({ y, x: X, method: 'ols', fe: [], se: 'cluster', ...o });
const S = (cols: any[]) => ({ data: 'series', sample: { years: [2012, 2024] }, cols });
const s = (o: any) => ({ y: { v: 'cbr.m', d: true, ln: true }, x: [{ v: 'fx.USD', d: true, ln: true }, { v: 'brent', d: true, ln: true }], method: 'ols', fe: [], se: 'hac', ...o });
const G = (cols: any[], years = [2018, 2021]) => ({ data: 'pairs', sample: { years, minPop: 5 }, cols });
const g = (o: any) => ({ y: { v: 'v', ln: true }, x: [{ v: 'dist', ln: true }, { v: 'contig' }, { v: 'fta' }], method: 'ols', fe: [], se: 'cluster', ...o });
const M: Record<string, any> = {
  re: P(['cluster', 'classic', 'hc1', 'dk'].map((se) => c({ method: 're', se }))), ret: P(['cluster', 'classic', 'hc1'].map((se) => c({ method: 're', fe: ['t'], se }))),
  be: P(['classic', 'hc1', 'hc3'].map((se) => c({ method: 'be', se }))), fd: P(['cluster', 'classic', 'hc1', 'dk', 'hc3'].map((se) => c({ method: 'fd', se }))), fdt: P(['cluster', 'classic', 'hc1'].map((se) => c({ method: 'fd', fe: ['t'], se }))),
  ols: P(['cluster', 'classic', 'hc1', 'hc3', 'dk'].map((se) => c({ se }))), fe: P([c({ fe: ['c'] }), c({ fe: ['c'], se: 'classic' }), c({ fe: ['c', 't'] }), c({ fe: ['c', 't'], se: 'hc1' }), c({ fe: ['c'], se: 'hc3' }), c({ fe: ['c', 't'], se: 'dk' }), c({ fe: ['c'], se: 'dk' })]),
  ser: S(['hac', 'classic', 'hc1', 'hc3'].map((se) => s({ se })).concat([s({ x: [...s({}).x, { v: 'season' }] })])), seriv: S(['hac', 'classic', 'hc1'].map((se) => s({ se, method: 'iv', endogenous: ['fx.USD'], instruments: [{ v: 'fx.EUR', d: true, ln: true }, { v: 'fx.CNY', d: true, ln: true }] }))),
  pan2: G([g({}), g({ cluster: ['i', 'j'] }), g({ fe: ['it', 'jt'] }), g({ fe: ['i', 'j', 't'], se: 'hc1' }), g({ y: { v: 'v' }, method: 'ppml', fe: ['it', 'jt'] }), g({ method: 'fd', x: [{ v: 'gdp_o', ln: true }, { v: 'gdp_d', ln: true }] }), g({ method: 're' })]),
};
for (const p of PRESETS as any[]) if (p.recipe.mode === 'model' && !p.recipe.model.task) M[`p-${p.id}`] = p.recipe.model;
// Эффект пары: pyfixest с iwls_tol=1e-10 на нём не сходился
const z = { method: 'ppml', y: { v: 'v' }, x: [{ v: 'dist', ln: true }, { v: 'contig' }, { v: 'fta' }, { v: 'gdp_o', ln: true }, { v: 'gdp_d', ln: true }], cluster: ['ij'] };
M.pairfx = G([g({ ...z, fe: ['ij', 't'] }), g({ ...z, fe: ['ij'], se: 'hc1' })]);
const q = (tau: number, o: any = {}) => ({ method: 'qr', tau, ...o });
M.qrpan = P([c(q(0.1)), c(q(0.5, { se: 'hc1' })), c(q(0.9, { fe: ['t'], cluster: ['c', 't'] }))]);
M.qrgrav = G([g(q(0.25, { se: 'hc1' })), g(q(0.5, { fe: ['i', 'j'], cluster: ['i', 'j'] })), g(q(0.9, { fe: ['i', 'j', 't'], cluster: ['ij'] }))], [2019, 2020]);
const dyn = (o: any = {}) => ({ y: { v: 'txk' }, x: [{ v: 'txk', lag: 1 }, { v: 'NY.GDP.PCAP.PP.KD', ln: true }, { v: 'NE.TRD.GNFS.ZS' }], method: 'gmm', fe: ['t'], se: 'cluster', endogenous: ['ln_gdppc_ppp'], ...o });
M.gmmdif = { data: 'panel', sample: { years: [2012, 2024], minPop: 1 }, cols: [dyn(), dyn({ fe: [] }), dyn({ gmm: { depth: 2, wide: true } }), dyn({ endogenous: [], x: [{ v: 'txk', lag: 1 }, { v: 'NY.GDP.PCAP.PP.KD', ln: true }] }), dyn({ x: [{ v: 'txk', lag: 1 }, { v: 'txk', lag: 2 }, { v: 'NY.GDP.PCAP.PP.KD', ln: true }] })] };
M.gmmsys = { ...M.gmmdif, cols: M.gmmdif.cols.map((k: any) => ({ ...k, gmm: { ...k.gmm, system: true } })) };
M.retwo = P([c({ method: 're', cluster: ['c', 't'] })]);
M.panfx = P([c({ method: 'iv', endogenous: ['NE.TRD.GNFS.ZS'], instruments: [{ v: 'NE.EXP.GNFS.ZS' }] }), c({ method: 'iv', endogenous: ['NE.TRD.GNFS.ZS'], instruments: [{ v: 'NE.EXP.GNFS.ZS' }], fe: ['c', 't'] }), c({ fe: ['t'], cluster: ['c', 't'] })]);
M.gone = G([g({ y: { v: 'v' }, method: 'ppml' }), g({ fe: ['t'], cluster: ['i', 'j'] }), g({ fe: ['t'], se: 'classic' })]);
// Третий аудит: заменяется только выбранная переменная, её лаг остаётся внешним (TC-429); нули, которые отделил общий язык (TC-437)
M.ivlag = { data: 'series', sample: { years: [2015, 2020] }, cols: [[2, 3], [2]].map((lags) => ({ method: 'iv', y: { v: 'fx.USD', ln: true, d: true }, x: [{ v: 'brent' }, { v: 'brent', lag: 1 }], fe: [], se: 'hc1', endogenous: ['brent'], instruments: lags.map((lag) => ({ v: 'brent', lag })) })) };
M.apart = { data: 'pairs', sample: { years: [2024, 2024], from: ['BHS', 'BRB', 'TLS', 'GMB', 'FJI', 'SLB'], to: ['ZWE', 'LCA', 'BDI', 'KNA'], goods: ['chem'] }, cols: [{ method: 'ppml', y: { v: 'v' }, x: [{ v: 'dist', ln: true }, { v: 'lang' }, { v: 'relig' }], fe: ['i'], se: 'hc1' }] };
// Остальные модели третьего аудита, у которых код считал не то же, что сайт: по одному случаю на причину
for (const [id, list] of Object.entries(AUDIT)) list.forEach((m, k) => (M[`${id.toLowerCase()}-${k + 1}`] = m));
M['tc-484-1'] = MODELS['TC-484'][0];
const only = process.argv[3] && new RegExp(process.argv[3]);
for (const [n, m] of Object.entries(M)) {
  if (only && !only.test(n)) continue;
  try {
    const { outcome: o } = await runRecipe(store, { v: 1, view: {}, mode: 'model', model: m } as any);
    const d = `${process.argv[2]}/${n}`; mkdirSync(d, { recursive: true });
    writeFileSync(`${d}/data.csv`, '\ufeff' + (await modelCsv(store, m)).join(''));
    writeFileSync(`${d}/m.py`, o.model!.code.py); writeFileSync(`${d}/m.R`, o.model!.code.r); writeFileSync(`${d}/m.do`, o.model!.code.stata);
    writeFileSync(`${d}/site.json`, JSON.stringify(o.model!.cols.map((k: any) => ({ n: k.n, coefs: k.coefs }))));
    console.log(n, o.model!.cols.map((k: any) => k.n).join(' '), JSON.stringify(o.model!.cols[0].coefs[0]).slice(0, 170));
  } catch (e: any) { console.log(n, 'ERR', e.message); }
}

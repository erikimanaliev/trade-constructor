/**
 * Считает набор показателей движком сайта на настоящих данных и печатает JSON.
 * pipeline/crosscheck/compare.py считает то же самое другим кодом по исходному архиву BACI и сравнивает.
 */
import { cagr, hhi, rca, shareOf } from '../src/engine/calc/indicators';
import { corridor } from '../src/engine/calc/corridor';
import { gravity, type GravityQuery } from '../src/engine/calc/gravity';
import { row, totals } from '../src/engine/data/grid';
import { loadGrid } from '../src/engine/data/trade';
import { loadWorldProducts } from '../src/engine/data/world';
import { diskStore } from './node-store';

const s = diskStore();
const all: [number, number] = [2012, 2024];
const out: Record<string, unknown> = {};
const list = (a: ArrayLike<number> | null) => (a ? Array.from(a, (v) => (Number.isFinite(v) ? v : null)) : null);

const rus = await loadGrid(s, { reporter: 'RUS', flow: 'm', years: all, by: 'partner' });
out.shareChnInRusImports = list(row(shareOf(rus, totals(rus)), 'CHN'));
out.hhiRusImportsPartners = list(hhi(rus).index);
const kaz = await loadGrid(s, { reporter: 'KAZ', flow: 'x', years: all, by: 'product', level: 4 });
out.hhiKazExportsHs4 = list(hhi(kaz).index);
const world = await loadWorldProducts(s, { years: all, level: 4 });
const r = rca(kaz, world).index;
out.rcaKaz = Object.fromEntries(['2709', '2844', '7202', '1101', '8703'].map((k) => [k, list(row(r, k))]));
const uz = await loadGrid(s, { reporter: 'UZB', flow: 'x', years: all, by: 'product', level: 6, exceptProducts: ['27', '71'] });
const wx = await loadWorldProducts(s, { years: all, level: 6, exceptProducts: ['27', '71'] });
out.rcaUzbNoFuelGold = Object.fromEntries(['520512', '740311', '870322'].map((k) => [k, list(row(rca(uz, wx).index, k))]));
const cars = await loadGrid(s, { reporter: 'CHN', flow: 'x', years: all, by: 'partner', products: ['8703'] });
out.chnCarsTo = Object.fromEntries(['RUS', 'KAZ', 'KGZ', 'BEL'].map((k) => [k, list(row(cars, k))]));
out.cagrKazExports = cagr(totals(kaz), 0, 12);
for (const via of ['KGZ', 'KAZ', 'UZB', 'ARM']) {
  const c = await corridor(s, { origin: 'CHN', via, dest: 'RUS', base: [2019, 2021], now: [2022, 2024], products: [], exceptProducts: [], minValue: 1000, minGrowth: 2 });
  out[`corridor${via}`] = { matched: c.matched, intoGrowth: c.intoGrowth, outGrowth: c.outGrowth, flagged: c.rows.filter((x) => x.flagged).length, top: c.rows.slice(0, 5).map((x) => [x.id, x.matched]) };
}
const g: GravityQuery = { year: 2019, goods: [], method: 'ols', fe: false, vars: ['dist', 'contig', 'lang', 'colony', 'fta', 'exussr'] };
for (const [name, q] of Object.entries({ gravityOls: g, gravityPpml: { ...g, method: 'ppml' as const }, gravityPpmlFe: { ...g, method: 'ppml' as const, fe: true }, gravityOlsFe: { ...g, fe: true } })) {
  const t0 = performance.now();
  const x = await gravity(s, q);
  process.stderr.write(`${name}: n=${x.fit.n} стран=${x.countries} нулей=${x.zeros} неизвестно=${x.unknown} R2=${x.fit.r2.toFixed(3)} ${Math.round(performance.now() - t0)} мс, итераций ${x.fit.iterations}\n`);
  process.stderr.write(x.fit.names.map((n, i) => `   ${n} ${x.fit.beta[i].toFixed(4)} (${x.fit.se[i].toFixed(4)})`).join('') + '\n');
  out[name] = { names: x.fit.names, beta: x.fit.beta, se: x.fit.se, n: x.fit.n, r2: x.fit.r2 };
}
process.stdout.write(JSON.stringify(out, null, 1));

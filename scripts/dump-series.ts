/**
 * Тесты месячных рядов на настоящих данных: ряды и ответы движка складываются в файл, R считает то же самое заново.
 *
 *   npx tsx scripts/dump-series.ts series.json
 *   Rscript pipeline/crosscheck/series.R series.json series-r.json
 */
import { writeFileSync } from 'node:fs';
import { supF } from '../src/engine/stats/breaks';
import { adf, kpss } from '../src/engine/stats/unitroot';
import { fitVar, generalized, granger, irf, selectVar, whiteness } from '../src/engine/stats/var';
import { diskStore } from './node-store';

const store = diskStore();
const cut = (f: { from: string }, v: number[]) => {
  const at = (2012 - Number(f.from.slice(0, 4))) * 12 - (Number(f.from.slice(5)) - 1);
  return v.slice(at, at + 120).map(Math.log);
};
const trade = await store.json<{ from: string; m: number[] }>('cbr/trade.json');
const fx = await store.json<{ from: string; cur: Record<string, { m: number[] }> }>('cbr/fx.json');
const oil = await store.json<{ from: string; v: number[] }>('oil/brent.json');
/** Логарифмы за 2012–2021 годы: импорт России, курс доллара, нефть Brent */
const series = { import: cut(trade, trade.m), usd: cut(fx, fx.cur.USD.m), brent: cut(oil, oil.v) };
if (Object.values(series).some((v) => v.length !== 120 || !v.every(Number.isFinite))) throw new Error('Нужны все 120 месяцев 2012–2021 годов');
const all = Object.values(series);
const diff = (v: number[]) => v.slice(1).map((x, i) => x - v[i]);

const roots = Object.entries(series).flatMap(([name, v]) => (['c', 'ct'] as const).flatMap((trend) => {
  const a = adf(v, { trend });
  const k = kpss(v, { trend });
  return [{ name, trend, test: 'adf', stat: a.stat, p: a.p, lags: a.lags }, { name, trend, test: 'kpss', stat: k.stat, p: k.p, lags: k.lags }];
}));

const p = Math.max(1, selectVar(all, 12).best.aic);
const base = fitVar(all, { p });
const wide = fitVar(all, { p: p + 1 });
const STEPS = 12;
const flat = (r: { y: { d: Float64Array }[]; se: { d: Float64Array }[] }) => ({ y: r.y.map((m) => [...m.d]), se: r.se.map((m) => [...m.d]) });
const d = Object.values(series).map(diff);
const small = fitVar(d, { p: 2 });
const lags = Math.max(p + 1, 24);
const hac = Math.floor(4 * (119 / 100) ** (2 / 9));
const br = (cov: Parameters<typeof supF>[2]) => { const s = supF(d[0], [new Array(119).fill(1), d[1], d[2]], cov); return { f: s.f, p: s.p, at: s.at, from: s.from, path: [...s.path] }; };

writeFileSync(process.argv[2], JSON.stringify({
  series, roots, p,
  ty: [[0, 1], [0, 2], [1, 0], [2, 0]].map(([to, from]) => { const g = granger(wide, to, [from], p); return { to, from, chi2: g.chi2, df: g.df1, p: g.pChi2 }; }),
  white: { lags, ...whiteness(base, lags) },
  irf: { p: 2, steps: STEPS, gen: flat(generalized(small, STEPS, true)), orth: flat(irf(small, STEPS)) },
  sup: { classic: br({}), hac: { lags: hac, ...br({ cov: { hac, correct: true } }) } },
}));

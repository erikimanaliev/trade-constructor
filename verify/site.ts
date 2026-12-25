/**
 * Ответы сайта для проверки: тот же движок, что в браузере, числа без округления.
 *
 *   npx tsx verify/site.ts indicators | models | series
 *
 * Пишет в .verify/site. Второй расчёт (файлы .py и .R рядом) кода сайта не использует.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { diskStore } from '../scripts/node-store';
import { INDICATOR } from '../src/engine/catalog';
import { loadFrame } from '../src/engine/model';
import { estimate } from '../src/engine/model/estimate';
import { eventStudy } from '../src/engine/model/event';
import { potential } from '../src/engine/model/gravity';
import { hausmanTests } from '../src/engine/model/hausman';
import type { ModelSpec } from '../src/engine/recipe';
import { runRecipe } from '../src/engine/run';
import { FUNCTIONS } from '../src/engine/lang/functions';
import { supF } from '../src/engine/stats/breaks';
import { ones } from '../src/engine/stats/matrix';
import { seasonalDummies } from '../src/engine/stats/series';
import { adf, diff, kpss } from '../src/engine/stats/unitroot';
import { fitVar, generalized, granger, irf, selectVar, whiteness } from '../src/engine/stats/var';
import { PRESETS } from '../src/presets';
import { EXAMPLES } from '../src/presets/formulas';

/* Ответы движка разбираются здесь как есть, без типов: наружу уходит только JSON */
/* eslint-disable @typescript-eslint/no-explicit-any */
const HERE = import.meta.dirname;
const OUT = resolve(HERE, '../.verify/site');
const store = diskStore();
const CATALOG_IDS = [...INDICATOR.keys()];
const defaultsOf = (id: string): any => INDICATOR.get(id)!.defaults;
const read = (name: string) => JSON.parse(readFileSync(join(HERE, 'specs', name), 'utf8'));
/** NaN и бесконечность JSON сам пишет как null, массивы чисел приводим к обычным */
const save = (name: string, v: unknown) => writeFileSync(join(OUT, name), JSON.stringify(v, (_, x) => (ArrayBuffer.isView(x) ? Array.from(x as unknown as ArrayLike<number>) : x)));
mkdirSync(join(OUT, 'models'), { recursive: true });

async function answer(recipe: any) {
  const { outcome: o } = (await runRecipe(store, { v: 1, view: {}, ...recipe })) as any;
  const { table: t, columns: c } = o;
  return {
    ...(t ? { axis: t.axis.labels, rows: t.rows, y: t.y } : {}),
    ...(c ? { cols: c.cols.map((x: any) => x.id), rows: c.rows, y: c.y } : {}),
  };
}

/** Показатели: настройки по умолчанию, все варианты, готовые расчёты и необычные настройки из specs/indicators.json */
async function indicators() {
  const list: any[] = [
    ...CATALOG_IDS.map((id) => ({ key: id, id, p: {} })),
    ...CATALOG_IDS.flatMap((id) => variantsOf(id).map((variant) => ({ key: `${id}:${variant}`, id, p: { variant } }))),
    ...(PRESETS as any[]).filter((x) => x.recipe.mode === 'indicator').map((x) => ({ key: `готовый:${x.id}`, id: x.recipe.id, p: x.recipe.p })),
    ...read('indicators.json'),
  ];
  const out = [];
  for (const s of list) {
    const p = { ...defaultsOf(s.id), ...s.p };
    try {
      out.push({ ...s, extra: s.p, p, ...(await answer({ mode: 'indicator', id: s.id, p })) });
    } catch (e) {
      out.push({ ...s, extra: s.p, p, error: (e as Error).message });
    }
  }
  save('indicators.json', out);

  const f: any = { functions: FUNCTIONS.map((x) => x.name), answers: {} };
  const { sheet, cases } = read('formulas.json');
  for (const expr of cases) f.answers[expr] = await answer({ mode: 'formula', title: 't', sheet: { ...sheet, expr } }).catch((e: Error) => ({ error: e.message }));
  for (const x of EXAMPLES) f.answers[`пример:${x.id}`] = await answer(x.recipe);
  save('formulas.json', f);
  console.log(`показатели: ${out.length} расчётов, формулы: ${Object.keys(f.answers).length}`);
}

/** Варианты расчёта, которые человек может выбрать у показателя */
function variantsOf(id: string): string[] {
  const p = defaultsOf(id);
  return (INDICATOR.get(id)!.controls as any[])
    .filter((c) => c.k === 'variant')
    .flatMap((c) => (typeof c.options === 'function' ? c.options(p) : c.options ?? []).map((o: any) => o.id))
    .filter((v) => v !== p.variant);
}

/** Модели: на каждый столбец выборка в csv и все числа ответа */
async function models() {
  const specs: Record<string, ModelSpec> = read('models.json');
  for (const x of PRESETS as any[]) if (x.recipe.mode === 'model' && (!x.recipe.model.task || x.recipe.model.task === 'reg')) specs[`preset-${x.id}`] = x.recipe.model;
  const part = process.argv[3]?.split('/').map(Number); // 1/3: первая треть наборов
  const res: any = {};
  for (const [k, spec] of Object.entries(specs).filter((_, n) => !part || n % part[1] === part[0] - 1)) {
    const f: any = await loadFrame(store, spec);
    for (const [n, col] of spec.cols.entries()) {
      if (col.method === 'gmm' || col.method === 'qr') continue; // их сверяют эталоны в tests/fixtures и код для скачивания
      const id = `${k}.${n}`;
      const m: any = estimate(f, col, spec.event ? { event: spec.event.label } : {}, id);
      const { d, out } = m;
      const keys = { pairs: ['i', 'j', 't', 'it', 'jt', 'ij'], panel: ['c', 't'], series: [] as string[] }[spec.data];
      const ids = keys.map((q) => f.ids(q));
      const lines = [['row', ...f.keys.map((q: any) => q.name), ...keys.map((q) => `g_${q}`), 'treated', 'y', ...d.x.map((c: any) => c.name), ...d.z.map((c: any) => `z_${c.name}`)].join(',')];
      d.rows.forEach((r: number, q: number) =>
        lines.push([r, ...f.keys.map((x: any) => x.at(r)), ...ids.map((a) => a[r]), f.treated ? f.treated[r] : 0, d.y[q], ...d.x.map((c: any) => c.v[q]), ...d.z.map((c: any) => c.v[q])].join(',')),
      );
      writeFileSync(join(OUT, 'models', `${id}.csv`), lines.join('\n'));
      const ev: any = spec.event && !m.panel && spec.data !== 'series' ? eventStudy(f, spec, m, {}) : null;
      const hm: any = col.method === 're' ? hausmanTests(f, m) : null;
      const gaps = ['be', 'fd', 're'].includes(col.method) ? undefined : potential(f, spec, m);
      const { names, beta, se, p, n: size, k: vars, r2, r2within, r2pseudo, first, overid, endogeneity } = out;
      res[id] = {
        data: spec.data, col: { ...col, cluster: m.cluster }, xs: d.x.map((c: any) => c.name), zs: d.z.map((c: any) => c.name), hat: out.hat ? [...out.hat.keys()] : [],
        names, beta, se, p, n: size, k: vars, df: Number.isFinite(out.df) ? out.df : 'Inf', r2, r2within, r2pseudo, first, overid, dwh: endogeneity,
        ev: ev && { years: ev.years, base: ev.base, names: ev.out.names, beta: ev.out.beta, se: ev.out.se, test: ev.test },
        gaps: gaps && { from: gaps.rows.map((r: any) => r.country), to: gaps.rows.map((r: any) => r.item), y: gaps.y },
        hausman: hm && hm.tests.map((t: any) => ({ id: t.id, stat: t.stat, p: t.p })),
      };
    }
  }
  save(`models-${part?.[0] ?? 1}.json`, res);
  console.log(`модели: ${Object.keys(res).length}`);
}

/** Проверки месячных рядов: единичный корень, VAR с причинностью и откликами, переломы */
async function series() {
const j = (p: string) => store.json<any>(p);
const [T, F, O, K] = await Promise.all([j('cbr/trade.json'), j('cbr/fx.json'), j('oil/brent.json'), j('cbr/keyrate.json')]);
const mon = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5)) - 1;
const cut = (from: string, v: number[], a: string, b: string) => v.slice(mon(a) - mon(from), mon(b) - mon(from) + 1).map(Number);
const raw: Record<string, [string, number[]]> = { imp: [T.from, T.m], exp: [T.from, T.x], usd: [F.from, F.cur.USD.m], cny: [F.from, F.cur.CNY.m], kzt: [F.from, F.cur.KZT.m], brent: [O.from, O.v], key: [K.from, K.m] };
const W: [string, string][] = [['2014-01', '2019-12'], ['2016-01', '2026-06'], ['2014-01', '2024-12']];
const get = (s: string, w: [string, string]) => { const [k, t] = s.split(':'); let v = Float64Array.from(cut(raw[k][0], raw[k][1], ...w)); if (t?.includes('l')) v = v.map(Math.log); return t?.includes('d') ? Float64Array.from(diff(v)) : v; };
const sup0: any[] = [], roots: any[] = [], vars: any[] = [];
for (const w of W) for (const s of ['imp:l', 'imp:ld', 'exp:l', 'usd:l', 'usd:ld', 'cny:l', 'kzt:l', 'brent:', 'brent:ld', 'key:', 'key:d']) {
  const v = get(s, w);
  for (const trend of ['n', 'c', 'ct'] as const) { const a = adf(v, { trend }); roots.push({ s, w: w.join('/'), test: 'adf', trend, stat: a.stat, p: a.p, lags: a.lags, v: [...v] }); if (trend !== 'n') { const k = kpss(v, { trend }); roots.push({ s, w: w.join('/'), test: 'kpss', trend, stat: k.stat, p: k.p, lags: k.lags, v: [...v] }); } }
}
const sys: [string[], number, 'c' | 'ct', boolean, number][] = [[['imp:l', 'usd:l'], 0, 'c', true, 8], [['imp:l', 'cny:l', 'key:'], 1, 'c', false, 6], [['exp:l', 'brent:l', 'usd:l'], 2, 'ct', true, 6], [['imp:ld', 'usd:ld', 'brent:ld'], 2, 'c', false, 8], [['usd:ld', 'key:d'], 1, 'c', false, 8]];
for (const [names, w, trend, season, max] of sys) {
  const s = names.map((n) => get(n, W[w])); const n = s[0].length; const first = names[0].endsWith('d') ? 1 : 0;
  const exog = season ? seasonalDummies(n, { centered: true, first }) : [];
  const sel = selectVar(s, max, { exog, trend }); const p = sel.best.aic; const v = fitVar(s, { p, trend, exog }); const wide = fitVar(s, { p: p + 1, trend, exog });
  const L = Math.max(p + 1, Math.min(24, Math.floor(v.n / 5))); const flat = (r: any) => ({ y: r.y.map((m: any) => [...m.d]), se: r.se.map((m: any) => [...m.d]) });
  vars.push({ names, w: W[w].join('/'), trend, season, max, p, best: sel.best, s: s.map((x) => [...x]), exog: exog.map((x) => [...x]), gr: s.slice(1).flatMap((_, k) => [[0, k + 1], [k + 1, 0]].map(([to, from]) => ({ to, from, w: granger(wide, to, [from], p), o: granger(v, to, [from], p) }))), L, white: whiteness(v, L), roots: v.roots, gen: flat(generalized(v, 12, false)), genc: flat(generalized(v, 12, true)), orth: flat(irf(v, 12)) });
}
const brk: [string, string[], number, boolean, boolean][] = [['imp:ld', ['usd:ld'], 2, true, false], ['imp:l', [], 0, false, true], ['usd:ld', [], 2, false, false], ['exp:ld', ['brent:ld', 'usd:ld', 'key:d'], 1, false, false], ['imp:l', ['usd:l', 'brent:l'], 1, true, true]];
for (const [y, x, w, season, trend] of brk) for (const hac of [null, 0, 4, 6]) {
  const Y = get(y, W[w]), X = x.map((q) => get(q, W[w])), n = Y.length; const fixed = [...(season ? seasonalDummies(n, { centered: true, first: y.endsWith('d') ? 1 : 0 }) : []), ...(trend ? [Float64Array.from({ length: n }, (_, k) => k + 1)] : [])];
  const r = supF(Y, [ones(n), ...X], { fixed, cov: hac === null ? 'classic' : { hac, correct: true } });
  sup0.push({ y, x, hac, Y: [...Y], X: X.map((q) => [...q]), fixed: fixed.map((q) => [...q]), f: r.f, p: r.p, at: r.at, from: r.from, path: [...r.path] });
}
  save('series.json', { roots, vars, sup: sup0 });
  console.log(`ряды: ${roots.length + vars.length + sup0.length} проверок`);
}

const what = process.argv[2];
if (what === 'indicators') await indicators();
else if (what === 'models') await models();
else if (what === 'series') await series();
else throw new Error('Что считать: indicators, models или series');

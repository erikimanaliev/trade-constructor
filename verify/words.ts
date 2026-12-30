/**
 * Фразы сайта и числа, из которых они сложены, для проверки verify/words.py.
 *
 *   npx tsx verify/words.ts ru                по-русски
 *   node scripts/en.mjs verify/words.ts en    те же расчёты по-английски
 *
 * Кроме настоящих расчётов сюда идут искажённые таблицы (годы наоборот, ничего не меняется, почти не меняется, меньше половины лет)
 * и сетка коэффициентов: редкие случаи, в которых фраза ошибается чаще всего, в данных попадаются не каждый год.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { diskStore } from '../scripts/node-store';
import { INDICATOR } from '../src/engine/catalog';
import type { TableResult } from '../src/engine/outcome';
import type { Term } from '../src/engine/recipe';
import { countryLabel } from '../src/engine/refs';
import { sayPast } from '../src/engine/model/dynamic';
import { sayQuantile } from '../src/engine/model/quantiles';
import { pText, sayCoef, type SayContext } from '../src/engine/model/say';
import { termLabel } from '../src/engine/model/terms';
import { VARS, variable } from '../src/engine/model/vars';
import { runRecipe } from '../src/engine/run';
import { sayTable } from '../src/engine/say';
import { PRESETS } from '../src/presets';
import { EXAMPLES } from '../src/presets/formulas';

/* Ответы движка разбираются здесь как есть, без типов: наружу уходит только JSON */
/* eslint-disable @typescript-eslint/no-explicit-any */
const HERE = import.meta.dirname ?? resolve('verify');
const OUT = resolve(HERE, '../.verify/site');
const [, , lang = 'ru', only] = process.argv;
const store = diskStore();
const read = (name: string) => JSON.parse(readFileSync(join(HERE, 'specs', name), 'utf8'));
const defaults = (id: string): any => INDICATOR.get(id)!.defaults;

const list: { key: string; recipe: any }[] = [];
const add = (key: string, id: string, p: any) => list.push({ key, recipe: { mode: 'indicator', id, p: { ...defaults(id), ...p } } });
for (const [id, ind] of INDICATOR) {
  add(id, id, {});
  for (const c of ind.controls as any[]) if (c.k === 'variant') for (const o of c.options) if (o.id !== ind.defaults.variant) add(`${id}:${o.id}`, id, { variant: o.id });
}
for (const s of [...read('indicators.json'), ...read('words.json')]) add(s.key, s.id, s.p);
// Беларусь: с 2022 года о её торговле с Россией не сообщает никто. Каждый показатель обязан сказать об этом или отказаться считать
for (const [id, ind] of INDICATOR) {
  if (!ind.sources.includes('baci') || !(ind.controls as any[]).some((c) => c.k === 'countries')) continue;
  const d = defaults(id);
  add(`пропуск:${id}`, id, { countries: [['introversion', 'regional-share'].includes(id) ? 'u:eaeu' : 'BLR'], years: d.years[0] === d.years[1] ? [2024, 2024] : [2019, 2024], ...(d.partner === 'BLR' ? { partner: 'RUS' } : {}) });
}
for (const x of PRESETS as any[]) list.push({ key: `готовый:${x.id}`, recipe: x.recipe });
for (const x of EXAMPLES as any[]) list.push({ key: `пример:${x.id}`, recipe: x.recipe });
for (const [k, model] of Object.entries(read('models.json'))) list.push({ key: `модель:${k}`, recipe: { mode: 'model', model } });
// Выводы, которых нет среди готовых моделей: связь видят три, два и один тест, интервалы прогноза слишком узкие
for (const [k, model] of Object.entries(read('words-models.json'))) list.push({ key: `фразы:${k}`, recipe: { mode: 'model', model } });

const table = (t: any) => t && { axis: t.axis, dim: t.dim, rows: t.rows, unit: t.unit, y: Array.from(t.y as Float64Array) };
const columns = (c: any) => c && { cols: c.cols.map((x: any) => x.id), units: c.cols.map((x: any) => x.unit), rows: c.rows, y: Array.from(c.y as Float64Array), texts: c.texts };
const info = (data: any, t: Term): any => {
  const v = variable(data, t.v);
  return { ...t, label: v.label, as: v.as, unit: v.unit, dummy: v.dummy, step: v.step, size: v.size, when: v.when, ...(t.by ? { by: info(data, t.by) } : {}) };
};

/** Те же строки с другими числами: фраза обязана пойти за числами */
function* twisted(t: TableResult): Generator<[string, TableResult]> {
  const w = t.axis.labels.length;
  if (t.axis.kind === 'none' || w < 2) return;
  // Составляющие одного целого меняются вместе: пропуск только у одной из них невозможен
  const whole = t.dim === 'part';
  const each = (f: (row: Float64Array, i: number) => ArrayLike<number>) => {
    const y = new Float64Array(t.y.length);
    for (let i = 0; i < t.rows.length; i++) y.set(f(t.y.subarray(i * w, (i + 1) * w), i), i * w);
    return { ...t, y };
  };
  const top = (row: Float64Array) => row.findLast((v) => !Number.isNaN(v)) ?? NaN;
  yield ['наоборот', each((r) => r.toReversed())];
  yield ['без изменений', each((r) => r.map((v) => (Number.isNaN(v) ? v : top(r))))];
  yield ['почти без изменений', each((r, i) => r.map((v, k) => (Number.isNaN(v) ? v : top(r) * (1 + (!whole && i % 2 ? 1 : -1) * 1e-4 * k))))];
  yield ['без последних лет', each((r, i) => r.map((v, k) => ((whole || i % 2) && k > w / 2 ? NaN : v)))];
}

async function main() {
  const out: any[] = [];
  for (const { key, recipe } of list) {
    if (only && !key.includes(only)) continue;
    const base = { key, id: recipe.id ?? recipe.mode, p: recipe.p ?? recipe.sheet };
    let o: any;
    try {
      o = (await runRecipe(store, { v: 1, view: {}, ...recipe })).outcome;
    } catch (e) {
      out.push({ ...base, error: (e as Error).message });
      continue;
    }
    const notes = o.notes.map((n: any) => ({ title: n.title, text: n.text }));
    if (!o.model) {
      out.push({ ...base, say: o.say, notes, table: table(o.table), columns: columns(o.columns) });
      const ind = recipe.mode === 'indicator' ? INDICATOR.get(recipe.id) : undefined;
      if (o.table && !(ind?.say && o.columns))
        for (const [how, t] of twisted(o.table)) {
          const say = ind?.say ? ind.say({ table: t }, recipe.p) : sayTable(t);
          out.push({ ...base, key: `${key}, ${how}`, say, table: table(t) });
        }
      continue;
    }
    const m = recipe.model;
    const names: Record<string, string> = m.event ? { event: m.event.label } : {};
    const terms = new Map<string, any>();
    const put = (t: Term) => terms.set(termLabel(m.data, t, names), info(m.data, t));
    for (const c of m.cols) for (const t of [c.y, ...c.x]) (put(t), t.by && put(t.by), t.sq && put({ ...t, sq: undefined }), t.lag && put({ ...t, lag: undefined }));
    out.push({
      ...base, id: 'model', p: m, say: o.say, notes,
      model: {
        cols: o.model.cols.map((c: any, k: number) => ({ title: c.title, method: c.method, y: c.y, n: c.n, how: m.cols[k]?.method, yterm: m.cols[k] && info(m.data, m.cols[k].y), tau: m.cols[k]?.tau, speed: c.speed, coefs: c.coefs.map((x: any) => ({ label: x.label, beta: x.beta, p: x.p, ci: x.ci, say: x.say, term: terms.get(x.label) })) })),
        tests: o.model.tests.map((x: any) => ({ id: x.id, name: x.name, stat: x.stat, p: x.p, crit: x.crit, say: x.say, ok: x.ok })),
        paths: o.model.paths, gaps: columns(o.model.gaps), first: columns(o.model.tables?.[0]?.t),
      },
    });
  }
  if (!only) out.push(...grid());
  if (lang === 'keys') return keys(out);
  mkdirSync(OUT, { recursive: true });
  const ids = new Set(out.flatMap((x) => [...(x.table?.rows ?? []), ...(x.columns?.rows ?? []), ...(x.model?.gaps?.rows ?? [])].flatMap((r: any) => [r.country, r.item, r.id, ...String(r.id).split('|')])).concat(out.flatMap((x) => [...(x.p?.countries ?? []), x.p?.partner, ...(x.p?.partners ?? [])])));
  const forms = Object.fromEntries([...ids].filter((i) => i && /^([A-Z]{3}|[gu]:.+|S19)$/.test(i)).map((i) => [i, { n: countryLabel(i), g: countryLabel(i, 'g'), w: countryLabel(i, 'w'), to: countryLabel(i, 'to') }]));
  writeFileSync(join(OUT, `words.${lang}.json`), JSON.stringify({ forms, items: out }));
  console.log(`${out.length} наборов фраз`);
}

/** Список того, что обязано быть в выгрузке. words.py сверяется с ним: пропажу, одинаковую в обоих языках, иначе не увидеть */
function keys(out: any[]) {
  const all = new Set(out.map((x) => x.key));
  const plain = out.map((x) => x.key).filter((k) => !/, (?:наоборот|без изменений|почти без изменений|без последних лет)$/.test(k));
  const twice = (k: string) => all.has(`${k}, наоборот`);
  const models = Object.fromEntries(out.filter((x) => x.model).map((x) => [x.key, { coefs: x.model.cols.map((c: any) => c.coefs.length), tests: x.model.tests.map((t: any) => t.id).filter((i: string) => !i.startsWith('jo')) }]));
  writeFileSync(join(HERE, 'specs/words-keys.json'), JSON.stringify({ plain: plain.filter((k) => !twice(k)), twisted: plain.filter(twice), models }, null, 1) + '\n');
  console.log(`${plain.length} расчётов в списке`);
}

/** Каждая переменная во всех видах, при всех знаках и рядом с порогами значимости */
function grid(): any[] {
  const out: any[] = [];
  const betas = [-7, -1.2, -0.3, -0.004, 0.004, 0.3, 0.69, 1.2, 7];
  const ps = [0.0004, 0.00996, 0.03, 0.0496, 0.0504, 0.0996, 0.1004, 0.5, 0.998];
  const WAYS: [SayContext['data'], SayContext['method'], Term][] = [
    ['pairs', 'ppml', { v: 'v' }], ['pairs', 'ols', { v: 'v', ln: true }], ['pairs', 'ols', { v: 'v' }],
    ['panel', 'ols', { v: 'NE.TRD.GNFS.ZS', ln: true }], ['panel', 'ols', { v: 'NY.GDP.PCAP.KD.ZG' }], ['panel', 'fd', { v: 'NE.TRD.GNFS.ZS', ln: true, d: true }],
    ['series', 'ols', { v: 'cbr.m', ln: true, d: true }], ['series', 'ols', { v: 'cbr.b' }],
  ];
  for (const [data, method, y] of WAYS) {
    const items: any[] = [];
    VARS[data].forEach((v, n) => {
      const kinds: Term[] = v.dummy ? [{ v: v.id }] : [{ v: v.id }, ...(v.log ? [{ v: v.id, ln: true }, { v: v.id, ln: true, d: true }] : []), { v: v.id, lag: 1 }, { v: v.id, d: true }];
      // Коэффициент при переменной с крупным шагом мал: иначе вышло бы «в миллиард раз», чего в настоящих моделях нет
      kinds.forEach((t, k) => betas.map((b) => b / (t.ln ? 1 : (v.size ?? 1))).forEach((beta, i) => {
        const p = ps[(n + k + i) % ps.length];
        items.push({ label: termLabel(data, t), beta, p, ci: [beta, beta], term: info(data, t), say: sayCoef({ data, method, y }, t, { beta, p }) || undefined });
      }));
    });
    out.push({ key: `сетка коэффициентов: ${data}, ${method}, ${termLabel(data, y)}`, id: 'model', p: { data }, say: [], notes: [], model: { cols: [{ how: method, yterm: info(data, y), coefs: items }], tests: [], step: true } });
  }
  const y: Term = { v: 'v', ln: true };
  out.push({ key: 'сетка квантилей', id: 'model', p: { data: 'pairs' }, say: [], notes: [], model: { tests: [], cols: [{ how: 'qr', tau: 0.25, yterm: info('pairs', y), coefs: ['dist', 'contig', 'gdp_o'].flatMap((v) => betas.map((beta, i) => {
    const [t, p]: [Term, number] = [{ v, ...(v === 'contig' ? {} : { ln: true }) }, ps[i]];
    return { label: termLabel('pairs', t), beta, p, ci: [beta, beta], term: info('pairs', t), say: sayQuantile({ data: 'pairs', method: 'qr', y }, t, { beta, p }, 0.25) };
  })) }] } });
  const last: Term = { v: 'NE.TRD.GNFS.ZS', ln: true };
  out.push({ key: 'сетка прошлых значений', id: 'model', p: { data: 'panel' }, say: [], notes: [], model: { tests: [], cols: [{ how: 'gmm', yterm: info('panel', last), coefs: [-1.2, -0.4, 0.1, 0.45, 0.8, 0.96, 1.05].flatMap((beta, i) => [0.02, 0.2].map((se) => {
    const x: any = { name: 'l', label: termLabel('panel', { ...last, lag: 1 }), beta, se, stat: 0, p: ps[(i * 2) % 5], ci: [beta - 1.96 * se, beta + 1.96 * se] };
    return { ...x, term: info('panel', { ...last, lag: 1 }), say: sayPast(x) };
  })) }] } });
  out.push({ key: 'сетка p-value', id: 'p', say: ps.concat([0.05, 0.1, 0.01, 0.0095, 0.04951, 0.09951, 0.9951, 0.00999]).map(pText), values: ps.concat([0.05, 0.1, 0.01, 0.0095, 0.04951, 0.09951, 0.9951, 0.00999]) });
  return out;
}

await main();

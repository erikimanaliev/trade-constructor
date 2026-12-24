/** Прогоняет список рецептов движком сайта: вход JSON [{key, id, p}|{key, recipe}], выход JSON {key: ответ}. */
import { readFileSync, writeFileSync } from 'node:fs';
import { INDICATOR } from '../../src/engine/catalog';
import { runRecipe } from '../../src/engine/run';
import { diskStore } from '../node-store';
const [inp, out] = process.argv.slice(2);
const store = diskStore();
const res: Record<string, unknown> = {};
const num = (a: any) => Array.from(a as ArrayLike<number>, (x) => (Number.isFinite(x) ? x : null));
for (const r of JSON.parse(readFileSync(inp, 'utf8'))) {
  try {
    const ind: any = r.id ? INDICATOR.get(r.id) : undefined;
    const recipe = r.recipe ?? { v: 1, mode: 'indicator', id: r.id, p: { ...ind.defaults, ...r.p }, view: { chart: ind.chart } };
    const { outcome: o } = (await runRecipe(store, recipe)) as any;
    const t = o.table, c = o.columns, w = t?.axis.labels.length ?? 0, k = c?.cols.length ?? 0;
    res[r.key] = {
      title: o.title, say: o.say, notes: o.notes, records: o.records, gaps: o.gaps, steps: Object.fromEntries(Object.entries(o.steps).map(([a, b]: any) => [a, b.text])),
      ...(t ? { unit: t.unit, axis: t.axis.labels, rows: t.rows, y: num(t.y) } : {}),
      ...(c ? { cols: c.cols, sort: c.sort, crows: c.rows, cy: num(c.y), texts: c.texts } : {}),
      ...(o.model ? { model: { cols: o.model.cols, tests: o.model.tests, paths: o.model.paths, gaps: o.model.gaps && { ...o.model.gaps, y: num(o.model.gaps.y) }, total: o.model.data.total ?? o.model.data.rows.length } } : {}),
    };
  } catch (e) { res[r.key] = { error: (e as Error).message, hint: (e as any).hint }; }
}
writeFileSync(out, JSON.stringify(res, (_, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v)));
console.log(Object.keys(res).length, 'рецептов, ошибок', Object.values(res).filter((x: any) => x.error).length);

/** Печатает описание каждого показателя так, как его видит читатель сайта: без чтения кода расчёта. */
import { writeFileSync } from 'node:fs';
import { INDICATORS } from '../../src/engine/catalog';
import { runRecipe } from '../../src/engine/run';
import { diskStore } from '../node-store';

const store = diskStore();
const plainF = (f: any): string => {
  if (f == null) return '';
  if (typeof f === 'string') return f;
  if (Array.isArray(f)) return f.map(plainF).join(' ');
  return JSON.stringify(f);
};
const out: any[] = [];
for (const ind of INDICATORS as any[]) {
  const d: any = {
    id: ind.id, group: ind.group, name: ind.name, short: ind.short, aka: ind.aka, what: ind.what, when: ind.when,
    limits: ind.limits, refs: ind.refs, where: ind.where, formula: plainF(ind.formula), controls: ind.controls, defaults: ind.defaults, bands: ind.bands, chart: ind.chart, sources: ind.sources,
    hasSheet: !!ind.sheet, hasCompute: !!ind.compute,
  };
  if (ind.sheet) d.sheet = ind.sheet(ind.defaults);
  try {
    const { outcome: o } = await runRecipe(store, { v: 1, view: { chart: ind.chart }, mode: 'indicator', id: ind.id, p: ind.defaults } as any);
    d.outcome = { title: o.title, say: o.say, notes: o.notes, steps: o.steps, method: { ...o.method, formulas: o.method.formulas.map((x: any) => ({ title: x.title, f: plainF(x.f) })) }, records: o.records, gaps: o.gaps, bands: o.bands };
  } catch (e) { d.error = String((e as Error).stack); }
  out.push(d);
}
writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log(out.length, out.map((x) => x.id).join(' '));

/**
 * Считает показатели каталога и пресеты тем же движком, что и сайт, и кладёт ответы в JSON.
 * Эти ответы проверяет независимый код на Python: pipeline/crosscheck.
 *
 *   npx tsx scripts/dump-results.ts куда/результаты.json [id показателя ...]
 */
import { writeFileSync } from 'node:fs';
import { INDICATORS } from '../src/engine/catalog';
import { runRecipe } from '../src/engine/run';
import { diskStore } from './node-store';

const [out, ...only] = process.argv.slice(2);
const store = diskStore();
const all: Record<string, unknown> = {};
let bad = 0;
for (const ind of INDICATORS) {
  if (only.length && !only.includes(ind.id)) continue;
  const began = Date.now();
  try {
    const { outcome: o } = await runRecipe(store, { v: 1, view: { chart: ind.chart }, mode: 'indicator', id: ind.id, p: ind.defaults });
    const t = o.table;
    const c = o.columns;
    all[ind.id] = {
      title: o.title,
      say: o.say,
      params: ind.defaults,
      notes: o.notes.map((n) => `${n.level}: ${n.title}`),
      records: o.records,
      ...(t ? { axis: t.axis.labels, unit: t.unit, rows: t.rows.map((r, i) => ({ id: r.id, label: r.label, y: Array.from(t.y.subarray(i * t.axis.labels.length, (i + 1) * t.axis.labels.length), (v) => (Number.isFinite(v) ? v : null)) })) } : {}),
      ...(c ? { cols: c.cols.map((x) => x.id), sort: c.sort, table: c.rows.map((r, i) => ({ id: r.id, label: r.label, v: Array.from(c.y.subarray(i * c.cols.length, (i + 1) * c.cols.length), (v) => (Number.isFinite(v) ? v : null)) })) } : {}),
    };
    console.log(`\n== ${ind.id} (${Date.now() - began} мс, ${t ? `${t.rows.length}×${t.axis.labels.length} ${t.unit.k}` : `${c?.rows.length}×${c?.cols.length}`})\n${o.title}\n   ${o.say.join('\n   ')}\n   ${o.notes.map((n) => `[${n.level}] ${n.title}`).join('; ')}`);
  } catch (e) {
    bad++;
    console.log(`\n!! ${ind.id}: ${(e as Error).message}\n${(e as Error).stack?.split('\n').slice(1, 4).join('\n')}`);
  }
}
if (out && out !== '-') writeFileSync(out, JSON.stringify(all));
if (bad) process.exitCode = 1;

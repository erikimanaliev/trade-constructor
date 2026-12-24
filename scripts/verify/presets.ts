/** Полный ответ сайта по каждому готовому расчёту: числа, выводы, предупреждения, методика. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { runRecipe } from '../../src/engine/run';
import { PRESETS } from '../../src/presets';
import { diskStore } from '../node-store';
const store = diskStore();
const dir = process.argv[2];
const plain = (_: string, v: any) => (ArrayBuffer.isView(v) ? Array.from(v as any, (x: number) => (Number.isFinite(x) ? x : null)) : typeof v === 'number' && !Number.isFinite(v) ? null : v);
mkdirSync(dir, { recursive: true });
for (const p of PRESETS) {
  const { outcome } = await runRecipe(store, p.recipe);
  const o: any = outcome;
  if (o.model) o.model.data = { ...o.model.data, rows: o.model.data.rows.slice(0, 50) };
  writeFileSync(`${dir}/${p.id}.json`, JSON.stringify({ preset: p, outcome: o }, plain));
}
console.log('ok', PRESETS.length);

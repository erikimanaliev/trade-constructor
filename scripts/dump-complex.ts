/**
 * Считает сложные показатели на настоящих данных и пишет ответы в JSON для независимой сверки:
 *   npx tsx scripts/dump-complex.ts <папка>
 *   python -I pipeline/crosscheck/complex_check.py --dump <папка> --raw <HS12.parquet> --wb data/wb
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPLEX_INDICATORS } from '../src/engine/catalog/complex';
import type { Params } from '../src/engine/recipe';
import { diskStore } from './node-store';

/** Что проверяем кроме настроек по умолчанию. */
const EXTRA: Record<string, Partial<Params>[]> = {
  eci: [{ countries: ['all'], years: [2023, 2023] }, { countries: ['all'], years: [2012, 2012] }],
  space: [{ countries: ['RUS'], years: [2016, 2021] }, { countries: ['CHN'] }],
};

const out = process.argv[2];
const only = process.argv.slice(3);
if (!out) throw new Error('Укажите папку для ответов');
mkdirSync(out, { recursive: true });
const plain = (v: unknown) => JSON.stringify(v, (_, x) => (x instanceof Float64Array ? [...x].map((n) => (Number.isFinite(n) ? n : null)) : typeof x === 'number' && !Number.isFinite(x) ? null : x));

for (const ind of COMPLEX_INDICATORS) {
  if (only.length && !only.includes(ind.id)) continue;
  for (const [n, more] of [{}, ...(EXTRA[ind.id] ?? [])].entries()) {
    const p = { ...ind.defaults, ...more } as Params;
    const start = performance.now();
    try {
      const r = await ind.compute!(diskStore(), p);
      const ms = Math.round(performance.now() - start);
      const say = ind.say?.(r, p) ?? [];
      writeFileSync(join(out, `${ind.id}.${n}.json`), plain({ id: ind.id, p, title: ind.title(p), say, ms, ...r }));
      console.log(`${ind.id}.${n}  ${ms} мс  записей ${r.records}  строк ${(r.table ?? r.columns)!.rows.length}`);
      if (process.env.SHOW) console.log('  ' + [ind.title(p), ...say, ...Object.values(r.steps ?? {}).map((s) => `· ${s.text}`), ...r.notes.map((x) => `[${x.level}] ${x.title}: ${x.text}`)].join('\n  '));
    } catch (e) {
      console.log(`${ind.id}.${n}  ошибка: ${(e as Error).message} ${(e as { hint?: string }).hint ?? ''}`);
      if (process.env.SHOW) console.log((e as Error).stack);
    }
  }
}

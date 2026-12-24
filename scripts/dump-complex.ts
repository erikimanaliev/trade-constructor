/**
 * Считает сложные показатели на настоящих данных и пишет ответы в JSON для независимой сверки:
 *   npx tsx scripts/dump-complex.ts <папка>
 *   python -I pipeline/crosscheck/complex_check.py --dump <папка> --raw <HS12.parquet> --wb data/wb
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPLEX_INDICATORS } from '../src/engine/catalog/complex';
import type { Params } from '../src/engine/recipe';
import type { Store } from '../src/engine/data/store';
import { diskStore, resolveData } from './node-store';

/** Что проверяем кроме настроек по умолчанию. */
const EXTRA: Record<string, Partial<Params>[]> = {
  cms: [
    { countries: ['RUS', 'KAZ', 'UZB', 'KGZ', 'ARM', 'AZE', 'CHN'] },
    { countries: ['CHN'], by: 'partner', variant: 'rivals' },
    { countries: ['RUS'], by: 'product', years: [2012, 2021] },
    { countries: ['TUR', 'VNM', 'CHN'], years: [2012, 2024] },
    { countries: ['KAZ'], exceptProducts: ['27'], years: [2012, 2024] },
  ],
  dependence: [
    { by: 'total', years: [2012, 2024] },
    { countries: ['KAZ', 'KGZ', 'CHN'], level: 4, variant: 'ec', partner: 'world', years: [2024, 2024] },
    { countries: ['RUS', 'KAZ', 'KGZ', 'UZB', 'ARM'], by: 'total', partner: 'CHN', years: [2012, 2024] },
    { countries: ['BLR'], by: 'total', years: [2015, 2024], n: 70 },
  ],
  eci: [{ countries: ['all'], years: [2023, 2023] }, { countries: ['all'], years: [2012, 2012] }],
  corridor: [{ countries: ['g:cis'], variant: 'countries' }, { countries: ['KAZ'], level: 6, years: [2017, 2024], base: 2019 }],
  iit: [{ by: 'product' }, { countries: ['BLR', 'KAZ', 'ARM', 'KGZ', 'UZB'], variant: 'gl' }, { countries: ['CHN'], partner: 'world', n: 25 }],
  mapping: [{ countries: ['RUS'], level: 6, years: [2019, 2024] }, { countries: ['VNM'], level: 6, years: [2012, 2023] }, { countries: ['UZB'], level: 2, years: [2017, 2024], exceptProducts: ['71'] }],
  network: [{ flow: 'm', countries: ['all'], years: [2012, 2021], n: 10 }, { products: ['b:mineral'], years: [2024, 2024], n: 0 }],
  space: [{ countries: ['RUS'], years: [2016, 2021] }, { countries: ['CHN'] }],
};

const out = process.argv[2];
const only = process.argv.slice(3);
if (!out) throw new Error('Укажите папку для ответов');
mkdirSync(out, { recursive: true });
const plain = (v: unknown) => JSON.stringify(v, (_, x) => (x instanceof Float64Array ? [...x].map((n) => (Number.isFinite(n) ? n : null)) : typeof x === 'number' && !Number.isFinite(x) ? null : x));

/** Хранилище, которое помнит, сколько байт у него попросили: столько же загрузит браузер. */
function weighed(): { store: Store; mb: () => string } {
  const disk = diskStore();
  const size = new Map<string, number>();
  const note = (path: string) => size.set(path, statSync(resolveData(path), { throwIfNoEntry: false })?.size ?? 0);
  return {
    store: { json: (p) => (note(p), disk.json(p)), parquet: (p) => (note(p), disk.parquet(p)), has: disk.has },
    mb: () => `${([...size.values()].reduce((a, b) => a + b, 0) / 1e6).toFixed(1)} МБ, файлов ${size.size}`,
  };
}

for (const ind of COMPLEX_INDICATORS) {
  if (only.length && !only.includes(ind.id)) continue;
  for (const [n, more] of [{}, ...(EXTRA[ind.id] ?? [])].entries()) {
    const p = { ...ind.defaults, ...more } as Params;
    const { store, mb } = weighed();
    const start = performance.now();
    try {
      const r = await ind.compute!(store, p);
      const ms = Math.round(performance.now() - start);
      const say = ind.say?.(r, p) ?? [];
      writeFileSync(join(out, `${ind.id}.${n}.json`), plain({ id: ind.id, p, title: ind.title(p), say, ms, ...r }));
      console.log(`${ind.id}.${n}  ${ms} мс  ${mb()}  записей ${r.records}  строк ${(r.table ?? r.columns)!.rows.length}`);
      if (process.env.SHOW) console.log('  ' + [ind.title(p), ...say, ...Object.values(r.steps ?? {}).map((s) => `· ${s.text}`), ...r.notes.map((x) => `[${x.level}] ${x.title}: ${x.text}`)].join('\n  '));
    } catch (e) {
      console.log(`${ind.id}.${n}  ошибка: ${(e as Error).message} ${(e as { hint?: string }).hint ?? ''}`);
      if (process.env.SHOW) console.log((e as Error).stack);
    }
  }
}

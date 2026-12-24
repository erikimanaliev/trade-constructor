/** Регрессии с тремя наборами эффектов на всех парах стран BACI: время и числа для сверки, см. pipeline/crosscheck/fit_real.py. */
import { readFileSync } from 'node:fs';
import { decodeParquet } from '../src/engine/data/store';
import type { Cov, FitInput } from '../src/engine/stats/api';
import { fit } from '../src/engine/stats/fit';

const b = readFileSync(process.argv[2]);
const d = await decodeParquet(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
const n = d.v.length;
const key = (f: (r: number) => number) => Float64Array.from({ length: n }, (_, r) => f(r));
const pair = key((r) => d.i[r] * 1000 + d.j[r]);
const fe = [
  { name: 'it', id: key((r) => d.i[r] * 10000 + d.t[r]) },
  { name: 'jt', id: key((r) => d.j[r] * 10000 + d.t[r]) },
  { name: 'ij', id: pair },
];
const x = ['fta', 'eaeu', 'sanction', 'dist_t', 'contig_t'].map((name) => ({ name, v: Float64Array.from(d[name]) }));
const covs: Record<string, Cov> = { ij: { kind: 'cluster', by: [pair] }, 'i+j': { kind: 'cluster', by: [d.i, d.j] }, hc1: { kind: 'hc1' }, classic: { kind: 'classic' } };
const only = process.argv[3]?.split(',') ?? ['ols', 'ppml'];
const out: Record<string, unknown> = {};
for (const method of only as ('ols' | 'ppml')[]) {
  // ln 0 = -Infinity: такие строки fit() отбрасывает сам
  const y = Float64Array.from(d.v, method === 'ols' ? Math.log : (v) => v);
  const run = (cov: Cov) => fit({ y, x, fe, method, cov } satisfies FitInput);
  const t0 = performance.now();
  const r = run(covs.ij);
  const ms = performance.now() - t0;
  const se: Record<string, number[]> = { ij: r.se };
  if (process.argv[4] !== 'quick') for (const c of ['i+j', 'hc1', 'classic']) se[c] = run(covs[c]).se;
  out[method] = { names: r.names, beta: r.beta, se, n: r.n, singletons: r.singletons, separated: r.separated, ms, iterations: r.iterations, r2: r.r2, clusters: r.clusters };
  process.stderr.write(`${method}: n=${r.n} одиночек ${r.singletons}, отделённых ${r.separated}, ${(ms / 1000).toFixed(1)} с, шагов ${r.iterations}, память ${(process.memoryUsage().rss / 1e6).toFixed(0)} МБ\n`);
}
process.stdout.write(JSON.stringify(out));

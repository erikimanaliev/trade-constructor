/**
 * Считает набор моделей движком сайта на настоящих данных и складывает ответы в папку.
 * pipeline/crosscheck/model_check.py собирает те же выборки заново из исходных архивов,
 * считает их в pyfixest, linearmodels и statsmodels и сравнивает, а ещё запускает сгенерированный код.
 *
 *   npx tsx scripts/dump-models.ts <папка> [имя модели ...]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { modelCsv, runModel } from '../src/engine/model';
import type { ModelColumn, ModelSpec, Term } from '../src/engine/recipe';
import { diskStore } from './node-store';

const ln = (v: string): Term => ({ v, ln: true });
const V = (...ids: string[]): Term[] => ids.map((v) => ({ v }));
const trade: Term = { v: 'v' };
const lnTrade = ln('v');
const masses = [ln('gdp_o'), ln('gdp_d')];
const ties = [ln('dist'), ...V('contig', 'lang', 'colony', 'fta', 'exussr')];
const col = (c: Partial<ModelColumn> & Pick<ModelColumn, 'y' | 'x'>): ModelColumn => ({ method: 'ols', fe: [], se: 'hc1', ...c });

export const SPECS: Record<string, ModelSpec> = {
  /** Гравитация одного года: МНК, PPML и оба с эффектами стран */
  gravity2019: {
    data: 'pairs',
    sample: { years: [2019, 2019] },
    cols: [
      col({ y: lnTrade, x: [...masses, ...ties] }),
      col({ y: trade, x: [...masses, ...ties], method: 'ppml' }),
      col({ y: lnTrade, x: ties, fe: ['i', 'j'], se: 'cluster' }),
      col({ y: trade, x: ties, method: 'ppml', fe: ['i', 'j'], se: 'cluster' }),
    ],
  },
  /** Соглашения и ЕАЭС: эффекты экспортёр-год, импортёр-год и пары */
  gravityPanel: {
    data: 'pairs',
    sample: { years: [2012, 2024] },
    cols: [
      col({ y: trade, x: [...ties, ...V('eaeu', 'wto')], method: 'ppml', fe: ['it', 'jt'], se: 'cluster', cluster: ['ij'] }),
      col({ y: lnTrade, x: V('fta', 'eaeu', 'wto'), fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] }),
      col({ y: trade, x: V('fta', 'eaeu', 'wto'), method: 'ppml', fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] }),
    ],
  },
  /** Поставки Китая в СНГ после 2022 года */
  chinaCis: {
    data: 'pairs',
    sample: { years: [2015, 2024] },
    event: { year: 2022, from: ['CHN'], to: ['g:cis'], label: 'Китай в СНГ после 2022 года' },
    cols: [
      col({ y: lnTrade, x: V('event'), fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] }),
      col({ y: trade, x: V('event'), method: 'ppml', fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] }),
    ],
  },
};

if (process.argv[1]?.endsWith('dump-models.ts')) {
  const dir = process.argv[2];
  mkdirSync(dir, { recursive: true });
  const only = process.argv.slice(3);
  const store = diskStore();
  for (const [name, spec] of Object.entries(SPECS)) {
    if (only.length && !only.includes(name)) continue;
    const t = performance.now();
    const out = await runModel(store, spec);
    const ms = performance.now() - t;
    writeFileSync(join(dir, `${name}.json`), JSON.stringify({ spec, out }, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : typeof v === 'number' && !Number.isFinite(v) ? null : v)));
    writeFileSync(join(dir, `${name}.csv`), (await modelCsv(store, spec)).join(''));
    for (const [k, code] of Object.entries(out.model!.code)) writeFileSync(join(dir, `${name}.${{ py: 'py', r: 'R', stata: 'do' }[k]}`), code);
    process.stderr.write(`${name}: ${(ms / 1000).toFixed(1)} с, ${(process.memoryUsage().rss / 1e6).toFixed(0)} МБ, столбцы ${out.model!.cols.map((c) => c.n).join(' / ')}\n`);
  }
}

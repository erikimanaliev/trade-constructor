import type { ExportMeta } from '@/export/sources';
import type { FileKind, FileOut } from '@/export';
import { httpStore } from './data/store';
import type { Explained } from './lang/explain';
import { storeOf } from './long';
import type { Outcome } from './outcome';
import type { Recipe } from './recipe';
import { explainPoint, runRecipe, type Done } from './run';
import type { Swap } from './swap';

export interface Picture {
  png: Uint8Array;
  width: number;
  height: number;
}

export type Ask =
  | { do: 'run'; recipe: Recipe }
  | { do: 'explain'; recipe: Recipe; row: string; period: string }
  | { do: 'file'; recipe: Recipe; kind: FileKind; meta: ExportMeta; chart?: Picture };

export type Answer = Outcome | Explained | FileOut;

export interface Fail {
  name: string;
  message: string;
  what?: string;
  hint?: string;
  status?: number;
  path?: string;
  at?: number;
  len?: number;
  block?: string;
  swap?: Swap[];
}

export interface Reply {
  id: number;
  ok?: Answer;
  progress?: string;
  fault?: Fail;
}

/** Ошибка в виде простых полей: сам объект между воркером и страницей не передать. */
export function faultOf(e: unknown): Fail {
  const x = e as Fail;
  return { name: x?.name ?? 'Error', message: x?.message ?? String(e), what: x?.what, hint: x?.hint, status: x?.status, path: x?.path, at: x?.at, len: x?.len, block: x?.block, swap: x?.swap };
}

const keyOf = (r: Recipe) => JSON.stringify(r.mode === 'indicator' ? [r.id, r.p] : r.mode === 'formula' ? r.sheet : r.model);
/** Столько последних расчётов держим готовыми: для объяснений, выгрузки и шага назад */
const KEEP = 8;

export function open(base: string) {
  const store = httpStore(base);
  const done = new Map<string, Promise<Done>>();
  const get = (r: Recipe, progress?: (t: string) => void): Promise<Done> => {
    const key = keyOf(r);
    let d = done.get(key);
    if (d) done.delete(key);
    else {
      d = runRecipe(store, { ...r, title: undefined } as Recipe, progress);
      d.catch(() => done.delete(key));
    }
    done.set(key, d);
    if (done.size > KEEP) done.delete(done.keys().next().value!);
    return d.then((x) => (r.title ? { ...x, outcome: { ...x.outcome, title: r.title } } : x));
  };
  return {
    async answer(ask: Ask, progress?: (t: string) => void): Promise<Answer> {
      if (ask.do === 'run') return (await get(ask.recipe, progress)).outcome;
      if (ask.do === 'explain') return explainPoint(await get(ask.recipe), ask.row, ask.period);
      const d = await get(ask.recipe, progress);
      const { makeFile } = await import('@/export');
      return makeFile(ask.kind, { store: storeOf(store, ask.recipe), recipe: ask.recipe, outcome: d.outcome, sheet: d.sheet, run: d.run, meta: ask.meta, chart: ask.chart });
    },
  };
}

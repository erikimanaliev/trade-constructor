import type { ExportMeta } from '@/export/sources';
import type { FileKind, FileOut } from '@/export';
import type { Engine } from './api';
import type { Explained } from './lang/explain';
import type { Outcome } from './outcome';
import type { Recipe } from './recipe';
import type { Answer, Ask, Picture, Reply } from './session';
import { lang } from '@/i18n/t';

export interface Client extends Engine {
  file(r: Recipe, kind: FileKind, meta: ExportMeta, chart?: Picture, progress?: (t: string) => void): Promise<FileOut>;
}

type Wait = { ok(a: Answer): void; no(e: unknown): void; progress?: (t: string) => void };

/** Связь страницы с расчётами. Если браузер не даёт воркер, тот же код считает прямо на странице. */
export function connect(base: string): Client {
  const url = new URL(base, location.href).href;
  const waiting = new Map<number, Wait>();
  let worker: Worker | null | undefined;
  let last = 0;
  let here: Promise<{ answer(ask: Ask, progress?: (t: string) => void): Promise<Answer> }> | undefined;

  const local = (ask: Ask, progress?: (t: string) => void) => (here ??= import('./session').then((m) => m.open(url))).then((s) => s.answer(ask, progress));

  const start = () => {
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: lang() });
      w.onmessage = ({ data }: MessageEvent<Reply>) => {
        const x = waiting.get(data.id);
        if (!x) return;
        if (data.progress !== undefined) return x.progress?.(data.progress);
        waiting.delete(data.id);
        if (data.fault) x.no(data.fault);
        else x.ok(data.ok!);
      };
      // Воркер не загрузился: всё, что ждало ответа, считаем на странице
      w.onerror = () => {
        worker = null;
        const list = [...waiting.values()];
        waiting.clear();
        list.forEach((x) => x.no({ name: 'WorkerLost', message: '' }));
      };
      return w;
    } catch {
      return null;
    }
  };

  const ask = async (a: Ask, progress?: (t: string) => void): Promise<Answer> => {
    const fresh = worker === undefined;
    if (fresh) worker = start();
    if (!worker) return local(a, progress);
    const id = ++last;
    try {
      return await new Promise<Answer>((ok, no) => {
        waiting.set(id, { ok, no, progress });
        worker!.postMessage({ base: fresh ? url : undefined, id, ask: a });
      });
    } catch (e) {
      if ((e as Error).name === 'WorkerLost') return local(a, progress);
      throw e;
    }
  };

  return {
    run: (recipe, progress) => ask({ do: 'run', recipe }, progress) as Promise<Outcome>,
    explain: (recipe, row, period) => ask({ do: 'explain', recipe, row, period }) as Promise<Explained>,
    file: (recipe, kind, meta, chart, progress) => ask({ do: 'file', recipe, kind, meta, chart }, progress) as Promise<FileOut>,
  };
}

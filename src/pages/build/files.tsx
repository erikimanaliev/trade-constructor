import { DATA } from '@/config';
import type { FileKind } from '@/export';
import { heard, type Reporting } from '@/engine/data/reporting';
import { httpStore } from '@/engine/data/store';
import type { Outcome } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import { loadPassports, type ExportMeta } from '@/export/sources';
import { engine } from '@/ui/engine';
import { linkOf } from './address';

let passports: ReturnType<typeof loadPassports> | undefined;
let reporting: Promise<Reporting | null> | undefined;

export async function exportMeta(recipe: Recipe, out: Outcome): Promise<ExportMeta> {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((v) => String(v).padStart(2, '0')).join('-');
  const store = httpStore(new URL(DATA, location.href).href);
  const reported = await (reporting ??= store.json<Reporting>('refs/reporting.json').catch(() => null));
  return { link: linkOf(recipe), site: location.href.split('#')[0], date, passports: await (passports ??= loadPassports(store)), reporting: reported ? (out.long ? reported : heard(reported)).years : undefined };
}

export function give(name: string, mime: string, data: Uint8Array | string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Собирает файл и отдаёт его браузеру. Картинку рисуем на странице, остальное считает движок. */
export async function download(kind: FileKind | 'png' | 'svg', recipe: Recipe, out: Outcome, meta: ExportMeta): Promise<void> {
  const { picture } = await import('./picture');
  if (kind === 'png' || kind === 'svg') {
    const { fileName } = await import('@/export');
    const p = await picture(recipe, out, meta);
    if (!p) throw new Error('у этого ответа нет графика');
    return give(fileName(out.title, meta.date, kind), kind === 'png' ? 'image/png' : 'image/svg+xml', kind === 'png' ? await p.png() : p.svg);
  }
  let chart;
  if (kind === 'docx') {
    const p = await picture(recipe, out, meta).catch(() => null);
    if (p) chart = { png: await p.png(), width: p.width, height: p.height };
  }
  const file = await engine.file(recipe, kind, meta, chart);
  give(file.name, file.mime, file.data);
}

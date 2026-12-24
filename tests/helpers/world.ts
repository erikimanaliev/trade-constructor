import type { Columns, Store } from '@/engine/data/store';
import { CODES, miniFiles, miniStore, type Row } from './mini';

/**
 * Маленький мир для сложных показателей: те же файлы, что в mini, но со своей торговлей, населением и доходом.
 * Пороги отбора стран и товаров настоящие, поэтому суммы здесь в миллионах тысяч долларов.
 */
export interface World {
  /** Кто отчитался за год. Если не задано, отчитались все */
  reported?: Record<number, string[]>;
  people?: Record<string, number>;
  income?: Record<string, number>;
  extra?: Record<string, Columns | object>;
}

const flat = (v: Record<string, number>) => ({ from: 2010, to: 2016, v: Object.fromEntries(Object.entries(v).map(([iso, x]) => [iso, Array(7).fill(x)])) });

export function worldStore(rows: Row[], w: World = {}): Store & { asked: string[] } {
  const files = miniFiles(rows);
  const years = rows.map((r) => r[3]);
  const [from, to] = [2012, Math.max(...years)];
  const all = Object.keys(CODES);
  files.set('baci/meta.json', { version: 'mini', hs: 'HS2012', years: [from, to], baseYear: 2012 });
  files.set('refs/reporting.json', {
    years: Object.fromEntries(Array.from({ length: to - from + 1 }, (_, t) => [from + t, (w.reported?.[from + t] ?? all).map((i) => CODES[i])])),
  });
  files.set('wb/SP.POP.TOTL.json', flat(w.people ?? Object.fromEntries(all.map((i) => [i, 5e6]))));
  files.set('wb/NY.GDP.PCAP.PP.KD.json', flat(w.income ?? Object.fromEntries(all.map((i, n) => [i, 10000 * (n + 1)]))));
  for (const [path, v] of Object.entries(w.extra ?? {})) files.set(path, v);
  return miniStore(files);
}

/** Строка торговли без веса: [экспортёр, импортёр, товар, год, млн долларов] */
export const trade = (from: string, to: string, k: number, year: number, millions: number, tons = 0): Row => [from, to, k, year, millions * 1000, tons];

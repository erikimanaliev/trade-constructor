import { useEffect, useMemo, useState } from 'react';
import { DATA } from '@/config';
import { heard, type Reporting } from '@/engine/data/reporting';
import { MAIN_FROM } from '@/engine/long';
import type { Swap } from '@/engine/swap';
import { toldAll } from '@/i18n/data';
import { en } from '@/i18n/t';

/** Файлы, которые нужны самой странице, а не расчётам: паспорта источников, сверка, названия товаров. */
const cache = new Map<string, Promise<unknown>>();

export function load<T>(path: string, base = DATA): Promise<T> {
  let p = cache.get(path) as Promise<T> | undefined;
  if (!p) {
    p = fetch(base + path).then((r) => {
      // Сервер разработки на отсутствующий файл отдаёт страницу, поэтому смотрим и на тип ответа
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error(String(r.status));
      return r.json() as Promise<T>;
    });
    cache.set(path, p);
    p.catch(() => cache.delete(path));
  }
  return p;
}

/** undefined: грузится, null: файла нет */
export function useFile<T>(path: string | null, base?: string): T | null | undefined {
  const [state, set] = useState<{ path: string | null; v: T | null | undefined }>({ path: null, v: undefined });
  useEffect(() => {
    if (!path) return;
    let live = true;
    load<T>(path, base).then(
      (v) => live && set({ path, v }),
      () => live && set({ path, v: null }),
    );
    return () => void (live = false);
  }, [path, base]);
  return state.path === path ? state.v : undefined;
}

export type Names6 = Record<string, [string, number?]>;
/** Полные названия товаров по шести знакам: отдельный файл на каждую группу. */
export const useNames6 = (chapter: string | null) => useFile<{ h4: Record<string, string>; h6: Names6 }>(chapter && `refs/names${en() ? '-en' : ''}/${chapter}.json`);

export interface SourceInfo {
  version?: string;
  released: string;
  checked: string;
  period: [string, string];
  /** Годовые отчёты, если они за другие годы, чем месячные */
  years?: [string, string];
  records: number;
  next?: string;
}
export const useSources = () => useFile<{ sources: Record<string, SourceInfo> }>('sources.json')?.sources;

export interface BaciMeta {
  version: string;
  years: [number, number];
  built: string;
  rows: number;
  /** Длинный ряд в кодах 1992 года. Его может не быть: тогда сайт работает только с основным */
  long?: { hs: string; years: [number, number]; rows: number };
}
export const useBaci = () => useFile<BaciMeta>('baci/meta.json');
/** Годы, которые можно выбрать: оба ряда BACI вместе */
export function useBaciYears(): [number, number] {
  const m = useBaci();
  return m ? [m.long?.years[0] ?? m.years[0], m.years[1]] : [2012, 2024];
}

/** Замены, которые можно выполнить: без длинного ряда в данных его не предлагаем */
export function usePossible(): (list?: Swap[]) => Swap[] {
  const long = !!useBaci()?.long;
  return (list = []) => (long ? list : list.filter((s) => !s.long && s.years[0] >= MAIN_FROM));
}

/** Какие страны сами отчитались за год. Остальные годы собраны по отчётам партнёров. В длинный ряд входят и отчёты в старых кодах. */
export const useReporting = (long = false) => {
  const r = useFile<Reporting>('refs/reporting.json');
  return useMemo(() => r && (long ? r : heard(r)).years, [r, long]);
};

export interface CheckRow {
  what: string;
  ours: string;
  theirs: string;
  diff: string;
  ok: boolean;
  source: string;
  url?: string;
  note?: string;
}
export interface Checks {
  date: string;
  groups: { title: string; text?: string; rows: CheckRow[] }[];
  notChecked?: string[];
}
export const useChecks = () => {
  const v = useFile<Checks>('checks.json');
  return useMemo(() => toldAll(v), [v]);
};

/** Маленькие графики на стартовой странице: посчитаны заранее тем же движком. */
export interface Preview {
  title: string;
  spark?: number[][] | number[];
  bars?: { label: string; value: number }[];
  value?: string;
  /** К чему относится число: «Россия, 2024» */
  note?: string;
}
export const usePreviews = () => useFile<Record<string, Preview>>(en() ? 'previews.en.json' : 'previews.json', './');

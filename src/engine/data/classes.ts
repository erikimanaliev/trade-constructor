import { expandCountries, FOCUS } from '../refs';
import { width } from './grid';
import type { Store } from './store';
import { loadGrid, readMeta, type Flow } from './trade';
import { loadWorldProducts } from './world';

/** Группировки товаров: уровень технологий по Лаллу, сырьё по ЮНКТАД, назначение по BEC. Файл строит pipeline/classes.py */
export type Scheme = 'lall' | 'unctad' | 'bec';
/** Редакция ГС -> группировка -> класс -> начала кодов через пробел */
type File = Record<string, Record<Scheme, Record<string, string>>>;

export interface ClassQuery {
  scheme: Scheme;
  reporter: string;
  flow: Flow;
  years: [number, number];
  partners?: string[];
  exceptPartners?: string[];
}

export interface ByClass {
  /** Класс -> торговля по годам. NaN: о торговле за год не известно ничего */
  of: Map<string, Float64Array>;
  total: Float64Array;
  rows: number;
  /** Шести знаков нет: позиция из четырёх знаков разделена так же, как в мировой торговле */
  rough: boolean;
}

/** По шестизначному коду говорит, в каком классе товар. */
export async function classifier(store: Store, scheme: Scheme): Promise<{ ids: string[]; of(hs6: string): string }> {
  const [file, meta] = await Promise.all([store.json<File>('refs/classes.json'), readMeta(store) as Promise<{ hs?: string }>]);
  const lists = (file[/\d{4}/.exec(meta.hs ?? '')?.[0] ?? '2012'] ?? file['2012'])[scheme];
  const at = new Map(Object.entries(lists).flatMap(([id, heads]) => heads.split(' ').filter(Boolean).map((h) => [h, id] as const)));
  return { ids: Object.keys(lists), of: (k) => at.get(k.slice(0, 2)) ?? at.get(k.slice(0, 4)) ?? at.get(k) ?? 'un' };
}

const deep = (tokens: string[]) => tokens.length > 0 && expandCountries(tokens).every((i) => FOCUS.includes(i));

/** Торговля страны, разложенная по классам. Для СНГ и Китая точно, для остальных по мировому составу каждой позиции. */
export async function loadByClass(store: Store, q: ClassQuery): Promise<ByClass> {
  // Назвали партнёра и тут же исключили: подробность зависит от тех, кто остался
  const no = new Set(expandCountries(q.exceptPartners ?? []));
  const exact = q.reporter === 'world' || deep([q.reporter]) || deep(expandCountries(q.partners ?? []).filter((i) => !no.has(i)));
  const { scheme, ...rest } = q;
  const [cls, g, world] = await Promise.all([
    classifier(store, scheme),
    loadGrid(store, { ...rest, by: 'product', level: exact ? 6 : 4 }),
    exact ? null : loadWorldProducts(store, { level: 6, years: q.years }),
  ]);
  const w = width(g);
  const of = new Map(cls.ids.map((id) => [id, Float64Array.from({ length: w }, (_, t) => (Number.isNaN(g.rest[t]) ? NaN : 0))]));
  const add = (id: string, t: number, v: number) => {
    const a = of.get(id)!;
    if (v) a[t] = (Number.isNaN(a[t]) ? 0 : a[t]) + v;
  };
  if (exact) {
    g.items.forEach((it, i) => {
      const id = cls.of(it.id);
      for (let t = 0; t < w; t++) add(id, t, g.y[i * w + t] || 0);
    });
  } else {
    // Мировая торговля каждой позиции: сколько в ней пришлось на каждый класс
    const parts = new Map<string, { all: Float64Array; by: Map<string, Float64Array> }>();
    world!.items.forEach((it, i) => {
      const head = it.id.slice(0, 4);
      const p = parts.get(head) ?? { all: new Float64Array(w), by: new Map() };
      parts.set(head, p);
      const id = cls.of(it.id);
      const b = p.by.get(id) ?? new Float64Array(w);
      p.by.set(id, b);
      for (let t = 0; t < w; t++) [p.all[t], b[t]] = [p.all[t] + world!.y[i * w + t], b[t] + world!.y[i * w + t]];
    });
    g.items.forEach((it, i) => {
      const p = parts.get(it.id);
      for (let t = 0; t < w; t++) {
        const v = g.y[i * w + t];
        if (v > 0 && p?.all[t]) for (const [id, b] of p.by) add(id, t, (v * b[t]) / p.all[t]);
      }
    });
  }
  const total = Float64Array.from({ length: w }, (_, t) => [...of.values()].reduce((s, a) => s + a[t], 0));
  return { of, total, rows: g.rows, rough: !exact };
}

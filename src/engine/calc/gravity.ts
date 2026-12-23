import type { Columns, Store } from '../data/store';
import { readReporting } from '../data/trade';
import { BROADS, BY_CODE, BY_ISO, GROUPS } from '../refs';
import { ols, ppml, type Fit } from '../stats/regression';

export type GravityVar = 'dist' | 'contig' | 'lang' | 'colony' | 'fta' | 'exussr' | 'eaeu';

export interface GravityQuery {
  year: number;
  /** Укрупнённые группы товаров, пусто значит все */
  goods: string[];
  method: 'ols' | 'ppml';
  /** Фиксированные эффекты экспортёра и импортёра */
  fe: boolean;
  vars: GravityVar[];
}

export interface GravityPair {
  from: string;
  to: string;
  /** тыс. долларов */
  fact: number;
  model: number;
  /** Факт к предсказанию */
  ratio: number;
  dist: number;
}

export interface GravityResult {
  fit: Fit;
  pairs: GravityPair[];
  countries: number;
  /** Пары с нулевой торговлей: в МНК с логарифмами не участвуют */
  zeros: number;
  /** Пары, о которых за этот год никто не отчитался: исключены */
  unknown: number;
}

interface Wb {
  from: number;
  to: number;
  v: Record<string, (number | null)[]>;
}

const members = (id: string) => new Set(GROUPS.find((g) => g.id === id)!.members.map((i) => BY_ISO.get(i)!.c));

export async function gravity(store: Store, q: GravityQuery): Promise<GravityResult> {
  const [flows, pairs, gdp, reporting] = await Promise.all([
    store.parquet(`baci/w/matrix/${q.year}.parquet`),
    store.parquet('gravity/pairs.parquet'),
    store.json<Wb>('wb/NY.GDP.MKTP.CD.json'),
    readReporting(store),
  ]);
  const goods = new Set(q.goods.map((id) => BROADS.findIndex((b) => b.id === id)));
  const value = new Map<number, number>();
  for (let r = 0; r < flows.v.length; r++) {
    if (goods.size && !goods.has(flows.g[r])) continue;
    const key = flows.i[r] * 1000 + flows.j[r];
    value.set(key, (value.get(key) ?? 0) + flows.v[r]);
  }
  const size = new Map<number, number>();
  for (const [iso, list] of Object.entries(gdp.v)) {
    const v = list[q.year - gdp.from];
    const c = BY_ISO.get(iso);
    if (c && v) size.set(c.c, v);
  }
  const reported = new Set(reporting.years[String(q.year)] ?? []);
  const exussr = members('exussr');
  const eaeu = members('eaeu');
  const seen = new Set<number>();
  const rows: { i: number; j: number; v: number; d: number; r: number }[] = [];
  let zeros = 0;
  let unknown = 0;
  for (let r = 0; r < pairs.i.length; r++) {
    const i = pairs.i[r];
    const j = pairs.j[r];
    if (!size.has(i) || !size.has(j)) continue;
    const v = value.get(i * 1000 + j) ?? 0;
    if (!v && !reported.has(i) && !reported.has(j)) {
      unknown++;
      continue;
    }
    if (!v) zeros++;
    if (!v && q.method === 'ols') continue;
    seen.add(i).add(j);
    rows.push({ i, j, v, d: pairs.dist[r], r });
  }
  const column = (f: (x: (typeof rows)[number]) => number) => Float64Array.from(rows, f);
  const flag = (name: keyof Columns) => column((x) => pairs[name][x.r]);
  const both = (s: Set<number>) => column((x) => (s.has(x.i) && s.has(x.j) ? 1 : 0));
  const make: Record<GravityVar, () => Float64Array> = {
    dist: () => column((x) => Math.log(x.d)),
    contig: () => flag('contig'),
    lang: () => flag('lang'),
    colony: () => flag('colony'),
    fta: () => flag('fta'),
    exussr: () => both(exussr),
    eaeu: () => both(eaeu),
  };
  const names: string[] = [...q.vars];
  const X = q.vars.map((v) => make[v]());
  if (!q.fe) {
    names.unshift('const', 'gdp_o', 'gdp_d');
    X.unshift(
      new Float64Array(rows.length).fill(1),
      column((x) => Math.log(size.get(x.i)!)),
      column((x) => Math.log(size.get(x.j)!)),
    );
  }
  const fe = q.fe ? [column((x) => x.i), column((x) => x.j)] : undefined;
  const fit = q.method === 'ols' ? ols(column((x) => Math.log(x.v)), X, { names, fe }) : ppml(column((x) => x.v), X, { names, fe });
  return {
    fit,
    pairs: rows
      .map((x, n) => {
        const model = q.method === 'ols' ? Math.exp(fit.fitted[n]) : fit.fitted[n];
        return { from: BY_CODE.get(x.i)!.i, to: BY_CODE.get(x.j)!.i, fact: x.v, model, ratio: x.v / model, dist: x.d };
      })
      .sort((a, b) => b.ratio - a.ratio),
    countries: seen.size,
    zeros,
    unknown,
  };
}

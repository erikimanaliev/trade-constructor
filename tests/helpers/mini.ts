import type { Columns, Store } from '@/engine/data/store';

/** Крошечная торговля для проверок: ответы можно посчитать на бумаге. [экспортёр, импортёр, товар, год, тыс. $, тонны] */
export type Row = [string, string, number, number, number, number];

export const CODES: Record<string, number> = { RUS: 643, CHN: 156, KGZ: 417, KAZ: 398, BLR: 112, DEU: 276, USA: 842 };

export const ROWS: Row[] = [
  // Китай -> Кыргызстан
  ['CHN', 'KGZ', 870323, 2012, 100, 10], ['CHN', 'KGZ', 870323, 2013, 400, 40], ['CHN', 'KGZ', 870323, 2014, 1000, 100],
  ['CHN', 'KGZ', 610910, 2012, 300, 30], ['CHN', 'KGZ', 610910, 2013, 300, 30], ['CHN', 'KGZ', 610910, 2014, 200, 20],
  // Кыргызстан -> Россия
  ['KGZ', 'RUS', 870323, 2013, 50, 5], ['KGZ', 'RUS', 870323, 2014, 600, 60],
  ['KGZ', 'RUS', 610910, 2012, 100, 10], ['KGZ', 'RUS', 610910, 2013, 100, 10], ['KGZ', 'RUS', 610910, 2014, 150, 15],
  ['KGZ', 'KAZ', 710812, 2012, 400, 1], ['KGZ', 'KAZ', 710812, 2013, 500, 1], ['KGZ', 'KAZ', 710812, 2014, 250, 1],
  // Китай -> Россия и Казахстан
  ['CHN', 'RUS', 870323, 2012, 500, 50], ['CHN', 'RUS', 870323, 2013, 700, 70], ['CHN', 'RUS', 870323, 2014, 2000, 200],
  ['CHN', 'KAZ', 851712, 2012, 200, 1], ['CHN', 'KAZ', 851712, 2013, 200, 1], ['CHN', 'KAZ', 851712, 2014, 400, 1],
  // Германия и США: остальной мир
  ['DEU', 'RUS', 870323, 2012, 1500, 80], ['DEU', 'RUS', 870323, 2013, 1300, 70], ['DEU', 'RUS', 870323, 2014, 500, 30],
  ['USA', 'DEU', 270900, 2012, 5000, 9000], ['USA', 'DEU', 270900, 2013, 5000, 9000], ['USA', 'DEU', 270900, 2014, 6000, 9500],
  // Беларусь -> Россия: только 2012, дальше стороны не отчитались
  ['BLR', 'RUS', 40610, 2012, 500, 100],
];

type Agg = Map<string, { key: number[]; v: number; q: number; n: number }>;

function sum(rows: Row[], key: (r: Row) => number[]): Agg {
  const m: Agg = new Map();
  for (const r of rows) {
    const k = key(r);
    const id = k.join('|');
    const c = m.get(id) ?? { key: k, v: 0, q: 0, n: 0 };
    c.v += r[4];
    c.q += r[5];
    c.n += 1;
    m.set(id, c);
  }
  return m;
}

function columns(agg: Agg, names: string[], extra: ('q' | 'n')[] = []): Columns {
  const list = [...agg.values()];
  const out: Columns = {};
  names.forEach((n, i) => (out[n] = Int32Array.from(list, (c) => c.key[i])));
  out.v = Int32Array.from(list, (c) => c.v);
  extra.forEach((e) => (out[e] = Int32Array.from(list, (c) => c[e])));
  return out;
}

export function miniFiles(rows: Row[] = ROWS): Map<string, Columns | object> {
  const f = new Map<string, Columns | object>();
  const h = (k: number) => Math.floor(k / 10000);
  const t = (y: number) => y - 2012;
  for (const iso of Object.keys(CODES)) {
    for (const flow of ['x', 'm'] as const) {
      const mine = rows.filter((r) => (flow === 'x' ? r[0] : r[1]) === iso);
      const other = (r: Row) => (flow === 'x' ? r[1] : r[0]);
      const dir = `baci/f/${iso}/${flow}`;
      f.set(`${dir}/products.parquet`, columns(sum(mine, (r) => [r[2], t(r[3])]), ['k', 't'], ['q', 'n']));
      f.set(`${dir}/partners.parquet`, columns(sum(mine, (r) => [CODES[other(r)], t(r[3])]), ['p', 't'], ['n']));
      f.set(`${dir}/partners-hs2.parquet`, columns(sum(mine, (r) => [CODES[other(r)], h(r[2]), t(r[3])]), ['p', 'h', 't']));
      for (const c of new Set(mine.map((r) => h(r[2]))))
        f.set(`${dir}/h/${String(c).padStart(2, '0')}.parquet`, columns(sum(mine.filter((r) => h(r[2]) === c), (r) => [r[2], CODES[other(r)], t(r[3])]), ['k', 'p', 't']));
      for (const p of new Set(mine.map(other)))
        f.set(`${dir}/p/${p}.parquet`, columns(sum(mine.filter((r) => other(r) === p), (r) => [r[2], t(r[3])]), ['k', 't'], ['q']));
    }
  }
  f.set('baci/w/products.parquet', columns(sum(rows, (r) => [r[2], t(r[3])]), ['k', 't']));
  f.set('baci/meta.json', { version: 'mini', hs: 'HS2012', years: [2012, 2014], baseYear: 2012 });
  f.set('refs/reporting.json', { years: { 2012: Object.values(CODES), 2013: [156, 417, 398, 276, 842], 2014: [156, 417, 398, 276, 842] } });
  return f;
}

/** Хранилище в памяти. Помнит, какие файлы у него просили. */
export function miniStore(files = miniFiles()): Store & { asked: string[] } {
  const asked: string[] = [];
  const get = (p: string) => {
    asked.push(p);
    const v = files.get(p);
    if (!v) throw new Error(`нет файла ${p}`);
    return v;
  };
  return {
    asked,
    json: async <T,>(p: string) => get(p) as T,
    parquet: async (p: string) => get(p) as Columns,
    has: async (p: string) => files.has(p),
  };
}

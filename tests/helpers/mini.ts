import type { Columns, Store } from '@/engine/data/store';
import { BROADS, COUNTRIES } from '@/engine/refs';

/** Крошечная торговля для проверок: ответы можно посчитать на бумаге. [экспортёр, импортёр, товар, год, тыс. $, тонны; 0 тонн значит, что вес неизвестен] */
export type Row = [string, string, number, number, number, number];

export const CODES: Record<string, number> = { RUS: 643, CHN: 156, KGZ: 417, KAZ: 398, BLR: 112, DEU: 276, USA: 842, ARM: 51 };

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

type Agg = Map<string, { key: number[]; v: number; q: number; n: number; w: number; u: number }>;

function sum(rows: Row[], key: (r: Row) => number[]): Agg {
  const m: Agg = new Map();
  for (const r of rows) {
    const k = key(r);
    const id = k.join('|');
    const c = m.get(id) ?? { key: k, v: 0, q: 0, n: 0, w: 0, u: 0 };
    c.v += r[4];
    c.q += r[5];
    c[r[5] ? 'w' : 'u'] += r[4];
    c.n += 1;
    m.set(id, c);
  }
  return m;
}

function columns(agg: Agg, names: string[], extra: ('q' | 'n' | 'w' | 'u')[] = []): Columns {
  const list = [...agg.values()];
  const out: Columns = {};
  names.forEach((n, i) => (out[n] = Int32Array.from(list, (c) => c.key[i])));
  out.v = Int32Array.from(list, (c) => c.v);
  extra.forEach((e) => (out[e] = Int32Array.from(list, (c) => c[e])));
  return out;
}

const broadOf = (k: number) => BROADS.findIndex((b) => b.chapters.includes(Math.floor(k / 10000)));

/** Экспорт и импорт одной таблицей: key описывает строку со стороны страны c и партнёра p. */
function both(rows: Row[], names: string[], key: (c: number, p: number, r: Row) => number[] | null): Columns {
  const m = new Map<string, { key: number[]; x: number; m: number }>();
  for (const r of rows)
    for (const side of ['x', 'm'] as const) {
      const k = side === 'x' ? key(CODES[r[0]], CODES[r[1]], r) : key(CODES[r[1]], CODES[r[0]], r);
      if (!k) continue;
      const c = m.get(k.join('|')) ?? { key: k, x: 0, m: 0 };
      c[side] += r[4];
      m.set(k.join('|'), c);
    }
  const list = [...m.values()].sort((a, b) => a.key.reduce((d, v, i) => d || v - b.key[i], 0));
  const out: Columns = Object.fromEntries(names.map((n, i) => [n, Int32Array.from(list, (c) => c.key[i])]));
  return { ...out, x: Float32Array.from(list, (c) => c.x), m: Float32Array.from(list, (c) => c.m) };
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
      f.set(`${dir}/products.parquet`, columns(sum(mine, (r) => [r[2], t(r[3])]), ['k', 't'], ['n']));
      f.set(`${dir}/weights.parquet`, columns(sum(mine, (r) => [r[2], t(r[3])]), ['k', 't'], ['w', 'q', 'u']));
      f.set(`${dir}/partners.parquet`, columns(sum(mine, (r) => [CODES[other(r)], t(r[3])]), ['p', 't'], ['n']));
      f.set(`${dir}/partners-hs2.parquet`, columns(sum(mine, (r) => [CODES[other(r)], h(r[2]), t(r[3])]), ['p', 'h', 't']));
      for (const c of new Set(mine.map((r) => h(r[2]))))
        f.set(`${dir}/h/${String(c).padStart(2, '0')}.parquet`, columns(sum(mine.filter((r) => h(r[2]) === c), (r) => [r[2], CODES[other(r)], t(r[3])]), ['k', 'p', 't']));
      for (const p of new Set(mine.map(other)))
        f.set(`${dir}/p/${p}.parquet`, columns(sum(mine.filter((r) => other(r) === p), (r) => [r[2], t(r[3])]), ['k', 't'], ['q']));
    }
  }
  for (const [iso, code] of Object.entries(CODES)) {
    f.set(`baci/c/${iso}/products.parquet`, both(rows, ['k', 't'], (c, _, r) => (c === code ? [Math.floor(r[2] / 100), t(r[3])] : null)));
    f.set(`baci/c/${iso}/partners.parquet`, both(rows, ['p', 'g', 't'], (c, p, r) => (c === code ? [p, broadOf(r[2]), t(r[3])] : null)));
  }
  for (const y of new Set(rows.map((r) => r[3]))) {
    const now = rows.filter((r) => r[3] === y);
    f.set(`baci/w/hs4/${y}.parquet`, both(now, ['c', 'k'], (c, _, r) => [c, Math.floor(r[2] / 100)]));
    f.set(`baci/w/matrix/${y}.parquet`, columns(sum(now, (r) => [CODES[r[0]], CODES[r[1]], broadOf(r[2])]), ['i', 'j', 'g']));
  }
  f.set('baci/w/exporters-hs2.parquet', columns(sum(rows, (r) => [CODES[r[0]], h(r[2]), t(r[3])]), ['i', 'h', 't']));
  f.set('baci/w/importers-hs2.parquet', columns(sum(rows, (r) => [CODES[r[1]], h(r[2]), t(r[3])]), ['j', 'h', 't']));
  f.set('baci/w/products.parquet', columns(sum(rows, (r) => [r[2], t(r[3])]), ['k', 't']));
  f.set('baci/meta.json', { version: 'mini', hs: 'HS2012', years: [2012, 2014], baseYear: 2012 });
  f.set('wb/index.json', {
    'NY.GDP.MKTP.CD': { name: 'ВВП в текущих ценах', unit: 'долл. США', to: 2013, countries: 3 },
    'SP.POP.TOTL': { name: 'Население', unit: 'чел.', to: 2014, countries: 3 },
    'NE.TRD.GNFS.ZS': { name: 'Внешнеторговый оборот', unit: '% ВВП', to: 2014, countries: 1 },
  });
  f.set('wb/NY.GDP.MKTP.CD.json', { from: 2011, to: 2013, v: { RUS: [1e9, 2e9, 3e9], KAZ: [1e8, null, 3e8], KGZ: [1e7, 2e7, 4e7] } });
  f.set('wb/SP.POP.TOTL.json', { from: 2012, to: 2014, v: { RUS: [140, 141, 142], KAZ: [17, 18, 19], KGZ: [5, 6, 7] } });
  f.set('wb/NE.TRD.GNFS.ZS.json', { from: 2012, to: 2014, v: { RUS: [47, 46, 48] } });
  const months = (from: number, n: number) => Array.from({ length: n }, (_, i) => `${from + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  f.set('cbr/trade.json', { from: '2012-01', to: '2014-10', unit: 'млн долларов США', x: upTo(34).map((v) => v * 10), m: upTo(34) });
  f.set('cbr/fx.json', { from: '2012-01', to: '2014-11', unit: 'рублей за единицу валюты', cur: { USD: { name: 'Доллар США', m: upTo(35), y: {} }, KZT: { name: 'Казахстанский тенге', m: upTo(35).map((v) => v / 10), y: {} } } });
  f.set('cbr/keyrate.json', { from: '2013-10', to: '2014-11', steps: [], m: upTo(14) });
  f.set('cbr/settlement.json', { x: { from: '2013-01', to: '2014-10', regions: { Всего: { rub: upTo(22), unf: upTo(22), oth: upTo(22) } } }, m: { from: '2013-01', to: '2014-10', regions: { Всего: { rub: upTo(22), unf: upTo(22), oth: upTo(22) } } } });
  f.set('oil/brent.json', { from: '2011-01', to: '2014-11', unit: 'долларов за баррель', v: upTo(47) });
  f.set('comtrade/annual.json', { axis: ['2012', '2013', '2014'], unit: 'тыс. долларов США', v: { CHN: { x: { KGZ: [900, 1700, 2500], W: [9000, 9100, 9200] } }, KGZ: { m: { CHN: [400, 700, 1200], W: [1000, 1100, 1200] } } } });
  f.set('comtrade/sides.json', { axis: ['2013', '2014'], unit: 'тыс. долларов США', v: { CHN: { x: { KGZ: { 87: [700, 1500], 61: [1000, 1000] } } }, KGZ: { m: { CHN: { 87: [400, 1000], 61: [300, null] } } } } });
  f.set('comtrade/monthly/KGZ.json', { axis: months(2013, 14), unit: 'тыс. долларов США', last: '2014-02', v: { m: { CHN: { TOTAL: upTo(14), 87: upTo(14).map((v) => v * 2) }, W: { TOTAL: upTo(14).map((v) => v * 3) } } } });
  f.set('sources.json', { sources: { comtrade: { released: '2026-12-01' }, wb: { released: '2026-12-16' } } });
  // Отчитались все, кроме России и Беларуси после первого года
  const told = COUNTRIES.map((c) => c.c);
  const without = told.filter((c) => c !== CODES.RUS && c !== CODES.BLR);
  f.set('refs/reporting.json', { years: { 2012: told, 2013: without, 2014: without } });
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

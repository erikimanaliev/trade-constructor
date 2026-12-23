import { makeProductFilter, parentsOf, type Level, type ProductFilter } from '../products';
import { BY_CODE, BY_ISO, country, expandCountries, productLabel } from '../refs';
import { TRADE, yearAxis, type Dimension, type Gap, type Grid } from './grid';
import type { Columns, Store } from './store';

export type OneFlow = 'x' | 'm';
export type Flow = OneFlow | 'turnover' | 'balance';

export interface TradeQuery {
  reporter: string;
  flow: Flow;
  years: [number, number];
  by: Extract<Dimension, 'total' | 'partner' | 'product'>;
  level?: Level;
  partners?: string[];
  exceptPartners?: string[];
  products?: string[];
  exceptProducts?: string[];
  /** Складывать вес в тоннах вместо стоимости (есть только в кусках по парам стран) */
  weight?: boolean;
}

export interface Meta {
  version: string;
  years: [number, number];
  baseYear: number;
}

export interface Reporting {
  years: Record<string, number[]>;
}

export const readMeta = (s: Store) => s.json<Meta>('baci/meta.json');
export const readReporting = (s: Store) => s.json<Reporting>('refs/reporting.json');

type PartnerTest = ((code: number) => boolean) | null;

function partnerTest(q: TradeQuery): PartnerTest {
  const inc = expandCountries(q.partners ?? []).map((i) => country(i).c);
  const exc = expandCountries(q.exceptPartners ?? []).map((i) => country(i).c);
  if (!inc.length && !exc.length) return null;
  const a = new Set(inc);
  const b = new Set(exc);
  return (c) => (!a.size || a.has(c)) && !b.has(c);
}

interface Piece {
  path: string;
  /** Как в этом куске называются ключи и что известно заранее */
  partner?: number;
  chapterOnly?: boolean;
}

/** Выбирает самый маленький набор файлов, которого хватит для ответа. */
export function plan(q: TradeQuery, flow: OneFlow, filter: ProductFilter): Piece[] {
  const dir = `baci/f/${q.reporter}/${flow}`;
  const needProduct = Math.max(filter.level, q.by === 'product' ? (q.level ?? 2) : 0);
  const listed = expandCountries(q.partners ?? []).filter((i) => !expandCountries(q.exceptPartners ?? []).includes(i) && i !== q.reporter);
  const needPartner = q.by === 'partner' || listed.length > 0 || (q.exceptPartners ?? []).length > 0;
  if (!needProduct && !q.weight) return [{ path: `${dir}/partners.parquet` }];
  if (!needPartner) return [{ path: `${dir}/products.parquet` }];
  if (needProduct <= 2 && !q.weight) return [{ path: `${dir}/partners-hs2.parquet`, chapterOnly: true }];
  const byPartner = listed.map((i) => ({ path: `${dir}/p/${i}.parquet`, partner: country(i).c }));
  const byChapter = (filter.chapters ?? Array.from({ length: 97 }, (_, n) => n + 1).filter((c) => c !== 77 && c !== 98)).map((c) => ({
    path: `${dir}/h/${String(c).padStart(2, '0')}.parquet`,
  }));
  return byPartner.length && (q.weight || byPartner.length <= byChapter.length * 2) ? byPartner : byChapter;
}

/** Файла может не быть, если такой торговли не было ни разу. Это не ошибка. */
async function piece(store: Store, path: string): Promise<Columns | null> {
  try {
    return await store.parquet(path);
  } catch (e) {
    if (/\/(p|h)\//.test(path) && !(await store.has(path))) return null;
    throw e;
  }
}

export async function loadGrid(store: Store, q: TradeQuery): Promise<Grid> {
  const [meta, reporting] = await Promise.all([readMeta(store), readReporting(store)]);
  const filter = makeProductFilter(q.products ?? [], q.exceptProducts ?? []);
  const okPartner = partnerTest(q);
  const [from, to] = q.years;
  const size = to - from + 1;
  const level = q.level ?? 2;
  const cells = new Map<string, Float64Array>();
  let rows = 0;

  const add = (id: string, t: number, v: number) => {
    let a = cells.get(id);
    if (!a) cells.set(id, (a = new Float64Array(size)));
    a[t] += v;
  };
  const flows: [OneFlow, number][] = q.flow === 'turnover' ? [['x', 1], ['m', 1]] : q.flow === 'balance' ? [['x', 1], ['m', -1]] : [[q.flow, 1]];

  await Promise.all(
    flows.map(async ([flow, sign]) => {
      const pieces = plan(q, flow, filter);
      const got = await Promise.all(pieces.map((p) => piece(store, p.path)));
      got.forEach((c, n) => {
        if (!c) return;
        const src = pieces[n];
        const value = q.weight ? c.q : c.v;
        const len = value.length;
        for (let r = 0; r < len; r++) {
          const t = c.t[r] + meta.baseYear - from;
          if (t < 0 || t >= size) continue;
          const p = src.partner ?? (c.p ? c.p[r] : 0);
          if (okPartner && !okPartner(p)) continue;
          let id = 'total';
          if (src.chapterOnly) {
            if (!filter.testChapter(c.h[r])) continue;
            if (q.by === 'product') id = String(c.h[r]).padStart(2, '0');
          } else if (c.k) {
            if (!filter.test(c.k[r])) continue;
            if (q.by === 'product') id = parentsOf(c.k[r], level);
          }
          if (q.by === 'partner') id = BY_CODE.get(p)?.i ?? String(p);
          add(id, t, sign * value[r]);
          rows += c.n ? c.n[r] : 1;
        }
      });
    }),
  );

  // Ноль или пропуск: если за год не отчиталась ни одна сторона, о торговле пары ничего не известно
  const silent = (iso: string, t: number) => {
    const list = reporting.years[String(from + t)];
    return !!list && !list.includes(country(q.reporter).c) && !list.includes(country(iso).c);
  };
  const gaps: Gap[] = [];
  const picked = expandCountries(q.partners ?? []).filter((i) => i !== q.reporter);
  const ids = [...cells.keys()];
  if (q.by === 'total' && !ids.length) cells.set('total', new Float64Array(size)), ids.push('total');
  const watch = q.by === 'partner' ? ids : picked;
  for (const iso of watch) {
    const years: number[] = [];
    for (let t = 0; t < size; t++) if (silent(iso, t) && !(q.by === 'partner' && cells.get(iso)![t])) years.push(from + t);
    if (years.length) gaps.push({ partner: iso, years });
  }
  if (q.by === 'partner') for (const g of gaps) for (const y of g.years) cells.get(g.partner)![y - from] = NaN;
  else if (picked.length)
    for (let t = 0; t < size; t++) if (picked.every((i) => silent(i, t))) for (const a of cells.values()) if (!a[t]) a[t] = NaN;

  const y = new Float64Array(ids.length * size);
  ids.forEach((id, n) => y.set(cells.get(id)!, n * size));
  const label = (id: string) => (q.by === 'partner' ? (BY_ISO.get(id)?.n ?? id) : q.by === 'product' ? productLabel(id) : 'Всего');
  const unit = q.weight ? { k: 'tons' as const } : TRADE.unit;
  return { axis: yearAxis(from, to), dim: q.by, items: ids.map((id) => ({ id, label: label(id) })), y, unit, fill: 0, gaps, rows };
}

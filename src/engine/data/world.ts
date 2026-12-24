import { makeProductFilter, parentsOf, type Level } from '../products';
import { productLabel } from '../refs';
import { USD } from '../unit';
import { yearAxis, zeros, type Grid } from './grid';
import type { Store } from './store';
import { readMeta } from './trade';

export interface WorldQuery {
  years: [number, number];
  level: Level;
  products?: string[];
  exceptProducts?: string[];
}

/** Мировой экспорт по товарам: знаменатель для RCA. */
export async function loadWorldProducts(store: Store, q: WorldQuery): Promise<Grid> {
  const [meta, c] = await Promise.all([readMeta(store), store.parquet('baci/w/products.parquet')]);
  const filter = makeProductFilter(q.products ?? [], q.exceptProducts ?? []);
  const [from, to] = q.years;
  const size = to - from + 1;
  const cells = new Map<string, Float64Array>();
  let rows = 0;
  for (let r = 0; r < c.v.length; r++) {
    const t = c.t[r] + meta.baseYear - from;
    if (t < 0 || t >= size || !filter.test(c.k[r])) continue;
    const id = parentsOf(c.k[r], q.level);
    let a = cells.get(id);
    if (!a) cells.set(id, (a = new Float64Array(size)));
    a[t] += c.v[r];
    rows++;
  }
  const y = new Float64Array(cells.size * size);
  [...cells.values()].forEach((a, n) => y.set(a, n * size));
  return { axis: yearAxis(from, to), dim: 'product', items: [...cells.keys()].map((id) => ({ id, label: productLabel(id) })), y, unit: USD, rest: zeros(y, size), gaps: [], rows };
}

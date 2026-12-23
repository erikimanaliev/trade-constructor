import { mapGrid, row, totals, width, type Grid } from '../data/grid';

/** Доля каждой строки в общем итоге, проценты. Знаменатель может быть внешним: например, официальный импорт страны. */
export function shareOf(g: Grid, denominator: Float64Array): Grid {
  return mapGrid(g, (v, t) => (denominator[t] > 0 ? (v / denominator[t]) * 100 : NaN));
}

export type GrowthMode = 'yoy' | 'index';

/** Прирост к прошлому году в процентах или индекс, где выбранный период равен 100. От нуля и пропуска не считаем. */
export function growth(g: Grid, mode: GrowthMode, base = 0): Grid {
  const lag = g.axis.kind === 'month' ? 12 : 1;
  const w = width(g);
  return mapGrid(g, (v, t, item) => {
    const from = mode === 'index' ? g.y[item * w + base] : t >= lag ? g.y[item * w + t - lag] : NaN;
    if (!(from > 0)) return NaN;
    return mode === 'index' ? (v / from) * 100 : (v / from - 1) * 100;
  });
}

/** Среднегодовой темп прироста между двумя периодами, проценты. */
export function cagr(y: ArrayLike<number>, from: number, to: number): number {
  return y[from] > 0 && y[to] > 0 && to > from ? ((y[to] / y[from]) ** (1 / (to - from)) - 1) * 100 : NaN;
}

export interface Rca {
  index: Grid;
  /** (RCA - 1) / (RCA + 1): удобен для сравнения, лежит от -1 до 1 */
  symmetric: Grid;
  exportsTotal: Float64Array;
  world: Grid;
  worldTotal: Float64Array;
}

/** Индекс выявленных сравнительных преимуществ Балассы: доля товара в экспорте страны к его доле в мировом экспорте. */
export function rca(x: Grid, world: Grid): Rca {
  const X = totals(x);
  const W = totals(world);
  const byId = new Map(world.items.map((i) => [i.id, row(world, i.id)!]));
  const index = mapGrid(x, (v, t, n) => {
    const w = byId.get(x.items[n].id)?.[t] ?? 0;
    return X[t] > 0 && w > 0 && W[t] > 0 ? v / X[t] / (w / W[t]) : NaN;
  });
  return { index, symmetric: mapGrid(index, (v) => (v - 1) / (v + 1)), exportsTotal: X, world, worldTotal: W };
}

export interface Hhi {
  index: Float64Array;
  normalized: Float64Array;
  /** 1/HHI: сколько одинаковых по размеру партнёров дали бы такую же концентрацию */
  equivalent: Float64Array;
  count: Float64Array;
  total: Float64Array;
}

/** Индекс Херфиндаля-Хиршмана по шкале до 10 000: сумма квадратов долей в процентах. */
export function hhi(g: Grid): Hhi {
  const w = width(g);
  const total = totals(g);
  const index = new Float64Array(w);
  const count = new Float64Array(w);
  for (let i = 0; i < g.y.length; i++) {
    const t = i % w;
    const v = g.y[i];
    if (!(v > 0)) continue;
    index[t] += (v / total[t]) ** 2;
    count[t]++;
  }
  const normalized = new Float64Array(w).fill(NaN);
  const equivalent = new Float64Array(w).fill(NaN);
  for (let t = 0; t < w; t++) {
    const h = index[t];
    if (!h) {
      index[t] = NaN;
      continue;
    }
    equivalent[t] = 1 / h;
    if (count[t] > 1) normalized[t] = ((h - 1 / count[t]) / (1 - 1 / count[t])) * 10000;
    index[t] = h * 10000;
  }
  return { index, normalized, equivalent, count, total };
}

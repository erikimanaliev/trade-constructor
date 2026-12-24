/** Товар в торговле двух стран: стоимость и вес в обе стороны. */
export interface TwoFlows {
  x: number;
  qx: number;
  m: number;
  qm: number;
}

export interface TwoWay {
  total: number;
  /** Доли в обороте пары, вместе дают единицу */
  oneWay: number;
  /** Горизонтальная: похожая цена */
  same: number;
  /** Вертикальная: вывозим дороже, чем ввозим */
  high: number;
  /** Вертикальная: вывозим дешевле */
  low: number;
  /** Встречная торговля без веса: цену сравнить нельзя */
  unknown: number;
  /** Сколько товаров идёт в обе стороны */
  both: number;
}

/**
 * Greenaway, Hine, Milner (1995): встречная часть торговли товаром равна (x + m) − |x − m|.
 * Она горизонтальная, если 1 − α ≤ UVx / UVm ≤ 1 + α, иначе вертикальная.
 */
export function twoWay(goods: TwoFlows[], alpha: number): TwoWay {
  const r = { total: 0, oneWay: 0, same: 0, high: 0, low: 0, unknown: 0, both: 0 };
  for (const { x, qx, m, qm } of goods) {
    r.total += x + m;
    r.oneWay += Math.abs(x - m);
    const back = 2 * Math.min(x, m);
    if (!back) continue;
    r.both++;
    const ratio = x / qx / (m / qm);
    if (!(qx > 0 && qm > 0)) r.unknown += back;
    else if (ratio > 1 + alpha) r.high += back;
    else if (ratio < 1 - alpha) r.low += back;
    else r.same += back;
  }
  for (const k of ['oneWay', 'same', 'high', 'low', 'unknown'] as const) r[k] = r.total ? r[k] / r.total : NaN;
  return r;
}

/** Товар в торговле двух стран: вывоз x и ввоз m. w это стоимость поставок с известным весом, q сам вес: цена равна w / q. */
export interface TwoFlows {
  x: number;
  wx: number;
  qx: number;
  m: number;
  wm: number;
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
  /** Встречная торговля, где цены не сравнить: вес не указан */
  unknown: number;
  /** Встречная торговля, где вес известен меньше чем для половины стоимости одной из сторон: сравнение цен там шаткое */
  thin: number;
  /** Сколько товаров идёт в обе стороны */
  both: number;
}

/** Стоимость и вес в файлах хранятся с семью знаками: цена ровно на границе не должна вылететь из-за последнего */
const EPS = 1e-6;

/**
 * Greenaway, Hine, Milner (1995): встречная часть торговли товаром равна (x + m) − |x − m|.
 * Она горизонтальная, если 1 − α ≤ UVx / UVm ≤ 1 + α, иначе вертикальная.
 */
export function twoWay(goods: TwoFlows[], alpha: number): TwoWay {
  const r = { total: 0, oneWay: 0, same: 0, high: 0, low: 0, unknown: 0, thin: 0, both: 0 };
  for (const { x, wx, qx, m, wm, qm } of goods) {
    r.total += x + m;
    r.oneWay += Math.abs(x - m);
    const back = 2 * Math.min(x, m);
    if (!back) continue;
    r.both++;
    const ratio = qx > 0 && qm > 0 ? wx / qx / (wm / qm) : NaN;
    if (!Number.isNaN(ratio) && Math.min(wx / x, wm / m) < 0.5) r.thin += back;
    if (Number.isNaN(ratio)) r.unknown += back;
    else if (ratio > (1 + alpha) * (1 + EPS)) r.high += back;
    else if (ratio < (1 - alpha) * (1 - EPS)) r.low += back;
    else r.same += back;
  }
  for (const k of ['oneWay', 'same', 'high', 'low', 'unknown', 'thin'] as const) r[k] = r.total ? r[k] / r.total : NaN;
  return r;
}

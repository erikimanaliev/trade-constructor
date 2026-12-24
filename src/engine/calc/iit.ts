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
  /** Встречная торговля, где цены не сравнить: вес не указан или округлён слишком грубо */
  unknown: number;
  /** Сколько товаров идёт в обе стороны */
  both: number;
}

/** В каких границах лежит настоящее число */
export type Bounds = (n: number) => [number, number];

/** На сайте стоимость округлена до тысячи долларов, вес до тонны: ошибка не больше половины единицы. */
export const rounded: Bounds = (n) => (Number.isInteger(n) ? [n - 0.5, n + 0.5] : [n, n]);

/**
 * Greenaway, Hine, Milner (1995): встречная часть торговли товаром равна (x + m) − |x − m|.
 * Она горизонтальная, если 1 − α ≤ UVx / UVm ≤ 1 + α, иначе вертикальная.
 * Если числа округлены, вид торговли называем только тогда, когда он один и тот же при любом настоящем значении.
 */
export function twoWay(goods: TwoFlows[], alpha: number, bounds: Bounds = (n) => [n, n]): TwoWay {
  const r = { total: 0, oneWay: 0, same: 0, high: 0, low: 0, unknown: 0, both: 0 };
  for (const { x, qx, m, qm } of goods) {
    r.total += x + m;
    r.oneWay += Math.abs(x - m);
    const back = 2 * Math.min(x, m);
    if (!back) continue;
    r.both++;
    const [[x0, x1], [a0, a1], [m0, m1], [b0, b1]] = [bounds(x), bounds(qx), bounds(m), bounds(qm)];
    const least = x0 / a1 / (m1 / b0);
    const most = x1 / a0 / (m0 / b1);
    if (!(a0 > 0 && b0 > 0)) r.unknown += back;
    else if (least > 1 + alpha) r.high += back;
    else if (most < 1 - alpha) r.low += back;
    else if (least >= 1 - alpha && most <= 1 + alpha) r.same += back;
    else r.unknown += back;
  }
  for (const k of ['oneWay', 'same', 'high', 'low', 'unknown'] as const) r[k] = r.total ? r[k] / r.total : NaN;
  return r;
}

export interface Supplied {
  k: number;
  /** Ввоз, тыс. долларов */
  value: number;
  /** Сколько стран поставляет */
  count: number;
  /** Индекс Херфиндаля-Хиршмана по странам-поставщикам, до 10 000 */
  hhi: number;
  /** Код крупнейшего поставщика и его доля от 0 до 1 */
  top: number;
  topShare: number;
  /** Ввоз от каждого поставщика */
  by: Map<number, number>;
}

/** Кто поставляет каждый товар: k это товар, p поставщик, v стоимость. Строки одного товара и поставщика складываются. */
export function suppliers(flows: Iterable<{ k: number; p: number; v: number }>): Supplied[] {
  const goods = new Map<number, Map<number, number>>();
  for (const { k, p, v } of flows) {
    if (!(v > 0)) continue;
    let g = goods.get(k);
    if (!g) goods.set(k, (g = new Map()));
    g.set(p, (g.get(p) ?? 0) + v);
  }
  return [...goods].map(([k, g]) => {
    let value = 0;
    let top = 0;
    let max = 0;
    for (const [p, v] of g) {
      value += v;
      if (v > max || (v === max && p < top)) [max, top] = [v, p];
    }
    let hhi = 0;
    for (const v of g.values()) hhi += (v / value) ** 2;
    return { k, value, count: g.size, hhi: hhi * 10000, top, topShare: max / value, by: g };
  });
}

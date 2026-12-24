/** Товар i на рынке k: экспорт страны (v) и всего мира (w) в начале и в конце. */
export interface Cell {
  i: string | number;
  k: string | number;
  v0: number;
  v1: number;
  w0: number;
  w1: number;
}

export interface ConstantShare {
  start: number;
  end: number;
  /** Мировой спрос: вырос бы экспорт, если бы страна просто росла вместе с миром */
  world: number;
  /** Набор товаров: чьи товары в мире росли быстрее остальных */
  goods: number;
  /** Набор рынков: чьи покупатели росли быстрее остальных */
  markets: number;
  /** Остаток: страна потеснила других или уступила им */
  rest: number;
  /** Во сколько раз вырос мировой экспорт минус 1 */
  growth: number;
}

/**
 * Метод постоянной доли рынка (Leamer, Stern 1970): V″ − V′ = rV′ + Σᵢ(rᵢ − r)Vᵢ′ + ΣᵢΣₖ(rᵢₖ − rᵢ)Vᵢₖ′ + ΣᵢΣₖ(Vᵢₖ″ − Vᵢₖ′ − rᵢₖVᵢₖ′).
 * Нужны все рынки мира, а не только те, куда страна вывозит: по ним считаются темпы r и rᵢ.
 */
export function constantShare(cells: Cell[]): ConstantShare {
  const byGood = new Map<Cell['i'], { v0: number; w0: number; w1: number }>();
  const all = { v0: 0, v1: 0, w0: 0, w1: 0 };
  for (const c of cells) {
    let g = byGood.get(c.i);
    if (!g) byGood.set(c.i, (g = { v0: 0, w0: 0, w1: 0 }));
    for (const s of [g, all]) {
      s.v0 += c.v0;
      s.w0 += c.w0;
      s.w1 += c.w1;
    }
    all.v1 += c.v1;
  }
  // Потока не было, и вырос он от нуля: темпа нет, вся прибавка достаётся последней части
  const rate = (a: number, b: number) => (a > 0 ? b / a - 1 : 0);
  const r = rate(all.w0, all.w1);
  let goods = 0;
  for (const g of byGood.values()) goods += (rate(g.w0, g.w1) - r) * g.v0;
  let markets = 0;
  let rest = 0;
  for (const c of cells) {
    const g = byGood.get(c.i)!;
    const rk = rate(c.w0, c.w1);
    markets += (rk - rate(g.w0, g.w1)) * c.v0;
    rest += c.v1 - c.v0 - rk * c.v0;
  }
  return { start: all.v0, end: all.v1, world: r * all.v0, goods, markets, rest, growth: r };
}

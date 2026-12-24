/** Товар i на рынке k: экспорт страны (v) и всего мира (w) в начале и в конце. */
export interface Cell {
  i: string | number;
  k: string | number;
  v0: number;
  v1: number;
  w0: number;
  w1: number;
}

export interface Parts {
  /** Мировой спрос: вырос бы экспорт, если бы страна просто росла вместе с миром */
  world: number;
  /** Набор товаров: чьи товары в мире росли быстрее остальных */
  goods: number;
  /** Набор рынков: чьи покупатели росли быстрее остальных */
  markets: number;
  /** Остаток: страна потеснила других или уступила им */
  rest: number;
}

export interface ConstantShare extends Parts {
  start: number;
  end: number;
  /** На какую долю вырос мировой экспорт */
  growth: number;
  /** Вклад каждой клетки в том же порядке: суммы по клеткам дают части целого */
  cells: Parts[];
}

const NONE: Parts = { world: 0, goods: 0, markets: 0, rest: 0 };
export const addParts = (a: Parts, b: Parts): Parts => ({ world: a.world + b.world, goods: a.goods + b.goods, markets: a.markets + b.markets, rest: a.rest + b.rest });

/**
 * Метод постоянной доли рынка (Leamer, Stern 1970): V″ − V′ = rV′ + Σᵢ(rᵢ − r)Vᵢ′ + ΣᵢΣₖ(rᵢₖ − rᵢ)Vᵢₖ′ + ΣᵢΣₖ(Vᵢₖ″ − Vᵢₖ′ − rᵢₖVᵢₖ′).
 * Нужны все рынки мира, а не только те, куда страна вывозит: по ним считаются темпы r и rᵢ.
 */
export function constantShare(list: Cell[]): ConstantShare {
  const byGood = new Map<Cell['i'], { w0: number; w1: number }>();
  const all = { v0: 0, v1: 0, w0: 0, w1: 0 };
  for (const c of list) {
    let g = byGood.get(c.i);
    if (!g) byGood.set(c.i, (g = { w0: 0, w1: 0 }));
    for (const s of [g, all]) {
      s.w0 += c.w0;
      s.w1 += c.w1;
    }
    all.v0 += c.v0;
    all.v1 += c.v1;
  }
  // Потока не было, и вырос он от нуля: темпа нет, вся прибавка достаётся последней части
  const rate = (a: number, b: number) => (a > 0 ? b / a - 1 : 0);
  const r = rate(all.w0, all.w1);
  const cells = list.map((c): Parts => {
    const g = byGood.get(c.i)!;
    const [ri, rk] = [rate(g.w0, g.w1), rate(c.w0, c.w1)];
    return { world: r * c.v0, goods: (ri - r) * c.v0, markets: (rk - ri) * c.v0, rest: c.v1 - c.v0 - rk * c.v0 };
  });
  return { start: all.v0, end: all.v1, growth: r, ...cells.reduce(addParts, NONE), cells };
}

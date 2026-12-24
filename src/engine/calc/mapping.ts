export interface Mapped {
  id: string;
  x: number;
  m: number;
  rca: number;
  /** (RCA − 1) / (RCA + 1) */
  rsca: number;
  /** (x − m) / (x + m) */
  tbi: number;
  /** A: преимущество и вывоз больше ввоза; B: преимущество, но ввоз больше; C: наоборот; D: ни того, ни другого */
  group: 'A' | 'B' | 'C' | 'D' | '';
}

/** Карта товаров (Widodo 2009): преимущество и сальдо на одном поле. w это мировой экспорт товара. */
export function mapping(goods: { id: string; x: number; m: number; w: number }[]): Mapped[] {
  const X = goods.reduce((s, g) => s + g.x, 0);
  const W = goods.reduce((s, g) => s + g.w, 0);
  return goods.map(({ id, x, m, w }) => {
    const rca = X > 0 && w > 0 ? x / X / (w / W) : NaN;
    const rsca = (rca - 1) / (rca + 1);
    const tbi = x + m > 0 ? (x - m) / (x + m) : NaN;
    const group = rsca > 0 ? (tbi > 0 ? 'A' : tbi < 0 ? 'B' : '') : rsca < 0 ? (tbi > 0 ? 'C' : tbi < 0 ? 'D' : '') : '';
    return { id, x, m, rca, rsca, tbi, group };
  });
}

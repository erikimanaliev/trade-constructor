/** Экспорт по товарам и годам: код товара -> значения за каждый год, тыс. долларов. */
export type ByProduct = Map<string, ArrayLike<number>>;

export interface Margins {
  /** Ширина: какая часть рынка приходится на товары, которые страна вывозит */
  ext: Float64Array;
  /** Глубина: доля страны внутри этих товаров */
  int: Float64Array;
  /** Ширина × глубина: экспорт страны к экспорту остальных */
  share: Float64Array;
  /** Сколько товаров вывозит страна и сколько продаётся всего */
  goods: Float64Array;
  all: Float64Array;
  /** Годы, когда у товаров страны нет ни одного другого поставщика: глубину сравнить не с чем */
  alone: Uint8Array;
}

/**
 * Экспорт остальных это рынок минус сама страна. Обе суммы сложены из чисел одинарной точности, у каждого погрешность до 2^-24
 * от него самого. Если разность не больше этой погрешности, других поставщиков в данных не видно, и это ноль, а не их экспорт:
 * иначе у единственного поставщика глубина выходила бы в миллиарды процентов.
 */
export const others = (all: number, own: number): number => (all - own > (all + own) * 2 ** -24 ? all - own : 0);

/**
 * Hummels, Klenow (2005). Сравниваем с остальными странами: из мирового экспорта вычитаем экспорт самой страны.
 * heard: NaN за те годы, о которых ничего не известно. В остальные годы пустой экспорт это ноль, и ширина тоже ноль, а глубины нет.
 * У авторов рынки стран-покупателей считаются по отдельности и усредняются, здесь рынок один: весь мир или названная страна.
 */
export function margins(own: ByProduct, world: ByProduct, years: number, heard?: ArrayLike<number>): Margins {
  const zero = () => new Float64Array(years);
  const [mine, rest, there, goods, all] = [zero(), zero(), zero(), zero(), zero()];
  for (const [id, w] of world) {
    const x = own.get(id);
    for (let t = 0; t < years; t++) {
      const v = x?.[t] ?? 0;
      const r = others(w[t], v);
      if (w[t] > 0) all[t]++;
      rest[t] += r;
      if (v > 0) there[t] += r;
    }
  }
  for (const x of own.values())
    for (let t = 0; t < years; t++) {
      mine[t] += x[t];
      if (x[t] > 0) goods[t]++;
    }
  const ratio = (a: Float64Array, b: Float64Array) => a.map((v, t) => (b[t] > 0 && !Number.isNaN(heard ? heard[t] : mine[t] || NaN) && !Number.isNaN(mine[t]) ? v / b[t] : NaN));
  return { ext: ratio(there, rest), int: ratio(mine, there), share: ratio(mine, rest), goods, all, alone: Uint8Array.from(mine, (v, t) => (v > 0 && !(there[t] > 0) ? 1 : 0)) };
}

export interface Theil {
  total: Float64Array;
  /** Между вывозимыми и невывозимыми товарами: ln(n / n₁) */
  ext: Float64Array;
  /** Внутри вывозимых товаров */
  int: Float64Array;
  active: Float64Array;
}

/** Индекс Тейла и его разложение по Cadot, Carrère, Strauss-Kahn (2011). lines: сколько товаров есть в справочнике. */
export function theil(own: ByProduct, lines: number, years: number): Theil {
  const sum = new Float64Array(years);
  const active = new Float64Array(years);
  for (const x of own.values())
    for (let t = 0; t < years; t++) {
      sum[t] += x[t];
      if (x[t] > 0) active[t]++;
    }
  const int = new Float64Array(years);
  for (const x of own.values())
    for (let t = 0; t < years; t++) {
      const s = x[t] / sum[t];
      if (s > 0) int[t] += s * Math.log(s * active[t]);
    }
  const known = (f: (t: number) => number) => Float64Array.from({ length: years }, (_, t) => (sum[t] > 0 ? f(t) : NaN));
  const ext = known((t) => Math.log(lines / active[t]));
  return { total: known((t) => ext[t] + int[t]), ext, int: known((t) => int[t]), active };
}

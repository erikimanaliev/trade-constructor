/** Порядок стран: корреляция рангов Спирмена для сверки с чужими публикациями. */

/** Равные числа получают один и тот же средний ранг, иначе порядок внутри них был бы случайным */
export function ranks(x: number[]) {
  const order = x.map((_, n) => n).sort((a, b) => x[a] - x[b]);
  const r: number[] = [];
  for (let k = 0, end = 0; k < order.length; k = end) {
    while (end < order.length && x[order[end]] === x[order[k]]) end++;
    for (let n = k; n < end; n++) r[order[n]] = (k + end - 1) / 2;
  }
  return r;
}
/** Корреляция рангов. Если один из рядов постоянный, порядка в нём нет и ответа тоже нет: NaN */
export function correlation(a: number[], b: number[]) {
  const [x, y] = [ranks(a), ranks(b)];
  const m = (a.length - 1) / 2;
  const s = (u: number[], v: number[]) => u.reduce((t, _, k) => t + (u[k] - m) * (v[k] - m), 0);
  return s(x, y) / Math.sqrt(s(x, x) * s(y, y));
}

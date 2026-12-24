/** Направленная сеть: стрелка from -> to с весом w. Узлы пронумерованы от нуля. */
export interface Edges {
  from: ArrayLike<number>;
  to: ArrayLike<number>;
  w: ArrayLike<number>;
}

export const reverse = (e: Edges): Edges => ({ from: e.to, to: e.from, w: e.w });

/**
 * PageRank (Brin, Page 1998) на взвешенной сети: доля денег, которая в среднем оказывается у страны, если каждый
 * доллар раз за разом переходит от продавца к покупателю пропорционально торговле, а с вероятностью 1 − d прыгает к любой стране.
 */
export function pageRank(e: Edges, n: number, d = 0.85): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < e.w.length; i++) out[e.from[i]] += e.w[i];
  let p = new Float64Array(n).fill(1 / n);
  for (let step = 0; step < 1000; step++) {
    let stuck = 0;
    for (let c = 0; c < n; c++) if (!out[c]) stuck += p[c];
    const next = new Float64Array(n).fill((1 - d + d * stuck) / n);
    for (let i = 0; i < e.w.length; i++) next[e.to[i]] += (d * p[e.from[i]] * e.w[i]) / out[e.from[i]];
    const move = next.reduce((s, v, c) => s + Math.abs(v - p[c]), 0);
    p = next;
    if (move < 1e-13) break;
  }
  return p;
}

/** Центральность по собственному вектору на обороте пар (вывоз плюс ввоз). У самой центральной страны единица. */
export function eigenCentrality(e: Edges, n: number): Float64Array {
  let top = 0;
  for (let i = 0; i < e.w.length; i++) top = Math.max(top, e.w[i]);
  let v = new Float64Array(n).fill(1);
  for (let step = 0; step < 5000; step++) {
    // Прибавка top·v не меняет собственных векторов, зато гасит колебания на сетях из двух долей
    const next = v.map((x) => x * top);
    for (let i = 0; i < e.w.length; i++) {
      next[e.to[i]] += e.w[i] * v[e.from[i]];
      next[e.from[i]] += e.w[i] * v[e.to[i]];
    }
    const max = next.reduce((a, b) => Math.max(a, b), 0);
    let move = 0;
    for (let c = 0; c < n; c++) {
      next[c] = max ? next[c] / max : NaN;
      move = Math.max(move, Math.abs(next[c] - v[c]));
    }
    v = next;
    if (move < 1e-13) break;
  }
  return v;
}

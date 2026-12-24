import type { ExportMatrix } from './complexity';

/**
 * PRODY и EXPY из Hausmann, Hwang, Rodrik (2007).
 * PRODY это доход, который обычно стоит за товаром: среднее ВВП на душу стран-экспортёров, где вес страны
 * равен её индексу Балассы, приведённому к сумме 1. EXPY это средний PRODY товаров, которые вывозит страна.
 */
export function prody({ countries, products, x }: ExportMatrix, income: Float64Array): { prody: Float64Array; expy: Float64Array } {
  const np = products.length;
  const nc = countries.length;
  const share = new Float64Array(x.length);
  for (let c = 0; c < nc; c++) {
    let all = 0;
    for (let p = 0; p < np; p++) all += x[c * np + p];
    for (let p = 0; p < np; p++) share[c * np + p] = all ? x[c * np + p] / all : 0;
  }
  const out = new Float64Array(np).fill(NaN);
  for (let p = 0; p < np; p++) {
    let w = 0;
    let s = 0;
    for (let c = 0; c < nc; c++) {
      w += share[c * np + p];
      s += share[c * np + p] * income[c];
    }
    if (w) out[p] = s / w;
  }
  const expy = new Float64Array(nc);
  for (let c = 0; c < nc; c++) for (let p = 0; p < np; p++) if (share[c * np + p]) expy[c] += share[c * np + p] * out[p];
  return { prody: out, expy };
}

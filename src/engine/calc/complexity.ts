/**
 * Экономическая сложность: индексы ECI и PCI, близость товаров, плотность и простор для роста.
 *
 * Определения из Hidalgo и Hausmann (2009) и Hidalgo и др. (2007), нормировка PCI, плотность и прибавка к простору
 * для роста как в пакете ecomplexity Гарвардской лаборатории роста. Тот же ECI пишет pipeline/baci.py в таблицу стран.
 * Независимая сверка: pipeline/crosscheck/complex_check.py
 */

/** Экспорт стран по товарам за год, тыс. долларов: страны × товары, построчно. */
export interface ExportMatrix {
  countries: number[];
  products: number[];
  x: Float64Array;
}

export interface Complexity {
  /** Сколько товаров страна вывозит с преимуществом */
  diversity: Float64Array;
  /** Сколько стран вывозит товар с преимуществом */
  ubiquity: Float64Array;
  /** Средняя распространённость товаров, которые страна вывозит с преимуществом */
  spread: Float64Array;
  eci: Float64Array;
  pci: Float64Array;
  /** PCI до вычитания среднего: из него пакет ecomplexity считает простор для роста */
  raw: Float64Array;
  /** Второе и третье собственные числа. Если они почти равны, порядок стран ненадёжен */
  lambda: [number, number];
}

/** Индекс Балассы по всей матрице: доля товара в экспорте страны к его доле в мировом экспорте. */
export function balassa({ countries, products, x }: ExportMatrix): Float64Array {
  const np = products.length;
  const byC = new Float64Array(countries.length);
  const byP = new Float64Array(np);
  let all = 0;
  for (let i = 0; i < x.length; i++) {
    byC[Math.floor(i / np)] += x[i];
    byP[i % np] += x[i];
    all += x[i];
  }
  return x.map((v, i) => (v ? v / byC[Math.floor(i / np)] / (byP[i % np] / all) : 0));
}

/** Матрица «есть преимущество» для отобранных стран и товаров. Пустые строки и столбцы убираем, пока они есть. */
export function sift(rca: Float64Array, nc: number, np: number, rows: number[], cols: number[]) {
  const has = (c: number, p: number) => rca[c * np + p] >= 1;
  let r = rows.filter((c) => c < nc);
  let k = cols;
  for (;;) {
    const r2 = r.filter((c) => k.some((p) => has(c, p)));
    const k2 = k.filter((p) => r2.some((c) => has(c, p)));
    const done = r2.length === r.length && k2.length === k.length;
    r = r2;
    k = k2;
    if (done) break;
  }
  const m = new Uint8Array(r.length * k.length);
  r.forEach((c, i) => k.forEach((p, j) => (m[i * k.length + j] = has(c, p) ? 1 : 0)));
  return { m, rows: r, cols: k };
}

/** Старший собственный вектор симметричной неотрицательной матрицы среди ортогональных к уже найденным. */
function leading(s: Float64Array, n: number, known: Float64Array[], start: Float64Array): { value: number; vector: Float64Array } {
  let v = start.slice();
  let value = 0;
  const clean = (a: Float64Array) => {
    for (const k of known) {
      let dot = 0;
      for (let i = 0; i < n; i++) dot += a[i] * k[i];
      for (let i = 0; i < n; i++) a[i] -= dot * k[i];
    }
    const len = Math.hypot(...a);
    for (let i = 0; i < n; i++) a[i] /= len || 1;
    return len;
  };
  clean(v);
  for (let step = 0; step < 20000; step++) {
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) w[i] += s[i * n + j] * v[j];
    value = clean(w);
    let move = 0;
    for (let i = 0; i < n; i++) move = Math.max(move, Math.abs(w[i] - v[i]));
    v = w;
    if (move < 1e-14) break;
  }
  return { value, vector: v };
}

/** Все индексы сложности по матрице из нулей и единиц: страны × товары. */
export function complexityOf(m: Uint8Array, nc: number, np: number): Complexity {
  const diversity = new Float64Array(nc);
  const ubiquity = new Float64Array(np);
  for (let i = 0; i < m.length; i++) {
    diversity[Math.floor(i / np)] += m[i];
    ubiquity[i % np] += m[i];
  }
  // Симметричная запись матрицы «страна-страна»: собственные числа те же, вектор возвращаем делением на корень
  const s = new Float64Array(nc * nc);
  for (let p = 0; p < np; p++) {
    const who: number[] = [];
    for (let c = 0; c < nc; c++) if (m[c * np + p]) who.push(c);
    for (const a of who) for (const b of who) s[a * nc + b] += 1 / ubiquity[p];
  }
  for (let a = 0; a < nc; a++) for (let b = 0; b < nc; b++) s[a * nc + b] /= Math.sqrt(diversity[a] * diversity[b]);
  const root = diversity.map(Math.sqrt);
  const first = root.map((v) => v / Math.hypot(...root));
  const seed = root.map((v, i) => v * diversity[i] + 1e-3 * Math.sin(i + 1));
  const second = leading(s, nc, [first], seed);
  const third = leading(s, nc, [first, second.vector], seed.map((v, i) => v * Math.cos(i + 1)));

  const k = second.vector.map((v, i) => v / root[i]);
  const spread = new Float64Array(nc);
  const q = new Float64Array(np);
  for (let c = 0; c < nc; c++)
    for (let p = 0; p < np; p++)
      if (m[c * np + p]) {
        spread[c] += ubiquity[p] / diversity[c];
        q[p] += k[c] / ubiquity[p];
      }
  // Среднее товаров страны это λ·k. По нему и нормируем, тогда ECI страны равен среднему PCI её товаров
  const kc = k.map((v) => v * second.value);
  const avg = kc.reduce((a, b) => a + b, 0) / nc;
  const sd = Math.sqrt(kc.reduce((a, b) => a + (b - avg) ** 2, 0) / nc);
  const mid = diversity.reduce((a, b) => a + b, 0) / nc;
  const sign = kc.reduce((a, b, i) => a + (b - avg) * (diversity[i] - mid), 0) < 0 ? -1 : 1;
  const norm = (v: number) => (sign * (v - avg)) / sd;
  return { diversity, ubiquity, spread, eci: kc.map(norm), pci: q.map(norm), raw: q.map((v) => (sign * v) / sd), lambda: [second.value, third.value] };
}

/** Близость товаров: меньшая из двух вероятностей вывозить один товар, если вывозится другой. Сам себе товар близок на 1. */
export function proximity(m: Uint8Array, nc: number, np: number): Float64Array {
  const phi = new Float64Array(np * np);
  const ubiquity = new Float64Array(np);
  for (let c = 0; c < nc; c++) {
    const mine: number[] = [];
    for (let p = 0; p < np; p++) if (m[c * np + p]) mine.push(p);
    for (const a of mine) {
      ubiquity[a]++;
      for (const b of mine) phi[a * np + b]++;
    }
  }
  for (let a = 0; a < np; a++) for (let b = 0; b < np; b++) phi[a * np + b] /= Math.max(ubiquity[a], ubiquity[b]) || 1;
  return phi;
}

const NEAR = new WeakMap<Float64Array, Float64Array>();

/** Сумма близостей каждого товара ко всем остальным. */
function reach(phi: Float64Array, np: number): Float64Array {
  let r = NEAR.get(phi);
  if (!r) {
    r = new Float64Array(np);
    for (let i = 0; i < phi.length; i++) r[i % np] += phi[i];
    NEAR.set(phi, r);
  }
  return r;
}

/** Плотность: какая часть близких к товару позиций у страны уже есть. Расстояние равно 1 минус плотность. */
export function densityOf(has: Uint8Array, phi: Float64Array, np: number): Float64Array {
  const d = new Float64Array(np);
  for (let q = 0; q < np; q++) if (has[q]) for (let p = 0; p < np; p++) d[p] += phi[q * np + p];
  const all = reach(phi, np);
  return d.map((v, p) => v / all[p]);
}

/** Простор для роста (COI) до нормировки: сложность ещё не освоенных товаров, взвешенная по плотности. */
export function outlookOf(has: Uint8Array, density: Float64Array, raw: Float64Array): number {
  return density.reduce((s, d, p) => s + (has[p] ? 0 : d * raw[p]), 0);
}

/** Среднее 0, стандартное отклонение 1 по генеральной совокупности. */
export function standardize(v: Float64Array): Float64Array {
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - avg) ** 2, 0) / v.length);
  return v.map((x) => (x - avg) / sd);
}

/** Прибавка к простору для роста (COG): насколько новый товар приблизит страну к другим неосвоенным и сложным. */
export function gainOf(has: Uint8Array, phi: Float64Array, raw: Float64Array): Float64Array {
  const np = raw.length;
  const all = reach(phi, np);
  const g = new Float64Array(np);
  for (let q = 0; q < np; q++) {
    if (has[q]) continue;
    const w = raw[q] / all[q];
    for (let p = 0; p < np; p++) g[p] += phi[q * np + p] * w;
  }
  return g.map((v, p) => (has[p] ? 0 : v));
}

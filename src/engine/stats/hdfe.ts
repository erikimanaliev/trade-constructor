/** Фиксированные эффекты: нумерация групп, отсев одиночек и вычитание эффектов из столбцов без фиктивных переменных. */

export interface Groups {
  /** Номер группы для каждой строки, от нуля подряд */
  id: Int32Array;
  size: number;
}

/** Нумерует группы заново по строкам rows (или по всем). */
export function groups(raw: ArrayLike<number>, rows?: Int32Array): Groups {
  const n = rows ? rows.length : raw.length;
  const map = new Map<number, number>();
  const id = new Int32Array(n);
  for (let r = 0; r < n; r++) {
    const v = raw[rows ? rows[r] : r];
    let g = map.get(v);
    if (g === undefined) map.set(v, (g = map.size));
    id[r] = g;
  }
  return { id, size: map.size };
}

/** Нумерует периоды по возрастанию: у самого раннего номер ноль. */
export function periods(time: ArrayLike<number>, rows?: Int32Array): Groups {
  const v = rows ? Float64Array.from(rows, (r) => time[r]) : Float64Array.from(time);
  const rank = new Map([...new Set(v)].sort((a, b) => a - b).map((t, q) => [t, q]));
  return { id: Int32Array.from(v, (t) => rank.get(t)!), size: rank.size };
}

/** Пересечение двух группировок: пара номеров становится одной группой. */
export function cross2(a: Groups, b: Groups): Groups {
  const key = new Float64Array(a.id.length);
  for (let r = 0; r < key.length; r++) key[r] = a.id[r] * b.size + b.id[r];
  return groups(key);
}

/** Каждая группа inner целиком лежит внутри одной группы outer. */
export function nested(inner: Groups, outer: Groups): boolean {
  const home = new Int32Array(inner.size).fill(-1);
  for (let r = 0; r < inner.id.length; r++) {
    const g = inner.id[r];
    if (home[g] < 0) home[g] = outer.id[r];
    else if (home[g] !== outer.id[r]) return false;
  }
  return true;
}

/**
 * Убирает строки, которые эффект предсказывает точно, пока такие есть:
 * группы из одного наблюдения (Correia, 2015) и, если передан y, группы, где y везде ноль.
 * keep меняется на месте.
 */
export function prune(fe: Groups[], keep: Uint8Array, y?: Float64Array): { singletons: number; separated: number } {
  const out = { singletons: 0, separated: 0 };
  const sweep = (bad: (f: Groups) => Uint8Array) => {
    let total = 0;
    for (let found = -1; found !== 0; total += found) {
      found = 0;
      for (const f of fe) {
        const drop = bad(f);
        for (let r = 0; r < keep.length; r++)
          if (keep[r] && drop[f.id[r]]) {
            keep[r] = 0;
            found++;
          }
      }
    }
    return total;
  };
  const single = (f: Groups) => {
    const count = new Int32Array(f.size);
    for (let r = 0; r < keep.length; r++) if (keep[r]) count[f.id[r]]++;
    return Uint8Array.from(count, (c) => (c === 1 ? 1 : 0));
  };
  const empty = (f: Groups) => {
    const drop = new Uint8Array(f.size).fill(1);
    for (let r = 0; r < keep.length; r++) if (keep[r] && y![r] > 0) drop[f.id[r]] = 0;
    return drop;
  };
  for (let found = -1; found !== 0; ) {
    const a = sweep(single);
    const b = y ? sweep(empty) : 0;
    out.singletons += a;
    out.separated += b;
    found = b;
  }
  return out;
}

const BLOCK = 1024;

/**
 * Вычитает эффекты из столбца. Самая большая группировка (обычно пары стран) убирается точно,
 * остальные находятся методом сопряжённых градиентов: на несбалансированных весах PPML
 * поочерёдное вычитание средних сходится в десятки раз медленнее.
 */
export class Absorber {
  private readonly main: Groups;
  /** Номер коэффициента: у каждой группировки свой отрезок общего вектора */
  private readonly rest: Int32Array[] = [];
  private readonly m: number = 0;
  private readonly mean: Float64Array;
  private readonly mass: Float64Array;
  private readonly diag: Float64Array;
  private w?: Float64Array;

  constructor(readonly fe: Groups[], readonly n: number) {
    this.main = fe.reduce((a, b) => (b.size > a.size ? b : a));
    for (const f of fe) {
      if (f === this.main) continue;
      this.rest.push(f.id.map((g) => g + this.m));
      this.m += f.size;
    }
    this.mean = new Float64Array(this.main.size);
    this.mass = new Float64Array(this.main.size);
    this.diag = new Float64Array(this.m);
    this.weigh();
  }

  weigh(w?: Float64Array): this {
    this.w = w;
    const total = (id: Int32Array, out: Float64Array) => {
      out.fill(0);
      for (let r = 0; r < this.n; r++) out[id[r]] += w ? w[r] : 1;
    };
    total(this.main.id, this.mass);
    const part = new Float64Array(this.m);
    this.diag.fill(0);
    for (const id of this.rest) {
      total(id, part);
      for (let g = 0; g < this.m; g++) this.diag[g] += part[g];
    }
    return this;
  }

  /** x -= среднее по самой большой группировке */
  private center(x: Float64Array): void {
    const { mean, mass, n, w } = this;
    const id = this.main.id;
    mean.fill(0);
    if (w) for (let r = 0; r < n; r++) mean[id[r]] += w[r] * x[r];
    else for (let r = 0; r < n; r++) mean[id[r]] += x[r];
    for (let g = 0; g < mean.length; g++) mean[g] = mass[g] > 0 ? mean[g] / mass[g] : 0;
    for (let r = 0; r < n; r++) x[r] -= mean[id[r]];
  }

  /** Взвешенные суммы столбца по остальным группировкам */
  private gather(x: Float64Array, out: Float64Array): void {
    const { n, w } = this;
    out.fill(0);
    for (const id of this.rest)
      if (w) for (let r = 0; r < n; r++) out[id[r]] += w[r] * x[r];
      else for (let r = 0; r < n; r++) out[id[r]] += x[r];
  }

  /** Матрица системы на вектор: эффекты разложить по строкам, вычесть среднее, собрать обратно */
  private apply(a: Float64Array, out: Float64Array, u: Float64Array): void {
    const { mean, mass, n, w, rest } = this;
    const id = this.main.id;
    mean.fill(0);
    out.fill(0);
    for (let s = 0; s < n; s += BLOCK) {
      const e = Math.min(n, s + BLOCK);
      this.spread(a, u, s, e);
      if (w) for (let r = s; r < e; r++) mean[id[r]] += w[r] * u[r - s];
      else for (let r = s; r < e; r++) mean[id[r]] += u[r - s];
    }
    for (let g = 0; g < mean.length; g++) mean[g] = mass[g] > 0 ? mean[g] / mass[g] : 0;
    for (let s = 0; s < n; s += BLOCK) {
      const e = Math.min(n, s + BLOCK);
      this.spread(a, u, s, e);
      if (w) for (let r = s; r < e; r++) u[r - s] = w[r] * (u[r - s] - mean[id[r]]);
      else for (let r = s; r < e; r++) u[r - s] -= mean[id[r]];
      for (const q of rest) for (let r = s; r < e; r++) out[q[r]] += u[r - s];
    }
  }

  private spread(a: Float64Array, u: Float64Array, s: number, e: number): void {
    const first = this.rest[0];
    for (let r = s; r < e; r++) u[r - s] = a[first[r]];
    for (let q = 1; q < this.rest.length; q++) {
      const id = this.rest[q];
      for (let r = s; r < e; r++) u[r - s] += a[id[r]];
    }
  }

  /**
   * Столбец за вычетом эффектов, на месте. Остановка: групповые средние остатка
   * меньше tol от разброса столбца (scale, взвешенная сумма квадратов).
   */
  demean(x: Float64Array, scale: number, tol: number): number {
    this.center(x);
    if (!this.m) return 1;
    const { m, diag } = this;
    const a = new Float64Array(m);
    const res = new Float64Array(m);
    const dir = new Float64Array(m);
    const image = new Float64Array(m);
    const u = new Float64Array(BLOCK);
    this.gather(x, res);
    const inv = Float64Array.from(diag, (d) => (d > 0 ? 1 / d : 0));
    let rz = 0;
    for (let g = 0; g < m; g++) {
      dir[g] = res[g] * inv[g];
      rz += res[g] * dir[g];
    }
    const goal = tol * tol * scale;
    let it = 0;
    for (; it < 5000 && rz > goal; it++) {
      this.apply(dir, image, u);
      let curve = 0;
      for (let g = 0; g < m; g++) curve += dir[g] * image[g];
      if (!(curve > 0)) break;
      const step = rz / curve;
      let next = 0;
      for (let g = 0; g < m; g++) {
        a[g] += step * dir[g];
        res[g] -= step * image[g];
        next += res[g] * res[g] * inv[g];
      }
      const turn = next / rz;
      rz = next;
      for (let g = 0; g < m; g++) dir[g] = res[g] * inv[g] + turn * dir[g];
    }
    for (let s = 0; s < this.n; s += BLOCK) {
      const e = Math.min(this.n, s + BLOCK);
      this.spread(a, u, s, e);
      for (let r = s; r < e; r++) x[r] -= u[r - s];
    }
    this.center(x);
    return it + 1;
  }
}

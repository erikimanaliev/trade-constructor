import type { Column } from './api';
import { chiTail, normalTwoSided } from './dist';
import { apply, cross, eigen, invert, quad, table, times, type Matrix, type Vec } from './regression';

/**
 * Динамическая панель: y зависит от своего прошлого значения, а у каждой страны есть постоянное отличие.
 * Разностный GMM (Arellano, Bond, 1991) и системный (Arellano, Bover, 1995; Blundell, Bond, 1998), двухшаговый,
 * с поправкой Виндмейера. Формулы и порядок шагов как в xtabond2 (Roodman, 2009).
 */
export interface GmmInput {
  /** Все строки набора, вместе с теми, что нужны только для инструментов. NaN значит «нет данных» */
  y: Vec;
  x: Column[];
  unit: ArrayLike<number>;
  time: ArrayLike<number>;
  /** Строка входит в уравнение: выбранные годы и нет пропусков */
  use: ArrayLike<number>;
  /** Переменные, прошлые уровни которых служат инструментами: сам y и те x, что зависят от результата */
  deep: { name: string; v: Vec }[];
  /** Какие x сами себе инструменты: внешние переменные */
  outer: string[];
  /** Отдельная переменная на каждый год */
  years: boolean;
  system: boolean;
  /** Сколько прошлых уровней брать, начиная со второго */
  depth: number;
  /** Один инструмент на лаг, а не на лаг и год (Roodman, 2009) */
  collapse: boolean;
}

interface Test {
  stat: number;
  p: number;
}

export interface GmmOut extends ReturnType<typeof table> {
  /** Уравнений, на которых считается модель: в разностях или в уровнях */
  n: number;
  groups: number;
  instruments: number;
  /** Автокорреляция разностей ошибок первого и второго порядка */
  ar: (Test | null)[];
  /** Все инструменты вместе согласованы */
  hansen: (Test & { df: number }) | null;
  /** Дополнительные инструменты системного метода */
  extra: (Test & { df: number }) | null;
  dropped: string[];
  /** Номера строк, которые вошли в уравнение уровней */
  used: Int32Array;
  years: number[];
}

/** Один объект: строки уравнений в разностях, затем в уровнях */
interface Block {
  /** Номер периода строки, для уровней сдвинут на LEVEL */
  t: Int32Array;
  y: Vec;
  X: Vec[];
  Z: Vec[];
  diffs: number;
}

const LEVEL = 100_000;

export function gmm(p: GmmInput): GmmOut {
  const { y, x, unit, time, use, deep, outer, system, depth } = p;
  const at = new Map<number, Map<number, number>>();
  const all = new Set<number>();
  for (let r = 0; r < y.length; r++) {
    let m = at.get(unit[r]);
    if (!m) at.set(unit[r], (m = new Map()));
    m.set(time[r], r);
    if (use[r]) all.add(time[r]);
  }
  const span = [...all].sort((a, b) => a - b);
  if (span.length < 3) throw new Error('Динамической панели нужно хотя бы три года подряд с данными');

  // Уравнения: разность есть, если соседние годы оба полные
  const rows = [...at.values()].map((m) => {
    const own = [...m].filter(([, r]) => use[r]).sort((a, b) => a[0] - b[0]);
    return { m, level: own.map(([, r]) => r), diff: own.flatMap(([t, r]) => (use[m.get(t - 1) ?? -1] ? [[r, m.get(t - 1)!] as const] : [])) };
  });
  const live = rows.filter((g) => (system ? g.level.length : g.diff.length));
  if (system && !live.some((g) => g.diff.length)) throw new Error('Нет ни одной пары соседних лет без пропусков: уравнений в разностях не остаётся, и системный GMM превращается в обычный метод инструментов. Возьмите больше лет');
  if (live.length < 2) throw new Error('Нет стран с двумя соседними годами без пропусков: разности посчитать не из чего');
  const eqYears = [...new Set(live.flatMap((g) => (system ? g.level : g.diff.map((d) => d[0])).map((r) => time[r])))].sort((a, b) => a - b);
  // Базовый год: без него годовые переменные не сливаются с константой
  const years = p.years ? eqYears.slice(system ? 1 : 0) : [];
  const names = [...x.map((c) => c.name), ...years.map((t) => `year_${t}`), ...(system ? ['const'] : [])];

  // Инструменты: прошлые уровни для разностей, прошлые разности для уровней, внешние переменные как есть
  type Tool = { name: string; level: boolean; own: boolean; at(m: Map<number, number>, r: number, before: number): number; side: 'diff' | 'level' | 'both' };
  const tools: Tool[] = [];
  const fine = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v : 0);
  const back = (v: Vec, m: Map<number, number>, t: number) => {
    const q = m.get(t);
    return q === undefined ? undefined : v[q];
  };
  const spots = p.collapse ? [null] : eqYears;
  for (const { name, v } of deep) {
    for (let l = 2; l < 2 + depth; l++)
      for (const s of spots)
        tools.push({ name: `${name}, ${l}`, level: false, own: false, side: 'diff', at: (m, r) => (s === null || time[r] === s ? fine(back(v, m, time[r] - l)) : 0) });
    if (system)
      for (const s of spots)
        tools.push({
          name: `Δ ${name}`, level: true, own: false, side: 'level',
          at: (m, r) => {
            const [a, b] = [back(v, m, time[r] - 1), back(v, m, time[r] - 2)];
            return (s === null || time[r] === s) && a !== undefined && b !== undefined ? fine(a - b) : 0;
          },
        });
  }
  const same = (name: string, v: (r: number) => number): Tool => ({ name, level: false, own: true, side: 'both', at: (_, r, q) => (q < 0 ? v(r) : v(r) - v(q)) });
  for (const c of x) if (outer.includes(c.name)) tools.push(same(c.name, (r) => c.v[r]));
  for (const t of years) tools.push(same(`year_${t}`, (r) => (time[r] === t ? 1 : 0)));
  if (system) tools.push({ name: 'const', level: false, own: true, side: 'level', at: () => 1 });

  // Один и тот же порядок, как бы ни были перечислены переменные: из повторов всегда остаётся один и тот же инструмент
  tools.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const right: ((r: number) => number)[] = [...x.map((c) => (r: number) => c.v[r]), ...years.map((t) => (r: number) => (time[r] === t ? 1 : 0)), ...(system ? [() => 1] : [])];
  const blocks: Block[] = live.map((g) => {
    const list = [...g.diff.map(([r, q]) => [r, q] as const), ...(system ? g.level.map((r) => [r, -1] as const) : [])];
    const make = (f: (r: number) => number) => Float64Array.from(list, ([r, q]) => (q < 0 ? f(r) : f(r) - f(q)));
    return {
      t: Int32Array.from(list, ([r, q]) => time[r] + (q < 0 ? LEVEL : 0)),
      y: make((r) => y[r]),
      X: right.map(make),
      Z: tools.map((z) => Float64Array.from(list, ([r, q]) => ((q < 0 && z.side === 'diff') || (q >= 0 && z.side === 'level') ? 0 : z.at(g.m, r, q)))),
      diffs: g.diff.length,
    };
  });

  const sum = (f: (b: Block) => Matrix): Matrix => {
    const parts = blocks.map(f);
    const out = parts[0].map((row) => [...row]);
    for (let i = 1; i < parts.length; i++) out.forEach((row, a) => row.forEach((_, b) => (row[b] += parts[i][a][b])));
    return out;
  };
  // Повторы среди переменных и инструментов убираются до расчёта
  const kx = invert(sum((b) => cross(b.X, b.X))).keep;
  const kz = invert(sum((b) => cross(b.Z, b.Z))).keep;
  for (const b of blocks) {
    b.X = kx.map((a) => b.X[a]);
    b.Z = kz.map((a) => b.Z[a]);
  }
  const tool = kz.map((a) => tools[a]);
  const [K, J] = [kx.length, kz.length];
  if (J < K) throw new Error('Инструментов меньше, чем коэффициентов: добавьте прошлые уровни или уберите часть переменных');

  /** Ожидаемая связь ошибок одного объекта, если сами ошибки независимы: M·M', где M это разность и уровень */
  const expected = (b: Block) => {
    const n = b.t.length;
    return b.Z.map((z) => {
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const [li, lj] = [b.t[i] >= LEVEL, b.t[j] >= LEVEL];
          const gap = (b.t[i] % LEVEL) - (b.t[j] % LEVEL);
          const h = li && lj ? (gap ? 0 : 1) : li ? (gap === 0 ? 1 : gap === -1 ? -1 : 0) : lj ? (gap === 0 ? 1 : gap === 1 ? -1 : 0) : gap === 0 ? 2 : Math.abs(gap) === 1 ? -1 : 0;
          if (h) out[i] += h * z[j];
        }
      return out;
    });
  };
  const ZX = sum((b) => cross(b.Z, b.X));
  const Zy = sum((b) => cross(b.Z, [b.y])).map((r) => r[0]);
  const XZ = ZX[0].map((_, a) => ZX.map((row) => row[a]));
  const whole = (M: Matrix) => {
    const { keep, inv } = invert(M, undefined, 1e-12);
    return keep.length === M.length ? { inv, rank: keep.length } : pseudo(M);
  };
  const step = (A: Matrix) => {
    const XZA = times(XZ, A);
    const V = invert(times(XZA, ZX), undefined, 1e-14).inv;
    return { XZA, V, beta: apply(V, apply(XZA, Zy)) };
  };
  const residuals = (beta: number[]) => blocks.map((b) => b.y.map((v, r) => v - beta.reduce((s, c, a) => s + c * b.X[a][r], 0)));
  /** Вклад объекта в условия моментов: Z'u */
  const moments = (u: Vec[]) => blocks.map((b, i) => b.Z.map((z) => z.reduce((s, v, r) => s + v * u[i][r], 0)));
  const outerSum = (P: number[][], Q: number[][]): Matrix => {
    const out = P[0].map(() => new Array<number>(Q[0].length).fill(0));
    P.forEach((v, i) => v.forEach((c, a) => c && Q[i].forEach((d, b) => (out[a][b] += c * d))));
    return out;
  };

  const A1 = whole(sum((b) => cross(b.Z, expected(b)))).inv;
  const one = step(A1);
  if (one.V.length < K) throw new Error('Инструменты не различают переменные: уберите одну из них или возьмите больше лет');
  const u1 = residuals(one.beta);
  const g1 = moments(u1);
  const S = outerSum(g1, g1);
  const { inv: A2, rank } = whole(S);
  const two = step(A2);
  if (two.V.length < K) throw new Error('Инструменты не различают переменные: уберите одну из них или возьмите больше лет');
  const u2 = residuals(two.beta);
  const g2 = moments(u2);
  const total = g2[0].map((_, a) => g2.reduce((s, g) => s + g[a], 0));

  // Поправка Виндмейера (2005): без неё двухшаговые ошибки сильно занижены
  const first = times(one.V, one.XZA);
  const V1 = times(times(first, S), flip(first));
  const weighted = apply(A2, total);
  const lead = times(two.V, two.XZA);
  const D: Matrix = Array.from({ length: K }, () => new Array<number>(K).fill(0));
  for (let a = 0; a < K; a++) {
    const gx = moments(blocks.map((b) => b.X[a]));
    const cut = new Array<number>(J).fill(0);
    gx.forEach((g, i) => {
      const [q1, qx] = [dotted(g1[i], weighted), dotted(g, weighted)];
      for (let j = 0; j < J; j++) cut[j] += g[j] * q1 + g1[i][j] * qx;
    });
    apply(lead, cut).forEach((v, i) => (D[i][a] = v));
  }
  const DV = times(D, two.V);
  const DVD = times(times(D, V1), flip(D));
  const V = two.V.map((row, a) => row.map((v, b) => v + DV[a][b] + DV[b][a] + DVD[a][b]));

  const over = J - K;
  const hansenStat = quad(A2, total);
  const kept = kx.map((a) => names[a]);
  const n = blocks.reduce((s, b) => s + (system ? b.t.length - b.diffs : b.diffs), 0);

  // Проверка дополнительных условий: пересчёт без них с тем же весом остальных (Hayashi, 2000)
  let extra: GmmOut['extra'] = null;
  const stay = tool.flatMap((t, a) => (t.level ? [] : [a]));
  if (system && stay.length < J && stay.length >= K && rank === J) {
    const w = whole(stay.map((a) => stay.map((b) => S[a][b]))).inv;
    const [zx, zy] = [stay.map((a) => ZX[a]), stay.map((a) => Zy[a])];
    const xz = flip(zx);
    const v = invert(times(times(xz, w), zx), undefined, 1e-14).inv;
    if (v.length === K) {
      const b = apply(v, apply(times(xz, w), zy));
      const g = zy.map((c, i) => c - dotted(zx[i], b));
      const stat = Math.max(0, hansenStat - quad(w, g));
      extra = { stat, df: J - stay.length, p: chiTail(stat, J - stay.length) };
    }
  }

  const { V: T2, XZA } = two;
  const serial = (order: number): Test | null => {
    let num = 0;
    let own = 0;
    const wx = new Array<number>(K).fill(0);
    const zuw = new Array<number>(J).fill(0);
    let pairs = 0;
    blocks.forEach((b, i) => {
      const seen = new Map<number, number>();
      for (let r = 0; r < b.diffs; r++) seen.set(b.t[r], r);
      let s = 0;
      for (let r = 0; r < b.diffs; r++) {
        const q = seen.get(b.t[r] - order);
        if (q === undefined) continue;
        pairs++;
        s += u2[i][q] * u2[i][r];
        for (let a = 0; a < K; a++) wx[a] += u2[i][q] * b.X[a][r];
      }
      num += s;
      own += s * s;
      if (s) for (let j = 0; j < J; j++) zuw[j] += g2[i][j] * s;
    });
    if (!pairs) return null;
    const v = own - 2 * dotted(wx, apply(T2, apply(XZA, zuw))) + quad(V, wx);
    if (!(v > 0)) return null;
    const stat = num / Math.sqrt(v);
    return { stat, p: normalTwoSided(stat) };
  };

  return {
    ...table(kept, two.beta, { vcov: V, df: Infinity }),
    n,
    groups: live.length,
    instruments: J,
    ar: [1, 2].map(serial),
    hansen: over > 0 && rank === J ? { stat: hansenStat, df: over, p: chiTail(hansenStat, over) } : null,
    extra,
    dropped: x.map((c) => c.name).filter((c) => !kept.includes(c)),
    used: Int32Array.from(live.flatMap((g) => (system ? g.level : [...new Set(g.diff.flat())].sort((a, b) => a - b)))),
    years: eqYears,
  };
}

const dotted = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const flip = (A: Matrix): Matrix => A[0].map((_, b) => A.map((row) => row[b]));

/**
 * Обратная по Муру и Пенроузу для вырожденной матрицы весов: стран меньше, чем инструментов. Так же поступают plm и pydynpd.
 * Обращать часть строк нельзя: какая часть останется, зависит от порядка переменных, и вместе с ней меняется оценка.
 */
function pseudo(M: Matrix): { inv: Matrix; rank: number } {
  // Ранг не должен зависеть от единиц, поэтому он считается по матрице с единицами на диагонали
  const size = M.map((row, a) => Math.sqrt(row[a]));
  const unit = eigen(M.map((row, a) => row.map((v, b) => (size[a] && size[b] ? v / size[a] / size[b] : 0)))).values;
  const rank = unit.filter((v) => v > 1e-10 * Math.max(...unit)).length;
  const { values, vectors } = eigen(M);
  const top = values.map((v, q) => ({ v, q })).sort((a, b) => b.v - a.v).slice(0, rank);
  return { inv: M.map((_, a) => M.map((_, b) => top.reduce((s, { v, q }) => s + (vectors[a][q] * vectors[b][q]) / v, 0))), rank };
}

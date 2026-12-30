import type { Column, Cov, FitOut } from './api';
import { chiTail } from './dist';
import { demeaned, fit, squares, within } from './fit';
import { groups, type Groups } from './hdfe';
import { apply, invert, jointZero, pick, quad, type Matrix, type Vec } from './regression';

/**
 * Панельные оценки: случайные эффекты, «между» и первые разности. Каждая сводится к МНК на преобразованных данных,
 * поэтому ковариации те же, что у обычной регрессии.
 *   re  Swamy, Arora (1972): y_it − θ_i·ȳ_i на x_it − θ_i·x̄_i, θ_i = 1 − √(σ²_e / (T_i·σ²_u + σ²_e)).
 *       σ²_e из внутригрупповой регрессии, σ²_u = max(0, σ²_b − σ²_e/T̄), T̄ среднее гармоническое. Как xtreg, re
 *       в Stata и linearmodels RandomEffects; на полных панелях то же, что plm (random.method = "swar").
 *   be  МНК на средних по единице, у каждой единицы один вес. Как xtreg, be и linearmodels BetweenOLS.
 *   fd  МНК без константы на изменениях к прошлому году. Разность через пропущенный год не берётся.
 */
export interface PanelInput {
  y: Vec;
  x: Column[];
  unit: Int32Array;
  time: Int32Array;
  method: 're' | 'be' | 'fd';
  /** Эффекты года: у re отдельные переменные, у fd вычитаются из изменений */
  years?: boolean;
  /** fd: другие эффекты, которые меняются во времени */
  fe?: { name: string; id: ArrayLike<number> }[];
  cov: Cov;
}

export interface PanelOut extends FitOut {
  units: number;
  /** Переменные в том виде, в каком шла оценка: средние у be, изменения у fd, без доли среднего у re. По ним считается VIF */
  X: Column[];
  /** Эффекты, которые вычитались из этих переменных */
  fe?: Int32Array[];
  /** re: преобразованная константа, у каждой страны своя */
  level?: Float64Array;
  /** re: разброс случайного эффекта, обычной ошибки, доля эффекта в общем разбросе, наименьшая и наибольшая θ */
  re?: { su: number; se: number; rho: number; theta: [number, number] };
  /** re: квадраты корреляций предсказания с фактом внутри, между и в целом, как в Stata */
  r2s?: { within: number; between: number; overall: number };
}

/** Имя переменной года в модели со случайными эффектами */
export const yearName = (t: number) => `year_${t}`;


function means(v: Vec, g: Groups, count: Float64Array): Vec {
  const m = new Float64Array(g.size);
  for (let r = 0; r < v.length; r++) m[g.id[r]] += v[r];
  return m.map((s, i) => s / count[i]);
}

const counts = (g: Groups): Float64Array => {
  const n = new Float64Array(g.size);
  for (const i of g.id) n[i]++;
  return n;
};

/** Ковариация на отобранных строках: группы и периоды берутся у них же. */
const covAt = (cov: Cov, rows: Int32Array): Cov =>
  cov.kind === 'cluster' ? { kind: 'cluster', by: cov.by.map((g) => Int32Array.from(rows, (r) => g[r])) } : cov.kind === 'dk' ? { ...cov, time: Int32Array.from(rows, (r) => cov.time[r]) } : cov;

const corr2 = (a: Vec, b: Vec): number => {
  const mean = (v: Vec) => v.reduce((s, x) => s + x, 0) / v.length;
  const [ma, mb] = [mean(a), mean(b)];
  let [ab, aa, bb] = [0, 0, 0];
  for (let r = 0; r < a.length; r++) {
    ab += (a[r] - ma) * (b[r] - mb);
    aa += (a[r] - ma) ** 2;
    bb += (b[r] - mb) ** 2;
  }
  return (ab * ab) / (aa * bb);
};

/** Года выборки отдельными переменными, первый год в сравнении. */
function yearColumns(time: Int32Array): Column[] {
  const list = [...new Set(time)].sort((a, b) => a - b);
  return list.slice(1).map((t) => ({ name: yearName(t), v: Float64Array.from(time, (v) => +(v === t)) }));
}

export function panel(p: PanelInput): PanelOut {
  const g = groups(p.unit);
  if (g.size < 2) throw new Error('Для этого метода нужны хотя бы две страны или пары стран');
  return p.method === 're' ? random(p, g) : p.method === 'be' ? between(p, g) : difference(p);
}

// ---------- Случайные эффекты ----------

interface Weights {
  s2e: number;
  s2u: number;
  theta: Float64Array;
  x: Column[];
}

/** Разброс постоянной и случайной части ошибки и вес среднего для каждой единицы. */
function components(p: Pick<PanelInput, 'y' | 'x' | 'time' | 'years'>, g: Groups): Weights {
  const n = p.y.length;
  const T = counts(g);
  const all = [...p.x, ...(p.years ? yearColumns(p.time) : [])];
  const w = within(all, [g]);
  const df = n - g.size - w.keep.length;
  if (df <= 0) throw new Error('Наблюдений на одну страну слишком мало: случайные эффекты оценить нельзя');
  const yw = demeaned(p.y, [g]);
  const e = yw.slice();
  const b = apply(w.inv, w.X.map((x) => x.reduce((s, v, r) => s + v * yw[r], 0)));
  w.X.forEach((x, a) => x.forEach((v, r) => (e[r] -= b[a] * v)));
  const s2e = squares(e) / df;
  const one = { name: 'const', v: new Float64Array(g.size).fill(1) };
  const mb = [one, ...all.map((c) => ({ name: c.name, v: means(c.v, g, T) }))];
  const yb = means(p.y, g, T);
  const { X, keep, inv } = within(mb, []);
  if (g.size <= keep.length) throw new Error('Стран меньше, чем переменных: случайные эффекты оценить нельзя');
  const bb = apply(inv, X.map((x) => x.reduce((s, v, i) => s + v * yb[i], 0)));
  const eb = yb.slice();
  X.forEach((x, a) => x.forEach((v, i) => (eb[i] -= bb[a] * v)));
  const harmonic = g.size / T.reduce((s, t) => s + 1 / t, 0);
  const s2u = Math.max(0, squares(eb) / (g.size - keep.length) - s2e / harmonic);
  return { s2e, s2u, theta: T.map((t) => 1 - Math.sqrt(s2e / (t * s2u + s2e))), x: all };
}

/** Вычитает из столбца долю θ_i среднего по единице. */
function quasi(v: Vec, g: Groups, T: Float64Array, theta: Float64Array): Vec {
  const m = means(v, g, T);
  return v.map((x, r) => x - theta[g.id[r]] * m[g.id[r]]);
}

function gls(p: Pick<PanelInput, 'y' | 'cov'>, g: Groups, w: Weights, x: Column[]): FitOut {
  const T = counts(g);
  const level = { name: 'const', v: Float64Array.from(g.id, (i) => 1 - w.theta[i]) };
  return fit({ y: quasi(p.y, g, T, w.theta), x: [level, ...x.map((c) => ({ name: c.name, v: quasi(c.v, g, T, w.theta) }))], method: 'ols', constant: false, cov: p.cov });
}

function random(p: PanelInput, g: Groups): PanelOut {
  const w = components(p, g);
  const out = gls(p, g, w, w.x);
  const T = counts(g);
  const byName = new Map([['const', new Float64Array(p.y.length).fill(1)], ...w.x.map((c) => [c.name, c.v] as const)]);
  const fitted = new Float64Array(p.y.length);
  out.names.forEach((name, a) => byName.get(name)!.forEach((v, r) => (fitted[r] += out.beta[a] * v)));
  const slopes = out.names.flatMap((name, a) => (name === 'const' ? [] : [a]));
  const total = w.s2u + w.s2e;
  return {
    ...out,
    wald: jointZero(out.beta, out.vcov, slopes, out.df),
    fitted,
    resid: p.y.map((v, r) => v - fitted[r]),
    units: g.size,
    X: w.x.map((c) => ({ name: c.name, v: quasi(c.v, g, T, w.theta) })),
    level: Float64Array.from(g.id, (i) => 1 - w.theta[i]),
    re: { su: Math.sqrt(w.s2u), se: Math.sqrt(w.s2e), rho: w.s2u / total, theta: [Math.min(...w.theta), Math.max(...w.theta)] },
    r2s: { within: corr2(demeaned(fitted, [g]), demeaned(p.y, [g])), between: corr2(means(fitted, g, T), means(p.y, g, T)), overall: corr2(fitted, p.y) },
  };
}

// ---------- Между единицами ----------

function between(p: PanelInput, g: Groups): PanelOut {
  const T = counts(g);
  const first = new Int32Array(g.size).fill(-1);
  g.id.forEach((i, r) => first[i] < 0 && (first[i] = r));
  if (p.cov.kind === 'dk') throw new Error('Ошибки Дрисколла-Края здесь не подходят: времени в этой модели уже нет');
  const X = p.x.map((c) => ({ name: c.name, v: means(c.v, g, T) }));
  const out = fit({ y: means(p.y, g, T), x: X, method: 'ols', cov: covAt(p.cov, first) });
  return { ...out, used: at32(first, out.used), units: g.size, X: X.map((c) => ({ name: c.name, v: Float64Array.from(out.used, (r) => c.v[r]) })) };
}
const at32 = (v: Int32Array, rows: Int32Array) => Int32Array.from(rows, (r) => v[r]);

// ---------- Первые разности ----------

function difference(p: PanelInput): PanelOut {
  const last = new Map<string, number>();
  p.time.forEach((t, r) => last.set(`${p.unit[r]}|${t}`, r));
  const now: number[] = [];
  const was: number[] = [];
  p.time.forEach((t, r) => {
    const b = last.get(`${p.unit[r]}|${t - 1}`);
    if (b !== undefined) (now.push(r), was.push(b));
  });
  if (!now.length) throw new Error('Нет ни одной пары соседних лет: первые разности взять не от чего');
  const d = (v: Vec) => Float64Array.from(now, (r, q) => v[r] - v[was[q]]);
  const rows = Int32Array.from(now);
  const fe = [...(p.years ? [{ name: 't', id: at32(p.time, rows) }] : []), ...(p.fe ?? []).map((f) => ({ name: f.name, id: Int32Array.from(rows, (r) => f.id[r]) }))];
  const X = p.x.map((c) => ({ name: c.name, v: d(c.v) }));
  const out = fit({ y: d(p.y), x: X, method: 'ols', constant: false, fe, cov: covAt(p.cov, rows) });
  return { ...out, X: X.map((c) => ({ name: c.name, v: Float64Array.from(out.used, (r) => c.v[r]) })), fe: fe.map((f) => at32(Int32Array.from(f.id), out.used)), used: at32(rows, out.used), units: new Set(Array.from(out.used, (r) => p.unit[rows[r]])).size };
}

// ---------- Тест Хаусмана ----------

export interface Hausman {
  /** Обычный тест: разность оценок к разности их дисперсий. null, если матрица не положительно определена */
  classic: { stat: number; df: number; p: number } | null;
  /** Вспомогательная регрессия со средними по единице и ошибками, сгруппированными по единице */
  robust: { stat: number; df1: number; df2: number; p: number } | null;
  /** Переменные, которые меняются во времени: только их и можно сравнить */
  names: string[];
}

/**
 * Hausman (1978): (b_fe − b_re)'·(V_fe − V_re)⁻¹·(b_fe − b_re), χ²(q). Обе дисперсии обычные и на одной σ² из модели re,
 * как hausman, sigmamore в Stata: с двумя разными σ² матрица разности не всегда положительно определена.
 * Устойчивый вариант (Mundlak, 1978; Wooldridge, 2010, гл. 10): в регрессию re добавляются средние переменных по единице,
 * проверяется, что все они лишние. С эффектами года туда же идут средние переменных года, но они не проверяются: на неполной
 * панели без них регрессия не повторяет фиксированные эффекты. Как phtest(method = "aux") с ошибками по группам; здесь F с поправкой на число групп.
 */
export function hausman(p: Omit<PanelInput, 'method' | 'cov'>): Hausman {
  const g = groups(p.unit);
  const T = counts(g);
  const w = components(p, g);
  const classic: Cov = { kind: 'classic' };
  const re = gls({ y: p.y, cov: classic }, g, w, w.x);
  const fe = fit({ y: p.y, x: w.x, method: 'ols', fe: [{ name: 'c', id: p.unit }], cov: classic });
  const names = p.x.map((c) => c.name).filter((x) => fe.names.includes(x) && re.names.includes(x));
  if (!names.length) return { classic: null, robust: null, names };
  return { classic: plain(names, fe, re), robust: aux(), names };

  function aux(): Hausman['robust'] {
    const mean = w.x.filter((c) => names.includes(c.name) || !p.x.includes(c)).map((c) => ({ name: `${p.x.includes(c) ? 'mean' : 'level'}_${c.name}`, v: ((m) => Float64Array.from(g.id, (i) => m[i]))(means(c.v, g, T)) }));
    const out = gls({ y: p.y, cov: { kind: 'cluster', by: [p.unit] } }, g, w, [...w.x, ...mean]);
    return jointZero(out.beta, out.vcov, out.names.flatMap((name, a) => (name.startsWith('mean_') ? [a] : [])), out.df) ?? null;
  }
}

function plain(names: string[], fe: FitOut, re: FitOut): Hausman['classic'] {
  const [f, r] = [fe, re].map((o) => names.map((x) => o.names.indexOf(x)));
  const d = f.map((a, q) => fe.beta[a] - re.beta[r[q]]);
  const [Vf, Vr] = [pick(fe.vcov, f), pick(re.vcov, r)];
  const same = re.ssr / (re.n - re.k) / (fe.ssr / (fe.n - fe.k));
  const V: Matrix = Vf.map((row, a) => row.map((v, b) => v * same - Vr[a][b]));
  if (!positive(V)) return null;
  const { keep, inv } = invert(V, undefined, 1e-14);
  if (keep.length < names.length) return null;
  const stat = quad(inv, d);
  return { stat, df: names.length, p: chiTail(stat, names.length) };
}

/** Разложение Холецкого есть только у положительно определённой матрицы. */
function positive(V: Matrix): boolean {
  const L = V.map((row) => [...row]);
  for (let a = 0; a < L.length; a++)
    for (let b = 0; b <= a; b++) {
      let s = L[a][b];
      for (let q = 0; q < b; q++) s -= L[a][q] * L[b][q];
      if (a === b) {
        if (!(s > 0)) return false;
        L[a][a] = Math.sqrt(s);
      } else L[a][b] = s / L[b][b];
    }
  return true;
}

// ---------- VIF ----------

/** Что осталось от столбца после регрессии на один другой */
function without(v: Vec, by: Vec): Vec {
  const b = v.reduce((s, x, r) => s + x * by[r], 0) / squares(by);
  return v.map((x, r) => x - b * by[r]);
}

/**
 * Во сколько раз связь с остальными переменными увеличивает дисперсию коэффициента: 1/(1 − R²) регрессии переменной на остальные.
 * С фиксированными эффектами считается на том, что от переменных после них осталось: именно по этой части и идёт оценка.
 * level: столбец константы, если он не из одних единиц. В случайных эффектах на неполной панели константа тоже преобразована
 * и у каждой страны своя, поэтому вычитать обычное среднее нельзя.
 */
export function vif(x: Column[], fe: ArrayLike<number>[] = [], level?: Vec): { name: string; v: number }[] {
  if (x.length < 2) return [];
  const n = x[0].v.length;
  const w = level ? within(x.map((c) => ({ name: c.name, v: without(c.v, level) })), []) : within(x, fe.length ? fe.map((id) => groups(id)) : [groups(new Int32Array(n))]);
  return w.keep.map((q, a) => ({ name: x[q].name, v: squares(w.X[a]) * w.inv[a][a] }));
}


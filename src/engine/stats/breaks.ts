import { lnGamma, normalCdf } from './dist';
import { bisect, checkAll, checkSeries, dot, jointZero, leastSquares, longRunVariance, ols, SeriesError, type SeriesCov, wald, zeros } from './matrix';

/**
 * Структурные сдвиги: тест Чоу для известной даты, sup F для неизвестной, несколько разрывов по Баю и Перрону
 * с интервалами для дат, CUSUM. Дата разрыва здесь всегда номер первого наблюдения новой жизни ряда, счёт с нуля.
 * Сверка со statsmodels и с примером из strucchange: tests/series.breaks.test.ts.
 */

type Cols = ArrayLike<number>[];

export interface BreakOptions {
  /** Столбцы, у которых коэффициенты общие для всего ряда: сезонность, управляющие переменные */
  fixed?: Cols;
  cov?: SeriesCov;
  /** Какую долю ряда занимает самый короткий отрезок */
  trim?: number;
}

const TRIM = 0.15;
const cut = (cols: Float64Array[], a: number, b: number) => cols.map((c) => c.subarray(a, b));

/** Каждый столбец x размножается по отрезкам, которые начинаются в at: у каждого отрезка свои коэффициенты. */
export function regimes(x: Cols, at: number[]): Float64Array[] {
  const edge = [0, ...at, x[0].length];
  return edge.slice(1).flatMap((to, i) => x.map((c) => Float64Array.from(c, (v, t) => (t >= edge[i] && t < to ? v : 0))));
}

export interface BreakTest {
  at: number;
  f: number;
  df1: number;
  df2: number;
  p: number;
}

/** Тест Чоу. Нулевая гипотеза: коэффициенты при x до наблюдения at и начиная с него одинаковы. */
export function chow(y: ArrayLike<number>, x: Cols, at: number, { fixed = [], cov = 'classic' }: BreakOptions = {}): BreakTest {
  const q = x.length;
  if (at <= q || y.length - at <= q) throw new SeriesError('short', 'Дата разрыва слишком близко к краю ряда: по одну сторону от неё не хватает наблюдений.');
  const after = x.map((c) => Float64Array.from(c, (v, t) => (t < at ? 0 : v)));
  const w = jointZero(ols(y, [...x, ...after, ...fixed], cov), x.map((_, j) => q + j));
  return { at, f: w.f, df1: w.df1, df2: w.df2, p: w.p };
}

/** Собственные числа трёхдиагональной матрицы (QL со сдвигом) и проекции вектора z на собственные векторы: всё на месте, в d и z. */
function tridiagonal(d: Float64Array, e: Float64Array, z: Float64Array) {
  const n = d.length;
  for (let l = 0; l < n; l++)
    for (;;) {
      let m = l;
      while (m < n - 1 && Math.abs(e[m]) > 2 ** -52 * (Math.abs(d[m]) + Math.abs(d[m + 1]))) m++;
      if (m === l) break;
      let g = (d[l + 1] - d[l]) / (2 * e[l]);
      let r = Math.sqrt(g * g + 1);
      g = d[m] - d[l] + e[l] / (g + (g < 0 ? -r : r));
      let s = 1;
      let c = 1;
      let p = 0;
      for (let i = m - 1; i >= l; i--) {
        const f = s * e[i];
        const b = c * e[i];
        r = Math.sqrt(f * f + g * g);
        e[i + 1] = r;
        s = f / r;
        c = g / r;
        g = d[i + 1] - p;
        r = (d[i] - g) * s + 2 * c * b;
        p = s * r;
        d[i + 1] = g + p;
        g = c * r - b;
        const v = z[i + 1];
        z[i + 1] = s * z[i] + c * v;
        z[i] = c * z[i] - s * v;
      }
      d[l] -= p;
      e[l] = g;
      e[m] = 0;
    }
}

/**
 * Вероятность увидеть max q·F не меньше stat, когда разрыва нет, а дату выбирали по максимуму F; q: сколько коэффициентов меняется.
 * Предельное распределение Эндрюса (1993): stat не превышен, пока радиальный процесс Орнштейна-Уленбека не вышел за √stat
 * за время 2·ln((1 - trim)/trim) (Эстрелла, 2003). Уравнение решено на двух сетках с поправкой Ричардсона, ошибка меньше 2e-7.
 */
export function supFTail(stat: number, q: number, trim = TRIM): number {
  // На таком расстоянии вероятность меньше 1e-50
  if (stat > 300 + 4 * q) return 0;
  const time = 2 * Math.log((1 - trim) / trim);
  const stay = (cells: number) => {
    const h = Math.sqrt(stat) / cells;
    const w = (r: number) => r ** (q - 1) * Math.exp((-r * r) / 2);
    const vol = Float64Array.from({ length: cells }, (_, i) => w((i + 0.5) * h) * h);
    const flux = Float64Array.from({ length: cells + 1 }, (_, i) => (i ? w(i * h) / (i === cells ? h : 2 * h) : 0));
    const d = vol.map((v, i) => (flux[i] + flux[i + 1]) / v);
    const e = vol.map((v, i) => (i < cells - 1 ? -flux[i + 1] / Math.sqrt(v * vol[i + 1]) : 0));
    const z = vol.map(Math.sqrt);
    tridiagonal(d, e, z);
    return z.reduce((s, v, i) => s + v * v * Math.exp(-d[i] * time), 0) * Math.exp(-(q / 2 - 1) * Math.LN2 - lnGamma(q / 2));
  };
  return Math.min(1, Math.max(0, 1 - (4 * stay(200) - stay(100)) / 3));
}

/** Ортонормированный базис столбцов: Грам-Шмидт, второй проход убирает ошибки округления. */
function basis(cols: Float64Array[]): Float64Array[] {
  const Q: Float64Array[] = [];
  for (const c of cols) {
    const v = Float64Array.from(c);
    for (let pass = 0; pass < 2; pass++) for (const q of Q) subtract(v, q, dot(q, v));
    const norm = Math.sqrt(dot(v, v));
    if (!(norm > 1e-10 * Math.sqrt(dot(c, c)))) throw new SeriesError('collinear', 'Переменные повторяют друг друга на одном из отрезков. Уберите одну из них или уменьшите число лагов.');
    for (let t = 0; t < v.length; t++) v[t] /= norm;
    Q.push(v);
  }
  return Q;
}
function subtract(v: Float64Array, q: Float64Array, k: number) {
  for (let t = 0; t < v.length; t++) v[t] -= k * q[t];
}

/** g'·S⁻¹·g для маленькой положительно определённой матрицы k×k (разложение Холецкого на месте) */
function quadratic(S: Float64Array, g: Float64Array, k: number): number {
  let sum = 0;
  for (let i = 0; i < k; i++) {
    const size = S[i * k + i];
    for (let j = 0; j <= i; j++) {
      let v = S[i * k + j];
      for (let m = 0; m < j; m++) v -= S[i * k + m] * S[j * k + m];
      // По одну сторону от даты переменная не меняется: разрыв в эту дату оценить нельзя
      if (i === j && !(v > 1e-10 * size)) return NaN;
      S[i * k + j] = i === j ? Math.sqrt(v) : v / S[j * k + j];
    }
    let z = g[i];
    for (let m = 0; m < i; m++) z -= S[i * k + m] * g[m];
    g[i] = z / S[i * k + i];
    sum += g[i] ** 2;
  }
  return sum;
}

/**
 * F для разрыва в каждую дату от h до n - h при обычной дисперсии, а если pairs, то и для каждой пары дат.
 * Вся модель проецируется один раз, для каждой даты досчитываются только суммы по хвосту ряда: поэтому хватает времени на бутстрап.
 */
function sweep(y: Float64Array, x: Float64Array[], fixed: Float64Array[], h: number, pairs = false) {
  const n = y.length;
  const q = x.length;
  const Q = basis([...x, ...fixed]);
  const K = Q.length;
  const e = Float64Array.from(y);
  for (let pass = 0; pass < 2; pass++) for (const v of Q) subtract(e, v, dot(v, e));
  const ssr = dot(e, e);
  const A = new Float64Array((n + 1) * q * K);
  const B = new Float64Array((n + 1) * q * q);
  const G = new Float64Array((n + 1) * q);
  for (let c = n - 1; c >= h; c--)
    for (let j = 0; j < q; j++) {
      const v = x[j][c];
      for (let k = 0; k < K; k++) A[(c * q + j) * K + k] = A[((c + 1) * q + j) * K + k] + Q[k][c] * v;
      for (let l = 0; l < q; l++) B[(c * q + j) * q + l] = B[((c + 1) * q + j) * q + l] + x[l][c] * v;
      G[c * q + j] = G[(c + 1) * q + j] + e[c] * v;
    }
  /** Произведение столбцов «x после даты a» и «x после даты b», b не раньше a, за вычетом проекции на модель */
  const cross = (a: number, i: number, b: number, j: number) => {
    let s = B[(b * q + i) * q + j];
    for (let k = 0; k < K; k++) s -= A[(a * q + i) * K + k] * A[(b * q + j) * K + k];
    return s;
  };
  const f = (gain: number, r: number) => gain / r / ((ssr - gain) / (n - K - r));
  const S = new Float64Array(4 * q * q);
  const g = new Float64Array(2 * q);
  const path = Float64Array.from({ length: n - 2 * h + 1 }, (_, m) => {
    const c = h + m;
    for (let i = 0; i < q; i++) {
      g[i] = G[c * q + i];
      for (let j = 0; j <= i; j++) S[i * q + j] = cross(c, i, c, j);
    }
    return f(quadratic(S, g, q), q);
  });
  let two = 0;
  let at: [number, number] = [0, 0];
  if (pairs) {
    const w = 2 * q;
    for (let c = h; c <= n - 2 * h; c++)
      for (let d = c + h; d <= n - h; d++) {
        for (let i = 0; i < q; i++) {
          g[i] = G[c * q + i];
          g[q + i] = G[d * q + i];
          for (let j = 0; j <= i; j++) {
            S[i * w + j] = cross(c, i, c, j);
            S[(q + i) * w + q + j] = cross(d, i, d, j);
          }
          for (let j = 0; j < q; j++) S[(q + i) * w + j] = cross(c, j, d, i);
        }
        const v = f(quadratic(S, g, w), w);
        if (v > two) [two, at] = [v, [c, d]];
      }
  }
  return { path, two, at };
}

export interface SupF {
  /** Первая проверенная дата; F для неё стоит в path[0] */
  from: number;
  path: Float64Array;
  at: number;
  f: number;
  p: number;
}

function scan(y: Float64Array, x: Float64Array[], h: number, fixed: Float64Array[], cov: SeriesCov): SupF {
  const n = y.length;
  const one = (at: number) => {
    try {
      return chow(y, x, at, { fixed, cov }).f;
    } catch (err) {
      if (err instanceof SeriesError && err.code === 'collinear') return NaN;
      throw err;
    }
  };
  const path = cov === 'classic' ? sweep(y, x, fixed, h).path : Float64Array.from({ length: n - 2 * h + 1 }, (_, i) => one(h + i));
  // Даты, где одну из сторон оценить нельзя, в поиске не участвуют
  const best = path.reduce((b, v, i) => (Number.isFinite(v) && !(v <= path[b]) ? i : b), 0);
  if (!Number.isFinite(path[best])) throw new SeriesError('collinear', 'Ни в одну дату сравнить отрезки нельзя: на каждом из них одна из переменных почти не меняется. Уберите её или возьмите больше месяцев.');
  return { from: h, path, at: h + best, f: path[best], p: supFTail(x.length * path[best], x.length, h / n) };
}

/** Разрыв в неизвестную дату: тест Чоу для каждой даты, кроме краёв, и p-value с поправкой на то, что дату выбрали по максимуму. */
export function supF(series: ArrayLike<number>, x: Cols, { fixed = [], cov = 'classic', trim = TRIM }: BreakOptions = {}): SupF {
  const [y, ...cols] = checkAll([series, ...x, ...fixed], 0, false);
  return scan(y, cols.slice(0, x.length), Math.floor(trim * y.length), cols.slice(x.length), cov);
}

/**
 * Добавляет наблюдение [x, y] к треугольной матрице МНК вращениями Гивенса. Возвращает рекурсивный остаток: ошибку прогноза
 * этого наблюдения по всем предыдущим, приведённую к одному масштабу. Сумма их квадратов равна сумме квадратов остатков.
 */
function append(R: Float64Array[], row: Float64Array): number {
  const k = R.length;
  for (let c = 0; c < k; c++) {
    const r = Math.sqrt(R[c][c] ** 2 + row[c] ** 2);
    if (!r) continue;
    const cos = R[c][c] / r;
    const sin = row[c] / r;
    for (let l = c; l <= k; l++) {
      const v = R[c][l];
      R[c][l] = cos * v + sin * row[l];
      row[l] = cos * row[l] - sin * v;
    }
  }
  return row[k];
}
const triangle = (k: number) => Array.from({ length: k }, () => new Float64Array(k + 1));

/** Лучшее разбиение на m + 1 отрезков: у него наименьшая сумма квадратов остатков среди всех возможных (динамическое программирование). */
function split(y: Float64Array, x: Cols, h: number, m: number): number[] | null {
  const n = y.length;
  const ssr = new Float64Array((n + 1) * (n + 1)).fill(Infinity);
  for (let i = 0; i + h <= n; i++) {
    const R = triangle(x.length);
    let s = 0;
    for (let j = i; j < n; j++) {
      s += append(R, Float64Array.from([...x.map((c) => c[j]), y[j]])) ** 2;
      // Отрезок, на котором коэффициенты не определены, в разбиение не берём
      if (j + 1 - i >= h && R.every((r, c) => r[c] > 1e-9 * Math.hypot(...R.slice(0, c + 1).map((v) => v[c])))) ssr[i * (n + 1) + j + 1] = s;
    }
  }
  let cost = ssr.slice(0, n + 1);
  const back: Int32Array[] = [];
  for (let l = 1; l <= m; l++) {
    const next = new Float64Array(n + 1).fill(Infinity);
    const from = new Int32Array(n + 1);
    for (let j = (l + 1) * h; j <= n; j++)
      for (let i = l * h; i <= j - h; i++) {
        const v = cost[i] + ssr[i * (n + 1) + j];
        if (v < next[j]) [next[j], from[j]] = [v, i];
      }
    back.push(from);
    cost = next;
  }
  if (!Number.isFinite(cost[n])) return null;
  const at: number[] = [];
  for (let l = m, j = n; l > 0; l--) at.unshift((j = back[l - 1][j]));
  return at;
}

/**
 * Критические значения UDmax для q = 1..10, 15% на отрезок и до пяти разрывов: 10, 5 и 1%, в шкале q·F.
 * Посчитаны имитацией, 200 тысяч повторов (pipeline/crosscheck/udmax.c); таблица Бая и Перрона (2003) отличается не больше чем на 2%.
 */
const UDMAX = [
  [7.45, 8.84, 12.2], [10.19, 11.79, 15.42], [12.45, 14.18, 18.09], [14.5, 16.33, 20.47], [16.4, 18.33, 22.55],
  [18.23, 20.23, 24.68], [19.97, 22.07, 26.63], [21.69, 23.83, 28.54], [23.3, 25.56, 30.53], [24.93, 27.21, 32.27],
];

export interface Partition {
  at: number[];
  ssr: number;
  bic: number;
  /** Критерий Лю, У и Зидека: штрафует за разрывы сильнее, чем BIC */
  lwz: number;
  /** F для гипотезы, что коэффициенты на всех отрезках одинаковы */
  f: number;
}

export interface BaiPerron {
  /** Самый короткий отрезок */
  h: number;
  /** Лучшие разбиения с 0, 1, 2… разрывами */
  parts: Partition[];
  /** steps[l]: нужен ли ещё один разрыв, если l уже найдены; null, когда отрезки слишком короткие */
  steps: ({ at: number; f: number; p: number } | null)[];
  /** Проверка, есть ли вообще разрывы: наибольшее q·F по числу разрывов и границы 10, 5 и 1% */
  ud: { stat: number; crit: number[] | null };
  /** Сколько разрывов: по тестам на уровне 5%, по BIC, по LWZ */
  count: { test: number; bic: number; lwz: number };
}

/** Несколько разрывов в неизвестные даты (Бай и Перрон, 1998 и 2003). Столбцы xs меняют коэффициенты, fixed остаются общими. */
export function baiPerron(series: ArrayLike<number>, xs: Cols, { fixed: common = [], cov = 'classic', trim = TRIM }: BreakOptions = {}): BaiPerron {
  checkSeries(series, 30);
  const [y, ...cols] = checkAll([series, ...xs, ...common], 0, false);
  const n = y.length;
  const q = xs.length;
  const x = cols.slice(0, q);
  const fixed = cols.slice(q);
  const h = Math.floor(trim * n);
  if (2 * h <= 2 * q + fixed.length + 1) throw new SeriesError('short', `Мало наблюдений: ${n}. Для ${q} меняющихся коэффициентов отрезки получаются слишком короткими.`);

  /** Сумма квадратов для разбиения вместе с общими коэффициентами */
  const ssrOf = (at: number[]) => {
    try {
      const { resid } = leastSquares([...regimes(x, at), ...fixed], [y]);
      return dot(resid[0], resid[0]);
    } catch {
      return Infinity;
    }
  };
  /** Двигает по одной дате, пока сумма квадратов уменьшается */
  const settle = (start: number[]): { at: number[]; ssr: number } => {
    let best = { at: start, ssr: ssrOf(start) };
    for (let round = 0; round < 20; round++) {
      const before = best.ssr;
      for (let i = 0; i < start.length; i++) {
        const [lo, hi] = [(best.at[i - 1] ?? 0) + h, (best.at[i + 1] ?? n) - h];
        for (let d = lo; d <= hi; d++) {
          const at = best.at.map((v, k) => (k === i ? d : v));
          const ssr = ssrOf(at);
          if (ssr < best.ssr) best = { at, ssr };
        }
      }
      if (!(best.ssr < before * (1 - 1e-12))) break;
    }
    return best;
  };
  /**
   * С общими коэффициентами поочерёдное уточнение останавливается в местном минимуме, поэтому начинаем с нескольких разбиений:
   * найденного им, найденного без общих переменных и лучшего предыдущего с ещё одной датой. Для двух дат перебраны все пары.
   */
  const partition = (m: number, last: number[]): number[] | null => {
    if (!m) return [];
    if (!fixed.length) return split(y, x, h, m);
    const starts: number[][] = [];
    let at: number[] = [];
    for (let round = 0, seen = ''; round < 50; round++) {
      const fit = leastSquares([...regimes(x, at), ...fixed], [y]).coef[0];
      const next = split(y.map((v, t) => fixed.reduce((s, c, j) => s - fit[(at.length + 1) * q + j] * c[t], v)), x, h, m);
      if (!next) return null;
      at = next;
      if (String(at) === seen) break;
      seen = String(at);
    }
    starts.push(at);
    const raw = split(y, x, h, m);
    if (raw) starts.push(raw);
    if (m === 2) {
      try {
        const two = sweep(y, x, fixed, h, true);
        if (two.two > 0) starts.push([...two.at]);
      } catch {
        // общие переменные повторяют меняющиеся: остаются другие начала
      }
    }
    let grown: { at: number[]; ssr: number } | null = null;
    for (let d = h; d <= n - h; d++) {
      const more = [...last, d].sort((a, b) => a - b);
      if (more.some((v, i) => i > 0 && v - more[i - 1] < h)) continue;
      const ssr = ssrOf(more);
      if (!grown || ssr < grown.ssr) grown = { at: more, ssr };
    }
    if (grown) starts.push(grown.at);
    return starts.map(settle).reduce((a, b) => (b.ssr < a.ssr ? b : a)).at;
  };

  const parts: Partition[] = [];
  for (let m = 0; m <= Math.min(5, Math.floor(n / h) - 1); m++) {
    const at = partition(m, parts[m - 1]?.at ?? []);
    if (!at) break;
    const fit = ols(y, [...regimes(x, at), ...fixed], cov);
    const R = zeros(m * q, fit.k);
    for (let i = 0; i < m * q; i++) {
      R.d[i * fit.k + i] = -1;
      R.d[i * fit.k + i + q] = 1;
    }
    const used = fit.k + m;
    parts.push({
      at,
      ssr: fit.ssr,
      bic: -2 * fit.ll + Math.log(n) * (used + 1),
      lwz: n * Math.log(fit.ssr / (n - used)) + 0.299 * used * Math.log(n) ** 2.1,
      f: m ? wald(fit.beta, fit.cov, R, fit.df).f : 0,
    });
  }

  const steps = parts.slice(0, -1).map(({ at }) => {
    const edge = [0, ...at, n];
    let stay = 1;
    const tried = edge.slice(1).flatMap((to, i) => {
      const from = edge[i];
      if (to - from < 2 * h) return [];
      try {
        // Отдельный месяц с этого отрезка мог уйти: столбец из нулей не нужен
        const s = scan(y.subarray(from, to), cut(x, from, to), h, cut(fixed, from, to).filter((c) => c.some((v) => v !== 0)), cov);
        return [{ at: from + s.at, f: s.f, trim: h / (to - from) }];
      } catch (err) {
        if (err instanceof SeriesError && err.code === 'collinear') return []; // на этом отрезке ещё один разрыв не проверить
        throw err;
      }
    });
    if (!tried.length) return null;
    const top = tried.reduce((a, b) => (b.f > a.f ? b : a));
    for (const t of tried) stay *= 1 - supFTail(q * top.f, q, t.trim);
    return { at: top.at, f: top.f, p: 1 - stay };
  });

  const stat = q * Math.max(...parts.map((p) => p.f));
  const crit = trim === TRIM ? (UDMAX[q - 1] ?? null) : null;
  const some = crit ? stat > crit[1] : (steps[0]?.p ?? 1) < 0.05;
  const least = (key: 'bic' | 'lwz') => parts.reduce((best, p, m) => (p[key] < parts[best][key] ? m : best), 0);
  // Правило авторов: если разрывы вообще есть, первый шаг не смотрим, он плохо видит два разрыва в разные стороны
  const test = some ? Math.max(1, steps.findLastIndex((s, l) => l > 0 && s !== null && s.p < 0.05) + 1) : 0;
  return { h, parts, steps, ud: { stat, crit }, count: { test, bic: least('bic'), lwz: least('lwz') } };
}

/**
 * Ошибка в дате распределена как место максимума V(s): слева от нуля это блуждание со сносом -1/2 и дисперсией 1,
 * справа со сносом -xi/2 и дисперсией phi (Бай, 1997). Здесь вероятность, что максимум правее x.
 */
export function argmaxTail(x: number, xi: number, phi: number): number {
  const r = (x * xi * xi) / phi;
  const a = ((phi + xi) * x) / 2;
  const z = (phi + xi / 2) * Math.sqrt(x / phi);
  // e^a·Ф(-z): при больших a множители по отдельности в число не помещаются
  const mix = a < 500 ? Math.exp(a) * normalCdf(-z) : ((1 - 1 / z ** 2) * Math.exp(a - (z * z) / 2)) / (z * Math.sqrt(2 * Math.PI));
  return (
    ((2 * phi + xi) ** 2 / ((phi + xi) * phi) - 2 + r / 2) * normalCdf(-Math.sqrt(r) / 2) -
    Math.sqrt(r / (2 * Math.PI)) * Math.exp(-r / 8) -
    ((xi * (2 * phi + xi)) / (phi * (phi + xi))) * mix
  );
}

/** Интервалы для дат разрывов. Дисперсия у каждого отрезка своя, lags: сколько лагов учесть в автокорреляции остатков. */
export function breakDates(series: ArrayLike<number>, x: Cols, at: number[], { fixed = [], lags = 0, level = 0.95 }: { fixed?: Cols; lags?: number; level?: number } = {}): { at: number; lo: number; hi: number }[] {
  const y = checkSeries(series);
  const n = y.length;
  const q = x.length;
  const { coef, resid } = leastSquares([...regimes(x, at), ...fixed], [y]);
  const edge = [0, ...at, n];
  return at.map((date, i) => {
    const d = x.map((_, j) => coef[0][(i + 1) * q + j] - coef[0][i * q + j]);
    const side = (r: number) => {
      const g = Float64Array.from({ length: edge[r + 1] - edge[r] }, (_, t) => x.reduce((s, c, j) => s + d[j] * c[edge[r] + t], 0));
      return { m: dot(g, g) / g.length, v: longRunVariance(g.map((v, t) => v * resid[0][edge[r] + t]), lags) };
    };
    const a = side(i);
    const b = side(i + 1);
    const xi = b.m / a.m;
    const phi = b.v / a.v;
    // На одном из отрезков остатков нет совсем: распределение даты вырождено, интервала не существует
    const flat = Math.min(a.v / a.m, b.v / b.m) <= 1e-12 * Math.max(a.v / a.m, b.v / b.m);
    if (flat || !Number.isFinite(xi) || !Number.isFinite(phi) || !(xi > 0)) return { at: date, lo: NaN, hi: NaN };
    const far = (tail: (v: number) => number) => {
      const gap = (v: number) => tail(v) - (1 - level) / 2;
      let top = 1;
      while (gap(top) > 0) top *= 2;
      return gap(0) > 0 ? Math.ceil((bisect(gap, 0, top) * a.v) / a.m ** 2) : 0;
    };
    return {
      at: date,
      lo: Math.max(0, date - far((v) => argmaxTail(v, xi, phi))),
      hi: Math.min(n - 1, date + far((v) => argmaxTail((v * xi * xi) / phi, 1 / xi, 1 / phi))),
    };
  });
}

/** Рекурсивные остатки Брауна, Дарбина и Эванса (1975). Первые месяцы, по которым модель ещё нельзя оценить, пропущены. */
export function recursiveResiduals(y: ArrayLike<number>, x: Cols): Float64Array {
  const R = triangle(x.length);
  const w: number[] = [];
  for (let t = 0; t < y.length; t++) {
    const ready = R.every((r, c) => r[c] > 1e-9 * Math.hypot(...R.slice(0, c + 1).map((v) => v[c])));
    const e = append(R, Float64Array.from([...x.map((c) => c[t]), y[t]]));
    if (ready) w.push(e);
  }
  return Float64Array.from(w);
}

export interface Cusum {
  /** Накопленная сумма остатков; последнее значение относится к последнему месяцу */
  path: Float64Array;
  /** Граница 5% для каждой точки */
  band: Float64Array;
  stat: number;
  p: number;
}

/** CUSUM. Нулевая гипотеза: коэффициенты постоянны. Для моделей, где остатки не связаны между собой, например с лагами y. */
export function cusum(y: ArrayLike<number>, x: Cols): Cusum {
  const w = recursiveResiduals(y, x);
  const m = w.length;
  const mean = w.reduce((s, v) => s + v, 0) / m;
  const sd = Math.sqrt(w.reduce((s, v) => s + (v - mean) ** 2, 0) / (m - 1));
  let sum = 0;
  const path = w.map((v) => (sum += v) / sd);
  const line = path.map((_, i) => Math.sqrt(m) * (1 + (2 * (i + 1)) / m));
  const a = Math.max(...path.map((v, i) => Math.abs(v) / line[i]));
  const p = a < 0.3 ? 1 - 0.1465 * a : 2 * (normalCdf(-3 * a) + Math.exp(-4 * a * a) * (normalCdf(a) + normalCdf(5 * a) - 1) - Math.exp(-16 * a * a) * normalCdf(-a));
  return { path, band: line.map((v) => 0.948 * v), stat: a, p };
}

/** CUSUM по обычным остаткам МНК (Плобергер и Кремер, 1992). При lags > 0 учитывает автокорреляцию остатков; k: сколько коэффициентов в модели. */
export function cusumOls(e: Float64Array, k: number, lags = 0): Cusum {
  const n = e.length;
  const sd = Math.sqrt((longRunVariance(e, lags) * n * n) / (n - k));
  let sum = 0;
  const path = e.map((v) => (sum += v) / sd);
  const stat = Math.max(...path.map(Math.abs));
  let p = 0;
  for (let j = 1; j <= 100; j++) p += (j % 2 ? 2 : -2) * Math.exp(-2 * (j * stat) ** 2);
  return { path, band: path.map(() => 1.3581), stat, p: stat < 0.2 ? 1 : Math.min(1, p) };
}

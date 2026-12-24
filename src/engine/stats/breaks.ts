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

export interface SupF {
  /** Первая проверенная дата; F для неё стоит в path[0] */
  from: number;
  path: Float64Array;
  at: number;
  f: number;
  p: number;
}

function scan(y: ArrayLike<number>, x: Cols, h: number, options: BreakOptions): SupF {
  const n = y.length;
  const path = Float64Array.from({ length: n - 2 * h + 1 }, (_, i) => chow(y, x, h + i, options).f);
  const best = path.indexOf(Math.max(...path));
  return { from: h, path, at: h + best, f: path[best], p: supFTail(x.length * path[best], x.length, h / n) };
}

/** Разрыв в неизвестную дату: тест Чоу для каждой даты, кроме краёв, и p-value с поправкой на то, что дату выбрали по максимуму. */
export const supF = (y: ArrayLike<number>, x: Cols, options: BreakOptions = {}): SupF =>
  scan(y, x, Math.floor((options.trim ?? TRIM) * y.length), options);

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
function split(y: Float64Array, x: Cols, h: number, m: number): number[] {
  const n = y.length;
  const ssr = new Float64Array((n + 1) * (n + 1)).fill(Infinity);
  for (let i = 0; i + h <= n; i++) {
    const R = triangle(x.length);
    let s = 0;
    for (let j = i; j < n; j++) {
      s += append(R, Float64Array.from([...x.map((c) => c[j]), y[j]])) ** 2;
      if (j + 1 - i >= h) ssr[i * (n + 1) + j + 1] = s;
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

  const parts = Array.from({ length: Math.min(5, Math.floor(n / h) - 1) + 1 }, (_, m): Partition => {
    let at: number[] = [];
    // Общие коэффициенты и даты уточняются по очереди, пока даты не перестанут меняться
    for (let round = 0, last = ''; round < 50; round++) {
      const fit = leastSquares([...regimes(x, at), ...fixed], [y]).coef[0];
      const own = y.map((v, t) => fixed.reduce((s, c, j) => s - fit[(at.length + 1) * q + j] * c[t], v));
      at = split(own, x, h, m);
      if (!fixed.length || String(at) === last) break;
      last = String(at);
    }
    const fit = ols(y, [...regimes(x, at), ...fixed], cov);
    const R = zeros(m * q, fit.k);
    for (let i = 0; i < m * q; i++) {
      R.d[i * fit.k + i] = -1;
      R.d[i * fit.k + i + q] = 1;
    }
    const used = fit.k + m;
    return {
      at,
      ssr: fit.ssr,
      bic: -2 * fit.ll + Math.log(n) * (used + 1),
      lwz: n * Math.log(fit.ssr / (n - used)) + 0.299 * used * Math.log(n) ** 2.1,
      f: m ? wald(fit.beta, fit.cov, R, fit.df).f : 0,
    };
  });

  const steps = parts.slice(0, -1).map(({ at }) => {
    const edge = [0, ...at, n];
    let stay = 1;
    const tried = edge.slice(1).flatMap((to, i) => {
      const from = edge[i];
      if (to - from < 2 * h) return [];
      const s = scan(y.subarray(from, to), cut(x, from, to), h, { fixed: cut(fixed, from, to), cov });
      return [{ at: from + s.at, f: s.f, trim: h / (to - from) }];
    });
    if (!tried.length) return null;
    const top = tried.reduce((a, b) => (b.f > a.f ? b : a));
    for (const t of tried) stay *= 1 - supFTail(q * top.f, q, t.trim);
    return { at: top.at, f: top.f, p: 1 - stay };
  });

  const stat = q * Math.max(...parts.map((p) => p.f));
  const crit = trim === TRIM ? (UDMAX[q - 1] ?? null) : null;
  const some = crit ? stat > crit[1] : steps[0]!.p < 0.05;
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

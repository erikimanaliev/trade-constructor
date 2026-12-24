import { normalCdf } from './dist';
import { checkSeries, type Crit, leastSquares, longRunVariance, ols, ones, SeriesError, tooShort, trend as line } from './matrix';

/**
 * Проверки на единичный корень. Дики-Фуллер и KPSS повторяют statsmodels 0.15 (adfuller, kpss), остальные - arch 9.
 * Таблицы ниже выгружены из этих пакетов (лицензии BSD-3 и NCSA). Сверка: tests/series.unitroot.test.ts.
 */

/** Что есть в уравнении кроме самого ряда: ничего, константа, константа и тренд, ещё и квадрат тренда. */
export type Trend = 'n' | 'c' | 'ct' | 'ctt';
/** Число лагов: по критерию Акаике, Шварца, по значимости последнего лага или заданное вручную. */
export type LagRule = 'aic' | 'bic' | 't' | number;

export interface UnitRoot {
  stat: number;
  p: number;
  lags: number;
  /** Сколько наблюдений вошло в регрессию */
  n: number;
  /** Уровни 1, 5 и 10% */
  crit: Crit[];
}

/** МакКиннон (1994): границы, порог и многочлены для p-value. Строка таблицы: число рядов 1..6. */
const TAU: Record<Trend, { max: number[]; min: number[]; star: number[]; small: number[][]; large: number[][] }> = {
  n: {
    max: [Infinity, 1.51, 0.86, 0.88, 1.05, 1.24],
    min: [-19.04, -19.62, -21.21, -23.25, -21.63, -25.74],
    star: [-1.04, -1.53, -2.68, -3.09, -3.07, -3.77],
    small: [
      [0.6344, 1.2378, 0.032496],
      [1.9129, 1.3857, 0.035322],
      [2.7648, 1.4502, 0.034186],
      [3.4336, 1.4835, 0.0319],
      [4.0999, 1.5533, 0.0359],
      [4.5388, 1.5344, 0.029807],
    ],
    large: [
      [0.4797, 0.93557, -0.06999, 0.033066],
      [1.5578, 0.8558, -0.2083, -0.033549],
      [2.2268, 0.68093, -0.32362, -0.054448],
      [2.7654, 0.64502, -0.30811, -0.044946],
      [3.2684, 0.68051, -0.26778, -0.034972],
      [3.7268, 0.7167, -0.23648, -0.028288],
    ],
  },
  c: {
    max: [2.74, 0.92, 0.55, 0.61, 0.79, 1],
    min: [-18.83, -18.86, -23.48, -28.07, -25.96, -23.27],
    star: [-1.61, -2.62, -3.13, -3.47, -3.78, -3.93],
    small: [
      [2.1659, 1.4412, 0.038269],
      [2.92, 1.5012, 0.039796],
      [3.4699, 1.4856, 0.03164],
      [3.9673, 1.4777, 0.026315],
      [4.5509, 1.5338, 0.029545],
      [5.1399, 1.6036, 0.034445],
    ],
    large: [
      [1.7339, 0.93202, -0.12745, -0.010368],
      [2.1945, 0.64695, -0.29198, -0.042377],
      [2.5893, 0.45168, -0.36529, -0.050074],
      [3.0387, 0.45452, -0.33666, -0.041921],
      [3.5049, 0.52098, -0.29158, -0.033468],
      [3.9489, 0.58933, -0.25359, -0.02721],
    ],
  },
  ct: {
    max: [0.7, 0.63, 0.71, 0.93, 1.19, 1.42],
    min: [-16.18, -21.15, -25.37, -26.63, -26.53, -26.18],
    star: [-2.89, -3.19, -3.5, -3.65, -3.8, -4.36],
    small: [
      [3.2512, 1.6047, 0.049588],
      [3.6646, 1.5419, 0.036448],
      [4.0983, 1.5173, 0.029898],
      [4.5844, 1.5338, 0.028796],
      [5.0722, 1.5634, 0.029472],
      [5.53, 1.5914, 0.030392],
    ],
    large: [
      [2.5261, 0.61654, -0.37956, -0.060285],
      [2.85, 0.5272, -0.36622, -0.051695],
      [3.221, 0.5255, -0.32685, -0.041501],
      [3.652, 0.59758, -0.27483, -0.032081],
      [4.0712, 0.66428, -0.23464, -0.02546],
      [4.4735, 0.71757, -0.20681, -0.021196],
    ],
  },
  ctt: {
    max: [0.54, 0.79, 1.08, 1.43, 3.49, 1.92],
    min: [-17.17, -21.1, -24.33, -24.03, -24.33, -28.22],
    star: [-3.21, -3.51, -3.81, -3.83, -4.12, -4.63],
    small: [
      [4.0003, 1.658, 0.048288],
      [4.3534, 1.6016, 0.037947],
      [4.7343, 1.5768, 0.032396],
      [5.214, 1.6077, 0.033449],
      [5.6481, 1.6274, 0.033455],
      [5.9296, 1.5929, 0.028223],
    ],
    large: [
      [3.0778, 0.49529, -0.41477, -0.059359],
      [3.4713, 0.5967, -0.32507, -0.042286],
      [3.8637, 0.67852, -0.26286, -0.031381],
      [4.2736, 0.76199, -0.21534, -0.024026],
      [4.6679, 0.82618, -0.1822, -0.019147],
      [5.0009, 0.83735, -0.16994, -0.016928],
    ],
  },
};

/** МакКиннон (2010): критические значения 1, 5 и 10% как многочлен от 1/n. Строка: число рядов 1..6. */
const CRIT: Record<Trend, number[][][]> = {
  n: [
    [[-2.56574, -2.2358, -3.627, 0], [-1.941, -0.2686, -3.365, 31.223], [-1.61682, 0.2656, -2.714, 25.364]],
  ],
  c: [
    [[-3.43035, -6.5393, -16.786, -79.433], [-2.86154, -2.8903, -4.234, -40.04], [-2.56677, -1.5384, -2.809, 0]],
    [[-3.89644, -10.9519, -33.527, 0], [-3.33613, -6.1101, -6.823, 0], [-3.04445, -4.2412, -2.72, 0]],
    [[-4.29374, -14.4354, -33.195, 47.433], [-3.74066, -8.5632, -10.852, 27.982], [-3.45218, -6.2143, -3.718, 0]],
    [[-4.64332, -18.1031, -37.972, 0], [-4.096, -11.2349, -11.175, 0], [-3.8102, -8.3931, -4.137, 0]],
    [[-4.95756, -21.8883, -45.142, 0], [-4.41519, -14.0405, -12.575, 0], [-4.13157, -10.7417, -3.784, 0]],
    [[-5.24568, -25.6688, -57.737, 88.639], [-4.70693, -16.9178, -17.492, 60.007], [-4.42501, -13.1875, -5.104, 27.877]],
  ],
  ct: [
    [[-3.95877, -9.0531, -28.428, -134.155], [-3.41049, -4.3904, -9.036, -45.374], [-3.12705, -2.5856, -3.925, -22.38]],
    [[-4.32762, -15.4387, -35.679, 0], [-3.78057, -9.5106, -12.074, 0], [-3.49631, -7.0815, -7.538, 21.892]],
    [[-4.66305, -18.7688, -49.793, 104.244], [-4.1189, -11.8922, -19.031, 77.332], [-3.83511, -9.0723, -8.504, 35.403]],
    [[-4.9694, -22.4694, -52.599, 51.314], [-4.42871, -14.5876, -18.228, 39.647], [-4.14633, -11.25, -9.873, 54.109]],
    [[-5.25276, -26.2183, -59.631, 50.646], [-4.71537, -17.3569, -22.66, 91.359], [-4.43422, -13.6078, -10.238, 76.781]],
    [[-5.51727, -29.976, -75.222, 202.253], [-4.98228, -20.305, -25.224, 132.03], [-4.70233, -16.1253, -9.836, 94.272]],
  ],
  ctt: [
    [[-4.37113, -11.5882, -35.819, -334.047], [-3.83239, -5.9057, -12.49, -118.284], [-3.55326, -3.6596, -5.293, -63.559]],
    [[-4.69276, -20.2284, -64.919, 88.884], [-4.15387, -13.3114, -28.402, 72.741], [-3.87346, -10.4637, -17.408, 66.313]],
    [[-4.99071, -23.5873, -76.924, 184.782], [-4.45311, -15.7732, -32.316, 122.705], [-4.1728, -12.4909, -17.912, 83.285]],
    [[-5.2678, -27.2836, -78.971, 137.871], [-4.73244, -18.4833, -31.875, 111.817], [-4.45268, -14.7199, -17.969, 101.92]],
    [[-5.52826, -30.9051, -92.49, 248.096], [-4.99491, -21.236, -37.685, 194.208], [-4.71587, -17.082, -18.631, 136.672]],
    [[-5.77379, -34.701, -105.937, 393.991], [-5.24217, -24.2177, -39.153, 232.528], [-4.96397, -19.6064, -18.858, 174.919]],
  ],
};

/** Филлипс-Перрон: имитации из пакета arch 9. small - многочлен ниже порога, large - выше; crit - 1, 5 и 10% от 1/n. */
const PP: Record<'tau' | 'rho', Record<'n' | 'c' | 'ct', { star: number; small: number[]; large: number[]; crit: number[][] }>> = {
  tau: {
    n: {
      star: -1.03884,
      small: [0.6836852219, 1.315480901, 0.07263159277, 0.006687123265],
      large: [0.4778795534, 0.9444210777, -0.06962952399, 0.03000302019],
      crit: [[-2.56583, -2.21905, -3.98064, 0], [-1.94091, -0.29351, -1.53148, 0], [-1.61674, 0.24192, -1.11074, 0]],
    },
    c: {
      star: -1.70276,
      small: [2.308678903, 1.588493406, 0.08800898388, 0.005489394431],
      large: [1.72315283, 0.9857849826, -0.01406669498, 0.03481596722],
      crit: [[-3.4303, -6.54325, -16.79014, -78.74877], [-2.86153, -2.88397, -4.85708, -26.98494], [-2.56677, -1.54355, -1.97303, -14.18317]],
    },
    ct: {
      star: -1.92756,
      small: [3.505829042, 1.832153392, 0.1176540505, 0.006822842442],
      large: [2.659007943, 1.008840017, -0.05285077557, 0.02171517328],
      crit: [[-3.95851, -9.14992, -23.30656, -194.98745], [-3.41043, -4.41328, -7.99116, -56.543], [-3.12704, -2.59659, -3.40084, -28.09664]],
    },
  },
  rho: {
    n: {
      star: -1.83702,
      small: [-0.1780983743, -0.2224742066, -0.2985627781, 0.05499834644, -0.01080878312],
      large: [0.5060346197, 0.7114864934, 0.116003454, 0.0005506503572],
      crit: [[-13.69457, 63.35494, -247.92292, 591.36974], [-8.03939, 26.15035, -80.25024, 175.36092], [-5.71369, 15.32536, -34.85607, 0]],
    },
    c: {
      star: -3.14129,
      small: [1.186687586, -0.3554158055, -0.4073498794, 0.0877299448, -0.01356550117],
      large: [1.719416611, 0.5435502671, 0.0349093361, 6.449528063e-05],
      crit: [[-20.62498, 118.92923, -532.7576, 1394.08562], [-14.09288, 57.97266, -193.30391, 362.3315], [-11.25026, 38.20468, -108.45849, 164.38619]],
    },
    ct: {
      star: -5.93276,
      small: [2.370196501, -0.208289258, -0.5926765005, 0.1269131906, -0.0162693314],
      large: [2.683617312, 0.4310766477, 0.01600015499, 7.659418533e-05],
      crit: [[-29.3556, 231.91837, -1368.25043, 4604.98636], [-21.71045, 129.97569, -618.20581, 1804.67391], [-18.24487, 93.2048, -391.76978, 1045.62368]],
    },
  },
};

/** ДФ-ОМНК (Эллиотт, Ротенберг, Сток): имитации из пакета arch 9. */
const DFGLS: Record<'c' | 'ct', { max: number; min: number; star: number; small: number[]; large: number[]; crit: number[][] }> = {
  c: {
    max: Infinity,
    min: -20.21603375,
    star: -0.90809,
    small: [0.6452877771, 1.232072596, 0.03047265875],
    large: [0.5000589434, 0.9429346486, -0.07798850876, 0.03725033442],
    crit: [[-2.56781264, -20.5642164, 181.706248, -1749.25345], [-1.94372334, -21.7178566, 260.868105, -2273.76815], [-1.62009027, -23.2676246, 306.807184, -2583.2734]],
  },
  ct: {
    max: 10.29976583,
    min: -16.19373563,
    star: -2.66464,
    small: [2.281254794, 1.50756695, 0.04654784368],
    large: [2.595735355, 1.684621774, 0.04656658257, -0.00830738613],
    crit: [[-3.40687633, -21.70376107, 27.73389824, -826.67043393], [-2.84688238, -19.65710453, 83.05317014, -779.33088058], [-2.55897456, -19.4004776, 115.20169869, -825.34125409]],
  },
};

/** Зивот-Эндрюс: пары «вероятность в процентах, квантиль» из имитаций пакета arch 9 (100 000 повторов, 2000 точек). */
const ZA: Record<'c' | 't' | 'ct', number[][]> = {
  c: [[0.001, -6.78442], [0.1, -5.83192], [0.2, -5.68139], [0.3, -5.58461], [0.4, -5.51308], [0.5, -5.45043], [0.6, -5.39924], [0.7, -5.36023], [0.8, -5.33219], [0.9, -5.30294], [1, -5.27644], [2.5, -5.0334], [5, -4.81067], [7.5, -4.67636], [10, -4.56618], [12.5, -4.4813], [15, -4.40507], [17.5, -4.33947], [20, -4.28155], [22.5, -4.22683], [25, -4.1783], [27.5, -4.13101], [30, -4.08586], [32.5, -4.04455], [35, -4.0038], [37.5, -3.96144], [40, -3.92078], [42.5, -3.88178], [45, -3.84503], [47.5, -3.80549], [50, -3.77031], [52.5, -3.73209], [55, -3.696], [57.5, -3.65985], [60, -3.62126], [65, -3.5458], [70, -3.46848], [75, -3.38533], [80, -3.29112], [85, -3.17832], [90, -3.04165], [92.5, -2.95146], [95, -2.83179], [96, -2.76465], [97, -2.68624], [98, -2.57884], [99, -2.40044], [99.9, -1.88932]],
  t: [[0.001, -83.9094], [0.1, -13.8837], [0.2, -9.13205], [0.3, -6.32564], [0.4, -5.60803], [0.5, -5.38794], [0.6, -5.26585], [0.7, -5.18734], [0.8, -5.12756], [0.9, -5.07984], [1, -5.03421], [2.5, -4.65634], [5, -4.4058], [7.5, -4.25214], [10, -4.13678], [12.5, -4.03765], [15, -3.95185], [17.5, -3.87945], [20, -3.81295], [22.5, -3.75273], [25, -3.69836], [27.5, -3.64785], [30, -3.59819], [32.5, -3.55146], [35, -3.50522], [37.5, -3.45987], [40, -3.41672], [42.5, -3.37465], [45, -3.33394], [47.5, -3.29393], [50, -3.25316], [52.5, -3.21244], [55, -3.17124], [57.5, -3.13211], [60, -3.09204], [65, -3.01135], [70, -2.92897], [75, -2.83614], [80, -2.73893], [85, -2.6284], [90, -2.49611], [92.5, -2.41337], [95, -2.3082], [96, -2.25797], [97, -2.19648], [98, -2.1132], [99, -1.99138], [99.9, -1.67466]],
  ct: [[0.001, -38.178], [0.1, -6.43107], [0.2, -6.07279], [0.3, -5.95496], [0.4, -5.86254], [0.5, -5.77081], [0.6, -5.72541], [0.7, -5.68406], [0.8, -5.65163], [0.9, -5.60419], [1, -5.57556], [2.5, -5.29704], [5, -5.07332], [7.5, -4.93003], [10, -4.82668], [12.5, -4.73711], [15, -4.6602], [17.5, -4.5897], [20, -4.52855], [22.5, -4.471], [25, -4.42011], [27.5, -4.37387], [30, -4.32705], [32.5, -4.28126], [35, -4.23793], [37.5, -4.19822], [40, -4.158], [42.5, -4.11946], [45, -4.08064], [47.5, -4.04286], [50, -4.00489], [52.5, -3.96837], [55, -3.932], [57.5, -3.89496], [60, -3.85577], [65, -3.77795], [70, -3.69794], [75, -3.61852], [80, -3.52485], [85, -3.41665], [90, -3.28527], [92.5, -3.19724], [95, -3.08769], [96, -3.03088], [97, -2.96091], [98, -2.85581], [99, -2.71015], [99.9, -2.28767]],
};

const LEVELS = [0.01, 0.05, 0.1];
/** Порог значимости последнего лага: 5% с одной стороны */
const LAST_LAG = 1.6448536269514722;

const poly = (c: number[], x: number): number => c.reduceRight((s, a) => s * x + a, 0);
const critFrom = (rows: number[][], n: number): Crit[] => rows.map((c, i) => ({ level: LEVELS[i], value: poly(c, 1 / n) }));

/** p-value МакКиннона (1994) для статистики Дики-Фуллера; k - число рядов в коинтеграционной регрессии, для одного ряда 1. */
export function mackinnonP(stat: number, trend: Trend = 'c', k = 1): number {
  const t = TAU[trend];
  if (!(k >= 1 && k <= 6)) throw new SeriesError('options', 'Таблица МакКиннона есть только для одного-шести рядов.');
  const i = k - 1;
  if (stat > t.max[i]) return 1;
  if (stat < t.min[i]) return 0;
  return normalCdf(poly(stat <= t.star[i] ? t.small[i] : t.large[i], stat));
}

/** Критические значения МакКиннона (2010) с поправкой на число наблюдений. Без константы таблица есть только для одного ряда. */
export function mackinnonCrit(trend: Trend, k: number, n: number): Crit[] {
  const rows = CRIT[trend][k - 1];
  return rows ? critFrom(rows, n) : [];
}

const terms = (trend: Trend): number => (trend === 'n' ? 0 : trend.length);
export const trendColumns = (trend: Trend, n: number): Float64Array[] => [ones(n), line(n), line(n, 1, 2)].slice(0, terms(trend));

export const diff = (y: Float64Array): Float64Array => y.subarray(1).map((v, i) => v - y[i]);

/** Столбцы регрессии Дики-Фуллера: уровень с лагом, приросты с лагами 1..lags. skip - сколько первых приростов пропустить. */
function dfColumns(y: Float64Array, lags: number, skip: number): { dy: Float64Array; level: Float64Array; past: Float64Array[] } {
  const d = diff(y);
  return {
    dy: d.slice(skip),
    level: y.slice(skip, y.length - 1),
    past: Array.from({ length: lags }, (_, i) => d.slice(skip - i - 1, d.length - i - 1)),
  };
}

export const defaultMaxLag = (n: number): number => Math.ceil(12 * (n / 100) ** 0.25);

export function checkLags(lags: number): void {
  if (!Number.isInteger(lags) || lags < 0) throw new SeriesError('options', 'Число лагов должно быть целым и не меньше нуля.');
}

/**
 * Перебор лагов на одной и той же выборке (после max лагов). При loose дисперсия в правиле «t» делится на n,
 * как в arch, а не на n - k, как в statsmodels.
 */
function pickLag(y: Float64Array, trend: Trend, max: number, rule: 'aic' | 'bic' | 't', loose = false): number {
  const { dy, level, past } = dfColumns(y, max, max);
  const n = dy.length;
  const base = [level, ...trendColumns(trend, n)];
  if (n <= base.length + max) throw tooShort(y.length, y.length + base.length + max - n + 1);
  if (rule === 't') {
    for (let p = max; p > 0; p--) {
      const r = ols(dy, [...base, ...past.slice(0, p)]);
      if (Math.abs(r.t[r.k - 1]) * (loose ? Math.sqrt(n / r.df) : 1) >= LAST_LAG) return p;
    }
    return 0;
  }
  let best = 0;
  let score = Infinity;
  for (let p = 0; p <= max; p++) {
    const e = leastSquares([...base, ...past.slice(0, p)], [dy]).resid[0];
    const ic = n * Math.log(e.reduce((s, v) => s + v * v, 0) / n) + (rule === 'aic' ? 2 : Math.log(n)) * (base.length + p);
    if (ic < score) {
      score = ic;
      best = p;
    }
  }
  return best;
}

export interface AdfOptions {
  trend?: Trend;
  /** По умолчанию по критерию Акаике */
  lags?: LagRule;
  /** Сколько лагов перебирать; по умолчанию 12·(n/100)^¼ */
  maxLags?: number;
}

/** Расширенный тест Дики-Фуллера. Нулевая гипотеза: у ряда единичный корень. */
export function adf(series: ArrayLike<number>, { trend = 'c', lags = 'aic', maxLags }: AdfOptions = {}): UnitRoot {
  const y = checkSeries(series, terms(trend) + 4);
  if (typeof lags === 'number') checkLags(lags);
  if (maxLags !== undefined) checkLags(maxLags);
  const room = Math.floor(y.length / 2) - terms(trend) - 1;
  if (room < 0) throw tooShort(y.length, 2 * (terms(trend) + 1));
  const p = typeof lags === 'number' ? lags : pickLag(y, trend, maxLags ?? Math.min(room, defaultMaxLag(y.length)), lags);
  const k = 1 + p + terms(trend);
  if (y.length - 1 - p <= k) throw tooShort(y.length, k + p + 2);
  const { dy, level, past } = dfColumns(y, p, p);
  const r = ols(dy, [level, ...past, ...trendColumns(trend, dy.length)]);
  return { stat: r.t[0], p: mackinnonP(r.t[0], trend), lags: p, n: r.n, crit: mackinnonCrit(trend, 1, r.n) };
}

const KPSS = {
  c: [0.347, 0.463, 0.574, 0.739],
  ct: [0.119, 0.146, 0.176, 0.216],
};
const KPSS_P = [0.1, 0.05, 0.025, 0.01];

/** Линейная интерполяция по возрастающим x; за краями таблицы крайние значения. */
function interp(at: number, x: number[], y: number[]): number {
  if (at <= x[0]) return y[0];
  const last = x.length - 1;
  if (at >= x[last]) return y[last];
  let i = 0;
  while (x[i + 1] < at) i++;
  return y[i] + ((y[i + 1] - y[i]) * (at - x[i])) / (x[i + 1] - x[i]);
}

/** Окно Хобейна, Франсеса и Оомса (1998) для KPSS. */
function kpssLags(e: Float64Array): number {
  const n = e.length;
  let s0 = longRunVariance(e, 0);
  let s1 = 0;
  for (let i = 1; i <= Math.floor(n ** (2 / 9)); i++) {
    let r = 0;
    for (let t = i; t < n; t++) r += e[t] * e[t - i];
    r /= n / 2;
    s0 += r;
    s1 += i * r;
  }
  return Math.min(n - 1, Math.floor(1.1447 * ((s1 / s0) ** 2) ** (1 / 3) * n ** (1 / 3)));
}

/**
 * KPSS. Нулевая гипотеза обратная: ряд стационарен около уровня (c) или тренда (ct).
 * p-value берётся из таблицы авторов линейной интерполяцией, поэтому за пределами 0,01-0,1 известен только край: edge.
 */
export function kpss(
  series: ArrayLike<number>,
  { trend = 'c', lags = 'auto' }: { trend?: 'c' | 'ct'; lags?: 'auto' | 'legacy' | number } = {},
): UnitRoot & { edge: 'below' | 'above' | null } {
  const y = checkSeries(series, trend.length + 4);
  const n = y.length;
  if (typeof lags === 'number') checkLags(lags);
  const e = leastSquares(trendColumns(trend, n), [y]).resid[0];
  const L = lags === 'auto' ? kpssLags(e) : lags === 'legacy' ? Math.min(defaultMaxLag(n), n - 1) : lags;
  if (L >= n) throw tooShort(n, L + 1);
  let sum = 0;
  let eta = 0;
  for (const v of e) {
    sum += v;
    eta += sum * sum;
  }
  const table = KPSS[trend];
  const stat = eta / n ** 2 / longRunVariance(e, L);
  return {
    stat,
    p: interp(stat, table, KPSS_P),
    lags: L,
    n,
    crit: [table[3], table[1], table[0]].map((value, i) => ({ level: LEVELS[i], value })),
    edge: stat >= table[3] ? 'below' : stat <= table[0] ? 'above' : null,
  };
}

/** Филлипс-Перрон: поправка на автокорреляцию вместо лагов. kind: статистика Z-tau (как t) или Z-rho (как n·(ρ - 1)). */
export function phillipsPerron(
  series: ArrayLike<number>,
  { trend = 'c', kind = 'tau', lags }: { trend?: 'n' | 'c' | 'ct'; kind?: 'tau' | 'rho'; lags?: number } = {},
): UnitRoot {
  const y = checkSeries(series, terms(trend) + 4);
  const L = lags ?? Math.min(defaultMaxLag(y.length), y.length - 1);
  checkLags(L);
  if (L > y.length - 1) throw tooShort(y.length, L + 1);
  // Среднее вычитаем ради точности: при константе в регрессии ρ от этого не меняется
  const mean = trend === 'n' ? 0 : y.reduce((s, v) => s + v, 0) / y.length;
  const z = y.map((v) => v - mean);
  const r = ols(z.subarray(1), [z.subarray(0, z.length - 1), ...trendColumns(trend, z.length - 1)]);
  const n = r.n;
  const g0 = r.ssr / n;
  const lam2 = longRunVariance(r.resid, L);
  const rho = r.beta[0] - 1;
  const se = r.se[0];
  const half = 0.5 * (lam2 - g0);
  const stat =
    kind === 'tau' ? Math.sqrt(g0 / lam2) * (rho / se) - (half / Math.sqrt(lam2)) * ((n * se) / Math.sqrt(r.s2)) : n * rho - (half * (n * se) ** 2) / r.s2;
  const t = PP[kind][trend];
  const low = stat <= t.star;
  const at = low && kind === 'rho' ? Math.log(Math.abs(stat)) : stat;
  return { stat, p: normalCdf(poly(low ? t.small : t.large, at)), lags: L, n, crit: critFrom(t.crit, n) };
}

/** Дики-Фуллер после обобщённого вычитания среднего или тренда (Эллиотт, Ротенберг, Сток 1996): мощнее обычного на коротких рядах. */
export function dfgls(series: ArrayLike<number>, { trend = 'c', lags = 'aic', maxLags }: { trend?: 'c' | 'ct'; lags?: LagRule; maxLags?: number } = {}): UnitRoot {
  const y = checkSeries(series, trend.length + 6);
  if (typeof lags === 'number') checkLags(lags);
  const n = y.length;
  const a = 1 + (trend === 'c' ? -7 : -13.5) / n;
  const z = trendColumns(trend, n);
  const quasi = (c: Float64Array) => c.map((v, i) => (i ? v - a * c[i - 1] : v));
  const b = leastSquares(z.map(quasi), [quasi(y)]).coef[0];
  const clean = y.map((v, i) => v - z.reduce((s, c, j) => s + b[j] * c[i], 0));
  // Число лагов ищут на ряде, очищенном обычным МНК (Перрон и Ку 2007)
  const p =
    typeof lags === 'number'
      ? lags
      : pickLag(leastSquares(z, [y]).resid[0], 'n', maxLags ?? Math.min(defaultMaxLag(n), Math.max(Math.floor((n - 1) / 2) - 1, 0)), lags, true);
  if (n - 1 - p <= p + 1) throw tooShort(n, 2 * p + 3);
  const { dy, level, past } = dfColumns(clean, p, p);
  const r = ols(dy, [level, ...past]);
  const stat = r.t[0];
  const t = DFGLS[trend];
  const tail = stat > t.max ? 1 : stat < t.min ? 0 : normalCdf(poly(stat <= t.star ? t.small : t.large, stat));
  return { stat, p: tail, lags: p, n: r.n, crit: critFrom(t.crit, r.n) };
}

/**
 * Зивот-Эндрюс: единичный корень против стационарности с одним сдвигом в неизвестный месяц.
 * trend: сдвиг уровня (c), наклона (t) или и того и другого (ct). at - номер первого наблюдения после сдвига, с нуля.
 */
export function zivotAndrews(
  series: ArrayLike<number>,
  { trend = 'c', lags, trim = 0.15, maxLags }: { trend?: 'c' | 't' | 'ct'; lags?: number; trim?: number; maxLags?: number } = {},
): UnitRoot & { at: number; path: Float64Array } {
  const y = checkSeries(series, 20);
  if (lags !== undefined) checkLags(lags);
  if (!(trim > 0 && trim <= 1 / 3)) throw new SeriesError('options', 'Обрезка краёв должна быть больше нуля и не больше трети ряда.');
  const n = y.length;
  const p = lags ?? pickLag(y, 'ct', maxLags ?? Math.min(defaultMaxLag(n), Math.max(Math.floor((n - 1) / 2) - 3, 0)), 'aic');
  const cut = Math.floor(n * trim);
  const need = p + { c: 1, ct: 2, t: 3 }[trend];
  if (cut < need || n - 1 - p <= p + 5) throw tooShort(n, Math.max(Math.ceil(need / trim), 2 * p + 7));
  const { dy, level, past } = dfColumns(y, p, p);
  const m = dy.length;
  const base = [level, ones(m), line(m), ...past];
  const path = new Float64Array(n).fill(NaN);
  let stat = Infinity;
  let at = 0;
  for (let b = cut + 1; b <= n - cut; b++) {
    // Строка регрессии i отвечает наблюдению i + p + 1; у сдвига наклона отсчёт начинается на одно наблюдение раньше
    const first = trend === 't' ? b - 1 : b;
    const from = first - p - 1;
    const step = Float64Array.from({ length: m }, (_, i) => (i >= from ? 1 : 0));
    const slope = Float64Array.from({ length: m }, (_, i) => Math.max(0, i - from + 1));
    const t = ols(dy, [...base, ...(trend === 'c' ? [step] : trend === 't' ? [slope] : [step, slope])]).t[0];
    path[first] = t;
    if (t < stat) {
      stat = t;
      at = first;
    }
  }
  const share = ZA[trend].map((v) => v[0]);
  const quantile = ZA[trend].map((v) => v[1]);
  return {
    stat,
    p: interp(stat, quantile, share) / 100,
    lags: p,
    n: m,
    crit: LEVELS.map((level) => ({ level, value: interp(level * 100, share, quantile) })),
    at,
    path,
  };
}

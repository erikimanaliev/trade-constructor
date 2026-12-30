/**
 * Таблицы известных статей, посчитанные заново расчётным кодом сайта на данных самих статей.
 *
 *   npx tsx verify/papers.ts          печатает каждое число рядом с напечатанным
 *   npx tsx verify/papers.ts page     обновляет блок «Известные статьи» на странице «Сверка» (data/checks.json)
 *
 * 1. Santos Silva, Tenreyro (2006), The Log of Gravity: таблицы 3 и 5, столбцы МНК и PPML: коэффициенты, ошибки, число наблюдений.
 *    Строка RESET (восемь p-value) не сверяется, этого теста на сайте нет. Тобит и нелинейный МНК сайт не считает.
 *    Данные авторов: github.com/pachadotdev/log-of-gravity, CC BY 4.0, отобраны нужные столбцы.
 * 2. Arellano, Bond (1991): таблица 4, столбцы (a2) и (b), двухшаговый GMM. Столбец (a1) одношаговый, сайт такие оценки не показывает.
 *    Ошибки с поправкой Виндмейера и тесты Ареллано-Бонда: пример 4 из справки Stata к xtabond, данные те же.
 *    Данные: data.csv из github.com/dazhwu/pydynpd, MIT, отобраны нужные столбцы.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeParquet, type Columns } from '../src/engine/data/store';
import { fit } from '../src/engine/stats/fit';
import { gmm } from '../src/engine/stats/gmm';

const HERE = import.meta.dirname;
const load = (name: string) => {
  const f = readFileSync(join(HERE, 'published', name));
  return decodeParquet(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer);
};

/** Число сайта и число, напечатанное в статье с digits знаками после запятой */
export interface Line {
  name: string;
  got: number;
  want: number;
  digits: number;
  /** На сколько единиц последнего знака число может отличаться. Без причины ни на сколько */
  slack?: 1;
}
export interface Paper {
  what: string;
  lines: Line[];
}
const units = (l: Line) => Math.abs(Math.round(l.got * 10 ** l.digits) - Math.round(l.want * 10 ** l.digits));
/** После округления число то же, что напечатано */
export const same = (l: Line) => units(l) === 0;
/**
 * Отличие в единицу последнего знака допускается только там, где оно разобрано: у оценок PPML из таблицы 3. Причина неизвестна,
 * ранней остановкой подбора не объясняется, а statsmodels даёт числа сайта. Число наблюдений, фирм и степени свободы
 * это счёт, а не оценка: они обязаны совпасть точно.
 */
export const close = (l: Line) => units(l) <= (l.digits ? (l.slack ?? 0) : 0);

// Santos Silva, Tenreyro --------------------------------------------------------
type Pair = [beta: number, se: number];
const FULL = ['lypex', 'lypim', 'lyex', 'lyim', 'ldist', 'border', 'comlang', 'colony', 'landl_ex', 'landl_im', 'lremot_ex', 'lremot_im', 'comfrt_wto', 'open_wto'];
const SHORT = ['ldist', 'border', 'comlang', 'colony', 'comfrt_wto'];
const GRAVITY: { what: string; id: string; table: 3 | 5; ppml: boolean; positive: boolean; want: Pair[] }[] = [
  { id: 't3-ols', what: 'таблица 3, МНК', table: 3, ppml: false, positive: true, want: [[0.938, 0.012], [0.798, 0.012], [0.207, 0.017], [0.106, 0.018], [-1.166, 0.034], [0.314, 0.127], [0.678, 0.067], [0.397, 0.07], [-0.062, 0.062], [-0.665, 0.06], [0.467, 0.079], [-0.205, 0.085], [0.491, 0.097], [-0.17, 0.053]] },
  { id: 't3-ols1', what: 'таблица 3, МНК от ln(1 + T)', table: 3, ppml: false, positive: false, want: [[1.128, 0.011], [0.866, 0.012], [0.277, 0.018], [0.217, 0.018], [-1.151, 0.04], [-0.241, 0.201], [0.742, 0.067], [0.392, 0.07], [0.106, 0.054], [-0.278, 0.055], [0.526, 0.087], [-0.109, 0.091], [1.289, 0.124], [0.739, 0.05]] },
  { id: 't3-ppml+', what: 'таблица 3, PPML без нулей', table: 3, ppml: true, positive: true, want: [[0.721, 0.027], [0.732, 0.028], [0.154, 0.053], [0.133, 0.044], [-0.776, 0.055], [0.202, 0.105], [0.752, 0.134], [0.019, 0.15], [-0.873, 0.157], [-0.704, 0.141], [0.647, 0.135], [0.549, 0.12], [0.179, 0.09], [-0.139, 0.133]] },
  { id: 't3-ppml', what: 'таблица 3, PPML', table: 3, ppml: true, positive: false, want: [[0.733, 0.027], [0.741, 0.027], [0.157, 0.053], [0.135, 0.045], [-0.784, 0.055], [0.193, 0.104], [0.746, 0.135], [0.024, 0.15], [-0.864, 0.157], [-0.697, 0.141], [0.66, 0.134], [0.561, 0.118], [0.181, 0.088], [-0.107, 0.131]] },
  { id: 't5-ols', what: 'таблица 5, МНК', table: 5, ppml: false, positive: true, want: [[-1.347, 0.031], [0.174, 0.13], [0.406, 0.068], [0.666, 0.07], [0.31, 0.098]] },
  { id: 't5-ols1', what: 'таблица 5, МНК от ln(1 + T)', table: 5, ppml: false, positive: false, want: [[-1.332, 0.036], [-0.399, 0.189], [0.55, 0.066], [0.693, 0.067], [0.174, 0.138]] },
  { id: 't5-ppml+', what: 'таблица 5, PPML без нулей', table: 5, ppml: true, positive: true, want: [[-0.77, 0.042], [0.352, 0.09], [0.418, 0.094], [0.038, 0.134], [0.374, 0.076]] },
  { id: 't5-ppml', what: 'таблица 5, PPML', table: 5, ppml: true, positive: false, want: [[-0.75, 0.041], [0.37, 0.091], [0.383, 0.093], [0.079, 0.134], [0.376, 0.077]] },
];

function gravity(D: Columns, m: (typeof GRAVITY)[number]): Paper {
  const trade = Float64Array.from(D.trade, Number);
  const rows = Int32Array.from(trade.keys()).filter((r) => !m.positive || trade[r] > 0);
  const cut = (v: ArrayLike<number>) => Float64Array.from(rows, (r) => v[r]);
  const names = m.table === 3 ? FULL : SHORT;
  const y = m.ppml ? trade : trade.map((v) => Math.log(m.positive ? v : 1 + v));
  const out = fit({
    y: cut(y),
    x: names.map((name) => ({ name, v: cut(D[name]) })),
    fe: (m.table === 5 ? ['ex_feenstra', 'im_feenstra'] : []).map((name) => ({ name, id: cut(D[name]) })),
    method: m.ppml ? 'ppml' : 'ols',
    cov: { kind: 'hc1' },
  });
  // В статье ошибки PPML без поправки на число параметров, сайт с ней: n / (n - k)
  const plain = m.ppml ? Math.sqrt((out.n - out.k) / out.n) : 1;
  const at = (name: string) => out.names.indexOf(name);
  const slack = m.ppml && m.table === 3 ? { slack: 1 as const } : {};
  return {
    what: `Santos Silva и Tenreyro (2006): ${m.what}`,
    lines: [
      { name: 'число наблюдений', got: out.n, want: m.positive ? 9613 : 18360, digits: 0 },
      ...names.flatMap((name, k) => [
        { name: `коэффициент ${name}`, got: out.beta[at(name)], want: m.want[k][0], digits: 3, ...slack },
        { name: `ошибка ${name}`, got: out.se[at(name)] * plain, want: m.want[k][1], digits: 3, ...slack },
      ]),
    ],
  };
}

// Arellano, Bond ----------------------------------------------------------------
const EMPLOY: { id: string; what: string; sargan: number; want: Record<string, number>; stata?: { se: Record<string, number>; ar: [number, number] } }[] = [
  {
    id: 'a2', what: 'таблица 4, столбец (a2)', sargan: 31.4,
    want: { n1: 0.629, n2: -0.065, w0: -0.526, w1: 0.311, k0: 0.278, k1: 0.014, k2: -0.04, ys0: 0.592, ys1: -0.566, ys2: 0.101 },
    stata: {
      se: { n1: 0.1934138, n2: 0.0450501, w0: 0.1546107, w1: 0.2030006, k0: 0.0728019, k1: 0.0924575, k2: 0.0432745, ys0: 0.1730916, ys1: 0.2611008, ys2: 0.1610987 },
      ar: [-2.1255, -0.35166],
    },
  },
  { id: 'b', what: 'таблица 4, столбец (b)', sargan: 30.1, want: { n1: 0.474, n2: -0.053, w0: -0.513, w1: 0.225, k0: 0.293, ys0: 0.61, ys1: -0.446 } },
];

function employment(D: Columns, m: (typeof EMPLOY)[number]): Paper[] {
  const n = D.id.length;
  const row = new Map(Array.from({ length: n }, (_, r) => [`${D.id[r]}|${D.year[r]}`, r]));
  /** k1: переменная k, взятая годом раньше */
  const lag = (name: string) => {
    const [v, l] = [D[name.slice(0, -1)], Number(name.slice(-1))];
    return Float64Array.from({ length: n }, (_, r) => v[row.get(`${D.id[r]}|${D.year[r] - l}`) ?? -1] ?? NaN);
  };
  const x = Object.keys(m.want).map((name) => ({ name, v: lag(name) }));
  const y = Float64Array.from(D.n);
  const out = gmm({
    y, x, unit: D.id, time: D.year, use: Array.from(y, (_, r) => Number(x.every((c) => Number.isFinite(c.v[r])))),
    // Все прошлые уровни занятости, свой инструмент на каждый год, как в статье
    deep: [{ name: 'n', v: y }], outer: x.map((c) => c.name).filter((c) => !c.startsWith('n')), years: true, system: false, depth: 9, collapse: false,
  });
  const at = (name: string) => out.names.indexOf(name);
  const papers: Paper[] = [
    {
      what: `Arellano и Bond (1991): ${m.what}`,
      lines: [
        { name: 'число наблюдений', got: out.n, want: 611, digits: 0 },
        { name: 'число фирм', got: out.groups, want: 140, digits: 0 },
        ...Object.entries(m.want).map(([name, want]) => ({ name: `коэффициент ${name}`, got: out.beta[at(name)], want, digits: 3 })),
        { name: 'тест Саргана', got: out.hansen?.stat ?? NaN, want: m.sargan, digits: 1 },
        { name: 'степени свободы теста', got: out.hansen?.df ?? NaN, want: 25, digits: 0 },
      ],
    },
  ];
  if (m.stata)
    papers.push({
      what: 'Справка Stata, xtabond: ошибки с поправкой Виндмейера',
      lines: [
        ...Object.entries(m.stata.se).map(([name, want]) => ({ name: `ошибка ${name}`, got: out.se[at(name)], want, digits: 7 })),
        { name: 'автокорреляция первого порядка', got: out.ar[0]?.stat ?? NaN, want: m.stata.ar[0], digits: 4 },
        { name: 'автокорреляция второго порядка', got: out.ar[1]?.stat ?? NaN, want: m.stata.ar[1], digits: 5 },
      ],
    });
  return papers;
}

export async function papers(): Promise<Paper[]> {
  const [g, e] = [await load('gravity2006.parquet'), await load('employment1991.parquet')];
  return [...GRAVITY.map((m) => gravity(g, m)), ...EMPLOY.flatMap((m) => employment(e, m))];
}

// Страница «Сверка» ---------------------------------------------------------------
const TITLE = 'Известные статьи';
const SST = { source: 'Santos Silva, Tenreyro (2006)', url: 'https://doi.org/10.1162/rest.88.4.641' };
const AB = { source: 'Arellano, Bond (1991)', url: 'https://doi.org/10.2307/2297968' };
const STATA = { source: 'Stata, xtabond', url: 'https://www.stata.com/manuals13/xtxtabond.pdf' };

function page(all: Paper[]) {
  const show = (v: number, digits: number) => v.toFixed(digits).replace('.', ',').replace('-', '−');
  const find = (what: string, name: string) => all.find((p) => p.what.endsWith(what))!.lines.find((l) => l.name === name)!;
  const row = (what: string, l: Line, from: object, note?: string, digits = Math.min(l.digits, 4)) => {
    const at = { ...l, digits };
    return { what, ours: show(l.got, digits), theirs: show(l.want, digits), diff: same(at) ? 'нет' : show(Math.abs(l.got - l.want), digits), ok: close(at), ...from, ...(note ? { note } : {}) };
  };
  const total = (what: string, list: Paper[], from: object, note: string) => {
    const lines = list.flatMap((p) => p.lines);
    const good = lines.filter(same).length;
    return { what, ours: String(good), theirs: String(lines.length), diff: good === lines.length ? 'нет' : String(lines.length - good), ok: lines.every(close), ...from, note };
  };
  const D = 'коэффициент ldist';
  const windmeijer = find('поправкой Виндмейера', 'ошибка n1');
  const rows = [
    row('Гравитация, влияние расстояния: МНК', find('таблица 3, МНК', D), SST),
    row('Гравитация, влияние расстояния: PPML', find('таблица 3, PPML', D), SST),
    row('Гравитация с эффектами стран, влияние расстояния: МНК', find('таблица 5, МНК', D), SST),
    row('Гравитация с эффектами стран, влияние расстояния: PPML', find('таблица 5, PPML', D), SST),
    total('Коэффициенты, стандартные ошибки и число наблюдений МНК и PPML из таблиц 3 и 5: сколько совпало до последнего знака', all.filter((p) => p.what.startsWith('Santos')), SST, 'Тест RESET, который в таблицах стоит отдельной строкой, сайт не считает, и здесь его нет. У остальных последний, третий знак отличается на единицу. Причину найти не удалось, но пакет statsmodels на тех же данных даёт те же числа, что сайт. Ошибки PPML в статье без поправки на число параметров, сайт считает с ней, поэтому перед сравнением она убрана.'),
    row('GMM, влияние прошлой занятости: столбец (a2)', find('столбец (a2)', 'коэффициент n1'), AB),
    row('GMM, влияние прошлой занятости: столбец (b)', find('столбец (b)', 'коэффициент n1'), AB),
    total('Коэффициенты и тест Саргана из таблицы 4, столбцы (a2) и (b): сколько совпало до последнего знака', all.filter((p) => p.what.startsWith('Arellano')), AB, 'Сверены двухшаговые оценки: одношаговые сайт не показывает.'),
    row('GMM, ошибка коэффициента прошлой занятости: столбец (a2)', { ...windmeijer, want: 0.09, digits: 3 }, AB, 'В статье ошибки двухшагового метода без поправки, они занижены. Сайт считает их с поправкой Виндмейера, которая появилась позже.'),
    row('GMM, та же ошибка с поправкой Виндмейера', windmeijer, STATA),
  ];
  return { title: TITLE, text: `Таблицы из статей посчитаны заново расчётным кодом сайта на данных самих статей. Дата сверки: ${new Date().toLocaleDateString('ru-RU')}.`, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all = await papers();
  if (process.argv[2] === 'page') {
    const file = join(HERE, '../data/checks.json');
    const d = JSON.parse(readFileSync(file, 'utf8')) as { groups: { title: string }[] };
    const at = d.groups.findIndex((g) => g.title === TITLE);
    d.groups.splice(at < 0 ? 2 : at, at < 0 ? 0 : 1, page(all));
    writeFileSync(file, JSON.stringify(d, null, 1) + '\n');
  } else
    for (const p of all) {
      console.log(`\n${p.what}`);
      for (const l of p.lines) console.log(`  ${same(l) ? ' ' : close(l) ? '~' : '!'} ${l.name}: ${l.got.toFixed(l.digits + 1)} | ${l.want.toFixed(l.digits)}`);
    }
}

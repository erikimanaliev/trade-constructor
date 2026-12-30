import type { ModelResult } from '../outcome';
import type { FeKey, ModelSpec } from '../recipe';
import { absorbed, clusterFactor, defaultLags } from '../stats/regression';
import { PY_QUANTILE, R_QUANTILE } from './code-quantile';
import { groups, nested } from '../stats/hdfe';
import { groupIds } from './design';
import { DEPTH, since } from './dynamic';
import { tauOf, type Fitted } from './estimate';
import type { Frame } from './frame';
import { oldCode, sameTerm, termCode } from './terms';

/**
 * Код, который повторяет модель вне сайта. Он читает файл CSV, выгруженный с этой же страницы: в нём уже лежат
 * преобразованные переменные под теми же именами. Поправки на малую выборку те же, что в src/engine/stats/regression.ts.
 *
 * Python: pyfixest, linearmodels, statsmodels. R: fixest, а для случайных эффектов, «между», разностей и редких видов
 * ошибок только lm и sandwich. Stata: reghdfe, ppmlhdfe, ivreghdfe.
 * Квантили: pyfixest и quantreg, динамическая панель: pydynpd, plm (только разностный вариант) и xtabond2.
 */
export function codeFor(f: Frame, spec: ModelSpec, fits: Fitted[]): ModelResult['code'] {
  void spec;
  const list = fits.map((m) => plan(f, m));
  // Таблица CSV общая для всех столбцов, а строки у них разные. Если это видно не по самим переменным кода, строки отбираются явно
  const deep = fits.some((m) => m.gmm);
  if (list.some((p) => p.gone.length || p.apart.length || p.z.length < p.m.d.z.length) || deep || (list.length > 1 && list.some((p) => p.size.length)))
    for (const p of list) p.rows = { full: deep && p.dyn ? [p.y] : [p.y, ...p.m.d.x.map((c) => c.name), ...p.m.d.z.map((c) => c.name)], from: deep ? (p.dyn ? since(f, p.m.col) : f.span[0]) : undefined };
  return { py: python(f, list), r: r(f, list), stata: stata(f, list) };
}

interface Plan {
  m: Fitted;
  y: string;
  /** Переменные без тех, что сайт убрал */
  x: string[];
  endog: string[];
  z: string[];
  fe: string[];
  by: string[];
  lags: number;
  gone: string[];
  /** Нули, которые отделили переменные PPML: ключи строк таблицы. Пакеты находят их не всегда, поэтому код убирает их сам */
  apart: (string | number)[][];
  title: string;
  /** Какие строки общей таблицы относятся к столбцу: в них известны все его переменные, даже убранные, и год не раньше from */
  rows?: { full: string[]; from?: number };
  /** Во сколько раз ошибки сайта отличаются от ошибок пакета: пакет считает число независимых эффектов с запасом */
  scale: number;
  /** Степени десяти, на которые делятся очень большие и очень малые переменные */
  size: [string, number][];
  /** Коэффициенты, у которых ошибка на сайте не определена: пакеты печатают на их месте случайное число */
  blank: string[];
  /** Число параметров в поправке ошибок по группам: эффекты внутри групп не в счёт, остальные по точному рангу */
  params?: number;
  /** Динамическая панель: прошлые значения y, инструменты-уровни и внешние переменные */
  dyn?: { past: { name: string; lag: number }[]; deep: string[]; outer: string[]; last: number; years: boolean; system: boolean; wide: boolean };
}

const COLUMN: Record<FeKey, string> = { i: 'exporter', j: 'importer', t: 'year', c: 'country', it: 'exporter_year', jt: 'importer_year', ij: 'pair' };

function plan(f: Frame, m: Fitted): Plan {
  const { out, d, col } = m;
  const x = d.x.map((c) => c.name).filter((n) => out.names.includes(n));
  const endog = [...(out.hat?.keys() ?? [])].filter((n) => x.includes(n));
  const T = col.se === 'dk' ? new Set(Array.from(out.used, (q) => f.time[d.rows[q]])).size : out.n;
  return {
    m, y: d.yCode, x, endog,
    // Инструменты, которые выражаются через остальные, сайт убрал. Пакеты на них останавливаются
    z: d.z.map((c) => c.name).filter((n) => out.kept?.includes(n) ?? !out.dropped.includes(n)),
    fe: m.fe.map((k) => COLUMN[k]),
    by: m.cluster.map((k) => COLUMN[k]),
    lags: col.lags ?? defaultLags(T),
    gone: out.dropped,
    apart: (out.apart ?? []).map((q) => f.keys.map((k) => k.at(d.rows[q]))),
    title: m.title.replace(/\s+/g, ' '),
    scale: scaleOf(f, m),
    size: sizeOf(m),
    blank: ['hc3', 'dk'].includes(col.se) ? out.names.filter((_, a) => Number.isFinite(out.beta[a]) && !Number.isFinite(out.se[a])) : [],
    params: col.se === 'cluster' && m.fe.length && ['ols', 'ppml', 'iv', 'fd'].includes(col.method) ? paramsOf(f, m) : undefined,
    ...(m.gmm ? { dyn: dynamicPlan(f, m, x) } : {}),
  };
}

/**
 * Сайт берёт точный ранг эффектов, а fixest и pyfixest вычитают по одной лишней группе на группировку.
 * Они расходятся, если эффекты распадаются на несвязанные части или группировок три.
 */
function scaleOf(f: Frame, m: Fitted): number {
  if (m.fe.length < 2 || !['ols', 'ppml', 'iv'].includes(m.col.method) || !['cluster', 'classic', 'hc1'].includes(m.col.se)) return 1;
  const by = m.cluster.map((k) => groups(groupIds(f, m.d, k), m.out.used));
  const fe = m.fe.map((k) => groups(groupIds(f, m.d, k), m.out.used)).filter((g) => !by.some((b) => nested(g, b)));
  if (fe.length < 2) return 1;
  const naive = fe.reduce((s, g) => s + g.size, 0) - fe.length + 1;
  const k = m.out.names.length;
  return Math.sqrt((m.out.n - k - naive) / (m.out.n - k - absorbed(fe)));
}

/**
 * Квадрат экспорта в тысячах долларов это числа порядка 10^15. Рядом с константой такая матрица для пакета вырождена,
 * и он молча теряет переменную. Если величины расходятся больше чем в миллион раз, код делит их на степень десяти.
 */
function sizeOf(m: Fitted): [string, number][] {
  const { d, out } = m;
  const list = [...d.x, ...d.z].flatMap((c): [string, number][] => {
    let s = 0;
    for (const r of out.used) s += c.v[r] * c.v[r];
    const p = Math.round(Math.log10(Math.sqrt(s / out.used.length)));
    return Number.isFinite(p) && out.used.length ? [[c.name, p]] : [];
  });
  const powers = [0, ...list.map(([, p]) => p)];
  return Math.max(...powers) - Math.min(...powers) > 6 ? list.filter(([, p]) => p) : [];
}

function paramsOf(f: Frame, m: Fitted): number {
  const { out, d } = m;
  const rows = Int32Array.from(out.used, (r) => d.rows[r]);
  const at = (k: FeKey) => ((id) => Int32Array.from(rows, (r) => id[r]))(f.ids(k));
  const fe = m.fe.map((k) => groups(at(k)));
  return clusterFactor({ kind: 'cluster', by: m.cluster.map(at) }, fe, out.n, out.names.length + absorbed(fe)).free;
}

function dynamicPlan(f: Frame, m: Fitted, x: string[]): Plan['dyn'] {
  const { d, col } = m;
  const past = x.flatMap((name) => {
    const t = d.terms.get(name)!;
    return t.lag && sameTerm({ ...t, lag: 0 }, { ...col.y, lag: 0 }) ? [{ name, lag: t.lag }] : [];
  });
  const rest = x.filter((name) => !past.some((k) => k.name === name));
  const own = rest.filter((name) => (col.endogenous ?? []).some((id) => id === name || id === oldCode(f.kind, d.terms.get(name)!)));
  return { past, deep: [termCode(f.kind, col.y), ...own], outer: rest.filter((name) => !own.includes(name)), last: (col.gmm?.depth ?? DEPTH) + 1, years: col.fe.includes('t'), system: !!col.gmm?.system, wide: !!col.gmm?.wide };
}

/** Больше стольких строк в код не выписываем: он станет нечитаемым */
const LISTED = 500;
const APART = 'Нули, которые модель предсказывает точно: с ними у части коэффициентов нет конечной оценки. Сайт их убирает (Correia, Guimarães, Zylkin, 2019)';
const TOO_MANY = (n: number) => `Сайт убрал ещё ${n} нулей, которые модель предсказывает точно. Перечислять их здесь слишком долго, поэтому числа могут немного отличаться`;
const pyApart = (f: Frame, p: Plan) => (!p.apart.length ? [] : p.apart.length > LISTED ? [`# ${TOO_MANY(p.apart.length)}`] : [
  `# ${APART}`,
  `apart = [${p.apart.map((k) => `(${k.map((v) => (typeof v === 'number' ? v : q(v))).join(', ')})`).join(', ')}]`,
  `d = d[~d.set_index(${pyList(f.keys.map((k) => k.name))}).index.isin(apart)].copy()`,
]);
const rApart = (f: Frame, p: Plan) => (!p.apart.length ? [] : p.apart.length > LISTED ? [`# ${TOO_MANY(p.apart.length)}`] : [
  `# ${APART}`,
  `apart <- ${cx(p.apart.map((k) => k.join(' ')))}`,
  `d <- d[!(paste(${f.keys.map((k) => `d$${k.name}`).join(', ')}) %in% apart), ]`,
]);
const stataApart = (f: Frame, p: Plan) => (!p.apart.length ? [] : p.apart.length > LISTED ? [`* ${TOO_MANY(p.apart.length)}`] : [
  `* ${APART}`,
  ...p.apart.map((k) => `quietly drop if ${k.map((v, n) => `${f.keys[n].name} == ${typeof v === 'number' ? v : q(v)}`).join(' & ')}`),
]);

const uses = (list: Plan[], name: string) => list.some((p) => p.fe.includes(name) || p.by.includes(name) || (name === 'pair' && !!p.m.panel));
const unit = (f: Frame) => (f.kind === 'pairs' ? 'pair' : 'country');
const plus = (x: string[]) => x.join(' + ') || '1';
const ABOUT = {
  cluster: 'ошибки сгруппированы',
  classic: 'обычные ошибки',
  hc1: 'ошибки HC1',
  hc3: 'ошибки HC3',
  hac: 'ошибки Ньюи-Веста',
  dk: 'ошибки Дрисколла-Края',
};
const about = (p: Plan) => (p.dyn ? 'двухшаговый GMM, ошибки с поправкой Виндмейера' : p.m.quant && p.m.col.se === 'hc1' ? 'ядерные ошибки' : ABOUT[p.m.col.se]);
const heading = (p: Plan) => `${p.title}: ${about(p)}${p.by.length ? ` по ${p.by.join(' и ')}` : ''}${p.m.col.se === 'hac' || p.m.col.se === 'dk' ? `, лагов ${p.lags}` : ''}. На сайте наблюдений ${p.m.out.n}`;

/** Сайт убирает одиночек только там, где эффекты вычитаются. В коде с набором переменных на каждую группу это надо сделать явно */
const lonely = (p: Plan) => p.fe.length > 0 && (p.m.out.singletons > 0 || zeros(p));
/** У PPML группы, где всё нули, модель тоже предсказывает точно */
const zeros = (p: Plan) => p.m.col.method === 'ppml' && p.m.out.separated > p.apart.length;
const pySolo = (p: Plan) => (lonely(p) ? [zeros(p) ? EMPTY : ALONE, 'while True:', `    one = ${p.fe.flatMap((k) => [`(s.groupby("${k}")["${k}"].transform("size") == 1)`, ...(zeros(p) ? [`(s.groupby("${k}")["${p.y}"].transform("sum") == 0)`] : [])]).join(' | ')}`, '    if not one.any():', '        break', '    s = s[~one]'] : []);
const rSolo = (p: Plan) => (lonely(p) ? [zeros(p) ? EMPTY : ALONE, 'repeat {', `  one <- ${p.fe.flatMap((k) => [`table(s$${k})[as.character(s$${k})] == 1`, ...(zeros(p) ? [`ave(s$${p.y}, s$${k}, FUN = sum) == 0`] : [])]).join(' | ')}`, '  if (!any(one)) break', '  s <- s[!one, ]', '}'] : []);
const ALONE = '# Строки, которые одни в своей группе, ничего не говорят о коэффициентах: сайт их убирает';
const EMPTY = '# Группы из одной строки и группы, где одни нули, модель предсказывает точно: сайт их убирает';
const LOOSE = '# С эффектами решение бывает не единственным: у части групп подходит целый отрезок уровней. Поэтому стандартные ошибки могут отличаться от сайта примерно на 1 %';

// ---------- Python ----------

const PY_DK = [
  '# Дрисколл-Край: суммы вкладов по годам, ядро Бартлетта, поправка n/(n-k)',
  'def dk_table(s, y, x, fe, lags, const=True):',
  '    right = " + ".join(x + [f"C({k})" for k in fe])',
  '    m = smf.ols(f"{y} ~ {\'\' if const and \'const\' not in x else \'0 + \'}{right}", data=s).fit()',
  '    S = pd.DataFrame(m.model.exog * m.resid.to_numpy()[:, None]).groupby(s["year"].to_numpy()).sum().to_numpy()',
  '    M = S.T @ S',
  '    for l in range(1, min(lags, len(S) - 1) + 1):',
  '        A = S[l:].T @ S[:-l]',
  '        M += (1 - l / (lags + 1)) * (A + A.T)',
  '    V = m.normalized_cov_params.to_numpy() @ M @ m.normalized_cov_params.to_numpy() * m.nobs / m.df_resid',
  '    se = np.sqrt(np.diag(V))',
  '    p = 2 * student.sf((m.params / se).abs(), m.df_resid)',
  '    return pd.DataFrame({"b": m.params, "se": se, "p": p}).filter(regex="^(?!C\\\\()", axis=0), int(m.nobs)',
];

/** Сколько лет сайт убрал: у случайных эффектов они стоят обычными переменными */
const lostYears = (f: Frame, p: Plan) => {
  const years = new Set(Array.from(p.m.out.used, (k) => f.time[p.m.d.rows[k]]));
  const kept = p.m.panel?.X.filter((c) => /^year_\d+$/.test(c.name) && !p.m.out.dropped.includes(c.name)).length ?? years.size - 1;
  return years.size - 1 - kept;
};

const q = (x: string) => `"${x}"`;
const pyList = (x: string[]) => `[${x.map(q).join(', ')}]`;

function python(f: Frame, list: Plan[]): string {
  const need = new Set<string>();
  const body = list.map((p) => pyModel(f, p, need));
  if (need.has('dk')) for (const x of ['np', 'smf', 'student']) need.add(x);
  const keys = f.kind === 'series' ? [] : [
    ...(f.kind === 'pairs' && uses(list, 'pair') ? ['d["pair"] = d["exporter"] + "_" + d["importer"]'] : []),
    ...(uses(list, 'exporter_year') ? ['d["exporter_year"] = d["exporter"] + "_" + d["year"].astype(str)'] : []),
    ...(uses(list, 'importer_year') ? ['d["importer_year"] = d["importer"] + "_" + d["year"].astype(str)'] : []),
  ];
  // pandas 2 читает коды стран как object, и pyfixest в моделях с инструментами на таких эффектах останавливается
  const texts = need.has('pf') ? ['country', 'exporter', 'importer', 'pair', 'exporter_year', 'importer_year'].filter((k) => list.some((p) => p.fe.includes(k) || p.by.includes(k))) : [];
  if (texts.length) keys.push(`d = d.astype({${texts.map((k) => `"${k}": "string"`).join(', ')}})`);
  const pip = [...(need.has('dyn') ? ['"numpy<2.4" pydynpd'] : []), ...(need.has('pf') ? [body.flat().some((l) => l.includes('MapDemeaner')) ? '"pyfixest>=0.60"' : 'pyfixest'] : []), ...(need.has('lm') || need.has('re') || need.has('iv') ? ['linearmodels'] : []), ...(need.has('sm') || need.has('smf') ? ['statsmodels'] : [])];
  return `${[
    '# Повторяет модель с сайта «Конструктор внешней торговли».',
    '# Скачайте на той же странице таблицу CSV, положите рядом и впишите имя файла.',
    `# Нужно: pip install pandas ${pip.join(' ')}`,
    ...(need.has('dyn') ? ['# С numpy 2.4 и новее pydynpd 0.2.2 не работает, поэтому версия numpy ограничена'] : []),
    'import pandas as pd',
    ...(need.has('np') ? ['import numpy as np'] : []),
    ...(need.has('pf') ? ['import pyfixest as pf'] : []),
    ...(need.has('sm') ? ['import statsmodels.api as sm'] : []),
    ...(need.has('smf') ? ['import statsmodels.formula.api as smf'] : []),
    ...(need.has('re') ? ['from linearmodels.panel import RandomEffects'] : []),
    ...(need.has('lm') ? ['from linearmodels.panel import PanelOLS'] : []),
    ...(need.has('iv') ? ['from linearmodels.iv import IV2SLS'] : []),
    ...(need.has('dyn') ? ['from pydynpd import regression'] : []),
    ...(need.has('qr') ? ['from scipy.stats import norm, t as student'] : need.has('norm') ? [`from scipy.stats import norm${need.has('student') ? ', t as student' : ''}`] : need.has('student') ? ['from scipy.stats import t as student'] : []),
    '',
    'FILE = "data.csv"',
    // Код Намибии «NA» pandas иначе примет за пропуск
    `d = pd.read_csv(FILE, encoding="utf-8-sig", keep_default_na=False, na_values=[""])`,
    ...keys,
    ...(list.some((p) => p.rows) ? ['# В таблице строки всех столбцов сразу, поэтому перед каждой моделью отбираются свои', 'whole = d'] : []),
    '',
    ...(need.has('qr') ? [...PY_QUANTILE, ''] : []),
    ...(need.has('dk') ? [...PY_DK, ''] : []),
    ...body.flatMap((b) => [...b, '']),
  ].join('\n').trimEnd()}\n`;
}

/** Модель целиком: сама оценка, масштаб больших переменных и коэффициенты без ошибок */
function pyModel(f: Frame, p: Plan, need: Set<string>): string[] {
  const head = pyHead(f, p);
  const body = pyBody(f, p, need);
  const FIXED = '\nprint(t, m._N)';
  const at = body.findLastIndex((l) => l.startsWith('print(pd.DataFrame({"b": ') || l.startsWith('print(m.tidy()') || l.endsWith(FIXED) || l.startsWith('dk_table('));
  if (at < 0) return [...head, ...body];
  const own = body[at].startsWith('dk_table(');
  const fast = body[at].endsWith('m._N)');
  const n = own ? 'n' : fast ? 'm._N' : 'int(m.nobs)';
  const hc3 = p.blank.length > 0 && p.m.col.se === 'hc3' && body[at].includes('"se": m.bse');
  if (hc3) need.add('np').add('student');
  const none = p.blank.flatMap((x) => (x === 'const' ? ['const', 'Intercept'] : [x]));
  const units = fast ? '["Estimate", "Std. Error"]' : '["b", "se"]';
  const table = own ? [`t, n = ${body[at]}`] : body[at].endsWith(FIXED) ? [body[at].slice(0, -FIXED.length)] : fast ? [`t = ${body[at].slice(6, -', m._N)'.length)}.copy()`] : [`t = ${body[at].slice(6, -', int(m.nobs))'.length)}`];
  const fix = [
    ...(p.size.length ? ['# Возвращаем коэффициенты к исходным единицам', 'size = size[size.index.isin(t.index)]', `t.loc[size.index, ${units}] = t.loc[size.index, ${units}].div(size, axis=0)`] : []),
    ...(none.length ? [`# ${NONE}`, `t.loc[t.index.isin(${pyList(none)}), ["se", "p"]] = float("nan")`] : []),
  ];
  if (!fix.length) return [...head, ...body.slice(0, at), ...(own ? [`print(*${body[at]})`] : [body[at]]), ...body.slice(at + 1)];
  return [
    ...head,
    ...(p.size.length ? [`# ${SIZE}`, `size = pd.Series({${p.size.map(([x, k]) => `"${x}": 1e${k}`).join(', ')}})`, 'd = d.assign(**{k: d[k] / v for k, v in size.items()})'] : []),
    ...body.slice(0, at),
    ...(hc3 ? [
      `# ${WHOLE}`,
      'X = m.model.exog; h = m.get_influence().hat_matrix_diag',
      'e = np.divide(m.resid, 1 - h, out=np.zeros(len(h)), where=h < 1 - 1e-9)',
      'B = m.normalized_cov_params.to_numpy()',
      'se = pd.Series(np.sqrt(np.diag(B @ (X.T * np.asarray(e) ** 2) @ X @ B)), m.params.index)',
      `t = pd.DataFrame({"b": m.params, "se": se, "p": 2 * student.sf((m.params / se).abs(), m.df_resid)})${body[at].includes('.filter(') ? '.filter(regex="^(?!C\\\\()", axis=0)' : ''}`,
    ] : table),
    ...fix,
    `print(t, ${n})`,
    ...body.slice(at + 1),
  ];
}
const SIZE = 'Величины переменных расходятся больше чем в миллион раз, и пакет может принять такую матрицу за вырожденную. Поэтому они поделены на степени десяти';
const NONE = 'Ошибка этих коэффициентов не определена: на сайте её нет, а пакет печатает на её месте случайное число';
const WHOLE = 'Наблюдение со своей собственной переменной модель повторяет точно. HC3 делит там ноль на ноль, поэтому его вклад берём нулевым';

function pyHead(f: Frame, p: Plan): string[] {  const gone = p.gone.length ? [`# Сайт убрал переменные, которые выражаются через остальные: ${p.gone.join(', ')}`] : [];
  const two = p.by.length > 1 ? ['# С двумя группировками сайт, fixest и reghdfe исправляют матрицу ошибок, если она вышла не положительной. pyfixest этого не делает, и его ошибки тогда меньше'] : [];
  const mine = p.rows
    ? [`d = whole${p.rows.from === undefined ? '' : `[whole["year"] >= ${p.rows.from}]`}${p.rows.full.length ? `.dropna(subset=${pyList(p.rows.full)})` : ''}.copy()`]
    : [];
  return [`# ${heading(p)}`, ...gone, ...two, ...mine, ...pyApart(f, p)];
}

function pyBody(f: Frame, p: Plan, need: Set<string>): string[] {
  const { col } = p.m;
  const { se, method } = col;
  const vcov = se === 'cluster' ? `{"CRV1": "${p.by.join(' + ')}"}` : se === 'classic' ? '"iid"' : '"hetero"';
  const plain = 'print(m.tidy()[["Estimate", "Std. Error", "Pr(>|t|)"]], m._N)';
  const table = Math.abs(p.scale - 1) < 1e-9 ? plain : [
    't = m.tidy()[["Estimate", "Std. Error"]].copy()',
    '# Пакет считает число независимых эффектов с запасом, сайт точно: поправка к ошибкам',
    `t["Std. Error"] *= ${p.scale}`,
    `t["Pr(>|t|)"] = 2 * student.sf((t["Estimate"] / t["Std. Error"]).abs(), ${Number.isFinite(p.m.out.df) ? p.m.out.df : 'float("inf")'})`,
    'print(t, m._N)',
  ].join('\n');
  if (table !== plain) need.add('student');
  if (method === 'qr') {
    for (const n of ['np', 'pf', 'qr']) need.add(n);
    return [
      ...(p.fe.length ? [LOOSE] : []),
      `s = d.dropna(subset=${pyList([p.y, ...p.x])})`,
      ...pySolo(p),
      `quantile_model(s, "${p.y}", ${pyList(p.x)}, ${tauOf(col)}, effects=${pyList(p.fe)}, groups=${pyList(p.by)})`,
    ];
  }
  if (p.dyn) {
    need.add('dyn');
    const { past, deep, outer, last, years, system, wide } = p.dyn;
    const parts = [
      `${p.y} ${[...past.map((k) => `L${k.lag}.${p.y}`), ...deep.slice(1), ...outer].join(' ')}`,
      [...deep.map((n) => `gmm(${n}, 2:${last})`), ...(outer.length ? [`iv(${outer.join(' ')})`] : [])].join(' '),
      [...(system ? [] : ['nolevel']), ...(years ? ['timedumm'] : []), ...(wide ? [] : ['collapse'])].join(' '),
    ].filter(Boolean);
    return [
      '# pydynpd теряет наблюдения, если у страны в таблице нет строк за какие-то годы, поэтому такие строки добавлены пустыми',
      'grid = pd.MultiIndex.from_product([d["country"].unique(), range(d["year"].min(), d["year"].max() + 1)], names=["country", "year"])',
      'g = d.set_index(["country", "year"]).reindex(grid).reset_index()',
      `m = regression.abond("${parts.join(' | ')}", g, ["country", "year"]).models[0]`,
      't = m.regression_table',
      't = t[~t["variable"].str.startswith("year_")]',
      `t = t.assign(variable=t["variable"].replace({${[...past.map((k) => `"L${k.lag}.${p.y}": "${k.name}"`), '"_con": "const"'].join(', ')}}))`,
      // У системного варианта пакет показывает число уравнений в разностях, а не в уровнях, как сайт
      `print(t.set_index("variable")[["coefficient", "std_err", "p_value"]]${system ? '' : ', m.num_obs'})`,
    ];
  }
  // Ядру Бартлетта в linearmodels нужно лагов меньше, чем лет. Сайту и коду для R это не мешает, поэтому здесь ошибки считаются по формуле
  const short = se === 'dk' && p.lags >= new Set(Array.from(p.m.out.used, (k) => f.time[p.m.d.rows[k]])).size;
  if (method === 're') {
    need.add('re');
    const X = p.x;
    const cov = se === 'classic' ? 'cov_type="unadjusted", debiased=True' : se === 'dk' ? `cov_type="kernel", kernel="bartlett", bandwidth=${p.lags}, debiased=True` : 'cov_type="robust", debiased=True';
    const lone = p.fe.length > 0 && lostYears(f, p) > 0;
    if (lone) need.add('np');
    const lines = [
      `s = d.dropna(subset=${pyList([p.y, ...X])}).set_index(["${unit(f)}", "year"])`,
      `X = s[${pyList(X)}].assign(const=1.0)`,
      ...(p.fe.length ? ['X = X.join(pd.get_dummies(s.index.get_level_values("year"), prefix="year", drop_first=True, dtype=float).set_axis(s.index))'] : []),
      ...(lone ? [
        '# Часть лет выражается через остальные переменные: лишние столбцы убираются с конца, как на сайте',
        'U = X / ((X ** 2).sum() ** 0.5)',
        'rank = [np.linalg.matrix_rank(U.iloc[:, : k + 1]) for k in range(U.shape[1])]',
        'X = X.loc[:, [r > q for r, q in zip(rank, [0] + rank)]]',
      ] : []),
      `m = RandomEffects(s["${p.y}"], X).fit(${se === 'cluster' || short ? 'cov_type="unadjusted"' : cov})`,
    ];
    if (se !== 'cluster' && !short) return [...lines, 'print(pd.DataFrame({"b": m.params, "se": m.std_errors, "p": m.pvalues}), int(m.nobs))'];
    // Ошибки по группам считаем на преобразованных данных: так поправка на число групп та же, что у остальных моделей
    need.add(short ? 'dk' : 'pf');
    return [
      ...lines,
      '# Из каждого числа вычитается доля theta среднего по единице, дальше обычный МНК с группировкой ошибок',
      `Z = X.assign(${p.y}=s["${p.y}"])`,
      `theta = m.theta.iloc[:, 0].reindex(s.index.get_level_values(0)).to_numpy()[:, None]`,
      `Z = (Z - theta * Z.groupby(level=0).transform("mean")).reset_index()`,
      ...p.by.filter((b) => b !== unit(f) && b !== 'year').map((b) => `Z["${b}"] = s["${b}"].to_numpy()`),
      'names = [c for c in X.columns]',
      ...(short ? [`dk_table(Z, "${p.y}", names, [], ${p.lags})`] : [
      `m = pf.feols("${p.y} ~ 0 + " + " + ".join(names), data=Z, vcov=${vcov})`,
      table]),
    ];
  }
  if (method === 'be') {
    need.add('sm');
    const cov = se === 'classic' ? '' : `cov_type="${se.toUpperCase()}", use_t=True`;
    return [`s = d.dropna(subset=${pyList([p.y, ...p.x])}).groupby("${unit(f)}")[${pyList([p.y, ...p.x])}].mean()`, `m = sm.OLS(s["${p.y}"], sm.add_constant(s[${pyList(p.x)}])).fit(${cov})`, 'print(pd.DataFrame({"b": m.params, "se": m.bse, "p": m.pvalues}), int(m.nobs))'];
  }
  const diff = method === 'fd'
    ? [
        `s = d.dropna(subset=${pyList([p.y, ...p.x])}).sort_values(["${unit(f)}", "year"])`,
        '# Изменение берётся только к соседнему году',
        `near = s["year"] - s.groupby("${unit(f)}")["year"].shift() == 1`,
        `v = ${pyList([p.y, ...p.x])}`,
        `s[v] = s[v] - s.groupby("${unit(f)}")[v].shift()`,
        's = s[near]',
      ]
    : [];
  const data = method === 'fd' ? 's' : 'd';
  const zero = method === 'fd' ? '0 + ' : '';
  // fepois на коротких месячных рядах с большими числами не сходится, поэтому PPML для них считает statsmodels
  if (se === 'hac' || se === 'hc3' || (method === 'ppml' && f.kind === 'series')) {
    const cov = se === 'hac' ? `cov_type="HAC", cov_kwds={"maxlags": ${p.lags}, "use_correction": True}, use_t=True` : 'cov_type="HC3", use_t=True';
    if (method === 'iv') {
      need.add('iv');
      const exog = p.x.filter((x) => !p.endog.includes(x));
      return [`s = d.dropna(subset=${pyList([p.y, ...p.x, ...p.z])}).assign(const=1.0)`, `m = IV2SLS(s["${p.y}"], s[${pyList(['const', ...exog])}], s[${pyList(p.endog)}], s[${pyList(p.z)}]).fit(cov_type="kernel", kernel="bartlett", bandwidth=${p.lags}, debiased=True)`, 'print(pd.DataFrame({"b": m.params, "se": m.std_errors, "p": m.pvalues}), int(m.nobs))'];
    }
    const solo = lonely(p);
    const take = [...diff, ...(solo && method !== 'fd' ? [`s = d.dropna(subset=${pyList([p.y, ...p.x])})`] : []), ...pySolo(p)];
    if (method === 'ppml') {
      need.add('sm');
      need.add('smf');
      const run = (how: string) => `m = smf.glm("${p.y} ~ ${plus([...p.x, ...p.fe.map((k) => `C(${k})`)])}", data=${solo ? 's' : 'd'}, family=sm.families.Poisson()).fit(${how}tol=1e-12, maxiter=200)`;
      const show = (b: string, s: string, pv: string) => `print(pd.DataFrame({"b": ${b}, "se": ${s}, "p": ${pv}}).filter(regex="^(?!C\\\\()", axis=0), int(m.nobs))`;
      if (se === 'hac') return [...take, run(`cov_type="HAC", cov_kwds={"maxlags": ${p.lags}, "use_correction": True}, `), show('m.params', 'm.bse', 'm.pvalues')];
      need.add('np');
      need.add('norm');
      if (se === 'classic') return [...take, run(''), '# Дисперсия по модели Пуассона с поправкой (n-1)/(n-k), как у fixest и на сайте', 'se = m.bse * np.sqrt((m.nobs - 1) / m.df_resid)', show('m.params', 'se', '2 * norm.sf((m.params / se).abs())')];
      if (se === 'hc1') return [
        ...take, run(''),
        '# HC1: вклады наблюдений с поправкой n/(n-k)',
        'X = m.model.exog; B = np.linalg.inv(X.T @ (X * m.mu[:, None]))',
        'S = X * (m.model.endog - m.mu)[:, None]',
        'se = pd.Series(np.sqrt(np.diag(B @ S.T @ S @ B) * m.nobs / m.df_resid), index=m.params.index)',
        show('m.params', 'se', '2 * norm.sf((m.params / se).abs())'),
      ];
      return [
        ...take, run(''),
        '# HC3: остаток делится на 1 - h, где h рычаг наблюдения во взвешенной регрессии',
        'X = m.model.exog; B = np.linalg.inv(X.T @ (X * m.mu[:, None]))',
        'h = m.mu * ((X @ B) * X).sum(axis=1)',
        'S = X * ((m.model.endog - m.mu) / (1 - h))[:, None]',
        'se = pd.Series(np.sqrt(np.diag(B @ S.T @ S @ B)), index=m.params.index)',
        show('m.params', 'se', '2 * norm.sf((m.params / se).abs())'),
      ];
    }
    need.add('smf');
    return [...take, `m = smf.ols("${p.y} ~ ${zero}${plus([...p.x, ...p.fe.map((k) => `C(${k})`)])}", data=${solo ? 's' : data}).fit(${cov})`, `print(pd.DataFrame({"b": m.params, "se": m.bse, "p": m.pvalues}).filter(regex="^(?!C\\\\()", axis=0), int(m.nobs))`];
  }
  if (method === 'iv' && (se === 'dk' || p.endog.length > 1)) return [...byHand(p, vcov, unit(f), need, short)];
  if (se === 'dk') {
    if (short) {
      need.add('dk');
      return [...diff, ...(method === 'fd' ? [] : [`s = d.dropna(subset=${pyList([p.y, ...p.x])})`]), ...pySolo(p), `dk_table(s, "${p.y}", ${pyList(p.x)}, ${pyList(p.fe)}, ${p.lags}${method === 'fd' ? ', const=False' : ''})`];
    }
    need.add('lm');
    const effects = p.fe.map((k) => (k === 'year' ? 'time_effects=True' : 'entity_effects=True'));
    const s = method === 'fd' ? 's' : `d.dropna(subset=${pyList([p.y, ...p.x])})`;
    return [...diff, ...(method === 'fd' ? [] : [`s = ${s}`]), ...pySolo(p), `s = s.set_index(["${unit(f)}", "year"])${method === 'fd' || p.fe.length ? '' : '.assign(const=1.0)'}`, `m = PanelOLS(s["${p.y}"], s[${pyList(method === 'fd' || p.fe.length ? p.x : ['const', ...p.x])}]${effects.length ? `, ${effects.join(', ')}` : ''}).fit(cov_type="kernel", kernel="bartlett", bandwidth=${p.lags}, debiased=True)`, 'print(pd.DataFrame({"b": m.params, "se": m.std_errors, "p": m.pvalues}), int(m.nobs))'];
  }
  need.add('pf');
  const fe = p.fe.length ? ` | ${p.fe.join(' + ')}` : '';
  if (method === 'iv') {
    const exog = p.x.filter((x) => !p.endog.includes(x));
    return [`m = pf.feols("${p.y} ~ ${plus(exog)}${fe} | ${p.endog.join(' + ')} ~ ${p.z.join(' + ')}", data=d, vcov=${vcov})`, table];
  }
  // С тремя наборами эффектов и с эффектом пары способ, который pyfixest берёт сам, не сходится. Обычные поочерёдные средние сходятся за секунды
  const tight = method === 'ppml' && p.fe.length < 3 && !p.fe.includes('pair') ? ', iwls_tol=1e-10, iwls_maxiter=200' : method === 'ppml' ? ', iwls_maxiter=200, demeaner=pf.MapDemeaner(fixef_maxiter=100_000)' : '';
  // Константу pyfixest теряет, когда переменные большие, поэтому она задана как эффект из одной группы: числа те же
  if (method === 'ppml' && !p.fe.length) {
    const at = p.m.out.names.indexOf('const');
    const own = at < 0 ? [] : [`# Константа спрятана в эффекте one, поэтому в таблице её нет. На сайте она ${p.m.out.beta[at]}, ошибка ${p.m.out.se[at]}`];
    return [...own, 'd["one"] = 1', `m = pf.fepois("${p.y} ~ ${plus(p.x)} | one", data=d, vcov=${vcov}${tight})`, table];
  }
  return [...diff, `m = pf.${method === 'ppml' ? 'fepois' : 'feols'}("${p.y} ~ ${zero}${plus(p.x)}${fe}", data=${data}, vcov=${vcov}${tight})`, table];
}

/**
 * 2МНК, которого нет в пакетах: у pyfixest заменить можно только одну переменную, а Дрисколла-Края с инструментами нет нигде.
 * Второй шаг на предсказаниях даёт верные коэффициенты, а чтобы и остатки были от настоящих переменных, y сдвигается на b·(x − x̂).
 */
function byHand(p: Plan, vcov: string, id: string, need: Set<string>, short: boolean): string[] {
  need.add('pf');
  const exog = p.x.filter((x) => !p.endog.includes(x));
  const fe = p.fe.length ? ` | ${p.fe.join(' + ')}` : '';
  const second = `pf.feols("${p.y} ~ ${plus(p.x)}${fe}"`;
  const lines = [
    `s = d.dropna(subset=${pyList([p.y, ...p.x, ...p.z])}).copy()`,
    ...pySolo(p),
    '# Первый шаг: предсказания по инструментам. Второй: обычный МНК на предсказаниях',
    `v = ${pyList(p.endog)}`,
    'real = s[v].copy()',
    `for x in v: s[x] = pf.feols(x + " ~ ${plus([...exog, ...p.z])}${fe}", data=d.loc[s.index]).predict()`,
    `b = ${second}, data=s).coef()`,
    '# Остатки должны быть от настоящих переменных, а не от предсказаний, поэтому y сдвигается. Коэффициенты от этого не меняются',
    `s["${p.y}"] -= ((real - s[v]) * b[v]).sum(axis=1)`,
  ];
  if (p.m.col.se !== 'dk') return [...lines, `m = ${second}, data=s, vcov=${vcov})`, 'print(m.tidy()[["Estimate", "Std. Error", "Pr(>|t|)"]], m._N)'];
  if (short) {
    need.add('dk');
    return [...lines, `dk_table(s, "${p.y}", ${pyList(p.x)}, ${pyList(p.fe)}, ${p.lags})`];
  }
  need.add('lm');
  const effects = p.fe.map((k) => (k === 'year' ? ', time_effects=True' : ', entity_effects=True')).join('');
  return [
    ...lines,
    `s = s.set_index(["${id}", "year"])${p.fe.length ? '' : '.assign(const=1.0)'}`,
    `m = PanelOLS(s["${p.y}"], s[${pyList(p.fe.length ? p.x : ['const', ...p.x])}]${effects}).fit(cov_type="kernel", kernel="bartlett", bandwidth=${p.lags}, debiased=True)`,
    'print(pd.DataFrame({"b": m.params, "se": m.std_errors, "p": m.pvalues}), int(m.nobs))',
  ];
}

// ---------- R ----------

function r(f: Frame, list: Plan[]): string {
  const need = new Set<string>();
  const body = list.map((p) => rModel(f, p, need));
  const packs = ['fixest', 'sandwich', 'AER', 'quantreg', 'plm'].filter((x) => need.has(x));
  return `${[
    '# Повторяет модель с сайта «Конструктор внешней торговли».',
    '# Скачайте на той же странице таблицу CSV, положите рядом и впишите имя файла.',
    ...(packs.length ? [`# Нужно: install.packages(c(${packs.map(q).join(', ')}))`, ...packs.map((x) => `library(${x})`)] : []),
    '',
    'file <- "data.csv"',
    // Код Намибии «NA» иначе прочитается как пропуск
    'd <- read.csv(file, fileEncoding = "UTF-8-BOM", na.strings = "")',
    ...(f.kind === 'pairs' && uses(list, 'pair') ? ['d$pair <- paste(d$exporter, d$importer)'] : []),
    ...(uses(list, 'exporter_year') ? ['d$exporter_year <- paste(d$exporter, d$year)'] : []),
    ...(uses(list, 'importer_year') ? ['d$importer_year <- paste(d$importer, d$year)'] : []),
    ...(list.some((p) => p.rows) ? ['# В таблице строки всех столбцов сразу, поэтому перед каждой моделью отбираются свои', 'whole <- d'] : []),
    ...(need.has('show') ? ['', 'show_model <- function(m, V, df = df.residual(m), none = NULL) {', '  b <- coef(m); keep <- !grepl("^factor", names(b)) & !is.na(b)', '  se <- sqrt(diag(V))[names(b)]', '  p <- 2 * pt(-abs(b / se), df)', '  se[names(b) %in% none] <- NA; p[names(b) %in% none] <- NA', '  print(data.frame(b, se, p)[keep, ], digits = 8)', '  cat("Наблюдений:", nobs(m), "\\n")', '}'] : []),
    ...(need.has('cl') ? [
      '# Ошибки по одной или двум группам: V1 + V2 - V12, поправка G/(G-1) * (n-1)/(n-k), G меньшее из числа групп',
      'cluster_vcov <- function(m, g, k = m$rank, own = !grepl("^factor", names(coef(m)))) {',
      '  if (any(!own)) own <- own & names(coef(m)) != "(Intercept)"',
      '  one <- function(x) vcovCL(m, cluster = x, type = "HC0", cadjust = FALSE)',
      '  V <- if (length(g) == 1) one(g[[1]]) else one(g[[1]]) + one(g[[2]]) - one(paste(g[[1]], g[[2]]))',
      '  # Отрицательные собственные числа матрицы заменяются нулём (Cameron, Gelbach, Miller, 2011)',
      '  dimnames(V) <- rep(list(names(coef(m))[!is.na(coef(m))]), 2)',
      '  own <- names(coef(m))[own & !is.na(coef(m))]; V <- V[own, own, drop = FALSE]',
      '  if (length(g) > 1) { e <- eigen(V, symmetric = TRUE); V[] <- e$vectors %*% (pmax(e$values, 0) * t(e$vectors)) }',
      '  G <- min(sapply(g, function(x) length(unique(x))))',
      '  list(V = V * G / (G - 1) * (nobs(m) - 1) / (nobs(m) - k), df = G - 1)',
      '}',
    ] : []),
    ...(need.has('dk') ? [
      '# Дрисколл-Край: суммы вкладов по годам, ядро Бартлетта, поправка n/(n-k)',
      'dk_vcov <- function(m, year, lags) {',
      '  S <- rowsum(estfun(m), year); n <- nrow(S); M <- crossprod(S)',
      '  for (l in seq_len(min(lags, n - 1))) {',
      '    A <- crossprod(S[(l + 1):n, , drop = FALSE], S[1:(n - l), , drop = FALSE])',
      '    M <- M + (1 - l / (lags + 1)) * (A + t(A))',
      '  }',
      '  B <- if (is.null(m$cov.unscaled)) summary(m)$cov.unscaled else m$cov.unscaled',
      '  B %*% M %*% B * nobs(m) / df.residual(m)',
      '}',
    ] : []),
    ...(need.has('quantreg') ? ['', ...R_QUANTILE] : []),
    '',
    ...body.flatMap((b) => [...b, '']),
  ].join('\n').trimEnd()}\n`;
}

const cx = (x: string[]) => `c(${x.map(q).join(', ')})`;

function rModel(f: Frame, p: Plan, need: Set<string>): string[] {
  const lines = rBody(f, p, need);
  if (!p.blank.length) return lines;
  const none = cx(p.blank.flatMap((x) => (x === 'const' ? ['const', '(Intercept)'] : [x])));
  return lines.flatMap((l) => (l.startsWith('show_model(') ? [`# ${NONE}`, `${l.replace('vcovHC(m, type = "HC3")', () => `vcovHC(m, omega = function(residuals, diaghat, df) ifelse(diaghat < 1 - 1e-9, (residuals / (1 - diaghat))^2, 0))`).slice(0, -1)}, none = ${none})`] : [l]));
}

function rBody(f: Frame, p: Plan, need: Set<string>): string[] {
  const { se, method } = p.m.col;
  const only = p.rows && [...(p.rows.full.length ? [`complete.cases(whole[, ${cx(p.rows.full)}])`] : []), ...(p.rows.from === undefined ? [] : [`whole$year >= ${p.rows.from}`])];
  const head = [
    `# ${heading(p)}`,
    ...(p.gone.length ? [`# Сайт убрал переменные, которые выражаются через остальные: ${p.gone.join(', ')}`] : []),
    ...(only ? [`d <- whole[${only.join(' & ')}, ]`] : []),
    ...rApart(f, p),
  ];
  const id = unit(f);
  const whole = `s <- d[complete.cases(d[, ${cx([p.y, ...p.x])}]), ]`;
  if (method === 'qr') {
    need.add('quantreg');
    return [
      ...head,
      ...(p.fe.length ? [LOOSE] : []),
      whole,
      ...rSolo(p),
      `quantile_model(s, "${p.y}", ${cx(p.x)}, ${tauOf(p.m.col)}, effects = ${p.fe.length ? cx(p.fe) : 'NULL'}, groups = ${p.by.length ? cx(p.by) : 'NULL'})`,
    ];
  }
  if (p.dyn) {
    const { past, deep, outer, last, years, system, wide } = p.dyn;
    if (system)
      return [
        ...head,
        '# Системный вариант в пакете plm берёт другие инструменты и не оценивает константу, поэтому его числа с сайтом не совпадают.',
        '# Повторить этот столбец можно кодом для Python или командой xtabond2 в Stata.',
      ];
    need.add('plm');
    const names = [...past.map((k) => k.name), ...deep.slice(1), ...outer];
    return [
      ...head,
      's <- pdata.frame(d, index = c("country", "year"))',
      `m <- pgmm(${p.y} ~ ${plus([...past.map((k) => `lag(${p.y}, ${k.lag})`), ...deep.slice(1), ...outer])}`,
      `  | ${deep.map((n) => `lag(${n}, 2:${last})`).join(' + ')}${outer.length ? ` | ${outer.join(' + ')}` : ''},`,
      `  data = s, effect = "${years ? 'twoways' : 'individual'}", model = "twosteps", collapse = ${wide ? 'FALSE' : 'TRUE'}, transformation = "d")`,
      'z <- summary(m, robust = TRUE) # ошибки с поправкой Виндмейера, тест Хансена, AR(1) и AR(2)',
      `t <- as.data.frame(z$coefficients)[seq_len(${names.length}), c(1, 2, 4)]`,
      `dimnames(t) <- list(${cx(names)}, c("b", "se", "p"))`,
      'print(t, digits = 8)',
      'cat("Хансен p =", z$sargan$p.value, " AR(1) p =", z$m1$p.value, " AR(2) p =", z$m2$p.value, "\\n")',
    ];
  }
  /** Ошибки для обычной модели lm */
  const errors = (data: string, k?: string): string[] => {
    need.add('show');
    const end = method === 'ppml' ? ', Inf)' : ')';
    if (se === 'classic') return method === 'ppml'
      ? ['# Дисперсия по модели Пуассона с поправкой (n-1)/(n-k), как у fixest и на сайте', 'show_model(m, summary(m)$cov.unscaled * (nobs(m) - 1) / df.residual(m), Inf)']
      : [`show_model(m, vcov(m)${end}`];
    need.add('sandwich');
    if (se === 'hc1' || se === 'hc3') return [`show_model(m, vcovHC(m, type = "${se.toUpperCase()}")${end}`];
    if (se === 'hac') return [`show_model(m, NeweyWest(m, lag = ${p.lags}, prewhite = FALSE, adjust = TRUE)${end}`];
    if (se === 'dk') return (need.add('dk'), [`show_model(m, dk_vcov(m, ${data}$year, ${p.lags}))`]);
    need.add('cl');
    return [`V <- cluster_vcov(m, ${data}[${cx(p.by)}]${k ? `, k = ${k}` : ''}${method === 're' && p.fe.length ? ', own = TRUE' : ''})`, `show_model(m, V$V, ${method === 'ppml' ? 'Inf' : 'V$df'})`];
  };
  if (method === 're') {
    const X = [...p.x, ...(p.fe.length ? ['factor(year)'] : [])];
    return [
      ...head,
      whole,
      `s <- s[order(s$${id}, s$year), ]`,
      `X <- model.matrix(~ ${plus(X)}, s)`,
      `y <- s$${p.y}; g <- s$${id}`,
      '# Свами и Арора: разброс случайной части из внутригрупповой регрессии, постоянной из регрессии средних',
      'T <- ave(y, g, FUN = length); avg <- function(v) ave(v, g)',
      'Xm <- apply(X, 2, avg)',
      'w <- lm.fit((X - Xm)[, -1, drop = FALSE], y - avg(y))',
      'n <- length(unique(g)); s2e <- sum(w$residuals^2) / (length(y) - n - w$rank)',
      'one <- !duplicated(g)',
      'b <- lm.fit(Xm[one, , drop = FALSE], avg(y)[one])',
      's2u <- max(0, sum(b$residuals^2) / (n - b$rank) - s2e * mean(1 / T[one]))',
      'theta <- 1 - sqrt(s2e / (T * s2u + s2e))',
      'ys <- y - theta * avg(y); Xs <- X - theta * Xm',
      'm <- lm(ys ~ 0 + Xs)',
      'names(m$coefficients) <- colnames(Xs) # имена без приставки Xs',
      ...errors('s'),
    ];
  }
  if (method === 'be') return [...head, whole, `s <- aggregate(s[, ${cx([p.y, ...p.x])}], s["${id}"], mean)`, `m <- lm(${p.y} ~ ${plus(p.x)}, s)`, ...errors('s')];
  const diff = method === 'fd'
    ? [
        whole,
        `s <- s[order(s$${id}, s$year), ]`,
        '# Изменение берётся только к соседнему году',
        'k <- nrow(s)',
        `near <- c(FALSE, s$${id}[-1] == s$${id}[-k] & s$year[-1] - s$year[-k] == 1)`,
        `v <- ${cx([p.y, ...p.x])}`,
        's[-1, v] <- s[-1, v] - s[-k, v]',
        's <- s[near, ]',
      ]
    : [];
  const zero = method === 'fd' ? '0 + ' : '';
  const dummies = p.fe.map((k) => `factor(${k})`);
  // Без тысяч эффектов хватает обычного lm: такой код проверен запуском
  if (f.kind !== 'pairs' || p.fe.every((k) => k === 'year') || se === 'hac' || se === 'hc3' || se === 'dk') {
    const right = `${zero}${plus([...p.x, ...dummies])}`;
    const take = [...(method === 'fd' ? diff : [`s <- d[complete.cases(d[, ${cx([p.y, ...p.x, ...p.z])}]), ]`]), ...rSolo(p)];
    // Эффекты, которые целиком лежат внутри групп ошибок, в поправке на число параметров не считаются, а ранг остальных
    // отдельный: если страны и годы распадаются на несвязанные части, из общего ранга его не получить
    const k = p.params === undefined ? undefined : String(p.params);
    if (method === 'ppml') return [...head, ...take, `m <- glm(${p.y} ~ ${right}, quasipoisson, s, epsilon = 1e-12, maxit = 100)`, ...errors('s', k)];
    if (method === 'iv') {
      need.add('AER');
      const exog = [...p.x.filter((x) => !p.endog.includes(x)), ...dummies];
      return [...head, ...take, `m <- ivreg(${p.y} ~ ${plus([...p.endog, ...exog])} | ${plus([...p.z, ...exog])}, data = s)`, ...errors('s', k)];
    }
    return [...head, ...take, `m <- lm(${p.y} ~ ${right}, s)`, ...errors('s', k)];
  }
  need.add('fixest');
  const vcov = se === 'cluster' ? `~ ${p.by.join(' + ')}` : se === 'classic' ? '"iid"' : '"hetero"';
  const fe = p.fe.length ? ` | ${p.fe.join(' + ')}` : '';
  const data = method === 'fd' ? 's' : 'd';
  const print = Math.abs(p.scale - 1) < 1e-9 ? ['print(summary(m))'] : [
    '# Пакет считает число независимых эффектов с запасом, сайт точно: поправка к ошибкам',
    `b <- coef(m); se <- se(m) * ${p.scale}`,
    `print(data.frame(b, se, p = 2 * pt(-abs(b / se), ${Number.isFinite(p.m.out.df) ? p.m.out.df : 'Inf'})), digits = 8)`,
    'cat("Наблюдений:", nobs(m), "\\n")',
  ];
  if (method === 'iv') {
    const exog = p.x.filter((x) => !p.endog.includes(x));
    return [...head, `m <- feols(${p.y} ~ ${plus(exog)}${fe} | ${p.endog.join(' + ')} ~ ${p.z.join(' + ')}, d, vcov = ${vcov})`, ...print];
  }
  return [...head, ...diff, `m <- ${method === 'ppml' ? 'fepois' : 'feols'}(${p.y} ~ ${zero}${plus(p.x)}${fe}, ${data}, vcov = ${vcov}${method === 'ppml' ? ', glm.tol = 1e-10' : ''})`, ...print];
}

// ---------- Stata ----------

function stata(f: Frame, list: Plan[]): string {
  const key = unit(f);
  const panel = f.kind !== 'series';
  const sets = list.some((p) => !!p.m.panel || !!p.dyn || p.m.col.se === 'dk');
  const text = (name: string) => `egen long ${name}_id = group(${name})`;
  const ids = panel ? (f.kind === 'pairs' ? ['exporter', 'importer'] : ['country']) : [];
  return `${[
    '* Повторяет модель с сайта «Конструктор внешней торговли».',
    '* Код для Stata не запускался: программы у автора проверки не было. Сверьте первые числа с сайтом.',
    '* Скачайте на той же странице таблицу CSV, положите рядом и впишите имя файла.',
    '* Для эффектов нужны пакеты: ssc install reghdfe, ssc install ftools, ssc install ppmlhdfe, ssc install ivreghdfe, ssc install ivreg2, ssc install ranktest, ssc install xtscc',
    'import delimited using "data.csv", clear case(preserve) encoding("utf-8")',
    ...ids.map(text),
    ...(f.kind === 'pairs' && (sets || uses(list, 'pair')) ? ['egen long pair_id = group(exporter importer)'] : []),
    ...(uses(list, 'exporter_year') ? ['egen long exporter_year_id = group(exporter year)'] : []),
    ...(uses(list, 'importer_year') ? ['egen long importer_year_id = group(importer year)'] : []),
    ...(sets ? [`xtset ${key}_id year`] : f.kind === 'series' ? ['gen long t = _n', 'tsset t'] : []),
    ...(list.some((p) => p.rows) ? ['* В таблице строки всех столбцов сразу, поэтому перед каждой моделью отбираются свои', 'snapshot erase _all', 'snapshot save'] : []),
    '',
    ...list.flatMap((p) => [...stataModel(f, p), '']),
  ].join('\n').trimEnd()}\n`;
}

const sid = (k: string) => (k === 'year' ? 'year' : `${k}_id`);

function stataModel(f: Frame, p: Plan): string[] {
  const { se, method } = p.m.col;
  const mine = p.rows
    ? ['snapshot restore 1', ...(p.rows.full.length ? p.rows.full.map((v) => `quietly drop if missing(${v})`) : []), ...(p.rows.from === undefined ? [] : [`quietly drop if year < ${p.rows.from}`])]
    : [];
  const head = [
    `* ${heading(p)}`,
    ...(p.gone.length ? [`* Сайт убрал переменные, которые выражаются через остальные: ${p.gone.join(', ')}`] : []),
    ...(Math.abs(p.scale - 1) < 1e-9 ? [] : ['* Число независимых эффектов программы считают по-разному: ошибки могут немного отличаться от сайта']),
    ...mine,
    ...stataApart(f, p),
  ];
  const x = p.x.join(' ');
  const vce = se === 'cluster' ? `vce(cluster ${p.by.map(sid).join(' ')})` : se === 'classic' ? '' : se === 'hc3' ? 'vce(hc3)' : 'vce(robust)';
  const opt = (...o: string[]) => ((s) => (s ? `, ${s}` : ''))(o.filter(Boolean).join(' '));
  /** Ошибки, которых у regress нет: Дрисколл-Край и сразу две группировки. Окно Бартлетта у ivreg2 на единицу больше числа лагов */
  const special = se === 'dk' ? `dkraay(${p.lags + 1}) small` : p.by.length > 1 ? `cluster(${p.by.map(sid).join(' ')}) small` : '';
  const dkNote = se === 'dk' ? ['* У ivreg2 другая поправка на малую выборку, ошибки могут немного отличаться'] : [];
  if (method === 'qr') {
    const right = `${x}${p.fe.map((k) => ` i.${sid(k)}`).join('')}`;
    if (se === 'cluster' && p.by.length === 1) return [...head, '* Нужен пакет: ssc install qreg2', `qreg2 ${p.y} ${right}, quantile(${tauOf(p.m.col)}) cluster(${sid(p.by[0])})`];
    return [...head, ...(se === 'cluster' ? ['* Группировать ошибки по двум признакам сразу qreg и qreg2 не умеют: здесь ошибки без групп, на сайте они другие'] : []), `qreg ${p.y} ${right}, quantile(${tauOf(p.m.col)}) vce(robust, kernel(gaussian))`];
  }
  if (p.dyn) {
    const { past, deep, outer, last, years, system, wide } = p.dyn;
    const how = `lag(2 ${last})${wide ? '' : ' collapse'}`;
    const own = [...outer, ...(years ? ['yr_*'] : [])].join(' ');
    return [
      ...head,
      '* Нужен пакет: ssc install xtabond2',
      ...(years ? ['capture drop yr_*', 'quietly tabulate year, generate(yr_)'] : []),
      `xtabond2 ${p.y} ${[...past.map((k) => `L${k.lag}.${p.y}`), ...deep.slice(1), ...outer].join(' ')}${years ? ' yr_*' : ''}, ${deep.map((n) => `gmm(${n}, ${how})`).join(' ')}${own ? ` iv(${own})` : ''}${system ? '' : ' nolevel'} twostep robust`,
    ];
  }
  if (method === 're') {
    // У xtreg, re vce(robust) это группировка по стране, а ошибок HC1 и Дрисколла-Края нет совсем, поэтому МНК на преобразованных данных
    const years = p.fe.length > 0;
    const right = `${x}${years ? ' year_d*' : ''} one_`;
    return [
      ...head,
      '* Из каждого числа вычитается доля theta среднего по единице, дальше обычный МНК: так считает сайт, и вид ошибок можно выбрать любой',
      ...dkNote,
      'preserve',
      `keep if !missing(${[p.y, ...p.x].join(', ')})`,
      ...(years ? ['quietly tabulate year, generate(year_d)', 'drop year_d1'] : []),
      `quietly xtreg ${p.y} ${x}${years ? ' year_d*' : ''}, re`,
      'scalar s2u = e(sigma_u)^2',
      'scalar s2e = e(sigma_e)^2',
      `bysort ${unit(f)}_id: gen double theta_ = 1 - sqrt(s2e / (_N * s2u + s2e))`,
      'gen double one_ = 1 - theta_',
      `foreach v of varlist ${p.y} ${x}${years ? ' year_d*' : ''} {`,
      `  bysort ${unit(f)}_id: egen double mean_ = mean(\`v')`,
      "  recast double \`v'",
      "  replace \`v' = \`v' - theta_ * mean_",
      '  drop mean_',
      '}',
      ...(se === 'dk' ? [`xtset ${unit(f)}_id year`] : []),
      special ? `ivreg2 ${p.y} ${right}, noconstant ${special}` : `regress ${p.y} ${right}${opt('noconstant', vce)}`,
      'restore',
    ];
  }
  if (method === 'be') {
    const v = [p.y, ...p.x].join(' ');
    return [...head, 'preserve', `keep if !missing(${[p.y, ...p.x].join(', ')})`, `collapse (mean) ${v}, by(${unit(f)}_id)`, `regress ${p.y} ${x}${opt(vce)}`, 'restore'];
  }
  if (method === 'fd') {
    const d = `D.${p.y} ${p.x.map((v) => `D.${v}`).join(' ')}`;
    const all = [p.y, ...p.x].join(', ');
    const own = p.fe.map((k) => ` i.${sid(k)}`).join('');
    const run = special && (se === 'dk' || !p.fe.length)
      ? `ivreg2 ${d}${own}${opt(p.fe.length ? '' : 'noconstant', special)}`
      : !p.fe.length ? `regress ${d}${opt('noconstant', vce)}` : se === 'hc3' ? `regress ${d}${own}, vce(hc3)` : `reghdfe ${d}${opt(`absorb(${p.fe.map(sid).join(' ')})`, vce)}`;
    return [...head, ...dkNote, 'preserve', `keep if !missing(${all})`, run, 'restore'];
  }
  if (method === 'iv' && se === 'dk') {
    const exog = p.x.filter((v) => !p.endog.includes(v)).join(' ');
    return [...head, ...dkNote, `ivreg2 ${p.y} ${exog}${p.fe.map((k) => ` i.${sid(k)}`).join('')} (${p.endog.join(' ')} = ${p.z.join(' ')}), ${special}`];
  }
  if (se === 'dk') return [...head, '* xtscc делает другую поправку на малую выборку, ошибки могут немного отличаться', `xtscc ${p.y} ${x}${p.fe.includes('year') ? ' i.year' : ''}${opt(p.fe.some((k) => k !== 'year') ? 'fe' : '', `lag(${p.lags})`)}`];
  if (method === 'iv') {
    const exog = p.x.filter((v) => !p.endog.includes(v)).join(' ');
    const eq = `${p.y} ${exog} (${p.endog.join(' ')} = ${p.z.join(' ')})`;
    if (p.fe.length) return [...head, `ivreghdfe ${eq}${opt(`absorb(${p.fe.map(sid).join(' ')})`, se === 'cluster' ? `cluster(${p.by.map(sid).join(' ')})` : se === 'classic' ? '' : 'robust', 'small')}`];
    if (special) return [...head, `ivreg2 ${eq}, ${special}`];
    return [...head, `ivregress 2sls ${eq}${opt(se === 'hac' ? `vce(hac bartlett ${p.lags})` : vce, 'small')}`];
  }
  if (se === 'hac' && method === 'ppml') return [...head, `glm ${p.y} ${x}, family(poisson) link(log) vce(hac nwest ${p.lags})`];
  if (se === 'hac') return [...head, `newey ${p.y} ${x}${opt(`lag(${p.lags})`)}`];
  if (method === 'ppml' && se === 'hc3') return [...head, '* Ошибок HC3 для PPML в Stata нет: здесь HC1, на сайте они другие', `ppmlhdfe ${p.y} ${x}${opt(p.fe.length ? `absorb(${p.fe.map(sid).join(' ')})` : '', 'vce(robust)')}`];
  if (method === 'ppml') return [...head, `ppmlhdfe ${p.y} ${x}${opt(p.fe.length ? `absorb(${p.fe.map(sid).join(' ')})` : '', vce)}`];
  if (!p.fe.length && p.by.length < 2) return [...head, `regress ${p.y} ${x}${opt(vce)}`];
  // У reghdfe ошибок HC3 нет
  if (se === 'hc3') return [...head, `regress ${p.y} ${x}${p.fe.map((k) => ` i.${sid(k)}`).join('')}, vce(hc3)`];
  return [...head, `reghdfe ${p.y} ${x}${opt(p.fe.length ? `absorb(${p.fe.map(sid).join(' ')})` : 'noabsorb', vce)}`];
}

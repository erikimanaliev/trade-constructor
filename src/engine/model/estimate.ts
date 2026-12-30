import { fmt } from '../format';
import type { Coef, FitColumn } from '../outcome';
import type { FeKey, Method, ModelColumn, SeKind, Term } from '../recipe';
import type { Cov, FitOut } from '../stats/api';
import { tTwoSided } from '../stats/dist';
import { fit } from '../stats/fit';
import { panel, vif, type PanelOut } from '../stats/panel';
import { quantile, type QuantileOut } from '../stats/quantile';
import { design, groupIds, named, type Design } from './design';
import { dynamic, gmmStats, sayPast, type Dynamic } from './dynamic';
import { sayQuantile } from './quantiles';
import { prev, values, type Frame } from './frame';
import { pText, sayCoef, shaped, sig, type SayContext } from './say';
import { low, sameTerm, termLabel } from './terms';
import type { DataKind } from './types';
import { variable } from './vars';

export interface Fitted {
  d: Design;
  out: FitOut;
  title: string;
  col: ModelColumn;
  fe: FeKey[];
  cluster: FeKey[];
  /** Точка поворота для переменных с квадратом: имя столбца квадрата -> значение переменной */
  turns: Map<string, Turn>;
  /** Случайные эффекты, «между» и первые разности: свои показатели этих методов */
  panel?: PanelOut;
  /** Динамическая панель: инструменты, проверки и границы */
  gmm?: Dynamic;
  /** Квантильная регрессия: то, что нужно для сравнения квантилей */
  quant?: QuantileOut;
}

/** Методы, которым нужна панель: одни и те же страны или пары в разные годы */
export type PanelMethod = 're' | 'be' | 'fd';
export const isPanel = (m: Method): m is PanelMethod => m === 're' || m === 'be' || m === 'fd';
/** Какие фиксированные эффекты можно добавить к этим методам. Постоянные отличия стран они учитывают сами */
export const PANEL_FE: Record<PanelMethod, FeKey[]> = { re: ['t'], be: [], fd: ['t', 'it', 'jt'] };

export interface Turn {
  linear: string;
  at: number;
  /** Границы 95 % по дельта-методу */
  lo: number;
  hi: number;
  /** Доля наблюдений ниже точки поворота */
  below: number;
  /** Тест Линда и Мелума: односторонние p-value наклона у нижнего и у верхнего края данных */
  ends: [number, number];
}

export const METHOD: Record<Method, string> = {
  ols: 'МНК',
  ppml: 'PPML',
  iv: '2МНК',
  re: 'Случайные эффекты',
  be: 'Между странами',
  fd: 'Первые разности',
  gmm: 'Динамическая панель (GMM)',
  qr: 'Квантильная регрессия',
};

/** Какие фиксированные эффекты есть у квантильной регрессии: эффекты стран в короткой панели смещают квантили */
export const QR_FE: Record<DataKind, FeKey[]> = { pairs: ['i', 'j', 't'], panel: ['t'], series: [] };
/** Середина, если квантиль не выбран */
export const tauOf = (c: ModelColumn) => c.tau ?? 0.5;
/** Как метод назван над столбцом таблицы */
export const columnMethod = (c: ModelColumn) => (c.method === 'qr' ? `Квантиль ${fmt(tauOf(c), 2)}` : c.method === 'gmm' ? (c.gmm?.system ? 'GMM системный' : 'GMM разностный') : METHOD[c.method]);

export const FE_NAME: Record<DataKind, Partial<Record<FeKey, string>>> = {
  pairs: { i: 'экспортёр', j: 'импортёр', t: 'год', it: 'экспортёр-год', jt: 'импортёр-год', ij: 'пара стран' },
  panel: { c: 'страна', t: 'год' },
  series: {},
};

/** По чему группируются ошибки, если человек не выбрал сам: в панели по объекту, на одном годе по обеим странам. */
export const usualCluster = (kind: DataKind, [from, to]: [number, number]): FeKey[] => (kind === 'panel' ? ['c'] : from === to ? ['i', 'j'] : ['ij']);

export function clusterOf(f: Frame, col: ModelColumn): FeKey[] {
  if (col.se !== 'cluster') return [];
  if (col.cluster?.length) return col.cluster;
  return usualCluster(f.kind, f.span);
}

export function covOf(f: Frame, d: Design, col: ModelColumn): Cov {
  if (col.se === 'cluster') return { kind: 'cluster', by: clusterOf(f, col).map((k) => groupIds(f, d, k)) };
  if (col.se === 'hac') return { kind: 'hac', lags: col.lags };
  if (col.se === 'dk') return { kind: 'dk', time: Int32Array.from(d.rows, (r) => f.time[r]), lags: col.lags };
  return { kind: col.se };
}

export const SE_NAME: Record<SeKind, string> = {
  classic: 'обычные',
  hc1: 'устойчивые к разному разбросу (HC1)',
  hc3: 'устойчивые к разному разбросу (HC3)',
  cluster: 'сгруппированы',
  hac: 'Ньюи-Вест',
  dk: 'Дрисколл-Край',
};

/** У квантильной регрессии нет обычного «сэндвича»: разброс берут по плотности ошибок около нуля */
export const QR_SE = 'ядерные (Пауэлл), устойчивые к разному разбросу';

export function estimate(f: Frame, col: ModelColumn, names: Record<string, string>, title: string): Fitted {
  const d = design(f, col, names);
  const fe = [...new Set(col.fe)];
  if (isPanel(col.method)) {
    const out = panel({
      y: d.y,
      x: d.x,
      unit: at(f.unit, d.rows),
      time: at(f.time, d.rows),
      method: col.method,
      years: fe.includes('t'),
      fe: fe.filter((k) => k !== 't').map((k) => ({ name: k, id: groupIds(f, d, k) })),
      cov: covOf(f, d, col),
    });
    return { d, out, title, col, fe, cluster: clusterOf(f, col), turns: turns(f, d, out, col), panel: out };
  }
  if (col.method === 'gmm') {
    const gmm = dynamic(f, d, col);
    return { d, out: gmm.out, title, col, fe, cluster: clusterOf(f, col), turns: turns(f, d, gmm.out, col), gmm };
  }
  if (col.method === 'qr') {
    const quant = quantile({ y: d.y, x: d.x, tau: tauOf(col), fe: fe.map((k) => ({ name: k, id: groupIds(f, d, k) })), cov: covOf(f, d, col) });
    return { d, out: quant, title, col, fe, cluster: clusterOf(f, col), turns: turns(f, d, quant, col), quant };
  }
  const out = fit({
    y: d.y,
    x: d.x,
    method: col.method === 'ppml' ? 'ppml' : col.method === 'iv' ? 'iv' : 'ols',
    fe: fe.map((k) => ({ name: k, id: groupIds(f, d, k) })),
    cov: covOf(f, d, col),
    ...(col.method === 'iv' ? { endog: named(d.x.map((x) => ({ name: x.name, t: d.terms.get(x.name)! })), col.endogenous, f.kind).map((x) => x.name), z: d.z } : {}),
  });
  return { d, out, title, col, fe, cluster: clusterOf(f, col), turns: turns(f, d, out, col) };
}

const at = (v: Int32Array, rows: Int32Array) => Int32Array.from(rows, (r) => v[r]);

/** VIF переменных столбца. Квадраты, произведения и их основы связаны по построению, поэтому о них не говорим. */
export function vifOf(f: Frame, m: Fitted): { label: string; v: number }[] {
  const built = new Set([...m.d.terms.values()].flatMap((t) => (t.sq || t.by ? [t.v, ...(t.by ? [t.by.v] : [])] : [])));
  const plain = (name: string) => {
    const t = m.d.terms.get(name);
    return !!t && !t.sq && !t.by && !built.has(t.v) && !t.v.startsWith('season.');
  };
  const X = (m.panel?.X ?? m.d.x.map((c) => ({ name: c.name, v: Float64Array.from(m.out.used, (r) => c.v[r]) }))).filter((c) => m.out.names.includes(c.name));
  if (X.filter((c) => plain(c.name)).length < 2) return [];
  const fe = m.panel ? (m.panel.fe ?? []) : m.fe.map((k) => ((id) => Int32Array.from(m.out.used, (r) => id[r]))(groupIds(f, m.d, k)));
  return vif(X, fe, m.panel?.level).filter((x) => plain(x.name)).map((x) => ({ label: m.d.labels.get(x.name)!, v: x.v }));
}

/** Стоит ли та же переменная ещё и в произведении с другой */
const mixed = (d: Design, t: Term) => [...d.terms.values()].some((u) => u.by && [u, u.by].some((w) => w.v === t.v && !!w.ln === !!t.ln && !!w.d === !!t.d && (w.lag ?? 0) === (t.lag ?? 0)));

/** Квадрат без первой степени не читается, а вместе они дают точку, где кривая поворачивает. */
function turns(f: Frame, d: Design, out: FitOut, col: ModelColumn): Map<string, Turn> {
  const res = new Map<string, Turn>();
  out.names.forEach((name, b) => {
    const t = d.terms.get(name);
    if (!t?.sq) return;
    const linear = [...d.terms].find(([, u]) => u.v === t.v && !!u.ln === !!t.ln && !u.sq && !!u.d === !!t.d && (u.lag ?? 0) === (t.lag ?? 0) && !u.by)?.[0];
    const a = linear ? out.names.indexOf(linear) : -1;
    // В произведении с другой переменной у каждого её значения свой поворот: одной точки на всех нет
    if (a < 0 || mixed(d, t)) return;
    const [b1, b2] = [out.beta[a], out.beta[b]];
    const x = -b1 / (2 * b2);
    // дельта-метод: производные точки поворота по двум коэффициентам
    const g1 = -1 / (2 * b2);
    const g2 = b1 / (2 * b2 * b2);
    const se = Math.sqrt(g1 * g1 * out.vcov[a][a] + 2 * g1 * g2 * out.vcov[a][b] + g2 * g2 * out.vcov[b][b]);
    const back = (v: number) => (t.ln ? Math.exp(v) : v);
    // Поворот измеряется в уровнях переменной, поэтому и край данных ищем среди уровней, даже если в модели стоят изменения,
    // а у метода «между» среди средних по стране
    const means = col.method === 'be' ? (out as PanelOut).X.find((c) => c.name === linear)?.v : undefined;
    let level: ArrayLike<number>;
    if (means) level = means;
    else {
      const v = values(f, { v: t.v, ...(t.ln ? { ln: true } : {}), ...(t.lag ? { lag: t.lag } : {}) });
      const back = t.d || col.method === 'fd' ? prev(f, 1) : undefined;
      level = [...new Set(Array.from(out.used, (q) => d.rows[q]).flatMap((r) => (back && back[r] >= 0 ? [r, back[r]] : [r])))].map((r) => v[r]).filter(Number.isFinite);
    }
    let below = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let r = 0; r < level.length; r++) {
      if (level[r] < x) below++;
      low = Math.min(low, level[r]);
      high = Math.max(high, level[r]);
    }
    // наклон у края данных; у U он должен быть ниже нуля слева и выше нуля справа, у перевёрнутой наоборот
    const end = (at: number, sign: number) => {
      const slope = b1 + 2 * b2 * at;
      const s = Math.sqrt(out.vcov[a][a] + 4 * at * out.vcov[a][b] + 4 * at * at * out.vcov[b][b]);
      const p = tTwoSided(slope / s, out.df) / 2;
      return slope * sign > 0 ? p : 1 - p;
    };
    res.set(name, { linear: linear!, at: back(x), lo: back(x - 1.959963984540054 * se), hi: back(x + 1.959963984540054 * se), below: below / level.length, ends: [end(low, -Math.sign(b2)), end(high, Math.sign(b2))] });
  });
  return res;
}

/** Более давние прошлые значения того же показателя в динамической панели */
const olderLags = (m: Fitted, out: FitOut) =>
  out.names.flatMap((name, k) => {
    const t = m.d.terms.get(name);
    return t && name !== m.gmm!.past && (t.lag ?? 0) > 1 && sameTerm({ ...t, lag: 0 }, { ...m.col.y, lag: 0 }) ? [{ lag: t.lag!, beta: out.beta[k], se: out.se[k] }] : [];
  });

export function toColumn(f: Frame, m: Fitted, names: Record<string, string>): FitColumn {
  const { d, out, col } = m;
  // Первые разности читаются как изменения, даже если переменные выбраны в уровнях
  // Произведение вычитается целиком, а его коэффициент тот же, что в уровнях: приписывать изменение одному множителю нельзя
  const step = (t: Term): Term => (col.method === 'fd' && !t.by ? { ...t, d: true } : t);
  const ctx: SayContext = { data: f.kind, method: col.method, y: step(col.y), names };
  const linear = new Map([...m.turns.values()].map((t) => [t.linear, t] as const));
  /** Та же переменная стоит и сама, и в логарифме: изменить одну при неизменной другой нельзя */
  const twin = (t: Term): Term | undefined => (t.by ? undefined : col.x.find((u) => !u.by && u.v === t.v && !!u.ln !== !!t.ln && !!u.d === !!t.d && (u.lag ?? 0) === (t.lag ?? 0)));
  /** Переменная стоит ещё и в произведении: её собственный коэффициент это влияние только при нуле у второй */
  const partner = (t: Term): Term | undefined => {
    const bare = (u: Term) => ({ ...u, by: undefined });
    for (const u of col.x) if (u.by && !t.by) {
      if (sameTerm(bare(u), t)) return u.by;
      if (sameTerm(u.by, t)) return bare(u);
    }
    return undefined;
  };
  const coefs: Coef[] = out.names.flatMap((name, k): Coef[] => {
    const t = d.terms.get(name);
    if (t?.v.startsWith('season.') || (!t && name !== 'const')) return [];
    const base = { name, beta: out.beta[k], se: out.se[k], stat: out.stat[k], p: out.p[k], ci: out.ci[k] };
    if (!t) return [{ ...base, label: 'Константа' }];
    const turn = m.turns.get(name);
    const squared = turn ? { linear: false, turn: turnText(turn, out.p[k], f, t.v), ends: turn.ends } : linear.has(name) ? { linear: true, ends: linear.get(name)!.ends } : undefined;
    const other = twin(t);
    const seen = out.p[k] < 0.1;
    const joint = !m.quant && m.gmm?.past !== name && ((seen && (!!partner(t) || !!other || (!!t.sq && !t.by && mixed(d, t)))) || (!!squared?.linear && (seen || shaped(squared.ends))));
    return [{ ...base, label: d.labels.get(name)!, ...(joint ? { joint } : {}), say: (m.gmm?.past === name ? sayPast({ ...base, label: '' }, olderLags(m, out)) : m.quant ? sayQuantile(ctx, t, { beta: out.beta[k], p: out.p[k] }, m.quant.tau, linear.has(name) || !!partner(t) || !!other) : t.sq && !t.by && mixed(d, t) && out.p[k] < 0.1 ? 'Читается вместе с самой переменной и её произведением: точка поворота зависит от второй переменной, поэтому одной на все наблюдения нет.' : partner(t) && out.p[k] < 0.1 ? `Читается вместе с произведением: это влияние только при «${low(termLabel(f.kind, partner(t)!, names))}» = 0, а при других значениях оно другое.` : other && seen ? `Читается вместе с «${low(termLabel(f.kind, other, names))}»: в модели одна и та же переменная стоит и сама, и в логарифме, поэтому изменить что-то одно «при прочих равных» нельзя.` : col.method === 'fd' && (t.d || col.y.d) ? `Коэффициент ${sig(out.beta[k])} (${pText(out.p[k])}) связывает изменения изменений: переменная уже взята как изменение, а метод вычитает прошлый год ещё раз.` : sayCoef(ctx, step(t), { beta: out.beta[k], p: out.p[k] }, squared)) || undefined }];
  });
  const stats: { label: string; value: string }[] = [{ label: 'Наблюдений', value: fmt(out.n, 0) }];
  const add = (label: string, value: string | undefined) => value !== undefined && stats.push({ label, value });
  if (f.kind === 'pairs' && f.span[0] < f.span[1]) add('Пар стран', fmt(new Set(pickUnits(f, m)).size, 0));
  if (f.kind === 'panel') add('Стран', fmt(new Set(pickUnits(f, m)).size, 0));
  if (col.method === 'gmm') for (const s of gmmStats(m.gmm!)) add(s.label, s.value);
  if (col.method === 'ppml' || col.method === 'qr') add('Псевдо-R²', r2(out.r2pseudo));
  else if (col.method === 'ols') {
    add('R²', r2(out.r2));
    if (!m.fe.length) add('Скорректированный R²', r2(out.r2adj));
  }
  if (m.panel?.r2s) {
    add('R² внутри, между, в целом', [m.panel.r2s.within, m.panel.r2s.between, m.panel.r2s.overall].map(r2).join('; '));
    const { rho, theta } = m.panel.re!;
    add('Доля эффектов в разбросе ошибки', fmt(rho, 2, true));
    add('θ', theta[1] - theta[0] < 5e-4 ? r2(theta[0]) : `от ${r2(theta[0])} до ${r2(theta[1])}`);
  }
  if (col.method === 'be' || col.method === 'fd') add(col.method === 'fd' ? 'R² для изменений' : 'R²', r2(out.r2));
  if (m.fe.length && col.method === 'ols') add('R² внутри эффектов', r2(out.r2within));
  if (f.kind !== 'series') add('Фиксированные эффекты', m.fe.length ? m.fe.map((k) => FE_NAME[f.kind][k] ?? k).join(', ') : 'нет');
  if (d.season) add('Сезонные переменные', 'да');
  add('Стандартные ошибки', seText(f, m));
  const F = (v: number) => (Number.isFinite(v) ? fmt(v, v < 0.05 ? 3 : 1) : 'не определена');
  if (out.first?.length)
    for (const x of out.first) {
      add(out.first.length > 1 ? `Условная F первого шага: ${low(d.labels.get(x.name) ?? x.name)}` : 'F первого шага', F(x.f));
      if (x.eff !== undefined) add('Эффективная F', F(x.eff));
    }
  if (col.method === 'iv') {
    add('Инструментов', fmt(out.tools ?? d.z.length, 0));
    if (out.overid) add(`Тест ${col.se === 'classic' ? 'Саргана' : 'Хансена'}`, pText(out.overid.p));
    if (out.endogeneity) add('Тест Дарбина-Ву-Хаусмана', pText(out.endogeneity.p));
  }
  return {
    title: m.title,
    method: columnMethod(col),
    y: d.yLabel,
    coefs,
    stats,
    n: out.n,
    dropped: out.dropped.map((x) => d.labels.get(x) ?? x.replace(/^year_(\d+)$/, 'год $1')),
    converged: out.converged,
  };
}

const r2 = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? undefined : fmt(v, 3, true));

export function* pickUnits(f: Frame, m: Fitted): Generator<number> {
  for (const r of m.out.used) yield f.unit[m.d.rows[r]];
}

export function seText(f: Frame, m: Fitted): string {
  if (m.gmm) return 'сгруппированы по странам, с поправкой Виндмейера';
  if (m.quant && m.col.se !== 'cluster') return QR_SE;
  if (m.col.se === 'cluster') {
    const by = m.cluster.map((k) => FE_NAME[f.kind][k] ?? k).join(' и ');
    return `группы: ${by} (${(m.out.clusters ?? []).map((g) => fmt(g, 0)).join(' и ')})`;
  }
  return SE_NAME[m.col.se];
}

function turnText(t: Turn, p: number, f: Frame, v: string): string {
  if (p >= 0.1 && !shaped(t.ends)) return '';
  const unit = variable(f.kind, v).unit;
  const show = (x: number) => `${sig(x, 2)}${unit === '$' ? ' $' : unit?.startsWith('%') ? ' %' : ''}`;
  const out = t.below < 0.02 || t.below > 0.98 ? ' Это за пределами данных, поэтому на деле видна только одна ветвь.' : ` Ниже этой точки ${fmt(t.below * 100, 0)} % наблюдений.`;
  return `Поворот примерно при ${show(t.at)} (95 %: от ${show(t.lo)} до ${show(t.hi)}).${out}`;
}


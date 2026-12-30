import { NotAvailable } from '../data/store';
import { and, count, fmt, monthGen, NBSP, period } from '../format';
import { eq, id, num, op, row, sub, sum, type F } from '../formula';
import type { Coef, FitColumn, ModelResult, Note, TestResult } from '../outcome';
import type { ModelSpec, Term } from '../recipe';
import { boundsTest, fitArdl, selectArdl } from '../stats/ardl';
import { baiPerron, breakDates, supF } from '../stats/breaks';
import { engleGranger, johansen } from '../stats/coint';
import { ones, ols, type SeriesCov } from '../stats/matrix';
import { solid } from '../stats/series';
import { adf, diff, kpss } from '../stats/unitroot';
import { fitVar, generalized, granger, largestRoot, selectVar, whiteness } from '../stats/var';
import { spread } from './design';
import { forecast } from './forecast';
import { values, type Frame } from './frame';
import { symbol } from './method';
import { pText, sayCoef, sig } from './say';
import { low, sameTerm, termCode, termLabel } from './terms';
import { oneMonth, variable } from './vars';

/**
 * Доли трёх групп валют дают вместе 100 %. После округления сумма отличается на сотые, матрица кажется обычной,
 * и модель выдаёт огромные коэффициенты, хотя отдельное влияние каждой доли определить нельзя.
 */
export function wholeShares(col: ModelSpec['cols'][number]): void {
  for (const list of [[col.y, ...col.x], col.instruments ?? []])
    for (const flow of ['x', 'm'])
      for (const t of list) {
        if (t.v !== `set.${flow}.rub` || t.ln || t.sq || t.by) continue;
        if (['unf', 'oth'].every((c) => list.some((u) => sameTerm(u, { ...t, v: `set.${flow}.${c}` }))))
          throw new NotAvailable('Доли рубля, валют недружественных стран и прочих валют вместе всегда дают 100 %, поэтому отдельное влияние каждой определить нельзя.', 'Уберите одну из трёх: остальные покажут сдвиг относительно неё.');
      }
}

/** Проверки месячных рядов: у них нет обычной таблицы регрессии, ответ это тесты, даты и отклики. */
export type Check = 'unitroot' | 'coint' | 'var' | 'break' | 'forecast';

/** Старые названия задач ведут к той же проверке */
export const checkOf = (t?: ModelSpec['task']): Check | null => (t === 'unitroot' || t === 'break' || t === 'forecast' ? t : t === 'coint' || t === 'ardl' ? 'coint' : t === 'var' || t === 'granger' ? 'var' : null);

interface Line {
  t: Term;
  label: string;
  /** Название для заголовков и вывода. Логарифм не меняет смысла вывода, а изменение, квадрат, лаг и произведение меняют: их называем */
  name: string;
  v: Float64Array;
}

/** Ряды на общем отрезке без пропусков и то, что вычитается из всех: сезонность, отдельные месяцы, тренд. */
export interface Lines {
  list: Line[];
  /** Сезонные столбцы в отклонениях от среднего и отдельные месяцы */
  fixed: Float64Array[];
  trend: boolean;
  season: boolean;
  /** Отдельные месяцы, влияние которых убрано */
  pulses: string[];
  rows: Int32Array;
  /** Сколько месяцев выборки не вошло */
  lost: number;
}

export function lines(f: Frame, spec: ModelSpec): Lines {
  const { y, x } = spec.cols[0];
  const terms = [y, ...x].filter((t, k, a) => a.findIndex((u) => sameTerm(u, t)) === k);
  if (terms.some((t) => t.v === 'event' || t.by?.v === 'event')) throw new Error('Событие в этой проверке не участвует: уберите его или выберите обычную регрессию');
  const odd = terms.find((t) => (t.v === 'season' || t.v === 'trend' || oneMonth(t.v)) && (t.ln || t.sq || t.d || t.lag || t.by));
  if (odd) throw new NotAvailable(`Переменную «${termLabel('series', odd)}» эта проверка не поддерживает.`, 'Время, сезонность и отдельные месяцы берутся здесь только без преобразований.');
  const main = terms.filter((t) => t.v !== 'season' && t.v !== 'trend' && !oneMonth(t.v));
  const inside = Int32Array.from([...f.inside.keys()].filter((r) => f.inside[r]));
  const take = (t: Term) => {
    const v = values(f, t);
    return Float64Array.from(inside, (r) => v[r]);
  };
  const all = main.map(take);
  const { from, to } = solid(all);
  if (to - from < 30) throw new Error(`Общих месяцев без пропусков ${to - from}, а нужно хотя бы 30`);
  const part = (v: Float64Array) => v.slice(from, to);
  const season = spread(terms.filter((t) => t.v === 'season')).map((t) => part(take(t)).map((v) => v - 1 / 12));
  const single = terms.filter((t) => oneMonth(t.v)).map((t) => ({ t, v: part(take(t)) })).filter(({ v }) => v.some((a) => a));
  const pulses = single.map(({ v }) => v);
  return {
    list: main.map((t, k) => ({ t, label: termLabel('series', t), name: t.d || t.sq || t.lag || t.by || main.filter((u) => u.v === t.v).length > 1 ? termLabel('series', t) : variable('series', t.v).label, v: part(all[k]) })),
    fixed: [...season, ...pulses],
    trend: terms.some((t) => t.v === 'trend'),
    season: season.length > 0,
    pulses: single.map(({ t }) => termLabel('series', t)),
    rows: inside.slice(from, to),
    lost: inside.length - (to - from),
  };
}

/** Ряд без сезонности и отдельных месяцев: средний уровень остаётся */
function clean(s: Lines, v: Float64Array): Float64Array {
  if (!s.fixed.length) return v;
  const { beta } = ols(v, [ones(v.length), ...s.fixed]);
  return v.map((a, r) => a - s.fixed.reduce((t, c, k) => t + beta[k + 1] * c[r], 0));
}

/** Что вычтено из рядов: без этого очищенное число приняли бы за настоящее */
const cleaned = (s: Lines): string => [s.season ? ', без сезонности' : '', s.pulses.length ? `, без влияния отдельных месяцев (${s.pulses.slice(0, 3).join('; ')}${s.pulses.length > 3 ? ` и ещё ${s.pulses.length - 3}` : ''})` : ''].join('');

export interface TaskOut {
  title: string;
  say: string[];
  tests: TestResult[];
  cols: FitColumn[];
  paths: NonNullable<ModelResult['paths']>;
  notes: Note[];
  formulas: { title?: string; f: F }[];
  where: [string, string][];
  text: string[];
  refs: string[];
  calc: string;
  tables?: ModelResult['tables'];
  code?: ModelResult['code'];
}

const pEdge = (edge: 'below' | 'above' | null, p: number) => (edge === 'below' ? `p${NBSP}<${NBSP}${fmt(0.01, 2)}` : edge === 'above' ? `p${NBSP}>${NBSP}${fmt(0.1, 1)}` : pText(p));
const q = (s: string) => `«${s}»`;
const t1 = row(id('t'), op('−'), num('1'));
const ti = row(id('t'), op('−'), id('i'));

/**
 * p-value МакКиннона верно для длинных рядов, а критические значения учитывают длину. На коротком ряду у границы 5 % они
 * могут разойтись, тогда блуждание не считается отвергнутым.
 */
const rejects = (r: { p: number; stat: number; crit: { level: number; value: number }[] }) => r.p < 0.05 && r.stat < (r.crit.find((c) => c.level === 0.05)?.value ?? Infinity);

/** Единичный корень: возвращается ли ряд к своему уровню или блуждает. */
export function rootOf(v: Float64Array) {
  const level = adf(v);
  const trend = adf(v, { trend: 'ct' });
  const steady = kpss(v);
  const change = adf(diff(v));
  const kind = rejects(level) ? (steady.p < 0.05 ? 'mixed' : 'steady') : rejects(trend) ? 'trend' : rejects(change) ? 'walk' : 'wild';
  return { level, trend, steady, change, kind } as const;
}

const KIND: Record<ReturnType<typeof rootOf>['kind'], (s: string) => string> = {
  steady: (s) => `${q(s)}: ряд возвращается к своему среднему (стационарен), его можно ставить в регрессию как есть.`,
  trend: (s) => `${q(s)}: ряд держится около линейного тренда. В регрессию добавьте переменную «Время» или берите изменения.`,
  walk: (s) => `${q(s)}: ряд блуждает и не возвращается к прежнему уровню, а его изменения стационарны. В регрессию ставьте изменения или проверьте долгосрочную связь.`,
  wild: (s) => `${q(s)}: блуждает и сам ряд, и его изменения. Так бывает при переломе или слишком коротком отрезке.`,
  mixed: (s) => `${q(s)}: тесты спорят. Дики-Фуллер видит возврат к среднему, а KPSS нет. Часто так выглядит ряд с переломом.`,
};

function unitroot(f: Frame, s: Lines): TaskOut {
  const data = s.list.map((l) => ({ ...l, v: clean(s, l.v) }));
  const roots = data.map((l) => rootOf(l.v));
  const tests = data.flatMap((l, k): TestResult[] => {
    const r = roots[k];
    const crit = (c: { level: number; value: number }[]) => c.map(({ level, value }) => ({ level, value }));
    const walk = `ряд ${q(l.label)} блуждает (единичный корень)`;
    const near = (r: Parameters<typeof rejects>[0]) => r.p < 0.05 && !rejects(r);
    const NEAR = ' Это у самой границы: p-value чуть ниже 5 %, но критическое значение для ряда такой длины не достигнуто.';
    const adfSay = (r: Parameters<typeof rejects>[0], about: string) => (rejects(r) ? `Блуждание отвергается${about}.` : `Блуждание отвергнуть нельзя${about}.${near(r) ? NEAR : ''}`);
    return [
      { id: `adf${k}`, name: `${l.label}: Дики-Фуллер с константой`, h0: walk, stat: r.level.stat, statName: `t (лагов ${r.level.lags})`, p: r.level.p, crit: crit(r.level.crit), say: adfSay(r.level, ''), ok: null },
      { id: `adft${k}`, name: `${l.label}: Дики-Фуллер с трендом`, h0: `${walk}, а не держится около тренда`, stat: r.trend.stat, statName: `t (лагов ${r.trend.lags})`, p: r.trend.p, crit: crit(r.trend.crit), say: adfSay(r.trend, ' и при учёте тренда'), ok: null },
      { id: `kpss${k}`, name: `${l.label}: KPSS`, h0: `ряд ${q(l.label)} возвращается к среднему`, stat: r.steady.stat, statName: `LM (лагов ${r.steady.lags})`, p: r.steady.edge ? null : r.steady.p, crit: crit(r.steady.crit), say: `${r.steady.p < 0.05 ? 'Возврат к среднему отвергается' : 'Возврат к среднему не отвергается'} (${pEdge(r.steady.edge, r.steady.p)}).`, ok: null },
      { id: `adfd${k}`, name: `${l.label}: Дики-Фуллер для изменений`, h0: `блуждают и месячные изменения ряда ${q(l.label)}`, stat: r.change.stat, statName: `t (лагов ${r.change.lags})`, p: r.change.p, crit: crit(r.change.crit), say: rejects(r.change) ? 'Изменения стационарны.' : `И изменения выглядят блуждающими.${near(r.change) ? NEAR : ''}`, ok: null },
    ];
  });
  const x = [...s.rows].map((r) => f.period(r));
  const y = (t: F) => sub(id('y'), t);
  return {
    title: data.length > 1 ? 'Блуждают ли ряды: тесты на единичный корень' : `${data[0].name}: блуждает ли ряд`,
    say: data.map((l, k) => `${KIND[roots[k].kind](l.name)}${roots[k].kind === 'walk' && roots[k].steady.p >= 0.05 ? ' Но и возврат к среднему KPSS не отвергает, поэтому вывод нестрогий.' : ''}`),
    tests,
    cols: [],
    paths: data.map((l) => ({ title: `${l.label}${cleaned(s)}`, x, y: [...l.v], lo: [...l.v], hi: [...l.v] })),
    notes: roots.some((r) => r.kind === 'mixed' || r.kind === 'wild') ? [{ level: 'info', title: 'Перелом похож на блуждание', text: 'Если в середине ряда резко сменился уровень, тест Дики и Фуллера часто принимает это за блуждание. Посмотрите на график и сравните с проверкой «Переломы».' }] : [],
    formulas: [{ title: 'Дики-Фуллер', f: eq(row(id('Δ'), y(id('t'))), row(id('α'), op('+'), id('β'), id('t'), op('+'), id('γ'), y(t1), op('+'), sum(id('i'), row(sub(id('δ'), id('i')), id('Δ'), y(ti))), op('+'), sub(id('ε'), id('t')))) }],
    where: [['y_t', 'проверяемый ряд'], ['γ', 'сила возврата: ноль означает блуждание'], ['Δ', 'изменение к прошлому месяцу'], ['t', 'месяц'], ['ε', 'случайная ошибка']],
    text: [
      ...(s.fixed.length ? [`Тесты и график относятся к очищенному ряду${cleaned(s)}: из него вычтена оценка этих влияний, средний уровень сохранён. Поэтому точки на графике не равны исходным числам.`] : []),
      'Расширенный тест Дики и Фуллера: число лагов выбрано по критерию Акаике из 12·(T/100)^(1/4), p-value по МакКиннону (1994). В варианте с константой слагаемого βt нет.',
      'KPSS проверяет обратную гипотезу, что ряд возвращается к среднему. Окно выбрано по данным (Хобийн, Франсес и Оомс), p-value взято из таблицы авторов и известно только в пределах от 0,01 до 0,1.',
    ],
    refs: ['dickey1979', 'mackinnon1994', 'kpss1992', 'hobijn2004'],
    calc: `${count(data.length, 'ряд', 'ряда', 'рядов')}, по четыре теста на каждый`,
  };
}

/** Сколько лагов позволяет длина ряда: на параметры уходит не больше трети наблюдений */
const room = (s: Lines, k: number) => Math.max(1, Math.min(12, Math.floor((s.rows.length / 3 - s.fixed.length - 2) / k)));

function need(s: Lines, most: number) {
  if (s.list.length < 2) throw new Error('Нужны хотя бы два ряда: добавьте переменную');
  if (s.list.length > most) throw new Error(`Для этой проверки берут не больше ${most} рядов, уберите часть переменных`);
}

function coint(f: Frame, s: Lines): TaskOut {
  need(s, 5);
  const [y, ...xs] = s.list;
  const tidy = s.list.map((l) => clean(s, l.v));
  const roots = tidy.map((v) => rootOf(v));
  const still = (k: number) => roots[k].kind === 'steady' || roots[k].kind === 'trend';
  const steady = s.list.filter((_, k) => still(k));
  const eg = engleGranger(tidy[0], tidy.slice(1), { trend: s.trend ? 'ct' : 'c' });
  const lag = selectVar(s.list.map((l) => l.v), room(s, s.list.length), { exog: s.fixed, trend: s.trend ? 'ct' : 'c' }).best.aic;
  const jo = johansen(s.list.map((l) => l.v), { det: s.trend ? 'rtrend' : 'const', lags: lag - 1, exog: s.fixed });
  const max = xs.length > 3 ? 2 : xs.length > 2 ? 4 : 6;
  const kase = s.trend ? 4 : 3;
  const pick = selectArdl(y.v, xs.map((x) => x.v), { maxP: max, maxQ: max, minQ: 1, ic: 'bic', kase, fixed: s.fixed });
  const m = fitArdl(y.v, xs.map((x) => x.v), { p: pick.p, q: pick.q, kase, fixed: s.fixed });
  const b = boundsTest(m);
  const rank = jo.rank.trace;
  // Одного F мало: нужны ещё отрицательная скорость возврата за границей для t и устойчивость всего уравнения
  const tEdge = b.tCrit.find((c) => c.level === 0.05)?.value;
  const pull = !tEdge || b.t < tEdge[1];
  const root = largestRoot(m.fit.beta.slice(m.det, m.det + m.p));
  const stable = root < 1 && m.speed.b < 0;
  const bound = b.verdict === 'yes' && pull && stable;
  const paired = rejects(eg);
  // Энгл-Грейнджер и Йохансен рассчитаны на блуждающие ряды. Если не блуждает сам y, долгосрочной связи уровней искать не с чем
  // Если блуждают и сами изменения ряда, все три теста рассчитаны не на такие ряды, и подтверждать связь по ним нельзя
  const wild = s.list.filter((_, k) => roots[k].kind === 'wild');
  const torn = s.list.filter((_, k) => roots[k].kind === 'mixed');
  const fits = still(0) ? 0 : steady.length ? 1 : 3;
  const found = fits === 3 ? [paired, rank > 0 && rank < s.list.length, bound] : fits ? [bound] : [];
  const yes = found.filter(Boolean).length;
  const skip = fits === 3 ? '' : ' Тест рассчитан на блуждающие ряды, поэтому здесь не учитывается.';
  const tests: TestResult[] = [
    { id: 'eg', name: 'Энгл-Грейнджер', h0: 'долгосрочной связи нет', stat: eg.stat, statName: `t (лагов ${eg.lags})`, p: eg.p, say: `${paired ? 'Блуждание отклонений отвергается: они со временем исчезают.' : 'Связь не доказана: блуждание отклонений от неё не отвергается.'}${skip}`, ok: (paired && fits === 3 && !wild.length) || null },
    ...jo.trace.slice(0, Math.min(rank + 1, s.list.length)).map(
      (t): TestResult => ({ id: `jo${t.r}`, name: `Йохансен, связей не больше ${t.r}`, h0: `независимых долгосрочных связей не больше ${t.r}`, stat: t.stat, statName: `след (лагов ${jo.lags})`, p: t.p, crit: t.crit.map(({ level, value }) => ({ level, value })), say: `${t.stat > t.crit[1].value ? `Отвергается: связей больше ${t.r}.` : t.r ? `Не отвергается: ${count(t.r, 'связь', 'связи', 'связей')}.` : 'Не отвергается: связи не видно.'}${skip}`, ok: (fits === 3 && !wild.length && !t.r && t.stat > t.crit[1].value) || null }),
    ),
    {
      id: 'bounds',
      name: 'Тест границ (ARDL)',
      h0: 'связи уровней нет',
      stat: b.f,
      statName: `F(${b.df1}, ${m.fit.df})`,
      p: null,
      crit: b.crit.flatMap((c) => [{ level: c.level, value: c.value[0] }, { level: c.level, value: c.value[1] }]),
      say: `Границы на уровне 5 %: ${fmt(b.crit[1].value[0], 2)} и ${fmt(b.crit[1].value[1], 2)}. ${b.verdict === 'yes' ? (still(0) ? 'F выше верхней, но сам ряд не блуждает, поэтому связью уровней это не считается.' : bound ? 'F выше верхней: связь есть.' : !stable ? 'F выше верхней, но уравнение неустойчиво: отклонения не исчезают, поэтому связь не подтверждена.' : `F выше верхней, но вторая проверка не пройдена: t при скорости возврата ${fmt(b.t, 2)}, а нужно меньше ${fmt(tEdge![1], 2)}. Связь не подтверждена.`) : b.verdict === 'no' ? `F ниже нижней: связь не доказана.${b.f > b.crit[2].value[0] ? ` На уровне 10${NBSP}% границы ${fmt(b.crit[2].value[0], 2)} и ${fmt(b.crit[2].value[1], 2)}, F ${b.f > b.crit[2].value[1] ? 'выше верхней: слабый признак связи' : 'между ними: ответа нет'}.` : ''}` : 'F между ними: вывод зависит от того, блуждают ли ряды.'}`,
      ok: (bound && fits > 0 && !wild.length) || null,
    },
  ];
  const ctx = { data: 'series' as const, method: 'ols' as const, y: y.t };
  /** Квадрат и произведение меняют смысл коэффициента при самой переменной: порознь такие коэффициенты эффектом не называют */
  const together = (x: Line): string | undefined => {
    const bare = (t: Term): Term => ({ ...t, sq: undefined, by: undefined });
    const kin = xs.filter((u) => u !== x && (sameTerm(bare(u.t), bare(x.t)) || (u.t.by && sameTerm(u.t.by, x.t)) || (x.t.by && sameTerm(x.t.by, u.t))));
    if (!kin.length) return undefined;
    const [line, square] = [xs.findIndex((u) => sameTerm(u.t, bare(x.t))), xs.findIndex((u) => sameTerm(u.t, { ...bare(x.t), sq: true }))];
    // Изменение квадрата это не квадрат изменения: для таких рядов формула наклона β1 + 2·β2·x неверна
    const pair = [x, ...kin].every((u) => !u.t.by && !u.t.d) && line >= 0 && square >= 0;
    if (!pair) return `«${x.label}» читается вместе с ${and(kin.map((u) => q(u.label)))}: порознь эти коэффициенты эффектом не являются.`;
    const v = [...xs[line].v].sort((a, b) => a - b);
    const back = (a: number) => (x.t.ln ? Math.exp(a) : a);
    const slope = (a: number) => m.longRun[line].b + 2 * m.longRun[square].b * a;
    const at = [v[0], v[Math.floor(v.length / 2)], v[v.length - 1]];
    const both = !!x.t.ln && !!y.t.ln;
    return `«${xs[line].label}» и квадрат читаются вместе, потому что наклон зависит от уровня: ${at.map((a) => `при ${sig(back(a), 1)} он ${sig(slope(a))}`).join(', ')}.${both ? ` Это процент изменения на 1${NBSP}%.` : ''}`;
  };
  const coefs = xs.map((x, k): Coef => {
    const e = m.longRun[k];
    return { name: termCode('series', x.t), label: x.label, beta: e.b, se: e.se, stat: e.t, p: e.p, ci: [e.b - 1.959963984540054 * e.se, e.b + 1.959963984540054 * e.se], say: together(x) ?? (sayCoef(ctx, x.t, { beta: e.b, p: e.p }) || undefined) };
  });
  const back = -m.speed.b;
  const names = and(s.list.map((l) => q(l.name)));
  const say = [
    !fits
      ? `Искать долгосрочную связь здесь не с чем: ${q(y.name)} сам возвращается к своему ${roots[0].kind === 'trend' ? 'тренду' : 'среднему'}. Такой ряд ставьте в обычную регрессию.`
      : wild.length && yes
        ? `Долгосрочная связь не подтверждена: ${yes === 1 ? 'её видит 1 тест' : `её видят ${count(yes, 'тест', 'теста', 'тестов')}`}, но ${and(wild.map((l) => q(l.name)))} ${wild.length > 1 ? 'блуждают' : 'блуждает'} даже в изменениях, а тесты рассчитаны на ряды, у которых изменения стационарны.`
      : fits === 1
        ? yes
          ? `Долгосрочная связь есть по тесту границ: ${names} не расходятся надолго. Два других теста здесь не подходят, потому что блуждают не все ряды.`
          : `Долгосрочная связь не доказана: тест границ, единственный подходящий для таких рядов, её между ${names} не подтвердил. Это не значит, что связи точно нет.`
        : yes === 3
      ? `Долгосрочная связь есть: ${and(s.list.map((l) => q(l.name)))} не расходятся надолго, это видят все три теста.`
      : yes
        ? `Долгосрочная связь под вопросом: её ${yes === 1 ? 'видит 1' : `видят ${yes}`} из трёх тестов.`
        : `Долгосрочная связь не доказана: ни один из трёх тестов не нашёл её между рядами ${and(s.list.map((l) => q(l.name)))}. Это не значит, что связи точно нет.`,
    ...(yes && stable && !wild.length ? [...new Set(coefs.flatMap((c) => (c.p < 0.1 && c.say ? [c.say] : [])))].slice(0, 2) : []),
    ...(yes && stable && !wild.length && back > 0 && back < 1 ? [`За месяц исчезает примерно ${fmt(back * 100, 0)}${NBSP}% отклонения от этой связи.`] : []),
  ];
  const notes: Note[] = [];
  if (steady.length) notes.push({ level: 'warn', title: 'Не все ряды блуждают', text: `${and(steady.map((l) => q(l.name)))}: ряд сам возвращается к среднему. Тесты Энгла-Грейнджера и Йохансена рассчитаны на блуждающие ряды, поэтому здесь не учитываются.${fits ? ' Тест границ подходит и для смеси.' : ''}` });
  if (wild.length) notes.push({ level: 'warn', title: 'Тесты могут здесь не подходить', text: `${and(wild.map((l) => q(l.name)))}: блуждание не отвергается и у самого ряда, и у его изменений (${and(wild.map((l) => pText(roots[s.list.indexOf(l)].change.p)))}). Так бывает при переломе, коротком отрезке или ряде, который надо вычитать дважды. Границы и p-value всех трёх тестов тогда неверны. Возьмите отрезок длиннее, проверьте «Переломы» или вторые разности.` });
  if (torn.length) notes.push({ level: 'warn', title: 'Неясно, блуждает ли ряд', text: `${and(torn.map((l) => q(l.name)))}: Дики-Фуллер видит возврат к среднему, а KPSS нет. Тесты Энгла-Грейнджера и Йохансена верны, только если ряд блуждает, поэтому опирайтесь на тест границ: он подходит в обоих случаях.` });
  if (!stable) notes.push({ level: 'warn', title: 'Уравнение неустойчиво', text: `Наибольший корень модели ARDL ${fmt(root, 3)}, скорость возврата ${sig(m.speed.b)}. Чтобы отклонения исчезали, корень должен быть меньше единицы, а скорость меньше нуля. О возврате к долгосрочной связи по такой модели говорить нельзя.` });
  if (!yes && fits && !y.t.d) notes.push({ level: 'warn', title: 'Регрессия уровней может быть ложной', text: 'Долгосрочная связь не доказана. Если её нет, а ряды блуждают, обычная регрессия уровней всё равно покажет высокую значимость. Берите изменения рядов.' });
  const Y = symbol('series', y.t, false);
  const X = xs.map((x) => symbol('series', x.t, false));
  const term = (g: string, k: number, body: F) => row(op('+'), sub(id(g), num(String(k + 1))), body);
  return {
    title: `${y.name}: есть ли долгосрочная связь`,
    say,
    tests,
    // Без долгосрочной связи её коэффициенты ничего не значат, даже если выглядят значимыми. У неустойчивого уравнения
    // долгого срока нет совсем, пусть связь и нашёл другой тест
    cols: !yes || !stable ? [] : [
      {
        title: 'В долгом сроке',
        method: `ARDL(${[m.p, ...m.q].join(', ')})`,
        y: y.label,
        coefs,
        stats: [
          { label: 'Наблюдений', value: fmt(m.n, 0) },
          { label: 'Скорость возврата за месяц', value: `${sig(m.speed.b)} (${sig(m.speed.se)})` },
          ...(s.season ? [{ label: 'Сезонные переменные', value: 'да' }] : []),
          { label: 'Стандартные ошибки', value: 'дельта-метод' },
        ],
        n: m.n,
        dropped: [],
        converged: true,
        speed: m.speed.b,
      },
    ],
    paths: [{ title: `Отклонение ряда ${q(y.name)} от долгосрочного уровня`, x: [...s.rows].map((r) => f.period(r)), y: [...eg.resid], lo: [...eg.resid], hi: [...eg.resid] }],
    notes,
    formulas: [
      { title: 'Долгосрочная связь', f: eq(Y, row(sub(id('β'), num('0')), ...(s.trend ? [op('+'), id('δ'), id('t')] : []), ...X.map((x, k) => term('β', k, x)), op('+'), sub(id('e'), id('t')))) },
      { title: 'Возврат к ней', f: eq(row(id('Δ'), Y), row(id('c'), op('+'), id('φ'), sub(id('e'), t1), op('+'), id('краткосрочные изменения'), op('+'), sub(id('ε'), id('t')))) },
    ],
    where: [...s.list.map((l, k): [string, string] => [plain(k ? X[k - 1] : Y), low(l.label)]), ...(s.trend ? [['δ', 'линейный тренд внутри связи: сдвиг уровня за месяц'] as [string, string]] : []), ['e', 'отклонение от долгосрочной связи'], ['φ', 'скорость возврата: какая доля отклонения исчезает за месяц, со знаком минус'], ['t', 'месяц'], ['ε', 'случайная ошибка']],
    text: [
      `Энгл и Грейнджер: регрессия уровней обычным МНК, затем тест Дики-Фуллера для её остатков, p-value по МакКиннону с учётом числа рядов (${s.list.length}).`,
      `Йохансен: система с ${count(jo.lags, 'лагом', 'лагами', 'лагами')} изменений (выбрано по критерию Акаике), ${s.trend ? 'тренд внутри связи' : 'константа в изменениях'}, статистика следа, критические значения МакКиннона, Хауга и Мишелиса.`,
      `Тест границ Песарана, Шина и Смита: модель ARDL(${[m.p, ...m.q].join(', ')}) выбрана по критерию Шварца из ${fmt(pick.tried, 0)} вариантов, где у каждого ряда справа есть хотя бы один лаг, случай ${kase}${s.trend ? ' (константа без ограничений, тренд внутри связи)' : ' (константа без ограничений)'}.`,
      ...seasonText(s),
      'Тест границ засчитан, если F выше верхней границы, t при скорости возврата за своей границей (когда она есть в таблицах) и уравнение устойчиво.',
      'График показывает остатки регрессии уровней: если связь есть, линия всё время возвращается к нулю.',
    ],
    refs: ['engle1987', 'mackinnon1994', 'johansen1991', 'mackinnon1999', 'pesaran2001'],
    calc: `${count(s.list.length, 'ряд', 'ряда', 'рядов')}, три теста на долгосрочную связь${fits < 3 ? `, подходит ${fits ? 'один' : 'ни один не'}` : ''}`,
  };
}

const plain = (f: F): string => (f.t === 'sub' ? `${plain(f.a)}_${plain(f.b)}` : f.t === 'row' ? f.c.map(plain).join(' ') : 'v' in f ? f.v : '');

const seasonText = (s: Lines) => (s.season ? ['Сезонность учтена одиннадцатью переменными по месяцам в отклонениях от среднего: так критические значения тестов не меняются.'] : []);

const STEPS = 12;

/**
 * Держится ли вывод о причинности на одном или двух месяцах. Каждому месяцу по очереди даём свою переменную
 * и оставляем тот, без которого p-value больше всего, потом так же ищем второй.
 */
function lean(s: Lines, from: number, p0: number, test: (pulses: Float64Array[]) => number): { months: number[]; p: number } | null {
  const n = s.rows.length;
  const pulse = (at: number) => Float64Array.from({ length: n }, (_, r) => (r === at ? 1 : 0));
  const months: number[] = [];
  let p = p0; // первые from месяцев уходят на лаги
  while (p < 0.1 && months.length < 2) {
    const held = months.map(pulse);
    let best = -1;
    p = -1;
    for (let r = from; r < n; r++) {
      if (months.includes(r) || s.fixed.some((c) => c[r] === 1 && c.every((v, i) => i === r || !v))) continue;
      const now = test([...held, pulse(r)]);
      if (now > p) [p, best] = [now, r];
    }
    if (best < 0) return null;
    months.push(best);
  }
  return p < 0.1 ? null : { months: months.sort((a, b) => a - b), p };
}

/** «марта и апреля 2022 года» */
function monthsGen(f: Frame, s: Lines, months: number[]): string {
  const [a, b] = months.map((r) => monthGen(f.period(s.rows[r])));
  if (!b) return a;
  const year = a.slice(a.indexOf(NBSP));
  return b.endsWith(year) ? `${a.slice(0, a.indexOf(NBSP))} и ${b}` : `${a} и ${b}`;
}

function system(f: Frame, s: Lines): TaskOut {
  need(s, 6);
  const [y, ...xs] = s.list;
  const series = s.list.map((l) => l.v);
  const trend = s.trend ? ('ct' as const) : ('c' as const);
  const choice = selectVar(series, room(s, series.length), { exog: s.fixed, trend });
  const p = choice.best.aic;
  // Причинность проверяют по лагам, поэтому модель без лагов в отбор не входит, даже если по критерию она лучше
  const none = choice.table.aic[0] < choice.table.aic[p];
  const roots = s.list.map((l) => rootOf(clean(s, l.v)));
  const walks = roots.some((r) => r.kind === 'walk' || r.kind === 'wild');
  const v = fitVar(series, { p, trend, exog: s.fixed });
  // Приём Тода и Ямамото: для блуждающих рядов добавляем лишний лаг и не проверяем его
  const wide = walks ? fitVar(series, { p: p + 1, trend, exog: s.fixed }) : v;
  const weak = new Map<string, string>();
  const ask = (to: number, from: number): TestResult => {
    const g = granger(wide, to, [from], p);
    const pv = walks ? g.pChi2 : g.p;
    const h = lean(s, wide.p, pv < 0.05 ? pv : 1, (pulses) => {
      const c = granger(fitVar(series, { p: walks ? p + 1 : p, trend, exog: [...s.fixed, ...pulses] }), to, [from], p);
      return walks ? c.pChi2 : c.p;
    });
    const shaky = h && h.months.length ? `с отдельной переменной для ${monthsGen(f, s, h.months)} ${pText(h.p)}` : '';
    if (shaky) weak.set(`${from}_${to}`, shaky);
    const [a, b] = [s.list[from].label, s.list[to].label];
    return {
      id: `gr${from}_${to}`,
      name: `${a} → ${low(b)}`,
      h0: `прошлые значения ряда ${q(a)} не помогают предсказать ${q(b)}`,
      stat: walks ? g.chi2 : g.f,
      statName: walks ? `χ²(${g.df1})` : `F(${g.df1}, ${fmt(g.df2, 0)})`,
      p: walks ? g.pChi2 : g.p,
      say: shaky ? `Вывод ненадёжен: ${shaky}, связь не видна.` : pv < 0.05 ? 'Помогают: этот ряд меняется раньше.' : 'Не доказано, что помогают.',
      ok: null,
    };
  };
  const there = xs.map((_, k) => ask(0, k + 1));
  const backs = xs.map((_, k) => ask(k + 1, 0));
  const lags = Math.max(p + 1, Math.min(24, Math.floor(v.n / 5)));
  const white = whiteness(v, lags);
  // Квадрат и произведение логарифмов обратно в проценты самой переменной не переводятся
  const inPercent = (t: Term) => !!t.ln && !t.sq && !t.by;
  const relative = inPercent(y.t);
  // У произведения изменён только первый множитель, и сумма таких откликов уровнем ничего не будет
  const cumulative = !!y.t.d && !y.t.by;
  const g = generalized(v, STEPS, cumulative);
  const k0 = v.k;
  const up = (b: number, t: Term) => (inPercent(t) ? (Math.exp(b) - 1) * 100 : b);
  const unit = (t: Term) => {
    const own = variable('series', t.v).unit;
    return inPercent(t) ? `${NBSP}%` : t.sq || t.by || t.ln ? '' : own === '%' ? `${NBSP}п.${NBSP}п.` : own ? `${NBSP}${own}` : '';
  };
  /** Отклик накоплен, поэтому это уже сам ряд, а не его изменение */
  const level = cumulative ? termLabel('series', { ...y.t, d: undefined, ln: relative ? undefined : y.t.ln }) : y.name;
  const paths = xs.map((x, k) => {
    const at = (m: typeof g.y) => m.map((a) => a.d[k + 1]);
    const [b, e] = [at(g.y), at(g.se)];
    const shock = Math.sqrt(v.sigma.d[(k + 1) * k0 + k + 1]);
    return {
      title: `${level}${cumulative ? ' с накоплением' : ''}: отклик на скачок ряда ${q(x.name)} на +${sig(up(shock, x.t), 1)}${unit(x.t)}${relative ? ', %' : unit(y.t) ? `, ${unit(y.t).trim()}` : ''}`,
      x: b.map((_, h) => String(h)),
      y: b.map((a) => (relative ? up(a, y.t) : a)),
      lo: b.map((a, h) => (relative ? up(a - 1.959963984540054 * e[h], y.t) : a - 1.959963984540054 * e[h])),
      hi: b.map((a, h) => (relative ? up(a + 1.959963984540054 * e[h], y.t) : a + 1.959963984540054 * e[h])),
    };
  });
  const help = xs.filter((_, k) => there[k].p! < 0.05 && !weak.has(`${k + 1}_0`));
  const reverse = xs.filter((_, k) => backs[k].p! < 0.05 && !weak.has(`0_${k + 1}`));
  const shaken = [...weak].map(([key, why]) => {
    const [from, to] = key.split('_').map((k) => q(s.list[Number(k)].name));
    return { from, to, why };
  });
  const say = [
    help.length ? `Прошлые значения ${and(help.map((l) => q(l.name)))} помогают предсказать ${q(y.name)}.` : `Не доказано, что прошлые значения других рядов помогают предсказать ${q(y.name)}.`,
    ...(reverse.length ? [`${help.length ? 'Есть и обратная связь: прошлые' : 'Видна только обратная связь: прошлые'} значения ${q(y.name)} помогают предсказать ${and(reverse.map((l) => q(l.name)))}.`] : []),
    ...shaken.map((w) => `Связь «прошлые значения ${w.from.slice(1, -1)} → ${w.to.slice(1, -1)}» не подтверждается: ${w.why}.`),
  ];
  const notes: Note[] = [];
  if (shaken.length) notes.push({ level: 'warn', title: 'Часть выводов держится на одном или двух месяцах', text: `Посчитали проверку причинности ещё раз, дав самым влиятельным месяцам отдельные переменные, и связь пропала. ${shaken.map((w) => `${w.from} → ${w.to}: ${w.why}`).join('; ')}. В работе такую связь установленной называть нельзя.` });
  if (v.roots[0] >= 1) notes.push({ level: 'warn', title: 'Система не возвращается к равновесию', text: `Наибольший корень ${fmt(v.roots[0], 3)}, а должен быть меньше единицы. Отклики нарастают без предела, верить им нельзя. Возьмите изменения рядов.` });
  if (none) notes.push({ level: 'info', title: 'По критерию Акаике лаги не нужны', text: `Модель без лагов по нему лучше (${fmt(choice.table.aic[0], 2)} против ${fmt(choice.table.aic[p], 2)}, меньше значит лучше). Но без лагов проверять, что меняется раньше, не на чем, поэтому взято лучшее число от 1 до ${choice.max}. Это ещё один довод считать связь с прошлым слабой.` });
  if (white.p < 0.05) notes.push({ level: 'warn', title: 'В остатках осталась связь с прошлым', text: `Многомерный тест Льюнга-Бокса: ${pText(white.p)}. Система описывает динамику не полностью, поэтому p-value и интервалы слишком оптимистичны.${s.season ? '' : ' Попробуйте добавить сезонность.'}` });
  notes.push({ level: 'info', title: 'Раньше ещё не значит из-за', text: 'Проверка Грейнджера показывает порядок во времени, а не причину. Оба ряда может двигать третий, которого нет в системе.' });
  if (s.list.some((l) => l.t.lag)) notes.push({ level: 'info', title: 'В системе есть сдвинутые ряды', text: 'Порядок во времени относится к рядам в том виде, в каком они здесь стоят. Если ряд уже взят с лагом, о том, меняется ли он раньше сам по себе, эта проверка не говорит.' });
  const vec = (a: string, b: F) => sub(id(a), b);
  return {
    title: xs.length > 1 ? `Что меняется раньше: ${low(y.name)} и ${count(xs.length, 'другой ряд', 'других ряда', 'других рядов')}` : `Что меняется раньше: ${low(y.name)} или ${low(xs[0].name)}`,
    say,
    tests: [
      ...there,
      ...backs,
      { id: 'white', name: 'Остатки системы', h0: 'в остатках не осталось связи с прошлым', stat: white.stat, statName: `χ²(${white.df})`, p: white.p, say: white.p < 0.05 ? 'Связь осталась: динамика описана не полностью.' : 'Не отвергается: такая связь не обнаружена.', ok: white.p >= 0.05 },
      { id: 'roots', name: 'Устойчивость', h0: 'наибольший корень меньше единицы', stat: v.roots[0], statName: 'корень', p: null, say: v.roots[0] < 1 ? 'Система возвращается к равновесию.' : 'Система расходится.', ok: v.roots[0] < 1 },
    ],
    cols: [],
    paths,
    notes,
    formulas: [{ f: eq(vec('Y', id('t')), row(id('c'), op('+'), sum(id('i'), row(vec('A', id('i')), vec('Y', ti))), ...(s.trend ? [op('+'), id('γ'), id('t')] : []), ...(s.fixed.length ? [op('+'), id('B'), vec('S', id('t'))] : []), op('+'), vec('ε', id('t')))) }],
    where: [['Y_t', `все ряды вместе: ${s.list.map((l) => low(l.label)).join(', ')}`], ['A_i', `связи с месяцем i назад, i от 1 до ${p}`], ...(s.trend ? [['γ', 'линейный тренд каждого ряда'] as [string, string]] : []), ...(s.fixed.length ? [['S_t', s.season ? 'сезонные переменные и отдельные месяцы' : 'отдельные месяцы'] as [string, string], ['B', 'их влияние на каждый ряд'] as [string, string]] : []), ['t', 'месяц'], ['ε', 'ошибки системы']],
    text: [
      `Векторная авторегрессия (VAR) с ${count(p, 'лагом', 'лагами', 'лагами')}, число выбрано по критерию Акаике среди вариантов от 1 до ${choice.max}. Наблюдений ${fmt(v.n, 0)}.`,
      walks ? 'Среди рядов есть блуждающие, поэтому причинность проверена приёмом Тода и Ямамото: в систему добавлен ещё один лаг, а проверяются только первые. Статистика имеет распределение хи-квадрат.' : 'Причинность по Грейнджеру: проверка, что все лаги ряда в уравнении другого ряда равны нулю.',
      `Отклики обобщённые (Песаран и Шин): скачок одного ряда на его обычную ошибку прогноза, от порядка рядов ответ не зависит.${cumulative ? ' Ряд взят в изменениях, поэтому отклики накоплены и показывают сдвиг уровня.' : ''} Полоса это 95 % интервал по асимптотическим ошибкам.`,
      'Каждая значимая причинность проверена на устойчивость: самому влиятельному месяцу, а если связь осталась, то и второму, даём отдельную переменную. Если p-value поднимается до 0,1 и выше, вывод считается ненадёжным.',
      ...seasonText(s),
    ],
    refs: ['granger1969', 'sims1980', 'pesaran1998', ...(walks ? ['toda1995'] : [])],
    calc: `VAR с ${count(p, 'лагом', 'лагами', 'лагами')} из ${count(k0, 'ряда', 'рядов', 'рядов')}`,
  };
}

function breaks(f: Frame, s: Lines, spec: ModelSpec): TaskOut {
  const [y, ...xs] = s.list;
  const n = y.v.length;
  const line = Float64Array.from({ length: n }, (_, k) => k + 1);
  const x = [ones(n), ...xs.map((l) => l.v)];
  const fixed = [...s.fixed, ...(s.trend ? [line] : [])];
  const kind = spec.cols[0].se;
  const robust = kind !== 'classic';
  // HC1 это те же ошибки Ньюи-Веста без лагов, у HC3 остаток ещё делится на 1 − h
  const lags = kind === 'hc1' || kind === 'hc3' ? 0 : spec.cols[0].lags ?? Math.floor(4 * (n / 100) ** (2 / 9));
  const cov: SeriesCov = kind === 'hc3' ? { hac: 0, jack: true } : robust ? { hac: lags, correct: true } : 'classic';
  const one = supF(y.v, x, { fixed, cov });
  const bp = baiPerron(y.v, x, { fixed, cov });
  const many = bp.count.bic;
  const at = bp.parts[many].at;
  const dates = at.length ? breakDates(y.v, x, at, { fixed, lags: robust ? lags : 0 }) : [];
  const month = (k: number) => f.period(s.rows[Math.max(0, Math.min(n - 1, k))]);
  const crit5 = bp.ud.crit?.[1];
  const alone = one.p < 0.05;
  // Два перелома в разные стороны тест на один перелом может не заметить: тогда решает проверка на любое число
  const several = !alone && crit5 !== undefined && bp.ud.stat > crit5;
  const sure = alone || several;
  // Тест на устойчивых ошибках легко находит перелом в коротком ряду с памятью, поэтому спрашиваем и критерии
  const doubt = sure && !bp.count.bic && !bp.count.lwz;
  const say = [
    doubt && several
      ? `Перелом под вопросом: один перелом не доказан (${pText(one.p)}), проверка на любое их число переломы находит, но оба критерия, Шварца и Лю, Ву и Зидека, выбирают модель без перелома.`
      : several ? `Одного перелома тест не видит (${pText(one.p)}), но проверка на любое их число показывает, что переломы есть: они могли уравновесить друг друга.` : doubt ? `Перелом под вопросом: тест указывает на ${period(month(one.at), true)}${NBSP}года (${pText(one.p)}), но оба критерия, Шварца и Лю, Ву и Зидека, выбирают модель без перелома.` : sure ? `Перелом есть: сильнее всего ${xs.length ? 'связь меняется' : 'уровень меняется'} с ${monthGen(month(one.at))}.` : `Перелом не доказан: то, что ${xs.length ? 'связь' : 'уровень ряда'} на всём отрезке ${xs.length ? 'одна и та же' : 'один и тот же'}, не отвергается (${pText(one.p)}).`,
    ...(sure && dates.length ? [`Если переломов может быть несколько, их ${dates.length}: ${and(dates.map((d) => `с ${monthGen(month(d.at))}${Number.isNaN(d.lo) ? '' : ` (95 %: от ${monthGen(month(d.lo))} до ${monthGen(month(d.hi))})`}`))}.`] : []),
  ];
  const tests: TestResult[] = [
    { id: 'sup', name: 'Один перелом в неизвестную дату', h0: 'коэффициенты одинаковы на всём отрезке', stat: one.f, statName: 'sup F', p: one.p, say: alone ? `Отвергается, самый вероятный месяц: ${period(month(one.at), true)}${NBSP}года.` : 'Не отвергается.', ok: !alone },
    { id: 'ud', name: 'Любое число переломов (UDmax)', h0: 'переломов нет', stat: bp.ud.stat, statName: 'UDmax', p: null, crit: bp.ud.crit?.map((value, k) => ({ level: [0.1, 0.05, 0.01][k], value })), say: crit5 === undefined ? 'Таблицы для стольких переменных нет.' : bp.ud.stat > crit5 ? (doubt ? 'Отвергается на уровне 5 %, но критерии с этим не согласны.' : 'Хотя бы один перелом есть.') : 'Ни один перелом не доказан.', ok: crit5 === undefined ? null : bp.ud.stat <= crit5 },
  ];
  const X = xs.map((l) => symbol('series', l.t, false));
  const Y = symbol('series', y.t, false);
  const reg = (k: string) => sub(id('β'), row(num(k), op(','), id('j')));
  return {
    title: `${y.name}: когда ${xs.length ? 'связь меняется' : 'меняется уровень'}`,
    say,
    tests,
    cols: [],
    paths: [{ title: 'Насколько данные до и после месяца различаются, статистика F', x: Array.from(one.path, (_, k) => month(one.from + k)), y: [...one.path], lo: [...one.path], hi: [...one.path], mark: month(one.at) }],
    notes: [
      ...(!y.t.d && ['walk', 'wild'].includes(rootOf(clean(s, y.v)).kind) ? [{ level: 'warn' as const, title: 'Ряд блуждает', text: `${q(y.name)} не возвращается к своему уровню. На таких рядах проверка находит переломы и там, где их нет. Надёжнее взять изменения.` }] : []),
      ...(dates.some((d) => Number.isNaN(d.lo)) ? [{ level: 'info' as const, title: 'Интервал для даты не определён', text: 'На одном из отрезков модель повторяет данные без ошибок, и обычное распределение даты там не работает. Поэтому показана только сама дата.' }] : []),
      ...(sure && bp.count.test !== many ? [{ level: 'info' as const, title: 'Число переломов оценивают по-разному', text: `По критерию Шварца их ${many}, по последовательным тестам на уровне 5 % ${bp.count.test}, по критерию Лю, Ву и Зидека ${bp.count.lwz}. В работе назовите правило, по которому выбрали.` }] : []),
      { level: 'info' as const, title: 'Дата это ещё не причина', text: `Проверка находит, когда изменились данные, но не говорит почему. Месяцы у краёв ряда не проверяются: самый короткий отрезок ${count(bp.h, 'месяц', 'месяца', 'месяцев')}.` },
    ],
    formulas: [{ f: eq(Y, row(reg('0'), ...X.flatMap((v, k) => [op('+'), reg(String(k + 1)), v]), ...(s.trend ? [op('+'), id('γ'), id('t')] : []), ...(s.fixed.length ? [op('+'), id('B'), sub(id('S'), id('t'))] : []), op('+'), sub(id('ε'), id('t')))) }],
    where: [...s.list.map((l, k): [string, string] => [plain(k ? X[k - 1] : Y), low(l.label)]), ['j', 'номер отрезка между переломами: коэффициенты у каждого свои'], ...(s.trend ? [['γ', 'линейный тренд, общий для всех отрезков'] as [string, string]] : []), ...(s.fixed.length ? [['S_t', s.season ? 'сезонные переменные и отдельные месяцы' : 'отдельные месяцы'] as [string, string], ['B', 'их влияние, одинаковое на всех отрезках'] as [string, string]] : []), ['t', 'месяц'], ['ε', 'случайная ошибка']],
    text: [
      'Для каждого месяца, кроме 15 % с каждого края, посчитан тест Чоу. Берётся наибольшее значение, а p-value учитывает, что дату выбрали по максимуму (распределение Эндрюса, расчёт по Эстрелле).',
      `Несколько переломов ищет метод Бая и Перрона: среди разбиений ищется то, где сумма квадратов ошибок наименьшая, число переломов по критерию Шварца. Самый короткий отрезок ${count(bp.h, 'месяц', 'месяца', 'месяцев')}.`,
      kind === 'hc1' ? 'Ошибки HC1.' : kind === 'hc3' ? 'Ошибки HC3.' : robust ? `Ошибки Ньюи-Веста, окно ${lags}.` : 'Ошибки обычные.',
      ...(s.trend ? ['Линейный тренд один на весь ряд: его наклон на всех отрезках одинаковый.'] : []),
      ...(s.season ? ['Сезонность учтена и одинакова на всех отрезках.'] : []),
    ],
    refs: ['andrews1993', 'estrella2003', 'bai2003'],
    calc: doubt ? 'Перелом под вопросом' : sure ? `Найдено переломов: ${Math.max(1, dates.length)}` : 'Перелом не доказан',
  };
}

/**
 * Ложная регрессия: блуждающие ряды кажутся связанными, даже если каждый идёт своим путём (Грейнджер и Ньюболд, 1974).
 * Возвращает p-value теста Энгла-Грейнджера, если в уравнении стоят уровни блуждающих рядов, а связи между ними не видно.
 */
export function spurious(f: Frame, spec: ModelSpec, col: ModelSpec['cols'][number]): number | 'short' | null {
  const level = (t: Term) => !t.d && !t.by && !['season', 'trend', 'event'].includes(t.v) && !oneMonth(t.v);
  const xs = col.x.filter(level).filter((t, k, a) => a.findIndex((u) => u.v === t.v) === k);
  if (!level(col.y) || !xs.length || xs.length > 5 || xs.some((t) => t.v === col.y.v)) return null;
  const extra = col.x.filter((t) => t.v === 'season' || t.v === 'trend' || oneMonth(t.v));
  let s: Lines;
  try {
    s = lines(f, { ...spec, cols: [{ ...col, x: [...xs, ...extra] }] });
  } catch {
    return 'short'; // месяцев мало только для этой проверки, сама регрессия посчитана
  }
  const trend = s.trend ? 'ct' : 'c';
  // Ложная связь бывает между блуждающими рядами: если блуждает один y, тест Энгла-Грейнджера ни о чём не говорит
  const [v, ...rest] = s.list.map((l) => clean(s, l.v));
  const walks = (a: Float64Array) => adf(a, { trend }).p >= 0.05;
  const loose = rest.filter(walks);
  if (!walks(v) || !loose.length) return null;
  const { p } = engleGranger(v, loose, { trend });
  return p >= 0.05 ? p : null;
}

export const runCheck = (kind: Check, f: Frame, spec: ModelSpec): { s: Lines; out: TaskOut } => {
  if (kind !== 'unitroot' && kind !== 'forecast') wholeShares(spec.cols[0]);
  // Прогнозу нужен только сам ряд
  const s = lines(f, kind === 'forecast' ? { ...spec, cols: [{ ...spec.cols[0], x: [] }] } : spec);
  if (kind === 'forecast') return { s, out: forecast(f, s, spec) };
  return { s, out: kind === 'unitroot' ? unitroot(f, s) : kind === 'coint' ? coint(f, s) : kind === 'var' ? system(f, s) : breaks(f, s, spec) };
};


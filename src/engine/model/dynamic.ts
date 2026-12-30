import { and, count, fmt, NBSP } from '../format';
import type { Coef, FitColumn, Note, TestResult } from '../outcome';
import type { ModelColumn, Term } from '../recipe';
import type { FitOut } from '../stats/api';
import { fit } from '../stats/fit';
import { gmm, type GmmOut } from '../stats/gmm';
import { largestRoot } from '../stats/var';
import type { Design } from './design';
import type { Fitted } from './estimate';
import { values, type Frame } from './frame';
import { pText, sig } from './say';
import { oldCode, reach, sameTerm, termCode } from './terms';

/** Динамическая панель: прошлое значение показателя справа, постоянные отличия стран убраны, инструменты взяты из прошлого. */
export interface Dynamic {
  out: FitOut;
  fit: GmmOut;
  /** Имя столбца с прошлым значением y */
  past: string;
  /** Коэффициент при нём в МНК и в модели с эффектами стран: верная оценка должна лежать между ними */
  bounds: { high: number; low: number };
  /** Тот же коэффициент, если в инструментах на один прошлый год меньше или больше */
  near: { depth: number; beta: number }[];
  /** Строки таблицы для выгрузки: все годы, где известен y, а не только те, что вошли в уравнение */
  rows: Int32Array;
}

export const DEPTH = 4;
/** С какого года данные нужны самому столбцу: первый год выборки минус его собственные лаги */
export const since = (f: Frame, col: ModelColumn): number => (f.own?.get(col) ?? f.span)[0] - Math.max(...[col.y, ...col.x].map(reach));
/** Набор без более ранних лет: их загружают ради лагов соседнего столбца, и инструментов у этого столбца они прибавлять не должны */
function trimmed(f: Frame, col: ModelColumn): Frame {
  const from = since(f, col);
  const seen = new Map<string, Float64Array>();
  const raw = (v: string) => {
    if (!seen.has(v)) seen.set(v, f.raw(v).map((a, r) => (f.time[r] < from ? NaN : a)));
    return seen.get(v)!;
  };
  return { ...f, raw };
}
/** Все годы, где известен y: из них берутся инструменты, поэтому они нужны и в выгруженной таблице */
export const known = (f: Frame, col: ModelColumn): Int32Array => {
  const y = values(trimmed(f, col), col.y);
  return Int32Array.from([...y.keys()].filter((r) => Number.isFinite(y[r])));
};
export const pastOf = (y: Term): Term => ({ ...y, lag: 1 });

export function dynamic(f: Frame, d: Design, col: ModelColumn): Dynamic {
  const past = termCode(f.kind, pastOf(col.y));
  const list = d.x.map((c) => ({ name: c.name, t: d.terms.get(c.name)! }));
  const own0 = trimmed(f, col);
  const wide = (t: Term) => values(own0, t);
  const y = wide(col.y);
  const use = new Uint8Array(f.n);
  for (const r of d.rows) use[r] = 1;
  const ids = col.endogenous ?? [];
  const own = new Set(list.filter((x) => ids.includes(x.name) || ids.includes(oldCode(f.kind, x.t))).map((x) => x.name));
  // Прошлые значения y и так в инструментах; у переменных с лагом источник это сама переменная
  const lags = list.filter((x) => sameTerm({ ...x.t, lag: 0 }, { ...col.y, lag: 0 })).map((x) => x.name);
  const deep = list.filter((x) => own.has(x.name) && !lags.includes(x.name));
  const years = col.fe.includes('t');
  // Инструменты берём только из лет, где известен сам показатель: те же строки лежат в таблице для выгрузки
  const past0 = (v: Float64Array) => v.map((a, r) => (Number.isFinite(y[r]) ? a : NaN));
  const depth = col.gmm?.depth ?? DEPTH;
  const run = (n: number) => gmm({
    y,
    x: list.map((x) => ({ name: x.name, v: wide(x.t) })),
    unit: f.unit,
    time: f.time,
    use,
    deep: [{ name: termCode(f.kind, col.y), v: y }, ...deep.map((x) => ({ name: x.name, v: past0(wide(x.t)) }))],
    outer: list.filter((x) => !lags.includes(x.name) && !deep.includes(x)).map((x) => x.name),
    years,
    system: !!col.gmm?.system,
    depth: n,
    collapse: !col.gmm?.wide,
  });
  const g = run(depth);
  const near = [depth - 1, depth + 1].filter((n) => n > 0).flatMap((n) => {
    try {
      const o = run(n);
      return [{ depth: n, beta: o.beta[o.names.indexOf(past)] }];
    } catch {
      return []; // с таким числом прошлых лет модель не считается
    }
  });

  // Границы Бонда (2002): МНК завышает силу прошлого, эффекты стран занижают
  const time = Int32Array.from(d.rows, (r) => f.time[r]);
  const all = [...new Set(time)].sort((a, b) => a - b).slice(1);
  const dummies = years ? all.map((t) => ({ name: `year_${t}`, v: Float64Array.from(time, (v) => (v === t ? 1 : 0)) })) : [];
  const unit = Int32Array.from(d.rows, (r) => f.unit[r]);
  const rho = (fe: { name: string; id: Int32Array }[]) => {
    const o = fit({ y: d.y, x: [...d.x, ...dummies], method: 'ols', fe, cov: { kind: 'hc1' } });
    return o.beta[o.names.indexOf(past)] ?? NaN;
  };

  const keep = g.names.map((n, k) => ({ n, k })).filter(({ n }) => !n.startsWith('year_'));
  const pick = <T,>(v: T[]) => keep.map(({ k }) => v[k]);
  const place = new Map(Array.from(d.rows, (r, q) => [r, q]));
  const out: FitOut = {
    names: keep.map(({ n }) => n), beta: pick(g.beta), se: pick(g.se), stat: pick(g.stat), p: pick(g.p), ci: pick(g.ci),
    vcov: keep.map(({ k }) => pick(g.vcov[k])),
    n: g.n, k: g.names.length, df: Infinity,
    r2: NaN, r2adj: NaN, r2within: NaN, ll: NaN, aic: NaN, bic: NaN, ssr: NaN,
    fitted: new Float64Array(0), resid: new Float64Array(0),
    used: Int32Array.from(g.used, (r) => place.get(r)!),
    dropped: g.dropped, singletons: 0, separated: 0, clusters: [g.groups], effects: [], converged: true, iterations: 2,
  };
  return { out, fit: g, past, bounds: { high: rho([]), low: rho([{ name: 'c', id: unit }]) }, near, rows: known(f, col) };
}

const p3 = (v: { p: number } | null) => (v ? pText(v.p) : 'не считается');

export function gmmStats({ fit: g }: Dynamic): FitColumn['stats'] {
  return [
    { label: 'Инструментов', value: fmt(g.instruments, 0) },
    { label: 'Тест Хансена', value: p3(g.hansen) },
    { label: 'AR(1) в разностях', value: p3(g.ar[0]) },
    { label: 'AR(2) в разностях', value: p3(g.ar[1]) },
  ];
}

/** Прошлое значение словами: сколько отклонения остаётся через год и за сколько лет оно уменьшается вдвое. */
export function sayPast(x: Coef, rest: { lag: number; beta: number; se: number }[] = []): string {
  const b = x.beta;
  if (rest.length) return sayLags(x, rest);
  if (x.p >= 0.1) return `Связь с прошлым годом не доказана: коэффициент нельзя отличить от нуля (${pText(x.p)}).`;
  if (b >= 1) return `Коэффициент ${sig(b)} не меньше единицы: отклонения со временем не затухают, и модель в таком виде не годится.`;
  if (b <= -1) return `Коэффициент ${sig(b)} не больше минус единицы: отклонения каждый год меняют знак и со временем растут, модель в таком виде не годится.`;
  if (b <= 0) return `После роста обычно идёт снижение: коэффициент при прошлом годе ${sig(b)}.`;
  const stays = `За год сохраняется примерно ${fmt(b * 100, 0)}${NBSP}% прошлого отклонения (95${NBSP}%: от ${fmt(x.ci[0] * 100, 0)} до ${fmt(x.ci[1] * 100, 0)}${NBSP}%).`;
  if (x.ci[1] >= 1) return `${stays} Точность мала: нельзя исключить, что отклонения не исчезают совсем.`;
  const half = Math.log(0.5) / Math.log(b);
  return `${stays} Половина его исчезает примерно за ${half < 1 ? 'год или быстрее' : `${fmt(half, 1)} года`}.`;
}

/** Несколько прошлых лет: затухает отклонение или нет, решает наибольший корень всего уравнения, а не один коэффициент */
function sayLags(x: Coef, rest: { lag: number; beta: number; se: number }[]): string {
  const size = Math.max(...rest.map((r) => r.lag));
  const a = [x.beta, ...Array.from({ length: size - 1 }, (_, k) => rest.find((r) => r.lag === k + 2)?.beta ?? 0)];
  const top = largestRoot(a);
  const start = `Прошлых лет в модели несколько, поэтому коэффициент ${sig(x.beta)} (${pText(x.p)}) читается вместе с остальными.`;
  return top >= 1
    ? `${start} Наибольший корень уравнения ${sig(top)} не меньше единицы: отклонения со временем не затухают, и модель в таком виде не годится.`
    : `${start} Наибольший корень уравнения ${sig(top)} меньше единицы: по оценке отклонения со временем затухают. Точность этого вывода здесь не проверяется.`;
}

/** Проверки столбца с GMM */
export function gmmTests({ gmm: g }: Fitted): TestResult[] {
  const { ar, hansen, extra } = g!.fit;
  const [one, two] = ar;
  const out: TestResult[] = [];
  if (one)
    out.push({
      id: 'ar1', name: 'Ареллано-Бонд, AR(1)', h0: 'изменения ошибок соседних лет не связаны', stat: one.stat, statName: 'z', p: one.p,
      say: one.p >= 0.05 ? 'Связь не видна, хотя обычно она должна быть. Проверка AR(2) тогда мало о чём говорит.' : one.stat < 0 ? 'Связаны с обратным знаком. Так и должно быть: у соседних изменений общая ошибка одного года.' : 'Связаны, но с тем же знаком, а ожидается обратный. Значит, ошибки самих уровней тоже связаны между годами, и модель, скорее всего, задана неверно.',
      ok: one.p >= 0.05 ? null : one.stat < 0,
    });
  if (two)
    out.push({
      id: 'ar2', name: 'Ареллано-Бонд, AR(2)', h0: 'изменения ошибок через год не связаны', stat: two.stat, statName: 'z', p: two.p,
      say: two.p < 0.05 ? 'Связаны: значения двухлетней давности инструментами служить не могут. Добавьте ещё одно прошлое значение показателя или другие переменные.' : 'Связь не обнаружена: инструменты двухлетней давности этому не противоречат.', ok: two.p >= 0.05,
    });
  if (hansen)
    out.push({
      id: 'hansen', name: 'Тест Хансена', h0: 'инструменты согласованы между собой', stat: hansen.stat, statName: `χ²(${hansen.df})`, p: hansen.p,
      say: hansen.p < 0.05 ? 'Отвергается: хотя бы часть инструментов связана с ошибкой модели или сама модель задана неверно. Какая причина, тест не говорит.' : 'Не отвергается. При большом числе инструментов этот тест почти никогда не отвергает, поэтому смотрите и на их число.', ok: hansen.p >= 0.05,
    });
  if (extra)
    out.push({
      id: 'extra', name: 'Дополнительные инструменты системного метода', h0: 'прошлые изменения не связаны с постоянными отличиями стран', stat: extra.stat, statName: `χ²(${extra.df})`, p: extra.p,
      say: extra.p < 0.05 ? 'Отвергается: уравнение в уровнях добавлять нельзя, возьмите разностный метод.' : 'Не отвергается: системный метод этому не противоречит.', ok: extra.p >= 0.05,
    });
  return out;
}

/** Что в этой модели чаще всего ломается */
export function gmmNotes(fits: Fitted[]): Note[] {
  const list = fits.flatMap((m, k) => (m.gmm ? [{ g: m.gmm, k: k + 1, system: !!m.col.gmm?.system, b: m.out.beta[m.out.names.indexOf(m.gmm.past)], se: m.out.se[m.out.names.indexOf(m.gmm.past)] }] : []));
  if (!list.length) return [];
  const at = (l: typeof list) => (fits.length > 1 ? ` (${l.length > 1 ? 'столбцы' : 'столбец'} ${and(l.map((x) => String(x.k)))})` : '');
  const out: Note[] = [];
  const many = list.filter(({ g }) => g.fit.instruments > g.fit.groups);
  if (many.length)
    out.push({
      level: many.some(({ g }) => !g.fit.hansen) ? 'stop' : 'warn', title: 'Инструментов больше, чем стран',
      text: `${and(many.map(({ g }) => `${count(g.fit.instruments, 'инструмент', 'инструмента', 'инструментов')} на ${count(g.fit.groups, 'страну', 'страны', 'стран')}`))}${at(many)}. Тогда оценка сползает к обычному МНК, а тест Хансена перестаёт что-либо замечать. Возьмите меньше прошлых лет или один инструмент на лаг.`,
    });
  const levels = list.filter(({ g }) => (g.fit.extra?.p ?? 1) < 0.05);
  if (levels.length) out.push({ level: 'warn', title: 'Системный метод здесь не подходит', text: `Проверка дополнительных инструментов${at(levels)}: ${and(levels.map(({ g }) => pText(g.fit.extra!.p)))}. Уравнение в уровнях добавлять нельзя, хотя общий тест Хансена этого может и не заметить. Возьмите разностный метод.` });
  const wrong = list.filter(({ g }) => (g.fit.ar[1]?.p ?? 1) < 0.05 || (g.fit.hansen?.p ?? 1) < 0.05);
  if (wrong.length) out.push({ level: 'warn', title: 'Условия метода не выполнены', text: `Тест AR(2) или тест Хансена отвергает инструменты${at(wrong)}. На коэффициенты этой модели опираться нельзя, пока причина не найдена.` });
  // Оценка за пределами границ говорит о слабых инструментах; разницу меньше одной ошибки не считаем
  // Правило Бонда работает, только если МНК и правда дал больше, чем эффекты стран
  const upside = list.filter(({ g }) => g.bounds.low > g.bounds.high);
  const usual = list.filter(({ g }) => g.bounds.low <= g.bounds.high);
  const outside = usual.filter(({ g, b, se }) => b > g.bounds.high + se || b < g.bounds.low - se);
  const say = ({ g, b }: (typeof list)[number]) => `${sig(b)} при границах от ${sig(g.bounds.low)} (эффекты стран) до ${sig(g.bounds.high)} (МНК)`;
  if (upside.length)
    out.push({ level: 'info', title: 'Проверка границами здесь не работает', text: `Обычно МНК завышает коэффициент при прошлом значении, а эффекты стран занижают. Здесь наоборот${at(upside)}: ${and(upside.map(({ g }) => `МНК ${sig(g.bounds.high)}, эффекты стран ${sig(g.bounds.low)}`))}. Поэтому судить по этим границам об оценке нельзя.` });
  if (outside.length)
    out.push({ level: 'warn', title: 'Оценка вышла за границы', text: `Коэффициент при прошлом значении ${and(outside.map(say))}${at(outside)}. Верное число обычно лежит между этими границами, поэтому инструменты, скорее всего, слабые.` });
  else if (usual.length) {
    const inside = usual.every(({ g, b }) => b <= g.bounds.high && b >= g.bounds.low);
    out.push({
      level: 'info', title: inside ? 'Оценка лежит в ожидаемых границах' : 'Оценка у края ожидаемых границ',
      text: `Коэффициент при прошлом значении ${and(usual.map(say))}${at(usual)}. МНК его завышает, эффекты стран занижают, верное число обычно между ними.${inside ? '' : ' Выход за границу меньше одной стандартной ошибки, так бывает случайно.'}`,
    });
  }
  const shaky = list.flatMap((q) => {
    const all = [q.b, ...q.g.near.map((n) => n.beta)];
    const [lo, hi] = [Math.min(...all), Math.max(...all)];
    return hi - lo > Math.max(0.1, q.se) ? [{ ...q, lo, hi }] : [];
  });
  if (shaky.length)
    out.push({
      level: 'warn', title: 'Ответ зависит от числа прошлых лет',
      text: `Если взять в инструменты на год меньше или больше, коэффициент при прошлом значении меняется ${and(shaky.map((q) => `от ${sig(q.lo)} до ${sig(q.hi)}`))}${at(shaky)}. Называйте диапазон, а не одно число.`,
    });
  const close = list.filter((x) => x.b > 0.9 && !x.system);
  if (close.length) out.push({ level: 'warn', title: 'Показатель почти не меняется', text: `Коэффициент при прошлом значении близок к единице${at(close)}. Прошлые уровни тогда плохо предсказывают изменения, и разностный метод ошибается сильно. Сравните с системным.` });
  return out;
}

import { and, capital, count, fmt, monthGen, period, plural } from '../format';
import { NotAvailable, type Store } from '../data/store';
import { caveats, type Use } from '../data/caveats';
import { monthLabel } from '../data/series';
import type { FitColumn, ModelResult, Note, Outcome, StepInfo, TestResult } from '../outcome';
import type { ModelColumn, ModelSpec, Term } from '../recipe';
import { codeFor } from './code';
import { control, matrix } from './control';
import { codeOf, spread } from './design';
import { gmmNotes, gmmTests, known, pastOf } from './dynamic';
import { estimate, FE_NAME, isPanel, METHOD, PANEL_FE, QR_FE, toColumn, vifOf, type Fitted } from './estimate';
import { hausmanTests } from './hausman';
import { eventStudy, type EventStudy } from './event';
import { values, type Frame } from './frame';
import { potential, scatter, shortfall } from './gravity';
import { describe } from './method';
import { loadMonths } from './months';
import { modelNotes } from './notes';
import { loadPairs } from './pairs';
import { loadPanel } from './panel';
import { compare, process, quantileNotes } from './quantiles';
import { hinge, hingeNote, main, sayHinge, type Hinge } from './robust';
import { pText } from './say';
import { fit } from '../stats/fit';
import { jointZero } from '../stats/regression';
import { breuschGodfrey } from '../stats/series';
import { checkOf, lines, runCheck, spurious, wholeShares, type Check } from './tasks';
import { low, parts, reach, sameTerm, termLabel } from './terms';

import { VARS, variable } from './vars';

export { VARS, variable };
export { termCode, termLabel } from './terms';

type Progress = (text: string) => void;
type Held = { col: number; m: Fitted; h: Hinge };

const every = (c: ModelColumn): Term[] => [c.y, ...c.x, ...(c.instruments ?? [])];

export async function loadFrame(store: Store, spec: ModelSpec, progress?: Progress): Promise<Frame> {
  // Синтетическому контролю и прогнозу нужен только сам показатель
  const terms = spec.task === 'synth' || spec.task === 'forecast' ? [spec.cols[0].y] : spec.cols.flatMap(every);
  const need = new Set(terms.flatMap(parts));
  const back = Math.max(0, ...terms.map(reach));
  if (spec.data === 'pairs') return loadPairs(store, spec, need, back, progress);
  if (spec.data === 'panel') return loadPanel(store, spec, need, back, progress);
  return loadMonths(store, spec, need, back, progress);
}

/** Настройки, с которыми оценка была бы пустой или бессмысленной. */
export function checkSpec(spec: ModelSpec): void {
  for (const c of spec.cols) {
    if (!c.x.length) throw new NotAvailable('В модели нет объясняющих переменных.', 'Добавьте хотя бы одну: без них оценивать нечего.');
    if (c.y.sq || c.y.by || c.y.lag) throw new NotAvailable('Слева может стоять сам показатель, его логарифм или изменение, но не квадрат, не произведение и не прошлое значение.', 'Уберите это преобразование у зависимой переменной.');
    if (c.x.some((t) => sameTerm(t, c.y))) throw new NotAvailable(`«${termLabel(spec.data, c.y)}» стоит и слева, и справа.`, 'Уберите её из объясняющих переменных.');
    if (spec.data === 'series') wholeShares(c);
    if (c.method === 'ppml' && (c.y.ln || c.y.d)) throw new NotAvailable('PPML берёт саму величину, а не её логарифм или изменение.', 'Уберите преобразование у зависимой переменной или выберите МНК.');
    if (isPanel(c.method)) {
      if (spec.data === 'series' || spec.sample.years[0] >= spec.sample.years[1]) throw new NotAvailable(`Методу «${METHOD[c.method]}» нужны одни и те же страны за несколько лет.`, 'Возьмите больше лет или другой метод.');
      const extra = c.fe.filter((k) => !PANEL_FE[c.method as 're'].includes(k));
      if (extra.length) throw new NotAvailable(`Методу «${METHOD[c.method]}» эффекты «${extra.map((k) => FE_NAME[spec.data][k]).join(', ')}» не подходят.`, 'Постоянные отличия он учитывает сам. Уберите эти эффекты или возьмите МНК.');
    }
    if (c.method === 'qr') {
      const extra = c.fe.filter((k) => !QR_FE[spec.data].includes(k));
      if (spec.data === 'series') throw new NotAvailable('Квантильная регрессия для месячных рядов здесь не считается.', 'Возьмите обычную регрессию: у неё есть ошибки, которые учитывают связь соседних месяцев.');
      if (extra.length) throw new NotAvailable(`Квантильной регрессии эффекты «${extra.map((k) => FE_NAME[spec.data][k]).join(', ')}» не подходят.`, 'Когда на страну или пару приходится мало лет, такие эффекты смещают квантили. Уберите их.');
    }
    if (c.method === 'gmm') {
      if (spec.data !== 'panel' || spec.sample.years[1] - spec.sample.years[0] < 3) throw new NotAvailable('Динамической панели нужны одни и те же страны хотя бы за четыре года.', 'Возьмите панель стран и больше лет.');
      if (!c.x.some((t) => sameTerm(t, pastOf(c.y)))) throw new NotAvailable('В динамической панели справа должно стоять прошлое значение того же показателя.', `Добавьте переменную «${termLabel(spec.data, pastOf(c.y))}».`);
      if (c.fe.some((k) => k !== 't')) throw new NotAvailable('Динамическая панель убирает постоянные отличия стран сама.', 'Оставьте из эффектов только годы.');
    }
  }
}

/** Какие числа Всемирного банка вошли в выборку панели: по ним видно, о чём предупредить. */
function usesOf(f: Frame, spec: ModelSpec): Use[] {
  const terms = spec.task === 'synth' ? [spec.cols[0].y] : spec.cols.flatMap(every);
  return [...new Set(terms.flatMap(parts))].flatMap((v) => {
    if (!VARS.panel.some((q) => q.id === v && q.source === 'wb')) return [];
    const by = new Map<string, number[]>();
    for (let r = 0; r < f.n; r++) {
      if (!f.inside[r]) continue;
      const iso = String(f.keys[0].at(r));
      by.set(iso, [...(by.get(iso) ?? []), f.time[r]]);
    }
    return [...by].map(([iso, years]) => ({ code: v, iso, years }));
  });
}

/** Считает модель целиком: таблицу, проверки, слова, предупреждения, код и данные. */
export async function runModel(store: Store, spec: ModelSpec, progress?: Progress): Promise<Outcome> {
  const f = await loadFrame(store, spec, progress);
  if (f.kind === 'panel') f.late = [...(f.late ?? []), ...(await caveats(store, usesOf(f, spec)))];
  const names: Record<string, string> = spec.event ? { event: spec.event.label } : {};
  const check = f.kind === 'series' ? checkOf(spec.task) : null;
  if (check) return checked(f, spec, check, progress);
  if (f.kind === 'panel' && spec.task === 'synth') return twin(f, spec, progress);
  checkSpec(spec);
  const fits: Fitted[] = [];
  for (const [k, c] of spec.cols.entries()) {
    progress?.(spec.cols.length > 1 ? `Считаю столбец ${k + 1} из ${spec.cols.length}: ${METHOD[c.method]}` : `Считаю модель: ${METHOD[c.method]}`);
    fits.push(estimate(f, c, names, c.name ?? `(${k + 1})`));
  }
  const cols = fits.map((m) => toColumn(f, m, names));
  progress?.('Проверяю модель');
  const last = fits[fits.length - 1];
  const tests: TestResult[] = [];
  const paths: ModelResult['paths'] = [];
  /** Проверка относится к одному столбцу: если их несколько, называем его */
  const own = (m: Fitted, t: TestResult): TestResult => (fits.length > 1 ? { ...t, name: `${t.name}, столбец ${fits.indexOf(m) + 1}` } : t);
  const withEvent = [...fits].reverse().find((m) => !m.panel && !m.gmm && m.col.x.some((t) => t.v === 'event' && !t.by));
  const study = withEvent && eventStudy(f, spec, withEvent, names);
  if (study) {
    paths.push(study.path);
    if (study.test) tests.push(own(withEvent, study.test));
  }
  const held: Held[] = [];
  for (const [k, m] of fits.entries()) {
    if (f.kind === 'pairs' && m !== last) continue;
    for (const x of main(f, m, cols[k])) {
      const h = hinge(f, m, x);
      if (h) held.push({ col: k, m, h });
    }
  }
  const fake = f.kind === 'series' ? fits.map((m) => spurious(f, spec, m.col)) : [];
  const drift = fake.filter((p): p is number => typeof p === 'number');
  const auto = f.kind === 'series' && memory(f, last);
  if (auto) tests.push(own(last, auto));
  const random = [...fits].reverse().find((m) => m.col.method === 're');
  const chosen = random && hausmanTests(f, random);
  if (chosen) tests.push(...chosen.tests.map((t) => own(random!, t)));
  // Проверки нужны каждому столбцу с GMM: у системного и разностного метода они разные
  const gmm = fits.filter((m) => m.gmm);
  for (const m of gmm) tests.push(...gmmTests(m).map((t) => own(m, m === gmm[gmm.length - 1] ? t : { ...t, id: `${t.id}-${fits.indexOf(m) + 1}` })));
  const quantiles = compare(f, fits, cols);
  if (quantiles) tests.push(...quantiles.tests);
  if (last.quant) {
    progress?.('Считаю остальные квантили');
    paths.push(...process(f, last, main(f, last, cols[cols.length - 1])));
  }
  const alone = hingeNote(f, held, fits.length);
  const notes: Note[] = [
    ...(drift.length
      ? [{ level: 'warn' as const, title: 'Связь может быть ложной', text: `Ряды стоят в уровнях и блуждают, а долгосрочной связи между ними не видно (Энгл-Грейнджер, ${pText(Math.max(...drift))}). Тогда регрессия показывает значимость, даже если ряды не связаны. Возьмите изменения вместо уровней или откройте проверку «Долгосрочная связь».` }]
      : fake.includes('short')
        ? [{ level: 'info' as const, title: 'Ложная связь не проверена', text: 'Для проверки на ложную связь (Энгл-Грейнджер) месяцев слишком мало. Если ряды стоят в уровнях и блуждают, регрессия может показать значимость там, где связи нет.' }]
        : []),
    ...(alone ? [alone] : []),
    ...(chosen?.notes ?? []),
    ...gmmNotes(fits),
    ...quantileNotes(f, fits),
    ...modelNotes(f, fits, { vif: fits.flatMap((m) => vifOf(f, m)) }),
  ];
  const model: ModelResult = {
    cols,
    tests,
    // Эти методы предсказывают средние, изменения или квантили, а не обычную величину: с фактом такое не сравнивают
    ...(['be', 'fd', 'gmm', 'qr'].includes(last.col.method) ? {} : { fit: scatter(f, last), gaps: potential(f, spec, last) }),
    ...(paths.length ? { paths } : {}),
    code: codeFor(f, spec, fits),
    data: dataTable(f, fits),
  };
  return {
    title: title(f, spec),
    say: [...shortfall(f, spec, model.gaps), ...(quantiles?.say ?? headline(cols, fits, f, held, study))],
    notes,
    steps: stepInfo(f, spec, fits),
    sources: f.sources,
    method: describe(f, spec, fits, names),
    gaps: [],
    records: f.records,
    model,
  };
}

/** Осталась ли в остатках месячной модели связь с прошлым годом: от этого зависит, каким ошибкам верить */
const YEAR = 12;
function memory(f: Frame, m: Fitted): TestResult | null {
  const take = (v: Float64Array) => Float64Array.from(m.out.used, (r) => v[r]);
  const when = Int32Array.from(m.out.used, (r) => f.time[m.d.rows[r]]);
  const cols = m.d.x.filter((c) => m.out.names.includes(c.name));
  const base = { id: 'bg', h0: 'остатки не связаны со своими значениями за прошлые 12 месяцев' };
  let found: Pick<TestResult, 'name' | 'stat' | 'statName'> & { p: number };
  try {
    if (m.col.method === 'iv') {
      // С инструментами обычная вспомогательная регрессия смешивает связь с прошлым и связь остатков с самой переменной.
      // Поэтому прошлые остатки добавляются в ту же модель с инструментами (Godfrey, 1994)
      const e = m.out.resid;
      // Прошлое по календарю: после пропуска в рядах предыдущая строка это не предыдущий месяц
      const at = new Map(Array.from(when, (t, k) => [t, e[k]]));
      const deep = [...when.keys()].filter((k) => Array.from({ length: YEAR }, (_, l) => when[k] - l - 1).every((t) => at.has(t)));
      const cut = (v: Float64Array) => ((a) => Float64Array.from(deep, (k) => a[k]))(take(v));
      const past = Array.from({ length: YEAR }, (_, l) => ({ name: `past_${l + 1}`, v: Float64Array.from(deep, (k) => at.get(when[k] - l - 1)!) }));
      const again = fit({ y: cut(m.d.y), x: [...cols.map((c) => ({ name: c.name, v: cut(c.v) })), ...past], method: 'iv', endog: [...m.out.hat!.keys()], z: m.d.z.map((c) => ({ name: c.name, v: cut(c.v) })), cov: { kind: 'classic' } });
      const w = jointZero(again.beta, again.vcov, past.map((c) => again.names.indexOf(c.name)).filter((a) => a >= 0), again.df);
      if (!w || w.df1 < YEAR) return null;
      found = { name: 'Автокорреляция остатков, тест Годфри для модели с инструментами', stat: w.stat, statName: `F(${w.df1}, ${fmt(w.df2, 0)})`, p: w.p };
    } else {
      const { lm, p } = breuschGodfrey(m.out.resid, [new Float64Array(m.out.n).fill(1), ...cols.map((c) => take(c.v))], YEAR, when);
      found = { name: 'Автокорреляция остатков, тест Бройша-Годфри', stat: lm, statName: 'χ²(12)', p };
    }
  } catch {
    // Месяцев слишком мало для двенадцати лагов: сама регрессия от этого хуже не становится
    return { ...base, name: 'Автокорреляция остатков, тест Бройша-Годфри', stat: NaN, statName: 'χ²(12)', p: null, say: 'Не считается: для проверки связи с двенадцатью прошлыми месяцами наблюдений мало.', ok: null };
  }
  const { p } = found;
  const safe = m.col.se === 'hac' && m.col.lags !== 0;
  return {
    ...base,
    ...found,
    say: p >= 0.05 ? 'Связь с прошлым не обнаружена.' : safe ? 'Остатки связаны с прошлым. Ошибки Ньюи-Веста, которые здесь выбраны, это учитывают.' : 'Остатки связаны с прошлым, поэтому выбранные стандартные ошибки занижены или завышены. Возьмите ошибки Ньюи-Веста.',
    ok: p >= 0.05 ? true : safe ? null : false,
  };
}

/** Проверка рядов вместо регрессии: тот же ответ, только вместо таблицы коэффициентов тесты и графики. */
function checked(f: Frame, spec: ModelSpec, kind: Check, progress?: Progress): Outcome {
  progress?.('Проверяю ряды');
  const { s, out } = runCheck(kind, f, spec);
  const inSample = f.inside.reduce((t, v) => t + v, 0);
  return {
    title: `${out.title}, ${span(f)}`,
    say: out.say,
    notes: out.notes,
    steps: {
      data: { text: `${capital(span(f))}: ${count(inSample, 'строка', 'строки', 'строк')}, одна строка это месяц` },
      filter: { text: s.lost ? `Не вошло: ${count(s.lost, 'месяц', 'месяца', 'месяцев')} до или после пропуска в рядах` : 'Все строки вошли в расчёт' },
      calc: { text: out.calc },
      view: { text: kind === 'forecast' ? 'Прогноз, проверка на прошлом и точность' : out.cols.length ? 'Проверки, график и таблица долгосрочной связи' : 'Проверки и график' },
    },
    sources: f.sources,
    method: { formulas: out.formulas, where: out.where, text: [`Наблюдение это один месяц, период с ${monthGen(f.period(s.rows[0]))} по ${f.label(s.rows[s.rows.length - 1])} года, всего ${fmt(s.rows.length, 0)}.`, ...out.text], limits: [], refs: out.refs },
    gaps: [],
    records: f.records,
    model: { cols: out.cols, tests: out.tests, paths: out.paths, ...(out.tables ? { tables: out.tables } : {}), code: out.code ?? { py: '', r: '', stata: '' }, data: dataTable(f, [{ d: { rows: s.rows }, col: kind === 'forecast' ? { ...spec.cols[0], x: [] } : spec.cols[0] }]) },
  };
}

/** Синтетический контроль: графики, проверки и веса стран вместо таблицы коэффициентов. */
function twin(f: Frame, spec: ModelSpec, progress?: Progress): Outcome {
  progress?.('Собираю двойника страны');
  const c = control(f, spec, progress);
  const years = c.span[1] - c.span[0] + 1;
  return {
    title: c.title,
    say: c.say,
    notes: [...c.notes, ...(f.late ?? [])],
    steps: {
      data: { text: `${c.span[0]}–${c.span[1]}: ${count(c.rows.length / years, 'страна', 'страны', 'стран')} по годам` },
      filter: { text: c.lost ? `Не вошло из-за пропусков: ${count(c.lost, 'страна', 'страны', 'стран')}` : 'Все страны вошли в расчёт' },
      calc: { text: c.calc },
      view: { text: 'Страна и двойник, разрыв и проверки' },
    },
    sources: f.sources,
    method: { formulas: c.formulas, where: c.where, text: c.text, limits: [], refs: c.refs },
    gaps: [],
    records: f.records,
    model: { cols: [], tests: c.tests, paths: c.paths, tables: c.tables, code: c.code, data: dataTable(f, [{ d: { rows: c.rows }, col: { ...spec.cols[0], x: [] } }]) },
  };
}

const span = (f: Frame) => (f.kind === 'series' ? `${period(monthLabel(f.span[0]))}–${period(monthLabel(f.span[1]))}` : f.span[0] === f.span[1] ? String(f.span[0]) : `${f.span[0]}–${f.span[1]}`);

function title(f: Frame, spec: ModelSpec): string {
  if (spec.event && spec.cols.some((c) => c.x.some((t) => t.v === 'event'))) return `${spec.event.label}: оценка события, ${span(f)}`;
  if (f.kind === 'pairs') return `Гравитационная модель торговли, ${span(f)}`;
  return `${termLabel(f.kind, spec.cols[0].y)}: ${f.kind === 'panel' ? 'модель по странам' : 'модель по месяцам'}, ${span(f)}`;
}

/** Самое важное из последнего столбца, и сразу рядом то, что этот вывод ослабляет. */
function headline(cols: FitColumn[], fits: Fitted[], f: Frame, held: Held[], study?: EventStudy | null): string[] {
  const m = fits[fits.length - 1];
  const c = cols[cols.length - 1];
  const out = main(f, m, c).map((x) => x.say!);
  // Все переменные читаются только вместе: так и говорим, а не молчим
  const joint = out.length ? undefined : c.coefs.find((x) => x.joint);
  if (joint) out.push(`«${joint.label}»: ${low(joint.say!)}`);
  for (const { m: of, h } of held) if (of === m && h.breaks) out.push(sayHinge(f, m, h));
  if (study?.test && !study.test.ok) out.push(study.against ? `Расхождения были ещё до события (${pText(study.test.p!)}), поэтому всё изменение событию приписывать нельзя.` : `Показатель менялся ещё до события (${pText(study.test.p!)}), поэтому всё изменение событию приписывать нельзя.`);
  if (cols.length > 1 && out.length) out.push(`Это по последнему столбцу (${c.method}${m.fe.length ? ' с эффектами' : ''}${new Set(cols.map((x) => x.y)).size > 1 ? `, зависимая переменная «${c.y}»` : ''}).`);
  return out;
}

function stepInfo(f: Frame, spec: ModelSpec, fits: Fitted[]): Outcome['steps'] {
  const n = fits.map((m) => m.out.n);
  const inSample = f.inside.reduce((s, v) => s + v, 0);
  const what = f.kind === 'pairs' ? 'пара стран за год' : f.kind === 'panel' ? 'страна за год' : 'месяц';
  const least = [...fits].sort((a, b) => a.out.n - b.out.n)[0];
  const lost = [
    ...f.lost,
    ...least.d.lost,
    ...(least.out.singletons ? [{ why: 'одни в своей группе эффектов', n: least.out.singletons }] : []),
    ...(least.out.separated ? [{ why: 'нули, которые модель предсказывает точно', n: least.out.separated }] : []),
  ];
  const gone: StepInfo = {
    text: lost.length
      ? `Не вошло: ${lost.slice(0, 3).map((l) => `${fmt(l.n, 0)} (${l.why})`).join(', ')}${lost.length > 3 ? ` и ещё ${fmt(lost.slice(3).reduce((s, l) => s + l.n, 0), 0)}` : ''}`
      : 'Все строки вошли в расчёт',
  };
  const lo = Math.min(...n);
  const hi = Math.max(...n);
  return {
    data: { text: `${capital(span(f))}: ${count(inSample, 'строка', 'строки', 'строк')}, одна строка это ${what}` },
    filter: gone,
    calc: {
      text: `${count(fits.length, 'столбец', 'столбца', 'столбцов')}: ${and([...new Set(fits.map((m) => METHOD[m.col.method]))])}, ${lo === hi ? fmt(lo, 0) : `от ${fmt(lo, 0)} до ${fmt(hi, 0)}`} ${plural(hi, 'наблюдение', 'наблюдения', 'наблюдений')}`,
    },
    view: { text: spec.event && spec.cols.some((c) => c.x.some((t) => parts(t).includes('event'))) ? 'Таблица коэффициентов и отклонения по годам' : 'Таблица коэффициентов' },
  };
}

/** Больше стольких клеток на страницу не отдаём: полная таблица собирается отдельно, когда её скачивают. */
const CELLS = 300_000;

/** Все преобразованные переменные всех столбцов: ключи, потом переменные под латинскими именами. */
function table(f: Frame, fits: { d: { rows: Int32Array }; col: ModelColumn; gmm?: { rows: Int32Array } }[]) {
  const terms = new Map<string, Term>();
  for (const m of fits) for (const t of [m.col.y, ...spread(m.col.x), ...(m.col.instruments ?? [])]) terms.set(codeOf(f, t), t);
  const cols = [...terms].map(([name, t]) => ({ name, v: values(f, t) }));
  const mark = new Uint8Array(f.n);
  for (const m of fits) for (const r of m.gmm?.rows ?? m.d.rows) mark[r] = 1;
  const rows = Int32Array.from({ length: mark.reduce((s, v) => s + v, 0) });
  for (let r = 0, k = 0; r < f.n; r++) if (mark[r]) rows[k++] = r;
  return { keys: f.keys, cols, rows };
}

function dataTable(f: Frame, fits: Parameters<typeof table>[1]): ModelResult['data'] {
  const t = table(f, fits);
  const width = t.keys.length + t.cols.length;
  const n = Math.min(t.rows.length, Math.floor(CELLS / width));
  return {
    cols: [...t.keys.map((k) => k.name), ...t.cols.map((c) => c.name)],
    rows: Array.from({ length: n }, (_, k) => {
      const r = t.rows[k];
      return [...t.keys.map((x) => x.at(r)), ...t.cols.map((c) => (Number.isFinite(c.v[r]) ? c.v[r] : null))];
    }),
    ...(n < t.rows.length ? { total: t.rows.length } : {}),
  };
}

/** Полная таблица данных модели в CSV: на ней код для Python, R и Stata даёт те же числа. */
export async function modelCsv(store: Store, spec: ModelSpec, progress?: Progress): Promise<string[]> {
  const f = await loadFrame(store, spec, progress);
  const { design } = await import('./design');
  const check = f.kind === 'series' ? checkOf(spec.task) : null;
  const one = check && { ...spec.cols[0], ...(check === 'forecast' ? { x: [] } : {}) };
  const t = table(f, one ? [{ d: { rows: lines(f, { ...spec, cols: [one] }).rows }, col: one }] : spec.task === 'synth' ? [{ d: { rows: matrix(f, spec).rows }, col: { ...spec.cols[0], x: [] } }] : spec.cols.map((col) => ({ col, d: design(f, col), ...(col.method === 'gmm' ? { gmm: { rows: known(f, col) } } : {}) })));
  const out = [[...t.keys.map((k) => k.name), ...t.cols.map((c) => c.name)].join(',') + '\n'];
  const PART = 20_000;
  for (let a = 0; a < t.rows.length; a += PART) {
    const part: string[] = [];
    for (let k = a; k < Math.min(a + PART, t.rows.length); k++) {
      const r = t.rows[k];
      part.push([...t.keys.map((x) => x.at(r)), ...t.cols.map((c) => (Number.isFinite(c.v[r]) ? String(c.v[r]) : ''))].join(','));
    }
    out.push(part.join('\n') + '\n');
  }
  return out;
}

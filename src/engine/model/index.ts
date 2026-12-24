import { and, capital, count, fmt, period, plural } from '../format';
import type { Store } from '../data/store';
import { monthLabel } from '../data/series';
import type { FitColumn, ModelResult, Note, Outcome, StepInfo, TestResult } from '../outcome';
import type { ModelColumn, ModelSpec, Term } from '../recipe';
import { codeFor } from './code';
import { codeOf, spread } from './design';
import { estimate, METHOD, toColumn, type Fitted } from './estimate';
import { eventStudy, type EventStudy } from './event';
import { values, type Frame } from './frame';
import { potential, scatter, shortfall } from './gravity';
import { describe } from './method';
import { loadMonths } from './months';
import { modelNotes } from './notes';
import { loadPairs } from './pairs';
import { loadPanel } from './panel';
import { hinge, hingeNote, main, sayHinge, type Hinge } from './robust';
import { pText } from './say';
import { low, parts, reach, termLabel } from './terms';

export { VARS, variable } from './vars';
export { termCode, termLabel } from './terms';

type Progress = (text: string) => void;
type Held = { col: number; m: Fitted; h: Hinge };

const every = (c: ModelColumn): Term[] => [c.y, ...c.x, ...(c.instruments ?? [])];

export async function loadFrame(store: Store, spec: ModelSpec, progress?: Progress): Promise<Frame> {
  const terms = spec.cols.flatMap(every);
  const need = new Set(terms.flatMap(parts));
  const back = Math.max(0, ...terms.map(reach));
  if (spec.data === 'pairs') return loadPairs(store, spec, need, back, progress);
  if (spec.data === 'panel') return loadPanel(store, spec, need, back, progress);
  return loadMonths(store, spec, need, back, progress);
}

/** Считает модель целиком: таблицу, проверки, слова, предупреждения, код и данные. */
export async function runModel(store: Store, spec: ModelSpec, progress?: Progress): Promise<Outcome> {
  const f = await loadFrame(store, spec, progress);
  const names: Record<string, string> = spec.event ? { event: spec.event.label } : {};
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
  const withEvent = [...fits].reverse().find((m) => m.col.x.some((t) => t.v === 'event' && !t.by));
  const study = withEvent && eventStudy(f, spec, withEvent, names);
  if (study) {
    paths.push(study.path);
    if (study.test) tests.push(study.test);
  }
  const held: Held[] = [];
  for (const [k, m] of fits.entries()) {
    if (f.kind === 'pairs' && m !== last) continue;
    for (const x of main(f, m, cols[k])) {
      const h = hinge(f, m, x);
      if (h) held.push({ col: k, m, h });
    }
  }
  const alone = hingeNote(f, held, fits.length);
  const notes: Note[] = [...(alone ? [alone] : []), ...modelNotes(f, spec, fits, { vif: [] })];
  const model: ModelResult = {
    cols,
    tests,
    fit: scatter(f, last),
    gaps: potential(f, spec, last),
    ...(paths.length ? { paths } : {}),
    code: codeFor(f, spec, fits),
    data: dataTable(f, fits),
  };
  return {
    title: title(f, spec),
    say: [...shortfall(f, spec, model.gaps), ...headline(cols, fits, f, held, study)],
    notes,
    steps: stepInfo(f, spec, fits),
    sources: f.sources,
    method: describe(f, spec, fits, names),
    gaps: [],
    records: f.records,
    model,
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
  const out = main(f, m, c).map((x) => (x.say!.startsWith('Связь не видна') ? `«${x.label}»: ${low(x.say!)}` : x.say!));
  for (const { m: of, h } of held) if (of === m && h.breaks) out.push(sayHinge(f, m, h));
  if (study?.test && !study.test.ok) out.push(`Расхождения были ещё до события (${pText(study.test.p!)}), поэтому весь рост событию приписывать нельзя.`);
  if (cols.length > 1 && out.length) out.push(`Это по последнему столбцу (${c.method}${m.fe.length ? ' с эффектами' : ''}).`);
  return out;
}

function stepInfo(f: Frame, spec: ModelSpec, fits: Fitted[]): Outcome['steps'] {
  const n = fits.map((m) => m.out.n);
  const inSample = f.inside.reduce((s, v) => s + v, 0);
  const what = f.kind === 'pairs' ? 'пара стран за год' : f.kind === 'panel' ? 'страна за год' : 'месяц';
  const lost = [...f.lost, ...[...fits].sort((a, b) => a.out.n - b.out.n)[0].d.lost];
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
    view: { text: spec.event ? 'Таблица коэффициентов и отклонения по годам' : 'Таблица коэффициентов' },
  };
}

/** Больше стольких клеток на страницу не отдаём: полная таблица собирается отдельно, когда её скачивают. */
const CELLS = 300_000;

/** Все преобразованные переменные всех столбцов: ключи, потом переменные под латинскими именами. */
function table(f: Frame, fits: { d: { rows: Int32Array }; col: ModelColumn }[]) {
  const terms = new Map<string, Term>();
  for (const m of fits) for (const t of [m.col.y, ...spread(m.col.x), ...(m.col.instruments ?? [])]) terms.set(codeOf(f, t), t);
  const cols = [...terms].map(([name, t]) => ({ name, v: values(f, t) }));
  const mark = new Uint8Array(f.n);
  for (const m of fits) for (const r of m.d.rows) mark[r] = 1;
  const rows = Int32Array.from({ length: mark.reduce((s, v) => s + v, 0) });
  for (let r = 0, k = 0; r < f.n; r++) if (mark[r]) rows[k++] = r;
  return { keys: f.keys, cols, rows };
}

function dataTable(f: Frame, fits: Fitted[]): ModelResult['data'] {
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
  const t = table(f, spec.cols.map((col) => ({ col, d: design(f, col) })));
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

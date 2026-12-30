import { INDICATOR } from './catalog';
import type { Indicator } from './catalog/types';
import { totals, width } from './data/grid';
import { readMacroIndex } from './data/macro';
import { LoadError, NotAvailable, type Store } from './data/store';
import { capital, count, fmt, NBSP } from './format';
import type { Node } from './lang';
import { explain, lagSize, symbolic, type Explained } from './lang/explain';
import { runModel } from './model';
import { EMPTY, offerOnce, sheetNotes } from './notes';
import type { ColumnsResult, Method, Note, Outcome, StepInfo, TableResult } from './outcome';
import type { Params, Recipe, Sheet, TradeBlock } from './recipe';
import { countryLabel } from './refs';
import { mateName } from './catalog/build';
import { sheetCountries, runSheet } from './sheet';
import type { SheetRun } from './sheetrun';
import { countriesPhrase, describeBlock, end, sayTable } from './say';
import { checkGoods, isLong, longNotes, longStore } from './long';
import { damageOf, evenOut } from './unseen';

/** Готовый ответ и лист, из которого он получен: по листу объясняются числа и собираются живые формулы Excel. */
export interface Done {
  outcome: Outcome;
  sheet?: Sheet;
  run?: SheetRun;
}

type Progress = (text: string) => void;

/**
 * Настройки показателя. Ссылку мог собрать человек руками, поэтому разновидность, которой нет, заменяется обычной,
 * а без страны или с группой там, где нужна одна страна, расчёт не начинается.
 */
export function paramsOf(ind: Indicator, given: Partial<Params>): Params {
  const p: Params = { ...ind.defaults, ...given };
  const variant = ind.controls.find((c) => c.k === 'variant');
  if (variant && !variant.options.some((o) => o.id === p.variant)) p.variant = ind.defaults.variant;
  const who = ind.controls.find((c) => c.k === 'countries');
  const base = ind.controls.find((c) => c.k === 'base');
  if (base?.k === 'base' && base.inside && p.base !== undefined) p.base = Math.min(Math.max(p.base, p.years[0]), p.years[1]);
  if (!who) return p;
  if (who.whole && !p.countries.every((c) => c.startsWith('u:'))) throw new NotAvailable('Здесь нужен союз или группа целиком: страна сама с собой не торгует.', 'Выберите группу в списке.');
  if (ind.defaults.countries.length && !p.countries.length) throw new NotAvailable('Страна не выбрана.', 'Выберите её в настройках данных.');
  if (ind.compute && who.max === 1 && p.countries.some((c) => c.includes(':') || c === 'all')) throw new NotAvailable('Здесь нужна одна страна, а выбрана группа.', 'Выберите страну из списка.');
  return p;
}

/** Файлы мировой торговли лежат по годам. Нет файла года, значит, нет и данных за этот год. */
const yearMissing = (e: unknown): number | null => (e instanceof LoadError && e.status === 404 ? Number(/^baci\/.*\/(\d{4})\.parquet$/.exec(e.path)?.[1] ?? NaN) || null : null);

export function indicatorOf(id: string): Indicator {
  const ind = INDICATOR.get(id);
  if (!ind) throw new NotAvailable('Такого показателя в каталоге нет.', 'Выберите другой в списке показателей.');
  return ind;
}

/** Считает рецепт целиком: по тому ряду BACI, который в нём записан. */
export async function runRecipe(store: Store, r: Recipe, progress?: Progress): Promise<Done> {
  checkGoods(r);
  if (!isLong(r)) return calculate(store, r, progress);
  const long = longStore(store);
  const d = await calculate(long, r, progress);
  if (!d.outcome.sources.includes('baci')) return d;
  const notes = [...d.outcome.notes, ...(await longNotes(long, r, d.outcome.sources, store))];
  const rank = { stop: 0, warn: 1, info: 2 };
  return { ...d, outcome: { ...d.outcome, long: true, notes: offerOnce(notes.sort((a, b) => rank[a.level] - rank[b.level])) } };
}

async function calculate(store: Store, r: Recipe, progress?: Progress): Promise<Done> {
  if (r.mode === 'model') {
    const o = await runModel(store, r.model, progress);
    return { outcome: { ...o, auto: o.title, title: r.title || o.title } };
  }
  if (r.mode === 'formula') return fromSheet(store, r.sheet, { title: r.title || `Своя формула: ${r.sheet.expr}`, auto: `Своя формула: ${r.sheet.expr}` }, progress);
  const ind = indicatorOf(r.id);
  const p = paramsOf(ind, r.p);
  if (ind.sheet) return fromSheet(store, { ...ind.sheet(p), ...(p.long ? { long: true } : {}) }, { title: r.title || titleOf(ind, p), auto: titleOf(ind, p), ind, p }, progress);
  progress?.('Загружаю данные и считаю');
  const s = await ind.compute!(store, p).catch((e: unknown) => {
    const year = yearMissing(e);
    throw year ? new NotAvailable(`Данных о мировой торговле за ${year} год нет.`, 'Выберите годы, за которые есть данные BACI.') : e;
  });
  const none = s.table ? s.table.y.every(Number.isNaN) : !!s.columns && !s.columns.rows.length && !s.nothing;
  const own = none ? ['За выбранные годы данных нет.'] : [...(ind.say?.(s, p) ?? []), ...(s.blind ?? [])];
  const said = own.length || !s.table ? own : sayTable(s.table, s.broken);
  return {
    outcome: {
      title: r.title || titleOf(ind, p),
      auto: titleOf(ind, p),
      say: said,
      notes: none && !s.notes.some((x) => x.level === 'stop') ? [EMPTY, ...s.notes] : s.notes,
      steps: { data: { text: '' }, filter: { text: '' }, calc: { text: '' }, view: { text: rowsText(s) }, ...s.steps },
      sources: ind.sources,
      method: methodOf(ind, p, stepsText(s.steps)),
      bands: bandsOf(ind, p),
      gaps: [],
      records: s.records,
      table: s.table,
      columns: s.columns,
    },
  };
}

/** Отбор по партнёрам меняет ответ, поэтому он должен быть виден в заголовке. У индекса он уже там. */
function titleOf(ind: Indicator, p: Params): string {
  const title = ind.title(p);
  if (ind.id === 'index' || !ind.controls.some((c) => c.k === 'partners')) return title;
  const only = mateName(p);
  if (only) return `${title}. Партнёры: ${only}`;
  const out = p.exceptPartners ?? [];
  return out.length ? `${title}. Без партнёров: ${countryLabel(out[0])}${out.length > 1 ? ` и ещё ${out.length - 1}` : ''}` : title;
}

const bandsOf = (ind: Indicator, p: Params) => (ind.bandsFor ? ind.bandsFor(p) : ind.bands);

const stepsText = (s: Partial<Record<string, StepInfo>> = {}) => ['data', 'filter', 'calc'].flatMap((k) => (s[k]?.text ? [end(s[k].text)] : []));

const methodOf = (ind: Indicator, p: Params, text: string[]): Method => {
  const { formula, where } = { ...{ formula: ind.formula, where: ind.where }, ...ind.formulaFor?.(p) };
  return { formulas: [{ f: formula }], where, text, limits: ind.limits, refs: ind.refs };
};

const rowsText = (s: { table?: TableResult; columns?: ColumnsResult }) => {
  const n = s.table?.rows.length ?? s.columns?.rows.length ?? 0;
  return count(n, 'строка', 'строки', 'строк');
};

const span = ([a, b]: [number, number]) => (a === b ? String(a) : `${a}–${b}`);

const BACKWARD = new Set(['ЛАГ', 'РАЗНОСТЬ', 'РОСТ', 'СКОЛЬЗ', 'CAGR', 'ФИШЕР', 'ЛАСПЕЙРЕС', 'ПААШЕ', 'СОПОСТ', 'ФИЗОБЪЁМ']);
/** Сами данные есть, а ответа нет, потому что ряд короче отрезка, на который смотрит назад «РОСТ» или «ЛАГ» */
function startsLate(run: SheetRun): boolean {
  const back: Extract<Node, { t: 'call' }>[] = [];
  const walk = (x: Node): void => {
    if (x.t === 'call') (BACKWARD.has(x.f) && back.push(x), x.args.forEach(walk));
    else if (x.t === 'bin') (walk(x.a), walk(x.b));
    else if (x.t === 'neg' || x.t === 'pct') walk(x.a);
  };
  [run.root, ...Object.values(run.calc)].forEach(walk);
  if (!run.runs.some((r) => Object.values(r.env).some((v) => v.y.some(Number.isFinite)))) return false;
  // Если пара периодов для сравнения нашлась, ответа нет по другой причине: например, база ноль или ряд постоянный
  return back.some((n) => run.runs.every((r) => {
    const v = r.memo.get(n.args[0]);
    if (!v) return true;
    const k = n.f === 'СКОЛЬЗ' ? (r.memo.get(n.args[1])?.y[0] ?? 1) - 1 : ['ЛАГ', 'РАЗНОСТЬ', 'РОСТ'].includes(n.f) ? lagSize(n, v, r.memo) : 1;
    const w = width(v);
    return !v.y.some((x, i) => i % w >= k && Number.isFinite(x) && Number.isFinite(v.y[i - k]));
  }));
}

async function fromSheet(store: Store, sheet: Sheet, about: { title: string; auto: string; ind?: Indicator; p?: Params }, progress?: Progress): Promise<Done> {
  const run = await runSheet(store, sheet, progress);
  const [notes, macro] = await Promise.all([sheetNotes(store, sheet, run), readMacroIndex(store).catch(() => undefined)]);
  const { ind, p } = about;
  const { table } = run;
  const single = run.runs.length === 1 && run.runs[0].id ? run.runs[0].id : undefined;
  const used = sheet.blocks.filter((b) => b.kind !== 'calc' && run.runs[0].env[b.id.toUpperCase()]);
  const words = used.map((b) => describeBlock(b, single, macro));
  const text = [
    used.length === 1 ? `Взяли ${words[0]}.` : `Взяли ${words.map((w, i) => `${used[i].id}: ${w}`).join('; ')}.`,
    ...sheet.blocks.flatMap((b) => (b.kind === 'calc' ? [`Промежуточный расчёт ${b.id}: ${b.name ? `${b.name}, ` : ''}${b.expr}.`] : [])),
    `Ответ это ${sheet.expr}${table.axis.kind === 'none' ? '' : `, отдельно за каждый ${table.axis.kind === 'year' ? 'год' : 'месяц'}`}${run.runs.length > 1 ? ` и для каждой из ${fmt(run.runs.length, 0)} стран` : ''}.`,
  ];
  const method: Method = ind
    ? methodOf(ind, p!, text)
    : {
        formulas: [{ f: symbolic(run.root, run.runs[0].env) }, ...Object.entries(run.calc).map(([id, n]) => ({ title: `Блок ${id}`, f: symbolic(n, run.runs[0].env) }))],
        where: used.map((b, i): [string, string] => [b.id, words[i]]),
        text,
        limits: [],
        refs: [],
      };
  const damage = await damageOf(store, run, sheet.years);
  const alone = table.axis.kind !== 'none' && table.y.every(Number.isNaN) && startsLate(run);
  const main = ind?.say ? [] : alone ? [table.axis.kind === 'month' ? 'Сравнивать не с чем: для такого расчёта нужны и более ранние месяцы. Начните ряд раньше.' : 'Сравнивать не с чем: для такого расчёта нужен и более ранний год. Начните ряд раньше.'] : sayTable(table, damage.broken, damage.absent);
  const said = ind?.say?.({ table, broken: damage.broken }, p!) ?? [...main, ...(await evenOut(store, sheet, table, damage, main))];
  return {
    sheet,
    run,
    outcome: {
      title: about.title,
      auto: about.auto,
      say: said,
      notes: [...(ind ? [...own(ind, p!, table), ...(ind.notes?.(run, p!) ?? [])] : []), ...notes],
      steps: sheetSteps(sheet, run, words),
      sources: run.sources,
      method,
      bands: ind && bandsOf(ind, p!),
      gaps: run.gaps,
      records: run.records,
      table,
    },
  };
}

/** Предупреждения, которые относятся к самому показателю, а не к данным. */
function own(ind: Indicator, _p: Params, table: TableResult): Note[] {
  if (ind.group !== 'special' || table.unit.k !== 'ratio' || !table.rows.length) return [];
  const w = table.axis.labels.length;
  let big = 0;
  for (let i = 0; i < table.rows.length; i++) if (table.y[(i + 1) * w - 1] > 100) big++;
  return big ? [{ level: 'info', title: 'Очень большие значения индекса', text: `У ${count(big, 'строки', 'строк', 'строк')} индекс больше 100: этого товара в мировой торговле мало, поэтому даже небольшой вывоз даёт огромное преимущество. Смотрите рядом и на объём в долларах.` }] : [];
}

function sheetSteps(sheet: Sheet, run: SheetRun, words: string[]): Outcome['steps'] {
  const first = run.runs[0];
  const main = sheet.blocks.find((b) => b.kind !== 'calc' && first.env[b.id.toUpperCase()]);
  const val = main && first.env[main.id.toUpperCase()];
  const spark = val && width(val) > 2 ? Array.from(totals(val)) : undefined;
  const n = sheetCountries(sheet.countries).length;
  const trade = sheet.blocks.filter((b): b is TradeBlock => b.kind === 'trade' && !!first.env[b.id.toUpperCase()]);
  const goods = [...new Set(trade.flatMap((b) => [...b.products, ...b.exceptProducts]))];
  const { table } = run;
  const w = table.axis.labels.length;
  return {
    data: {
      text: `${capital(words.slice(0, 2).join('; '))}${words.length > 2 ? ` и ещё ${count(words.length - 2, 'набор', 'набора', 'наборов')}` : ''}${run.records ? `. Сложено ${count(run.records, 'запись', 'записи', 'записей')}` : ''}`,
      ...(spark ? { spark } : {}),
    },
    filter: { text: `${span(sheet.years)}${trade.length ? `, ${goods.length ? count(goods.length, 'отбор по товару', 'отбора по товарам', 'отборов по товарам') : 'все товары'}` : ''}${first.id && run.runs.length > 1 ? `, ${countriesPhrase(sheet.countries)}` : ''}${n > run.runs.length && first.id ? `. Без данных: ${n - run.runs.length}` : ''}` },
    calc: { text: `${count(table.rows.length, 'строка', 'строки', 'строк')}${NBSP}× ${w > 1 ? count(w, table.axis.kind === 'month' ? 'месяц' : 'год', table.axis.kind === 'month' ? 'месяца' : 'года', table.axis.kind === 'month' ? 'месяцев' : 'лет') : 'одно число'}` },
    view: { text: rowsText({ table }) },
  };
}

/** Как получилось число: строка ответа и период. */
export function explainPoint(d: Done, rowId: string, period: string): Explained {
  if (!d.run) throw new NotAvailable('Это число получено алгоритмом из многих шагов.', 'Порядок расчёта смотрите в разделе «Методика».');
  const { runs, root, table } = d.run;
  const row = table.rows.find((r) => r.id === rowId);
  if (!row) throw new NotAvailable('Такой строки в ответе нет.');
  const own = runs.find((r) => r.id === (row.country ?? '')) ?? runs[0];
  const t = own.value.axis.labels.indexOf(period);
  if (t < 0) throw new NotAvailable('За этот период данных ещё нет.');
  return explain(root, own.env, row.item ?? 'total', t, own.memo);
}

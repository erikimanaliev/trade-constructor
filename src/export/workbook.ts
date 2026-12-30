import { refLink } from '@/engine/catalog/refs';
import { alive, width, type Dimension, type Item } from '@/engine/data/grid';
import { date as day, fmt, period, plural } from '@/engine/format';
import { toPlain } from '@/engine/formula';
import { normalizeId, print, refs, type Node } from '@/engine/lang';
import { excelFormula, excelPriceSums, HOLE, type ExcelContext, type PriceSheet, type Sheets } from '@/engine/lang/excel';
import { CUT, priceSums, startOf } from '@/engine/lang/functions';
import type { ColumnsResult, Outcome, TableResult } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import type { CountryRun, SheetRun } from '@/engine/sheetrun';
import { scaleOf, type Unit } from '@/engine/unit';
import { wishOf } from '@/pages/build/wish';
import { barsOf, choose, kindOf, restOf } from '@/ui/view';
import { checked, gost } from './bib';
import { CODE, EMPTY, HEAD, HEAD_R, HEAD_W, LEVEL, LINK, look, MONO, numberFormat, Pen, SUB, TEXT, TITLE, type Look } from './cells';
import { DIM, unitText } from './describe';
import { gapText, LEVEL_SAY, paperOf, type Paper } from './paper';
import { citeModel, type ExportMeta } from './sources';
import { REST, SERIES } from './theme';
import { addr, column, NA, quoteSheet, Sheet, sheetName, type Cell, type Chart, type Series } from './xlsx';

/**
 * Книги Excel. Ответ стоит живыми формулами к листам с данными: человек меняет число и видит, что получится.
 * Рядом с каждой формулой лежит посчитанное сайтом значение, поэтому файл читается и там, где формулы не считают.
 */
export interface Book {
  sheets: Sheet[];
  /** Сколько чисел ответа записано формулой */
  live: number;
  /** Сколько чисел ответа записано без формулы */
  fixed: number;
}

/** Больше чисел на листах данных не кладём: книга начинает открываться по полминуты. */
const CELLS = 400_000;
/** Сколько ячеек Excel согласен перечитать ради одной таблицы и не задуматься надолго */
const WORK = 150_000_000;
/** Короткий список пропусков помещается на первый лист, длинный получает свой */
const FEW_GAPS = 10;
const GAPS = 'Пропуски';
const ABOUT = 'О расчёте';
const ANSWER = 'Результат';

// ---------- Общее ----------
const n = (v: number, one: string, few: string, many: string) => `${fmt(v, 0)} ${plural(v, one, few, many)}`;
const codeText = (id: string) => (id === 'total' ? undefined : id.replace(/^u:(.+)$/, (_, g: string) => g.toUpperCase()));
const heading = (labels: string[]) => labels.map((l) => period(l) || 'Значение');

export function newSheet(name: string, used: Set<string>, opt: Sheet['opt'] = {}): Sheet {
  return new Sheet(sheetName(name, used), opt);
}

/** Сколько ячеек читает одна формула. Попарные сравнения читают таблицу по разу на каждую строку. */
function reads(f: string): number {
  let cells = 0;
  let rows = 0;
  for (const m of f.matchAll(/\$(\d+):[A-Z]+\$(\d+)/g)) {
    rows = Number(m[2]) - Number(m[1]) + 1;
    cells += rows;
  }
  return f.includes('TRANSPOSE') ? rows * cells : cells;
}

// ---------- Листы с данными ----------
interface Data {
  sheets: Sheet[];
  /** Адреса блоков и индексов цен для каждой страны расчёта */
  ctx: ExcelContext[];
  names: Map<string, string>;
}

const PRICE: Record<string, 'L' | 'P' | 'F'> = { ФИШЕР: 'F', ЛАСПЕЙРЕС: 'L', ПААШЕ: 'P', СОПОСТ: 'F', ФИЗОБЪЁМ: 'F' };
/** Данные начинаются под шапкой, шапка стоит в четвёртой строке */
const TOP = 4;

/** Раскладывает блоки по листам. null: данных больше предела. */
function dataSheets(run: SheetRun, paper: Paper, used: Set<string>, cap: number): Data | null {
  const runs = run.runs;
  const env = runs[0].env;
  const ids = run.blocks.map((b) => normalizeId(b.id)).filter((id) => env[id]);
  const shared = (id: string): boolean => runs.length === 1 || (run.calc[id] ? [...refs(run.calc[id])].every(shared) : runs.every((r) => r.env[id] === env[id]));
  const order = rowOrder(runs, ids, shared);
  const rowsOf = (id: string, k: number): Item[] => order(k, env[id].dim) ?? [{ id: 'total', label: '' }];
  const groups = (id: string) => (shared(id) ? [0] : runs.map((_, k) => k));
  // Месяцы у стран кончаются в разное время, а шапка у листа одна: в ней все периоды, какие есть хотя бы у одной
  const labelsOf = (id: string): string[] => {
    const all = groups(id).map((k) => runs[k].env[id].axis.labels);
    return all.every((l) => l.join() === all[0].join()) ? all[0] : [...new Set(all.flat())].sort();
  };

  const size = ids.reduce((s, id) => s + groups(id).reduce((x, k) => x + rowsOf(id, k).length, 0) * labelsOf(id).length, 0);
  if (size > cap) return null;

  // Сначала места всех таблиц, потом числа: формулы одних листов ссылаются на другие
  const places: Sheets[] = runs.map(() => ({}));
  const sheets = new Map<string, Sheet>();
  for (const id of ids) {
    const v = env[id];
    const total = v.dim === 'total';
    const labels = labelsOf(id);
    const lead = total ? 2 : shared(id) ? 2 : 3;
    const s = newSheet(`${run.calc[id] ? 'Формула' : 'Данные'} ${id}`, used, { widths: [...(lead === 3 ? [22] : []), total ? 30 : 44, 9, ...labels.map(() => 12)], freeze: [TOP, lead], head: TOP });
    sheets.set(id, s);
    const col = new Map(labels.map((l, t) => [l, column(lead + 1 + t)]));
    const summed = !total && (!run.calc[id] || v.unit.k === 'money' || v.unit.k === 'tons');
    let row = TOP + 1;
    for (const k of groups(id)) {
      const items = rowsOf(id, k);
      const has = new Set(runs[k].env[id].items.map((i) => i.id));
      const place = { name: s.name, first: row, last: row + items.length - 1, row: new Map(items.flatMap((x, i) => (has.has(x.id) ? [[x.id, row + i] as const] : []))), blank: new Map(items.flatMap((x, i) => (has.has(x.id) ? [] : [[x.id, row + i] as const]))), col, ...(summed ? { sum: row + items.length + 1 } : {}) };
      for (const j of shared(id) ? runs.keys() : [k]) places[j][id] = place;
      row += total ? 1 : items.length + (summed ? 3 : 1);
    }
  }
  const ctx = runs.map((r, k): ExcelContext => ({ sheets: places[k], env: r.env, memo: r.memo, prices: new Map(), calc: run.calc }));
  const prices = priceSheet(run, ctx, used);

  for (const id of ids) {
    const s = sheets.get(id)!;
    const v0 = env[id];
    const labels = labelsOf(id);
    const calc = run.calc[id];
    const line = paper.blocks.find((b) => b.id === id)!;
    const total = v0.dim === 'total';
    const own = !shared(id);
    const all = groups(id).map((k) => runs[k].env[id]);
    const style = look(numberFormat(v0.unit, all.length === 1 ? all[0].y : Float64Array.from(all.flatMap((v) => Array.from(v.y)))));
    const lead = [...(own && !total ? ['Страна'] : []), total && (own || runs[0].id) ? 'Страна' : DIM[v0.dim], 'Код'];
    s.set(1, 1, { v: `${s.name}: ${calc ? line.expr : line.text}`, s: TITLE });
    s.set(2, 1, { v: [calc && line.text !== `Промежуточная формула ${id}` ? line.text : '', `Единица: ${line.unit}`].filter(Boolean).join('. '), s: SUB });
    lead.forEach((x, i) => s.set(TOP, i + 1, { v: x, s: HEAD }));
    heading(labels).forEach((x, t) => s.set(TOP, lead.length + 1 + t, { v: x, s: HEAD_R }));

    let plain = 0;
    let grey = false;
    for (const k of groups(id)) {
      const v = runs[k].env[id];
      const w = width(v);
      /** Какой столбец блока стоит под этим периодом шапки, -1: у этой страны периода нет */
      const under = labels.map((l) => (v.axis.kind === 'none' ? 0 : v.axis.labels.indexOf(l)));
      const at = new Map(v.items.map((x, i) => [x.id, i]));
      const place = places[k][id];
      const put = writer(calc, ctx[k], style, v.items.length * labels.length * groups(id).length);
      rowsOf(id, k).forEach((x, i) => {
        const row = place.first + i;
        const name = total ? { label: own || runs[0].id ? runs[k].label : line.text, id: own || runs[0].id ? runs[k].id : 'total' } : x;
        [...(own && !total ? [runs[k].label] : []), name.label].forEach((t, c) => s.set(row, c + 1, { v: t }));
        s.set(row, lead.length, { v: codeText(name.id), s: CODE });
        const r = at.get(x.id);
        under.forEach((t, to) => {
          const c = lead.length + 1 + to;
          if (t < 0) return void s.set(row, c, { v: null, s: EMPTY });
          const y = r === undefined ? v.rest[t] : v.y[r * w + t];
          // Сальдо без торговли: клетка пустая, чтобы не спутать его с настоящим нулём
          if (!calc && v.on && r !== undefined && !alive(v, r * w + t)) return;
          if (Number.isNaN(y)) {
            s.set(row, c, r === undefined ? { v: null, s: EMPTY } : calc ? { ...put(x.id, t, y), v: HOLE } : { v: HOLE, s: EMPTY });
            grey = true;
          } else if (r !== undefined) {
            const cell = put(x.id, t, y);
            if (calc && !cell.f) plain++;
            s.set(row, c, cell);
          }
        });
      });
      if (place.sum) {
        const label = lead.length === 3 ? 2 : 1;
        if (label === 2) s.set(place.sum, 1, { v: runs[k].label, s: style.liveSum });
        s.set(place.sum, label, { v: 'Сумма', s: style.liveSum });
        under.forEach((t, to) => {
          const c = lead.length + 1 + to;
          let y = NaN;
          for (let r = 0; t >= 0 && r < v.items.length; r++) if (!Number.isNaN(v.y[r * w + t])) y = (Number.isNaN(y) ? 0 : y) + v.y[r * w + t];
          s.set(place.sum!, c, Number.isNaN(y) ? { v: null, s: EMPTY } : { v: y, f: `SUM(${addr(place.first, c)}:${addr(place.last, c)})`, s: style.liveSum });
        });
      }
    }
    const last = lead.length + labels.length;
    Object.assign(s.opt, { filter: `A${TOP}:${addr(s.rows.length, last)}`, texts: textCells(lead.length, last, TOP, s.rows.length) });
    const hints = [
      calc ? (plain ? `${n(plain, 'клетка записана готовым числом', 'клетки записаны готовыми числами', 'клеток записаны готовыми числами')} (синие): в Excel нет подходящей функции или пересчёт занял бы слишком много времени.` : 'Числа считаются формулами по листам с данными.') : 'Синие числа это исходные данные: их можно менять, ответ пересчитается.',
      !calc && !total && v0.rest.includes(0) ? 'Пустая клетка: торговли не было.' : '',
      grey ? 'Серая клетка: данных нет.' : '',
    ];
    s.set(3, 1, { v: hints.filter(Boolean).join(' '), s: SUB });
  }
  return { sheets: [...sheets.values(), ...(prices ? [prices] : [])], ctx, names: new Map([...sheets].map(([id, s]) => [id, s.name])) };
}

/** Годы в шапке и коды товаров записаны текстом нарочно */
const textCells = (code: number, last: number, head: number, end: number) => `${addr(head, code + 1)}:${addr(head, last)} ${addr(head + 1, code)}:${addr(end, code)}`;

/**
 * Порядок строк для каждой разбивки, сначала крупные. У всех блоков он один: формула вида СУММА(A * B) складывает
 * столбцы двух листов построчно. Если блок общий на все страны, порядок тоже общий на все страны.
 */
function rowOrder(runs: CountryRun[], ids: string[], shared: (id: string) => boolean): (k: number, dim: Dimension) => Item[] | null {
  const union = (list: CountryRun[], dim: Dimension): Item[] => {
    const seen = new Map<string, { item: Item; rank: number; size: number }>();
    ids.forEach((id, rank) => {
      for (const v of new Set(list.map((r) => r.env[id]))) {
        if (v.dim !== dim) continue;
        const w = width(v);
        let t = w - 1;
        while (t > 0 && v.items.every((_, i) => Number.isNaN(v.y[i * w + t]))) t--;
        v.items.forEach((item, i) => {
          const y = v.y[i * w + t] || 0;
          const old = seen.get(item.id);
          if (!old) seen.set(item.id, { item, rank, size: y });
          else if (old.rank === rank) old.size += y;
        });
      }
    });
    return [...seen.values()].sort((a, b) => a.rank - b.rank || b.size - a.size).map((x) => x.item);
  };
  const cache = new Map<string, Item[]>();
  return (k, dim) => {
    if (dim === 'total') return null;
    const common = runs.length > 1 && ids.some((id) => runs[0].env[id].dim === dim && shared(id));
    const key = common ? dim : `${dim}|${k}`;
    let list = cache.get(key);
    if (!list) cache.set(key, (list = union(common ? runs : [runs[k]], dim)));
    return list;
  };
}

/** Делает ячейку ответа или промежуточной формулы. Если таблица слишком тяжёлая для Excel, пишет числа. */
function writer(node: Node | undefined, ctx: ExcelContext | undefined, style: Look, cells: number): (item: string, t: number, v: number) => Cell {
  let heavy: boolean | undefined;
  return (item, t, v) => {
    const x = node && ctx && !heavy ? excelFormula(node, ctx, item, t) : null;
    if (x) heavy ??= reads(x.f) * cells > WORK;
    // Ответа нет, но формула есть: исправят данные, и он появится
    if (Number.isNaN(v)) return x && !heavy ? { v: HOLE, f: `IFERROR(${x.f},"${HOLE}")`, ...(x.array ? { array: true } : {}), s: { ...style.live, ...EMPTY } } : { v: null, s: EMPTY };
    return x && !heavy ? { v, f: `IFERROR(${x.f},"${HOLE}")`, ...(x.array ? { array: true } : {}), s: style.live } : { v, s: style.fixed };
  };
}

// ---------- Индекс цен ----------
const walk = (x: Node, f: (x: Node) => void): void => {
  f(x);
  if (x.t === 'call') x.args.forEach((a) => walk(a, f));
  else if (x.t === 'bin') (walk(x.a, f), walk(x.b, f));
  else if (x.t === 'neg' || x.t === 'pct') walk(x.a, f);
};

/** Цепной индекс не помещается в одну ячейку, поэтому его шаги лежат отдельно: четыре суммы, звено, уровень. */
function priceSheet(run: SheetRun, ctx: ExcelContext[], used: Set<string>): Sheet | null {
  const calls: Extract<Node, { t: 'call' }>[] = [];
  for (const root of [...Object.values(run.calc), run.root]) walk(root, (x) => x.t === 'call' && PRICE[x.f] && calls.push(x));
  const fits = calls.filter(({ args: [v, q, cut] }) => v.t === 'ref' && q.t === 'ref' && (!cut || cut.t === 'num') && ctx[0].env[v.id].axis.labels.join() === ctx[0].env[q.id].axis.labels.join());
  if (!fits.length) return null;
  const longest = Math.max(...fits.map((x) => width(ctx[0].memo.get(x.args[0])!)));
  const s = newSheet('Индекс цен', used, { widths: [44, 26, ...Array.from({ length: longest }, () => 12)], freeze: [0, 2] });
  const pen = new Pen(s);
  pen.line({ v: 'Индекс цен по шагам', s: TITLE });
  pen.line({ v: 'Цена товара это стоимость, делённая на вес. В расчёт входят товары, у которых стоимость и вес известны в обоих соседних периодах.', s: SUB });
  run.runs.forEach((r, k) => {
    const done = new Map<string, PriceSheet>();
    for (const x of fits) {
      const [a, b, c] = x.args as [Extract<Node, { t: 'ref' }>, Extract<Node, { t: 'ref' }>, Node | undefined];
      const kind = PRICE[x.f];
      const cut = c?.t === 'num' ? c.v : CUT;
      const key = `${kind}|${a.id}|${b.id}|${cut}`;
      if (!done.has(key)) done.set(key, priceBlock(pen, r, ctx[k], x, a.id, b.id, kind, cut, run.runs.length > 1));
      ctx[k].prices!.set(x, done.get(key)!);
    }
  });
  return s;
}

function priceBlock(pen: Pen, r: CountryRun, ctx: ExcelContext, x: Node, a: string, b: string, kind: 'L' | 'P' | 'F', cut: number, named: boolean): PriceSheet {
  const [v, q] = [ctx.env[a], ctx.env[b]];
  const [pv, pq] = [ctx.sheets[a], ctx.sheets[b]];
  const labels = v.axis.labels;
  const range = (p: typeof pv, l: string) => `${quoteSheet(p.name)}!${p.col.get(l)}$${p.first}:${p.col.get(l)}$${p.last}`;
  pen.skip();
  pen.line({ v: `${print(x)}${named ? `, ${r.label}` : ''}`, s: HEAD }, { v: 'Что это', s: HEAD }, ...heading(labels).map((l) => ({ v: l, s: HEAD_R })));
  const start = pen.row + 1;
  const fisher = kind === 'F' ? 1 : 0;
  const at = { p0q0: start, p1q0: start + 1, p0q1: start + 2, p1q1: start + 3, all: start + 4, L: start + 5, P: start + 6, link: fisher ? start + 7 : kind === 'L' ? start + 5 : start + 6 };
  const level = start + 7 + fisher;
  const cover = level + 1;
  const big = look('#,##0').live;
  const ratio = look('0.0000').live;
  const rows: [string, string, Cell[]][] = [
    ['Стоимость прошлого периода', 'Σ p₀·q₀', []],
    ['Прошлые количества по новым ценам', 'Σ p₁·q₀', []],
    ['Новые количества по прошлым ценам', 'Σ p₀·q₁', []],
    ['Стоимость текущего периода', 'Σ p₁·q₁', []],
    ['Вся стоимость текущего периода', 'вместе с несопоставимыми', []],
    ['Звено Ласпейреса', 'Σ p₁·q₀ / Σ p₀·q₀', []],
    ['Звено Пааше', 'Σ p₁·q₁ / Σ p₀·q₁', []],
    ...(fisher ? ([['Звено Фишера', 'корень из их произведения', []]] as [string, string, Cell[]][]) : []),
    ['Индекс, первый период равен 100', 'прошлый индекс × звено', []],
    ['Доля сопоставимых товаров', 'в стоимости периода', []],
  ];
  const known = priceSums(v, q, cut);
  let index = startOf(v, q);
  labels.forEach((l, t) => {
    const c = column(3 + t);
    // «н/д» в столбце сломало бы перемножение: тогда текст в формуле заменяется нулём, а она становится формулой массива
    const holes = v.items.length <= 3000 || [v, q].some((x) => x.items.some((_, i) => Number.isNaN(x.y[i * labels.length + t - 1]) || Number.isNaN(x.y[i * labels.length + t])));
    const money = (y: number, f: string): Cell => ({ v: y, f, ...(holes ? { array: true } : {}), s: big });
    const cell = (y: number, f: string, s: Cell['s']): Cell => ({ v: Number.isFinite(y) ? y : HOLE, f: `IFERROR(${f},"${HOLE}")`, s });
    if (!t) {
      // Сто процентов стоят, только если в первом периоде есть хоть один товар с ценой: сотрут его, индексу начинаться не с чего
      const has = (p: typeof pv) => `IF(ISNUMBER(${range(p, l)}),${range(p, l)},0)`;
      const base: Cell = { v: Number.isNaN(index) ? HOLE : index, f: `IF(SUM((${has(pv)}>0)*(${has(pq)}>0))>0,100,"${HOLE}")`, array: true, s: look('#,##0.0').live };
      rows.forEach(([name, , list]) => list.push(name.startsWith('Индекс,') ? base : { v: null }));
      return;
    }
    const y = known[t];
    const col = (p: typeof pv, l: string) => (holes ? `IF(ISNUMBER(${range(p, l)}),${range(p, l)},0)` : range(p, l));
    const f = excelPriceSums(col(pv, labels[t - 1]), col(pv, l), col(pq, labels[t - 1]), col(pq, l), cut, range(pv, l));
    const L = y.p1q0 / y.p0q0;
    const P = y.p1q1 / y.p0q1;
    const link = kind === 'L' ? L : kind === 'P' ? P : Math.sqrt(L * P);
    index *= link;
    const list = [
      money(y.p0q0, f.p0q0),
      money(y.p1q0, f.p1q0),
      money(y.p0q1, f.p0q1),
      money(y.p1q1, f.p1q1),
      money(y.all, f.all),
      cell(L, `${c}${at.p1q0}/${c}${at.p0q0}`, ratio),
      cell(P, `${c}${at.p1q1}/${c}${at.p0q1}`, ratio),
      ...(fisher ? [cell(link, `SQRT(${c}${at.L}*${c}${at.P})`, ratio)] : []),
      cell(index, `${column(2 + t)}${level}*${c}${at.link}`, look('#,##0.0').live),
      cell(y.p1q1 / y.all, `${c}${at.p1q1}/${c}${at.all}`, look('0.0%').live),
    ];
    list.forEach((x, i) => rows[i][2].push(x));
  });
  for (const [name, what, list] of rows) pen.line({ v: name }, { v: what, s: SUB }, ...list);
  return { name: pen.sheet.name, level, cover, col: new Map(labels.map((l, t) => [l, column(3 + t)])) };
}

// ---------- Ответ ----------
interface Answer {
  sheet: Sheet;
  /** Строка первого ответа и столбец первого числа */
  row: number;
  col: number;
  live: number;
  fixed: number;
}

/** Шапка таблицы с ответом стоит в пятой строке */
const HEAD_AT = 5;

function answerSheet(o: Outcome, t: TableResult, used: Set<string>, lead: string[], names: (i: number) => (string | undefined)[], make: (i: number, t: number, v: number) => Cell, why?: string): Answer {
  const w = t.axis.labels.length;
  const s = newSheet(ANSWER, used, { widths: [...lead.slice(0, -1).map((x) => (x === DIM.product ? 44 : 30)), 9, ...t.axis.labels.map(() => 12)], freeze: [HEAD_AT, lead.length], head: HEAD_AT, tab: SERIES[2] });
  s.set(1, 1, { v: o.title, s: TITLE });
  s.set(2, 1, { v: `Единица: ${unitText(t.unit)}`, s: SUB });
  lead.forEach((x, i) => s.set(HEAD_AT, i + 1, { v: x, s: HEAD }));
  heading(t.axis.labels).forEach((x, c) => s.set(HEAD_AT, lead.length + 1 + c, { v: x, s: HEAD_R }));
  let live = 0;
  let fixed = 0;
  let empty = false;
  t.rows.forEach((_, i) => {
    const row = HEAD_AT + 1 + i;
    names(i).forEach((x, c) => s.set(row, c + 1, c === lead.length - 1 ? { v: x, s: CODE } : { v: x }));
    for (let c = 0; c < w; c++) {
      const v = t.y[i * w + c];
      const cell = make(i, c, v);
      s.set(row, lead.length + 1 + c, cell);
      if (Number.isNaN(v)) empty = true;
      else if (cell.f) live++;
      else fixed++;
    }
  });
  const all = live + fixed;
  const how = why ?? (fixed ? `${n(fixed, 'клетка', 'клетки', 'клеток')} из ${fmt(all, 0)} записаны готовыми числами (синие): в Excel нет подходящей функции или пересчёт занял бы слишком много времени.` : live ? 'Все числа посчитаны формулами по листам с данными. Измените данные, и ответ пересчитается.' : '');
  s.set(3, 1, { v: [how, empty ? 'Серая клетка: данных нет.' : ''].filter(Boolean).join(' '), s: SUB });
  const last = lead.length + w;
  Object.assign(s.opt, { filter: `A${HEAD_AT}:${addr(HEAD_AT + Math.max(1, t.rows.length), last)}`, texts: textCells(lead.length, last, HEAD_AT, HEAD_AT + Math.max(1, t.rows.length)) });
  return { sheet: s, row: HEAD_AT + 1, col: lead.length + 1, live, fixed };
}

// ---------- График ----------
const CHART_ROWS = 23;
/** Ось: не больше одного лишнего знака после запятой */
export const axis = (max: number, share: boolean) => (share ? (max >= 0.1 ? '0%' : max >= 0.01 ? '0.0%' : '0.000%') : max >= 10 ? '#,##0' : max >= 1 ? '0.0' : `0.${'0'.repeat(Math.min(8, max > 0 ? Math.ceil(-Math.log10(max)) + 1 : 1))}`);
const biggest = (v: number[]) => v.reduce((m, x) => (Number.isFinite(x) ? Math.max(m, Math.abs(x)) : m), 0);

/** Небольшая таблица из строк, которые видны на странице, и обычный график Excel по ней. */
function tableChart(o: Outcome, t: TableResult, recipe: Recipe, used: Set<string>, a: Answer): Sheet {
  const { view } = recipe;
  const w = t.axis.labels.length;
  const wish = kindOf(o, view, wishOf(recipe));
  const kind = w < 2 || wish === 'bar' ? 'bar' : wish === 'area' || wish === 'share' || wish === 'heat' ? wish : 'line';
  const flat = kind === 'bar';
  const chosen = choose(t, view, kind);
  const periods = flat ? [chosen.at] : t.axis.labels.map((_, c) => c);
  const s = newSheet('График', used, { widths: [t.dim === 'product' ? 44 : 30, ...periods.map(() => (flat ? 14 : 10.5))] });
  const seen = chosen.rows.flatMap((i) => periods.map((c) => t.y[i * w + c]));
  const share = t.unit.k === 'share';
  const scale = share ? { div: 1, label: 'проценты' } : scaleOf(seen, t.unit);
  const max = biggest(seen) / scale.div;
  const style = look(share ? numberFormat(t.unit, seen) : max >= 1000 ? '#,##0' : max >= 10 ? '#,##0.0' : numberFormat({ k: 'num' }, [max]));
  s.set(1, 1, { v: o.title, s: TITLE });
  // Как на странице: на логарифмической шкале остаются только числа больше нуля
  const log = !!view.log && kind === 'line' && seen.some((v) => v > 0);
  const lost = log && seen.some((v) => v <= 0);
  s.set(2, 1, { v: [scale.label, flat && period(t.axis.labels[chosen.at]), lost && 'шкала логарифмическая: числа не больше нуля на ней не показать, они есть на листе «Результат»'].filter(Boolean).join(', '), s: SUB });

  const head = 4 + CHART_ROWS + 1;
  const pen = new Pen(s);
  pen.skip(head - 1);
  pen.line({ v: DIM[t.dim], s: HEAD }, ...periods.map((c) => ({ v: heading([t.axis.labels[c]])[0], s: HEAD_R })));
  const from = (i: number, c: number) => `${quoteSheet(a.sheet.name)}!${addr(a.row + i, a.col + c)}`;
  const over = scale.div === 1 ? '' : `/${scale.div}`;
  // Точки нет сейчас, но после правки данных она появится: #Н/Д на графике остаётся разрывом. На карте такая ошибка сломала бы раскраску
  const gap = (known: string, f: string): Cell => (kind === 'heat' ? { v: null, s: EMPTY } : { v: NA, f: `IF(${known},${f},NA())`, s: { ...style.live, ...EMPTY } });
  for (const i of chosen.rows)
    pen.line({ v: t.rows[i].label }, ...periods.map((c): Cell => {
      const y = t.y[i * w + c];
      const f = from(i, c);
      if (Number.isNaN(y) || (log && !(y > 0))) return gap(log ? `IF(ISNUMBER(${f}),${f}>0,FALSE)` : `ISNUMBER(${f})`, f + over);
      return { v: y / scale.div, f: f + over, s: style.live };
    }));
  const first = head + 1;
  const last = pen.row;
  const colours = chosen.rows.map((_, i) => ({ color: SERIES[i % SERIES.length], dash: i >= SERIES.length }));

  const rest = kind === 'area' || kind === 'share' ? restOf(t, chosen.rows) : null;
  if (rest) {
    const all = (c: number) => `${from(0, c)}:${addr(a.row + t.rows.length - 1, a.col + c)}`;
    const top = (c: number) => chosen.rows.map((i) => from(i, c)).join(',');
    pen.line({ v: 'Прочие' }, ...periods.map((c): Cell => {
      const [known, f] = [`COUNT(${all(c)})>COUNT(${top(c)})`, `(SUM(${all(c)})-SUM(${top(c)}))${over}`];
      return Number.isNaN(rest[c]) ? gap(known, f) : { v: rest[c] / scale.div, f, s: style.live };
    }));
    colours.push({ color: REST, dash: false });
  }
  // Пороги из статей рисуем, только если график до них дотягивается
  const bands = kind === 'line' ? (o.bands ?? []).filter((b) => b.from > 0 && b.from / scale.div <= max * 1.25) : [];
  for (const b of bands) {
    pen.line({ v: b.label }, ...periods.map(() => ({ v: b.from / scale.div, s: style.fixed })));
    colours.push({ color: REST, dash: true });
  }

  const at: Chart['at'] = [4, 1, CHART_ROWS, flat ? 6 : Math.max(8, Math.min(periods.length + 1, t.dim === 'product' ? 9 : 10))];
  const series = flat
    ? [{ name: s.text(addr(head, 2)), cats: s.text(`A${first}:A${last}`), vals: s.numbers(`B${first}:B${last}`), color: SERIES[0] }]
    : colours.slice(0, kind === 'heat' ? SERIES.length : undefined).map((c, k): Series => ({
        name: s.text(`A${first + k}`),
        cats: s.text(`${addr(head, 2)}:${addr(head, 1 + periods.length)}`),
        vals: s.numbers(`${addr(first + k, 2)}:${addr(first + k, 1 + periods.length)}`),
        ...c,
      }));
  if (series.length && last >= first)
    s.charts.push({ kind: kind === 'heat' ? 'line' : kind, title: o.title, at, series, yTitle: kind === 'share' ? undefined : scale.label, yFormat: axis(max, share), ...(w > 24 && t.axis.kind === 'month' ? { skip: 12 } : {}), log });
  Object.assign(s.opt, { texts: `${addr(head, 2)}:${addr(head, 1 + periods.length)}`, ...(kind === 'heat' ? { heat: `${addr(first, 2)}:${addr(last, 1 + periods.length)}` } : {}) });
  return s;
}

// ---------- О расчёте ----------
const NAME = LEVEL.info;

/** Первый лист: что посчитано, из чего, каким способом и чему не стоит верить. */
export function aboutSheet(s: Sheet, o: Outcome, p: Paper, meta: ExportMeta, sheets: Sheet[], what: Map<string, string>, extra: { notes?: string[]; dictionary?: string[] } = {}): void {
  Object.assign(s.opt, { widths: [22, 98, 24], portrait: true, tab: SERIES[2] });
  const pen = new Pen(s);
  /** Раздел: слева название, справа строки. Ссылка стоит в третьем столбце */
  const part = (name: string, rows: (string | [string | Cell, Cell?])[], style?: Cell['s']) => {
    rows.forEach((r, i) => {
      const [text, link] = typeof r === 'string' ? [r] : r;
      const top = i ? {} : { top: 'E5E5E5' };
      const cell = typeof text === 'string' ? { v: text, s: { ...TEXT, ...top } } : { ...text, s: { ...text.s, ...top } };
      pen.line({ v: i ? undefined : name, s: { ...(style ?? NAME), ...top } }, cell, link ? { ...link, s: { ...LINK, ...top } } : { s: top });
    });
  };
  const to = (sheet: string) => `#${quoteSheet(sheet)}!A1`;

  pen.line({ v: o.title, s: { ...TITLE, wrap: false } });
  pen.line({ v: [p.scope, `выгружено ${day(meta.date)}`].filter(Boolean).join('; '), s: SUB });
  pen.skip();
  part('Ответ', o.say);
  for (const x of extra.notes ?? []) part(LEVEL_SAY.warn, [x], LEVEL.warn);
  for (const x of o.notes) part(LEVEL_SAY[x.level], [`${x.title}. ${x.text}`], LEVEL[x.level]);
  part('Формула', [...(p.expr ? [[{ v: p.expr, s: { ...MONO, wrap: true, v: 'top' } }] as [Cell]] : []), ...o.method.formulas.map((f) => `${f.title ? `${f.title}: ` : ''}${toPlain(f.f)}`)]);
  part('Что в формуле', p.blocks.map((b): [string, Cell?] => {
    const sheet = what.get(b.id);
    return [`${b.id}: ${b.text}${b.expr ? `, ${b.expr}` : ''}. Единица: ${b.unit}.`, sheet ? { v: sheet, link: to(sheet) } : undefined];
  }));
  part('Обозначения', o.method.where.map(([a, b]) => `${a}: ${b}`));
  part('Имена в данных', extra.dictionary ?? []);
  part('Как считали', [...o.method.text, ...(o.records ? [`Сложено записей источника: ${fmt(o.records, 0)}.`] : [])]);
  part('Ограничения', o.method.limits);
  part('Данные', p.sources.map((x): [string, Cell] => [`${[x.name, x.version, x.period].filter(Boolean).join(', ')}. ${x.what} ${x.licence}`, { v: 'Открыть источник', link: x.url }]));
  if (p.gaps.length) {
    const own = sheets.find((x) => x.name === GAPS);
    part('Пропуски', [own ? [`Ни одна из двух стран не отчиталась: ${n(p.gaps.length, 'пара', 'пары', 'пар')}. Список на отдельном листе.`, { v: GAPS, link: to(GAPS) }] : `Ни одна из двух стран не отчиталась: ${p.gaps.map(gapText).join(', ')}.`]);
  }
  part('Литература', p.refs.map((r): [string, Cell?] => {
    const link = refLink(r);
    return [gost(r, meta.date), link ? { v: 'Открыть', link } : undefined];
  }));
  part('Как сверены формулы', p.refs.map((r): [string, Cell?] => {
    const c = checked(r);
    return [`${r.authors}${r.authors.endsWith('.') ? '' : '.'} ${r.year}. ${c.t}`, c.link ? { v: 'Открыть', link: c.link } : undefined];
  }));
  part('Как сослаться', [[citeModel(o.title, meta), { v: 'Открыть расчёт', link: meta.link }]]);
  part('Листы книги', sheets.map((x): [Cell] => [{ v: x.name, link: to(x.name), s: LINK }]));
}

export function gapsSheet(p: Paper, used: Set<string>): Sheet[] {
  if (p.gaps.length <= FEW_GAPS) return [];
  const who = p.gaps.some((g) => g.who);
  const s = newSheet(GAPS, used, { widths: [...(who ? [30] : []), 34, 9, 24], freeze: [TOP, 0], head: TOP, filter: `A${TOP}:${addr(TOP + p.gaps.length, who ? 4 : 3)}` });
  const pen = new Pen(s);
  pen.line({ v: 'О чём данных нет', s: TITLE });
  pen.line({ v: 'За эти годы не отчиталась ни одна из двух стран. Это не нули: о торговле ничего не известно, в суммы и доли она не вошла.', s: SUB });
  pen.skip();
  pen.line(...[...(who ? ['Страна'] : []), 'Партнёр', 'Код', 'Годы без данных'].map((v) => ({ v, s: HEAD })));
  for (const g of p.gaps) pen.line(...(who ? [{ v: g.who }] : []), { v: g.partner }, { v: g.code, s: CODE }, { v: g.years });
  return [s];
}

// ---------- Книги ----------
/** Показатель, который записан формулой: ответ, график и листы с данными, на которые ссылаются формулы. */
export function sheetBook(o: Outcome, run: SheetRun, recipe: Recipe, meta: ExportMeta, cap = CELLS): Book {
  const used = new Set<string>([ABOUT, ANSWER, 'График'].map((x) => x.toLowerCase()));
  const paper = paperOf(o, recipe, meta, run);
  const data = dataSheets(run, paper, used, cap);
  const t = o.table ?? run.table;
  const runs = new Map(run.runs.map((r, k) => [r.id, k]));
  const whose = t.rows.map((r) => runs.get(r.country ?? '') ?? 0);
  const split = run.runs.length > 1 && t.rows.some((r) => r.item);
  const labels = run.runs.map((r) => new Map(r.value.items.map((i) => [i.id, i.label])));
  const format = look(numberFormat(t.unit, t.y));
  const put = run.runs.map((_, k) => writer(data ? run.root : undefined, data?.ctx[k], format, t.y.length));
  used.clear();
  const a = answerSheet(
    o,
    t,
    used,
    split ? ['Страна', DIM[run.runs[0].value.dim], 'Код'] : [DIM[t.dim], 'Код'],
    (i) => (split ? [run.runs[whose[i]].label, labels[whose[i]].get(t.rows[i].item!), codeText(t.rows[i].item!)] : [t.rows[i].label, codeText(t.rows[i].item ?? t.rows[i].id)]),
    (i, c, v) => {
      const own = run.runs[whose[i]].value.axis;
      const at = own.kind === 'none' ? c : own.labels.indexOf(t.axis.labels[c]);
      return at < 0 ? { v: null, s: EMPTY } : put[whose[i]](t.rows[i].item ?? 'total', at, v);
    },
    data ? undefined : 'Числа записаны без формул: данные не поместились в книгу.',
  );
  const chart = tableChart(o, t, recipe, used, a);
  const about = new Sheet(ABOUT);
  const rest = [a.sheet, chart, ...(data?.sheets ?? []), ...gapsSheet(paper, used)];
  aboutSheet(about, o, paper, meta, rest, data?.names ?? new Map(), data ? {} : { notes: ['Данные не поместились в книгу: их слишком много, Excel открывал бы файл слишком долго. На листе «Результат» стоят готовые числа. Чтобы получить формулы, возьмите меньше стран или лет либо укрупните товары.'] });
  return { sheets: [about, ...rest], live: a.live, fixed: a.fixed };
}

/** Показатель со своим алгоритмом: в книге готовые числа. */
export function tableBook(o: Outcome, recipe: Recipe, meta: ExportMeta): Book {
  const used = new Set<string>();
  const t = o.table!;
  const style = { num: numberFormat(t.unit, t.y) };
  const a = answerSheet(o, t, used, [DIM[t.dim], 'Код'], (i) => [t.rows[i].label, codeText(t.rows[i].item ?? t.rows[i].id)], (_, __, v) => (Number.isNaN(v) ? { v: null, s: EMPTY } : { v, s: style }), OWN);
  return finish(o, recipe, meta, [a.sheet, tableChart(o, t, recipe, used, a)], a.fixed);
}

const OWN = 'Показатель считает отдельный алгоритм, поэтому здесь готовые числа без формул.';

function finish(o: Outcome, recipe: Recipe, meta: ExportMeta, tables: Sheet[], fixed: number): Book {
  const about = new Sheet(ABOUT);
  const paper = paperOf(o, recipe, meta);
  const rest = [...tables, ...gapsSheet(paper, new Set())];
  aboutSheet(about, o, paper, meta, rest, new Map());
  return { sheets: [about, ...rest], live: 0, fixed };
}

/** Срез: у каждого столбца свой показатель и своя единица. */
export function columnsBook(o: Outcome, recipe: Recipe, meta: ExportMeta): Book {
  const used = new Set<string>();
  const c = o.columns!;
  const answer = columnsSheet(o.title, c, ANSWER, used);
  return finish(o, recipe, meta, [answer, columnsChart(o, c, recipe, used)], c.y.reduce((s, v) => s + (Number.isNaN(v) ? 0 : 1), 0));
}

/** Таблица «строки × показатели». Под названием столбца стоит единица, данные идут с седьмой строки. */
export function columnsSheet(title: string, c: ColumnsResult, name: string, used: Set<string>, what = OWN): Sheet {
  const w = c.cols.length;
  const texts = c.texts ?? [];
  const last = 2 + w + texts.length;
  const end = HEAD_AT + 1 + Math.max(1, c.rows.length);
  const s = newSheet(name, used, { widths: [44, 9, ...c.cols.map(() => 16), ...texts.map(() => 30)], freeze: [HEAD_AT + 1, 2], head: HEAD_AT, tab: SERIES[2], filter: `A${HEAD_AT + 1}:${addr(end, last)}`, texts: `B${HEAD_AT + 2}:B${end}` });
  s.set(1, 1, { v: title, s: TITLE });
  s.set(2, 1, { v: what, s: SUB });
  [{ v: 'Строка' }, { v: 'Код' }, ...c.cols.map((x) => ({ v: x.label })), ...texts.map((x) => ({ v: x.label }))].forEach((x, i) => s.set(HEAD_AT, i + 1, { ...x, s: i > 1 && i < 2 + w ? { ...HEAD_W, h: 'right', bottom: undefined } : { ...HEAD_W, bottom: undefined } }));
  const units = ['', '', ...c.cols.map((x) => [x.unit.k === 'num' && !x.unit.label ? '' : unitText(x.unit), x.what].filter(Boolean).join(', ')), ...texts.map(() => '')];
  units.forEach((x, i) => s.set(HEAD_AT + 1, i + 1, { v: x || undefined, s: { ...HEAD_W, font: { color: '696969', size: 9 }, ...(i > 1 && i < 2 + w ? { h: 'right' as const } : {}) } }));
  const style = c.cols.map((x, j) => ({ num: numberFormat(x.unit, c.rows.map((_, i) => c.y[i * w + j])) }));
  c.rows.forEach((r, i) => {
    const row = HEAD_AT + 2 + i;
    s.set(row, 1, { v: r.label });
    // Одна группа товаров у нескольких стран: код страны нужен, иначе строки не различить
    s.set(row, 2, { v: r.country && r.item && r.id !== r.item ? `${r.country} ${codeText(r.item)}` : codeText(r.item ?? r.id), s: CODE });
    for (let j = 0; j < w; j++) {
      const v = c.y[i * w + j];
      s.set(row, 3 + j, Number.isNaN(v) ? { v: null, s: EMPTY } : { v, s: style[j] });
    }
    texts.forEach((x, j) => s.set(row, 3 + w + j, { v: x.v[i] }));
  });
  return s;
}

/** Точки или столбцы по срезу: график берёт числа прямо с листа «Результат». */
function columnsChart(o: Outcome, c: ColumnsResult, recipe: Recipe, used: Set<string>): Sheet {
  const { view } = recipe;
  const s = newSheet('График', used, { widths: [44, 14] });
  s.set(1, 1, { v: o.title, s: TITLE });
  const w = c.cols.length;
  const j = (id: string) => c.cols.findIndex((x) => x.id === id);
  const name = (k: number, scale: string) => [c.cols[k].label, scale].filter(Boolean).join(', ');
  if (kindOf(o, view, wishOf(recipe)) === 'scatter' && c.scatter) {
    const [x, y, z] = [c.scatter.x, c.scatter.y, c.scatter.size].map((id) => (id ? j(id) : -1));
    const at = (i: number, k: number) => c.y[i * w + k];
    const ok = c.rows.map((_, i) => i).filter((i) => [x, y].every((k) => Number.isFinite(at(i, k)) && (!view.log || at(i, k) > 0)) && (z < 0 || Number.isFinite(at(i, z))));
    const [sx, sy] = [x, y].map((k) => display(c.cols[k].unit, ok.map((i) => at(i, k))));
    // Точки повторяют график на странице: на логарифмической оси нет нулей и отрицательных чисел
    const head = 4 + 28 + 1;
    const list = z < 0 ? [x, y] : [x, y, z];
    s.opt.widths = [44, ...list.map(() => 18)];
    s.set(2, 1, { v: `Каждая точка это строка листа «Результат».${z < 0 ? '' : ` Площадь кружка: ${name(z, '')}.`}${view.log ? ' Обе оси логарифмические.' : ''}`, s: SUB });
    s.set(head, 1, { v: 'Строка', s: HEAD });
    list.forEach((k, n) => s.set(head, 2 + n, { v: c.cols[k].label, s: HEAD_R }));
    const num = list.map((k) => numberFormat(c.cols[k].unit, ok.map((i) => at(i, k))));
    ok.forEach((i, r) => {
      s.set(head + 1 + r, 1, { v: c.rows[i].label });
      list.forEach((k, n) => s.set(head + 1 + r, 2 + n, { v: at(i, k), f: `${quoteSheet(ANSWER)}!${addr(HEAD_AT + 2 + i, 3 + k)}`, s: { num: num[n] } }));
    });
    const range = (n: number) => s.numbers(`${addr(head + 1, 2 + n)}:${addr(head + ok.length, 2 + n)}`);
    if (ok.length)
      s.charts.push({ kind: z < 0 ? 'scatter' : 'bubble', title: o.title, at: [4, 1, 28, z < 0 ? 5 : 4], xTitle: name(x, sx.label), yTitle: name(y, sy.label), xFormat: sx.format, yFormat: sy.format, log: !!view.log, series: [{ name: s.text(addr(head, 3)), xs: range(0), vals: range(1), ...(z < 0 ? { dots: true } : { sizes: range(2) }), color: SERIES[0] }] });
    return s;
  }
  const { col: k, rows: top } = barsOf(c, view);
  const d = display(c.cols[k].unit, top.map((i) => c.y[i * w + k]));
  const head = 4 + CHART_ROWS + 1;
  s.set(2, 1, { v: name(k, d.label), s: SUB });
  s.set(head, 1, { v: 'Строка', s: HEAD });
  s.set(head, 2, { v: c.cols[k].label, s: HEAD_R });
  top.forEach((i, r) => {
    s.set(head + 1 + r, 1, { v: c.rows[i].label });
    s.set(head + 1 + r, 2, { v: c.y[i * w + k], f: `${quoteSheet(ANSWER)}!${addr(HEAD_AT + 2 + i, 3 + k)}`, s: { num: numberFormat(c.cols[k].unit, c.y) } });
  });
  if (top.length) s.charts.push({ kind: 'bar', title: o.title, at: [4, 1, CHART_ROWS, 6], yTitle: name(k, d.label), yFormat: d.format, series: [{ name: s.text(addr(head, 2)), cats: s.text(`A${head + 1}:A${head + top.length}`), vals: s.numbers(`B${head + 1}:B${head + top.length}`), color: SERIES[0] }] });
  return s;
}

/** Подпись оси и формат, который сам делит числа: запятая в конце формата Excel значит «в тысячах». */
function display(u: Unit, values: number[]): { label: string; format: string } {
  const max = biggest(values);
  if (u.k === 'share') return { label: 'проценты', format: axis(max, true) };
  const scale = scaleOf(values, u);
  const thousands = u.k === 'money' || u.k === 'tons' || u.k === 'people' ? Math.round(Math.log10(scale.div) / 3) : 0;
  return { label: scale.label, format: axis(max / 1000 ** thousands, false) + ','.repeat(thousands) };
}

export { modelBook } from './modelbook';

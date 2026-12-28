import { count, date as day, fmt, NBSP, period } from '@/engine/format';
import { id, num, op, row, sub, text, type F } from '@/engine/formula';
import type { ColumnsResult, FitColumn, Outcome, TableResult, TestResult } from '@/engine/outcome';
import type { View } from '@/engine/recipe';
import { digitsOf, scaleOf, type Unit } from '@/engine/unit';
import { choose } from '@/ui/view';
import { gost, sorted } from './bib';
import { DIM, unitText } from './describe';
import { gapText, LEVEL_SAY, type Paper } from './paper';
import { critText, regTable } from './regtable';
import { citeModel, citeSource, type ExportMeta } from './sources';

/**
 * Методика: содержание документа по частям, без оформления. Word и Markdown рисуют одни и те же части,
 * таблицы результатов из неё же берёт LaTeX. Поэтому текст и числа во всех файлах совпадают.
 */
export type Span = string | { t: string; b?: boolean; mono?: boolean; link?: string } | { f: F };

export interface Grid {
  /** Есть у таблиц с результатами, они нумеруются. У справочных таблиц подписи нет */
  caption?: string;
  head: Span[][];
  rows: Span[][];
  /** Выравнивание столбцов: l, c или r */
  align: string;
  /** Доли ширины страницы */
  widths: number[];
  /** Перед какими строками провести линию */
  rules?: number[];
  notes?: string[];
  /** Не помещается на обычную страницу: нужен альбомный лист */
  wide?: boolean;
}

export type Part =
  | { k: 'head'; t: string }
  | { k: 'text'; s: Span[] }
  | { k: 'list'; items: Span[][]; ordered?: boolean }
  | { k: 'formula'; f: F; title?: string }
  | { k: 'grid'; g: Grid }
  /** Место для картинки графика */
  | { k: 'chart' };

const HOLE = 'н/д';
/** Столько строк таблицы показываем, полная лежит в книге Excel */
const ROWS = 25;
/** Альбомный лист в пунктах: место под заголовком таблицы, строка текста шрифтом 10, отступы одной строки таблицы */
const SHEET = 403;
const TEXT = 11.5;
const PAD = 1.5;
/** Сколько знаков шрифтом 10 помещается по ширине альбомного листа */
const SHEET_WIDTH = 145;
/** Столько знаков названия помещается в одну строку первого столбца альбомной таблицы */
const NAME = 32;
const PERIODS = 14;
const LONG = 60;
const RANK = { stop: 0, warn: 1, info: 2 };

export function article(o: Outcome, p: Paper, view: View, meta: ExportMeta): Part[] {
  const notes = [...o.notes].sort((a, b) => RANK[a.level] - RANK[b.level]);
  const say = (x: Outcome['notes'][number]): Span[] => [{ t: `${LEVEL_SAY[x.level]}. ${x.title}. `, b: true }, x.text];
  const unit = o.table && unitText(o.table.unit);
  const about = [p.scope && `Страны и годы: ${p.scope}.`, unit && `Единица измерения: ${unit}.`, `Расчёт выгружен ${day(meta.date)} с сайта «Конструктор внешней торговли», он открывается по ссылке `].filter(Boolean).join(' ');
  const steps = [...o.method.text, ...(o.records ? [`Сложено записей источника: ${fmt(o.records, 0)}.`] : [])];
  const section = (t: string, ...list: (Part | false | undefined)[]): Part[] => {
    const own = list.filter((x): x is Part => !!x);
    return own.length ? [{ k: 'head', t }, ...own] : [];
  };
  return [
    ...section(
      'Что считали',
      { k: 'text', s: [about, { t: meta.link, link: meta.link }, '.'] },
      !!p.expr && { k: 'text', s: ['Формула в записи конструктора: ', { t: p.expr, mono: true }, '. Буквы в ней обозначают блоки данных.'] },
      p.blocks.length > 0 && { k: 'grid', g: { head: [['Блок', 'Что в нём', 'Единица']], rows: p.blocks.map((b) => [{ t: b.id, b: true }, `${b.text}${b.expr ? `: ${b.expr}` : ''}`, b.unit]), align: 'lll', widths: [0.1, 0.62, 0.28] } },
    ),
    ...section('Ответ', o.say.length > 0 && { k: 'text', s: [o.say.join(' ')] }, ...notes.filter((x) => x.level === 'stop').map((x): Part => ({ k: 'text', s: say(x) })), { k: 'chart' }),
    ...section(
      'Формулы',
      ...o.method.formulas.map((x): Part => ({ k: 'formula', ...x })),
      o.method.where.length > 0 && { k: 'grid', g: { head: [], rows: o.method.where.map(([a, b]) => [symbol(a), b]), align: 'll', widths: [0.2, 0.8] } },
    ),
    ...section('Порядок расчёта', steps.length > 0 && { k: 'list', ordered: true, items: steps.map((t) => [t]) }),
    ...section('Данные', p.sources.length > 0 && { k: 'grid', g: sourceGrid(p) }, p.gaps.length > 0 && { k: 'text', s: [gapsText(p)] }),
    ...section('Предупреждения и ограничения', notes.length + o.method.limits.length > 0 && { k: 'list', items: [...notes.map(say), ...o.method.limits.map((t) => [t])] }),
    ...section('Результаты', ...results(o, view).map((g): Part => ({ k: 'grid', g }))),
    ...section('Как сослаться', { k: 'text', s: [citeModel(o.title, meta)] }),
    ...section('Список источников', p.refs.length + p.sources.length > 0 && { k: 'list', ordered: true, items: [...sorted(p.refs).map((r) => gost(r, meta.date)), ...p.sources.map((s) => citeSource(s, meta.date))].map((t) => [t]) }),
  ];
}

const sourceGrid = (p: Paper): Grid => ({
  head: [['Набор данных', 'Версия и период', 'Что в нём', 'Условия использования']],
  rows: p.sources.map((s) => [{ t: s.name, link: s.url }, [s.version, s.period, s.checked && `проверено ${s.checked}`].filter(Boolean).join('; '), s.what, s.licence]),
  align: 'llll',
  widths: [0.18, 0.22, 0.33, 0.27],
});

function gapsText(p: Paper): string {
  const list = p.gaps.length > 10 ? `всего таких пар ${fmt(p.gaps.length, 0)}, весь список есть в книге Excel` : p.gaps.map(gapText).join(', ');
  return `О части торговли не сообщила ни одна из двух сторон: ${list}. Эти потоки неизвестны, в расчёт они не вошли.`;
}

/** «M_ij» и «X_k, M_k» становятся символами с индексом, слова остаются словами. */
export function symbol(s: string): Span {
  const list = s.split(/,\s*/);
  if (!list.every((x) => /^(?:[^\s_]{1,6}|[A-Z\d]{7,12})(_[^\s_]{1,14})?$/.test(x) && !/^[А-Яа-яЁё]{3}/.test(x))) return s;
  const leaf = (x: string): F => (/^\d+$/.test(x) ? num(x) : /[А-Яа-яЁё]/.test(x) ? text(x) : id(x));
  const one = (x: string): F => {
    const [a, b] = x.split('_');
    return b ? sub(leaf(a), leaf(b)) : leaf(a);
  };
  return { f: list.length > 1 ? row(...list.flatMap((x, i) => (i ? [op(','), one(x)] : [one(x)]))) : one(list[0]) };
}

// ---------- Таблицы с результатами ----------
export function results(o: Outcome, view: View): Grid[] {
  if (o.model) return [...(o.model.cols.some((c) => c.coefs.length) ? [regressionGrid(o.title, o.model.cols)] : []), ...(o.model.tests.length ? [testsGrid(o.model.tests)] : []), ...(o.model.tables ?? []).map((x) => columnsGrid(x.title, x.t))];
  if (o.columns) return [columnsGrid(o.title, o.columns)];
  return o.table ? [tableGrid(o.title, o.table, view)] : [];
}

const biggest = (v: number[]) => v.reduce((m, x) => (Number.isFinite(x) ? Math.max(m, Math.abs(x)) : m), 0);

/** Один масштаб и одно число знаков на все числа, чтобы их можно было сравнивать глазами. Точный ноль пишется без знаков после запятой */
function writer(values: number[], u: Unit): { label: string; cell: (v: number) => string; notes: string[] } {
  const scale = scaleOf(values, u);
  const max = biggest(values) / scale.div;
  const d = max > 0 && max < 10 ** (1 - digitsOf(u)) ? Math.min(8, Math.ceil(-Math.log10(max)) + 1) : digitsOf(u);
  const half = 0.5 * 10 ** -d;
  return {
    label: u.k === 'index' ? '' : scale.label,
    cell: (v) => (Number.isFinite(v) ? (v ? fmt(v / scale.div, d, true) : '0') : HOLE),
    notes: d && values.some((v) => v && Math.abs(v / scale.div) < half) ? [`${fmt(0, d, true)}: меньше ${fmt(half, d + 1)}, но не ноль.`] : [],
  };
}

const holes = (rows: Span[][]) => (rows.some((r) => r.includes(HOLE)) ? [`${HOLE}: нет данных.`] : []);

function tableGrid(title: string, t: TableResult, view: View): Grid {
  const w = t.axis.labels.length;
  const chosen = choose(t, { ...view, top: ROWS }, 'table');
  // Мало строк и много лет: годы идут вниз, иначе числа не поместятся по ширине
  const flip = w > 7 && chosen.rows.length <= 6 && chosen.rows.every((i) => t.rows[i].label.length <= 40);
  const last = Math.min(w, flip ? LONG : PERIODS);
  let lines = 0;
  const shown = chosen.rows.filter((i) => flip || (lines += Math.ceil(t.rows[i].label.length / NAME)) <= ROWS);
  const cols = Array.from({ length: last }, (_, c) => w - last + c);
  const at = (i: number, c: number) => t.y[i * w + c];
  const { label, cell, notes } = writer(shown.flatMap((i) => cols.map((c) => at(i, c))), t.unit);
  const when = cols.map((c) => period(t.axis.labels[c]) || 'Значение');
  const names = shown.map((i) => t.rows[i].label);
  const rows = flip ? cols.map((c, k) => [when[k], ...shown.map((i) => cell(at(i, c)))]) : shown.map((i, k) => [names[k], ...cols.map((c) => cell(at(i, c)))]);
  const side = flip ? 0.16 : Math.max(0.23, 1 - last * 0.12);
  const n = flip ? names.length : last;
  const known = t.rows.filter((_, i) => t.y.subarray(i * w, (i + 1) * w).some(Number.isFinite)).length;
  const cut = names.length < t.rows.length;
  const picked = view.rows?.length ? 'выбранные на сайте' : known === names.length ? 'у остальных нет данных' : `самые крупные за ${period(t.axis.labels[chosen.at])}`;
  return {
    caption: [title, label].filter(Boolean).join(', '),
    head: [flip ? [t.axis.kind === 'month' ? 'Месяц' : 'Год', ...names] : [DIM[t.dim], ...when]],
    rows,
    align: `l${'r'.repeat(n)}`,
    widths: [side, ...Array.from({ length: n }, () => (1 - side) / n)],
    wide: !flip && last > 7,
    notes: [
      ...holes(rows),
      ...notes,
      ...(cut ? [`В таблице ${count(names.length, 'строка', 'строки', 'строк')} из ${fmt(t.rows.length, 0)}, ${picked}.`] : []),
      ...(last < w ? [`В таблице ${count(last, 'период', 'периода', 'периодов')} из ${fmt(w, 0)}, самые поздние.`] : []),
      ...(cut || last < w ? ['Все числа есть в книге Excel.'] : []),
    ],
  };
}

function columnsGrid(title: string, c: ColumnsResult): Grid {
  const w = c.cols.length;
  // Строки уже стоят в порядке показателя, тот же порядок на странице и в Excel. Пересортировка теряла бы, например, самые большие падения
  const texts = c.texts ?? [];
  const n = w + texts.length;
  const what = c.cols.flatMap((x) => (x.what ? [`${x.label}: ${x.what}.`] : []));
  // На альбомном листе место делят строки, шапка и примечания: иначе последняя строка уезжает на пустой лист
  const lines = (s: string, share: number, more = 0) => Math.ceil((s.length + more) / (SHEET_WIDTH * share - 2));
  const head = Math.max(...c.cols.map((x) => lines(x.label, 0.7 / n, x.unit.k === 'num' ? 0 : 8)));
  let room = SHEET - PAD - TEXT * (head + 1 + Math.ceil(what.join(' ').length / SHEET_WIDTH));
  const high = (i: number) => PAD + TEXT * Math.max(lines(c.rows[i].label, 0.3), ...texts.map((x) => lines(x.v[i] ?? '', 0.7 / n)));
  const top = [...c.rows.keys()].slice(0, ROWS).filter((i) => n <= 5 || (room -= high(i)) >= 0);
  const cols = c.cols.map((x, j) => ({ ...writer(top.map((i) => c.y[i * w + j]), x.unit), name: x.label, j }));
  const rows = top.map((i) => [c.rows[i].label, ...cols.map((x) => x.cell(c.y[i * w + x.j])), ...texts.map((x) => x.v[i])]);
  return {
    caption: title,
    head: [['Строка', ...cols.map((x) => [x.name, x.label].filter(Boolean).join(', ')), ...texts.map((x) => x.label)]],
    rows,
    align: `l${'r'.repeat(w)}${'l'.repeat(texts.length)}`,
    widths: [0.3, ...Array.from({ length: n }, () => 0.7 / n)],
    wide: n > 5,
    notes: [
      ...what,
      ...holes(rows),
      ...new Set(cols.flatMap((x) => x.notes)),
      ...(top.length < c.rows.length ? [`В таблице ${count(top.length, 'строка', 'строки', 'строк')} из ${fmt(c.rows.length, 0)}, порядок тот же, что на сайте. Все числа есть в книге Excel.`] : []),
    ],
  };
}

function regressionGrid(title: string, list: FitColumn[]): Grid {
  const t = regTable(list);
  const show = (v: number, d: number) => (Number.isFinite(v) ? fmt(v, d, true) : HOLE);
  const n = t.cols.length;
  const side = n > 5 ? 0.22 : Math.max(0.3, 1 - n * 0.2);
  return {
    caption: title,
    head: [['', ...t.cols.map((c) => c.title)], ['Что объясняем', ...t.cols.map((c) => c.y)], ['Метод', ...t.cols.map((c) => c.method)]],
    rows: [
      ...t.rows.flatMap((r) => [
        [r.label, ...r.cells.map((c) => (c ? `${show(c.beta, r.digits)}${'*'.repeat(c.stars)}` : ''))],
        ['', ...r.cells.map((c) => (c ? `(${show(c.se, r.digits)})` : ''))],
      ]),
      ...t.stats.map((s) => [s.label, ...s.values]),
    ],
    rules: [t.rows.length * 2],
    align: `l${'c'.repeat(n)}`,
    widths: [side, ...Array.from({ length: n }, () => (1 - side) / n)],
    wide: n > 5,
    notes: t.notes,
  };
}

function testsGrid(tests: TestResult[]): Grid {
  return {
    caption: 'Проверки модели',
    head: [['Проверка', 'Что предполагаем вначале', 'Статистика', 'p', 'Вывод']],
    rows: tests.map((t) => [t.name, t.h0, Number.isFinite(t.stat) ? `${t.statName}${NBSP}= ${fmt(t.stat, 2, true)}` : t.statName, t.p === null ? HOLE : t.p < 0.001 ? `<${NBSP}${fmt(0.001, 3)}` : fmt(t.p, 3, true), t.say]),
    align: 'lllll',
    widths: [0.18, 0.23, 0.17, 0.09, 0.33],
    notes: tests.flatMap((t) => (t.crit?.length ? [`${t.name}, критические значения: ${critText(t)}.`] : [])),
  };
}

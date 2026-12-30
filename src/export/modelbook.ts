import { en } from '@/i18n/t';
import { count, fmt, period } from '@/engine/format';
import type { ModelResult, Outcome } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import { aboutSheet, axis as axisFormat, columnsSheet, gapsSheet, newSheet, type Book } from './workbook';
import { CODE, EMPTY, HEAD, HEAD_R, HEAD_W, LEVEL, MONO, Pen, SUB, TEXT, TITLE } from './cells';
import { paperOf } from './paper';
import { critText, DIGITS_MAX, regTable, starsOf } from './regtable';
import type { ExportMeta } from './sources';
import { INK, LINE, REST, SERIES } from './theme';
import { addr, Sheet, type Cell, type Style } from './xlsx';

/** Книга модели: таблица как в статье, все оценки подробно, проверки, графики, данные и код. */
export function modelBook(o: Outcome, recipe: Recipe, meta: ExportMeta): Book {
  const m = o.model!;
  const used = new Set<string>(['о расчёте']);
  const paper = paperOf(o, recipe, meta);
  const some = m.cols.some((c) => c.coefs.length);
  const cut = m.data.total !== undefined;
  const rest = [
    ...(some ? [tableSheet(o, m, used), detailSheet(m, used)] : []),
    ...(m.tests.length ? [testsSheet(m, used)] : []),
    ...(m.paths?.length ? [pathsSheet(m.paths, used)] : []),
    ...(m.fit?.x.length ? [fitSheet(o.title, m.fit, used)] : []),
    ...(m.gaps ? [columnsSheet('Где торговля дальше всего от модели', m.gaps, 'Расхождения', used, 'Факт минус предсказание модели, последний год выборки.')] : []),
    ...(m.tables ?? []).map((x) => columnsSheet(x.title, x.t, x.tab, used)),
    ...(m.data.rows.length ? [dataSheet(m, used, cut)] : []),
    ...(m.code.py || m.code.r || m.code.stata ? [codeSheet(m, used)] : []),
    ...gapsSheet(paper, used),
  ];
  const about = new Sheet('О расчёте');
  const labels = new Map(m.cols.flatMap((c) => c.coefs.map((k) => [k.name, k.label] as const)));
  const dictionary = m.data.cols.flatMap((c) => (labels.has(c) ? [`${c}: ${labels.get(c)}`] : []));
  aboutSheet(about, o, paper, meta, rest, new Map(), { dictionary, notes: cut ? [`На листе с данными только начало таблицы: ${count(m.data.rows.length, 'строка', 'строки', 'строк')} из ${fmt(m.data.total, 0)}. Больше Excel открывал бы слишком долго. Полная таблица скачивается отдельно в CSV.`] : [] });
  return { sheets: [about, ...rest], live: 0, fixed: m.cols.reduce((s, c) => s + c.coefs.length, 0) };
}

/** Знаков столько, чтобы у самого мелкого важного числа осталось не меньше трёх значащих: −0,0000587 не должно стать нулём */
const fine = (values: number[], least: number): string => {
  const small = Math.min(...values.map(Math.abs).filter((v) => v > 0 && Number.isFinite(v)));
  const d = Number.isFinite(small) ? Math.max(least, Math.ceil(-Math.log10(small)) + 2) : least;
  // Такие длинные хвосты нулей Excel показывает не полностью
  if (d > 10) return '0.000E+00';
  return `#,##0.${'0'.repeat(d)}`;
};

const RIGHT: Style = { h: 'right', wrap: true, v: 'top' };
/** Звёздочки и скобки живут в числовом формате: в ячейке остаётся число, с ним можно считать */
const zeros = (d: number) => (d > DIGITS_MAX ? '0.00E+00' : `#,##0${d ? `.${'0'.repeat(d)}` : ''}`);
const beta = (d: number, stars: number): string => `${zeros(d)}${stars ? `"${'*'.repeat(stars)}"` : ''}${'_*'.repeat(3 - stars)}`;
const error = (d: number): string => `"("${zeros(d)}")"_*_*`;
const known = (v: number, s: Style): Cell => (Number.isFinite(v) ? { v, s } : { v: null, s: EMPTY });
/** Текст справа от столбца чисел: без отступа он прилипает к ним */
const BESIDE: Style = { ...TEXT, h: 'left', indent: 1 };
const HEAD_BESIDE: Style = { ...HEAD_W, h: 'left', indent: 1 };

/** «28 607» и «0,658» в статистике модели это числа, их и пишем числами. Остальное остаётся текстом. */
function stat(v: string, s: Style): Cell {
  const m = (en() ? /^(−?)(\d[\d,]*)(?:\.(\d+))?$/ : /^(−?)(\d[\d\s]*)(?:,(\d+))?$/).exec(v);
  if (!m) return { v, s };
  const d = m[3]?.length ?? 0;
  return { v: Number(`${m[1] ? '-' : ''}${m[2].replace(/[\s,]/g, '')}.${m[3] ?? 0}`), s: { ...s, num: `#,##0${d ? `.${'0'.repeat(d)}` : ''}` } };
}

function tableSheet(o: Outcome, m: ModelResult, used: Set<string>): Sheet {
  const t = regTable(m.cols);
  const s = newSheet('Модель', used, { widths: [38, ...t.cols.map(() => 22)], freeze: [6, 1], tab: SERIES[2] });
  const pen = new Pen(s);
  pen.line({ v: o.title, s: TITLE });
  pen.line({ v: 'Таблица регрессии. В ячейках стоят числа, звёздочки и скобки добавляет формат.', s: SUB });
  pen.skip();
  pen.line({ v: 'Столбец', s: HEAD }, ...t.cols.map((c) => ({ v: c.title, s: HEAD_R })));
  pen.line({ v: 'Что объясняем', s: SUB }, ...t.cols.map((c) => ({ v: c.y, s: RIGHT })));
  pen.line({ v: 'Метод', s: { ...SUB, bottom: LINE } }, ...t.cols.map((c) => ({ v: c.method, s: { ...RIGHT, bottom: LINE } })));
  for (const r of t.rows) {
    pen.line({ v: r.label }, ...r.cells.map((c): Cell => (c ? known(c.beta, { num: beta(r.digits, c.stars) }) : {})));
    pen.line({}, ...r.cells.map((c): Cell => (c ? known(c.se, { num: error(r.digits), font: { color: '696969' } }) : {})));
  }
  t.stats.forEach((x, i) => pen.line({ v: x.label, s: i ? TEXT : { ...TEXT, top: INK } }, ...x.values.map((v) => stat(v, i ? RIGHT : { ...RIGHT, top: INK }))));
  pen.skip();
  for (const x of t.notes) pen.line({ v: x, s: SUB });
  return s;
}

function detailSheet(m: ModelResult, used: Set<string>): Sheet {
  const rows = m.cols.flatMap((c) => c.coefs.map((k) => ({ c, k })));
  const s = newSheet('Подробно', used, { widths: [10, 36, 16, 14, 14, 10, 10, 14, 14, 90], freeze: [4, 2], head: 4, filter: `A4:${addr(4 + rows.length, 10)}` });
  const pen = new Pen(s);
  pen.line({ v: 'Каждая оценка подробно', s: TITLE });
  pen.line({ v: 'p: вероятность увидеть такую же или более сильную связь, если на самом деле её нет. Границы: 95-процентный доверительный интервал.', s: SUB });
  pen.skip();
  pen.line(...['Столбец', 'Переменная', 'Имя в данных'].map((v) => ({ v, s: HEAD })), ...['Коэффициент', 'Ошибка', 't или z', 'p', 'от', 'до'].map((v) => ({ v, s: HEAD_R })), { v: 'Что это значит', s: HEAD_BESIDE });
  for (const { c, k } of rows) {
    const num = { num: fine([k.se, ...(Number.isFinite(k.se) ? [] : [k.beta])], 4) };
    pen.line({ v: c.title }, { v: k.label }, { v: k.name, s: CODE }, known(k.beta, num), known(k.se, num), known(k.stat, { num: '0.00' }), known(k.p, { num: '0.0000', ...(starsOf(k.p) > 1 ? { font: { b: true } } : {}) }), known(k.ci[0], num), known(k.ci[1], num), { v: k.say, s: { h: 'left', indent: 1 } });
  }
  return s;
}

function testsSheet(m: ModelResult, used: Set<string>): Sheet {
  const s = newSheet('Проверки', used, { widths: [30, 44, 16, 12, 10, 34, 80], freeze: [3, 1], head: 3 });
  const pen = new Pen(s);
  pen.line({ v: 'Проверки модели', s: TITLE });
  pen.skip();
  pen.line(...['Проверка', 'Что предполагаем вначале', 'Статистика'].map((v) => ({ v, s: HEAD_W })), ...['Значение', 'p'].map((v) => ({ v, s: HEAD_R })), ...['Критические значения', 'Вывод'].map((v) => ({ v, s: HEAD_BESIDE })));
  for (const t of m.tests) {
    pen.line({ v: t.name, s: t.ok === false ? { ...LEVEL.warn, wrap: true } : TEXT }, t.h0, t.statName, known(t.stat, { num: '#,##0.000', v: 'top' }), t.p === null ? { v: null, s: EMPTY } : known(t.p, { num: '0.0000', v: 'top' }), { v: critText(t), s: BESIDE }, { v: t.say, s: BESIDE });
  }
  return s;
}

/** Отклики во времени или коэффициент по квантилям: таблица слева, график справа, один под другим. */
function pathsSheet(paths: NonNullable<ModelResult['paths']>, used: Set<string>): Sheet {
  const s = newSheet(paths[0].over ?? 'Во времени', used, { widths: [14, 18, 18, 18, 18, 18] });
  let row = 1;
  for (const p of paths) {
    s.set(row, 1, { v: p.title, s: TITLE });
    if (p.mark) s.set(row + 1, 1, { v: `Событие: ${period(p.mark)}`, s: SUB });
    const head = row + 2;
    // Без полосы границы повторяют саму линию: их столбцы не нужны
    const plain = p.lo.every((v, i) => v === p.hi[i]);
    const cols: [string, number[]][] = [[p.name ?? 'Оценка', p.y], ...(plain ? [] : ([['Нижняя граница', p.lo], ['Верхняя граница', p.hi]] as [string, number[]][])), ...(p.also ?? []).map((a): [string, number[]] => [a.label, a.y])];
    [p.over ?? 'Период', ...cols.map(([v]) => v)].forEach((v, c) => s.set(head, c + 1, { v, s: c ? HEAD_R : HEAD }));
    // Мелкость меряем по самому крупному числу: ноль в отклике не требует десяти знаков
    const all = cols.flatMap(([, v]) => v).filter(Number.isFinite);
    const max = all.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const num = fine([max], 3);
    p.x.forEach((x, i) => {
      s.set(head + 1 + i, 1, { v: period(x) });
      cols.forEach(([, v], c) => s.set(head + 1 + i, c + 2, known(v[i], { num })));
    });
    const [from, to] = [head + 1, head + p.x.length];
    const line = (c: string, color: string, dash: boolean) => ({ name: s.text(`${c}${head}`), cats: s.text(`A${from}:A${to}`), vals: s.numbers(`${c}${from}:${c}${to}`), color, dash });
    s.charts.push({ kind: 'line', title: p.title, at: [head, cols.length + 3, 18, 9], yFormat: axisFormat(max, false), series: cols.map(([v], c) => line(addr(1, c + 2).replace(/\d+$/, ''), c ? (p.also?.some((a) => a.label === v) ? SERIES[1 + p.also.findIndex((a) => a.label === v)] : REST) : SERIES[0], c > 0)) });
    row = Math.max(to, head + 18) + 3;
  }
  return s;
}

/** Факт против модели. На линии под 45 градусов модель угадала точно. */
function fitSheet(title: string, f: NonNullable<ModelResult['fit']>, used: Set<string>): Sheet {
  const s = newSheet('Факт и модель', used, { widths: [36, 24, 24, 4, 20, 16], freeze: [4, 0], head: 4 });
  s.set(1, 1, { v: title, s: TITLE });
  s.set(2, 1, { v: `${f.log ? 'Обе оси логарифмические. На серой линии модель угадала точно.' : 'На серой линии модель угадала точно.'}${f.hidden ? ` Наблюдений с нулём, которых на такой шкале не видно, ${fmt(f.hidden, 0)}. В самом расчёте они есть.` : ''}`, s: SUB });
  [{ v: 'Наблюдение', s: HEAD_W }, { v: f.xLabel, s: HEAD_W }, { v: f.yLabel, s: HEAD_W }].forEach((c, i) => s.set(4, i + 1, c));
  f.x.forEach((x, i) => {
    s.set(5 + i, 1, { v: f.label[i] });
    s.set(5 + i, 2, known(x, { num: '#,##0.00' }));
    s.set(5 + i, 3, known(f.y[i], { num: '#,##0.00' }));
  });
  // Обычные числа, а не Math.min(...): точек тысячи
  let [lo, hi] = [Infinity, -Infinity];
  for (const v of [...f.x, ...f.y]) if (Number.isFinite(v) && (!f.log || v > 0)) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
  // На логарифмической оси есть и 0,01, и миллиарды
  const axis = f.log ? '[<1]0.######;#,##0' : hi >= 10 ? '#,##0' : '0.0';
  const last = 4 + f.x.length;
  s.set(4, 5, { v: 'Точное попадание', s: HEAD_W });
  s.set(4, 6, { v: '', s: HEAD_W });
  [lo, hi].forEach((v, i) => [5, 6].forEach((c) => s.set(5 + i, c, known(v, { num: axis }))));
  s.charts.push({
    kind: 'scatter', title, at: [4, 8, 28, 10], xTitle: f.xLabel, yTitle: f.yLabel, xFormat: axis, yFormat: axis, log: f.log,
    series: [
      { name: s.text('C4'), xs: s.numbers(`B5:B${last}`), vals: s.numbers(`C5:C${last}`), color: SERIES[0], dots: true },
      { name: s.text('E4'), xs: s.numbers('E5:E6'), vals: s.numbers('F5:F6'), color: REST, line: true },
    ],
  });
  return s;
}

/** Без заголовков и пустых строк: лист сразу читают pandas, R и Stata. */
function dataSheet(m: ModelResult, used: Set<string>, cut: boolean): Sheet {
  const { cols, rows } = m.data;
  const s = newSheet(cut ? 'Данные, начало' : 'Данные', used, { widths: cols.map((c) => Math.max(11, c.length + 2)), freeze: [1, 0], head: 1, grid: true });
  cols.forEach((v, c) => s.set(1, c + 1, { v, s: HEAD }));
  rows.forEach((r, i) => r.forEach((v, c) => v !== null && s.set(i + 2, c + 1, { v })));
  return s;
}

function codeSheet(m: ModelResult, used: Set<string>): Sheet {
  const s = newSheet('Код', used, { widths: [120] });
  const pen = new Pen(s);
  pen.line({ v: 'Код, который повторяет расчёт', s: TITLE });
  pen.line({ v: 'Таблицу данных для кода скачайте на сайте в CSV. Строки кода выделите и вставьте в свой редактор.', s: SUB });
  for (const [name, code] of [['Python', m.code.py], ['R', m.code.r], ['Stata', m.code.stata]]) {
    if (!code) continue;
    pen.skip();
    pen.line({ v: name, s: HEAD });
    for (const x of code.replace(/\n$/, '').split('\n')) pen.line({ v: x, s: MONO });
  }
  return s;
}

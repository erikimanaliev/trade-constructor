import { alive, width, type Val } from '../data/grid';
import type { Env } from './evaluate';
import { lagSize, pick } from './explain';
import { align, level } from '../unit';
import { EDGE, findFunction, yearHow, type PriceSums } from './functions';
import { refs, type Node } from './parse';

/** Так на листах данных записан пропуск. Пустая клетка значит другое: такой строки в блоке нет, для торговли это ноль. */
export const HOLE = 'н/д';

/** Где на листах Excel лежат блоки данных. Строки всех блоков с одной разбивкой идут в одном порядке. */
export interface Sheets {
  [block: string]: { name: string; row: Map<string, number>; first: number; last: number; col: Map<string, string>; /** Строка, где уже лежит сумма */ sum?: number; /** Строки, которые на листе есть, а в самом блоке нет: пустые клетки, торговли не было */ blank?: Map<string, number> };
}

/** Индекс цен цепной, в одну ячейку он не помещается: его шаги лежат на отдельном листе. */
export interface PriceSheet {
  name: string;
  /** Строки уровня индекса (первый период равен 100) и доли сопоставимой стоимости */
  level: number;
  cover: number;
  col: Map<string, string>;
}

export interface ExcelContext {
  sheets: Sheets;
  env: Env;
  memo: Map<Node, Val>;
  prices?: Map<Node, PriceSheet>;
  /** Блоки-формулы: в них после правки данных могут появиться отрицательные числа */
  calc?: Record<string, Node>;
}

export interface ExcelFormula {
  f: string;
  /** Формула массива: в старых версиях Excel такую вводят через Ctrl+Shift+Enter */
  array: boolean;
}

/** Имя листа в ссылке. Без кавычек Excel примет только короткое латинское имя, не похожее на адрес ячейки. */
export const quoteSheet = (s: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !/^([A-Za-z]{1,3}\d+|[RrCc]\d*|[Rr]\d*[Cc]\d*)$/.test(s) ? s : `'${s.replace(/'/g, "''")}'`;

/** Для этой части формулы нет записи в одной ячейке: на лист пойдёт число. */
class NoExcel extends Error {}
const no = (): never => {
  throw new NoExcel();
};

const ORDER: Record<string, number> = { '>': 0, '<': 0, '>=': 0, '<=': 0, '=': 0, '<>': 0, '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
type Ref = Extract<Node, { t: 'ref' }>;
type S = { s: string; p: number };
/** Столбец значений по всем строкам. ok: условия, при которых строка вообще считается. */
type R = S & { ok: string[] };

const atom = (s: string): S => ({ s, p: 9 });
const wrap = (x: S, min: number) => (x.p < min ? `(${x.s})` : x.s);
const bin = (a: S, o: string, b: S): S => ({ s: `${wrap(a, ORDER[o])}${o}${wrap(b, ORDER[o] + 1)}`, p: ORDER[o] });
const NUMBER = (v: number) => String(v).toUpperCase();
const slot = (v: Val, label: string) => (v.axis.kind === 'none' ? 0 : v.axis.labels.indexOf(label));

const SIMPLE: Record<string, string> = { LN: 'LN', LOG10: 'LOG10', EXP: 'EXP', КОРЕНЬ: 'SQRT', МОДУЛЬ: 'ABS' };
const RANGE = /^[^()+*/,;<>=]*![A-Z]+\d+$/;
/** Ссылка на ячейку, в которой может стоять «н/д». Плюс ноль превращает такой текст в ошибку, а не в ноль и не в «больше любого числа». */
const known = (x: S): S => (RANGE.test(x.s) ? { s: `${x.s}+0`, p: 1 } : x);
const times = (x: S, k: number): S => (k === 1 ? x : bin(x, '*', atom(NUMBER(k))));
const FOLD: Record<string, string> = { СУММА: 'SUM', СРЕДНЕЕ: 'AVERAGE', МЕДИАНА: 'MEDIAN', МИН: 'MIN', МАКС: 'MAX', СТОТКЛ: 'STDEV' };
/** Попарные разности на таком числе строк Excel ещё считает быстро */
const PAIRS = 1500;
/** Предел Excel: 8192 знака в формуле */
const LONG = 8000;

/** Формула, которую можно вписать в ячейку как есть. */
export function excelCell(n: Node, c: ExcelContext, item: string, t: number): string | null {
  const x = excelFormula(n, c, item, t);
  return x && !x.array ? x.f : null;
}

/** Формула ячейки Excel для строки item и периода t или null, если такой формулы нет. */
export function excelFormula(n: Node, c: ExcelContext, item: string, t: number): ExcelFormula | null {
  const label = c.memo.get(n)!.axis.labels[t] ?? '';
  let array = false;
  /** Диапазоны, которые вошли в последнее выражение по строкам */
  let areas = new Set<string>();
  // Ответа нет, потому что по строкам складывать нечего: после правки данных такая формула могла бы дать число, которого сайт не даёт
  if (Number.isNaN(pick(c.memo.get(n)!, item, label) ?? NaN) && folds(n)) return null;
  try {
    const { s } = cell(n, label);
    return s.length > LONG ? null : { f: s, array };
  } catch (e) {
    if (e instanceof NoExcel) return null;
    throw e;
  }

  /** Сворачивает ли формула строки */
  function folds(x: Node): boolean {
    if (x.t === 'bin') return folds(x.a) || folds(x.b);
    if (x.t === 'neg' || x.t === 'pct') return folds(x.a);
    if (x.t !== 'call') return false;
    return x.args.some(folds) || (!['time', 'math'].includes(findFunction(x.f)!.group) && x.args.length !== 2) || ['conc', 'price'].includes(findFunction(x.f)!.group);
  }

  // ---------- Периоды ----------
  function moved(x: Node, at: string, k: number): string {
    const list = c.memo.get(x)!.axis.labels;
    return list[list.indexOf(at) - k] ?? no();
  }

  /** Периоды, которые называет аргумент: год, месяц или весь год у месячного ряда. */
  function periods(x: Node | undefined, of: Node): string[] {
    const labels = c.memo.get(of)!.axis.labels;
    if (!x) return no();
    const want = x.t === 'num' ? String(x.v) : x.t === 'str' ? x.v : no();
    const list = labels.filter((l) => l === want || l.startsWith(`${want}-`));
    // Год, в котором есть не все месяцы, сайт не считает
    return list.length && list[0] !== want && list.length < 12 ? no() : list;
  }

  function stretch(args: Node[]): string[] {
    const labels = c.memo.get(args[0])!.axis.labels;
    const from = args[1] ? periods(args[1], args[0])[0] : labels[0];
    const to = args[2] ? periods(args[2], args[0]).at(-1)! : labels[labels.length - 1];
    return labels.slice(labels.indexOf(from), labels.indexOf(to) + 1);
  }

  /** Функция от нескольких периодов одной строки. strict: если хоть один период неизвестен, ответа нет. Иначе такие периоды пропускаются. */
  function many(f: string, x: Node, list: string[], strict = true): S {
    if (!list.length || list.length > 250) return no();
    if (x.t === 'ref' && has(x) && (list.length > 2 || !strict) && !list.some((l) => idle(x, l))) {
      const r = line(x, list);
      return atom(strict ? `IF(COUNT(${r})=${list.length},${f}(${r}),NA())` : `${f}(${r})`);
    }
    const all = list.map((l) => known(cell(x, l)));
    if (strict) return atom(`${f}(${all.map((y) => y.s).join(',')})`);
    if (f === 'AVERAGE') return { s: `(${all.map((y) => `IFERROR(${y.s},0)`).join('+')})/(${all.map((y) => `ISNUMBER(${y.s})`).join('+')})`, p: 2 };
    return list.some((l) => Number.isNaN(pick(c.memo.get(x)!, item, l) ?? NaN)) ? no() : atom(`${f}(${all.map((y) => y.s).join(',')})`);
  }

  /** Торговли в клетке не было, и она пустая. В сумме это ноль, но сам Excel пустую клетку числом не считает */
  function idle(x: Ref, at: string): boolean {
    const v = c.env[x.id];
    const r = v.dim === 'total' || c.calc?.[x.id] ? -1 : v.items.findIndex((i) => i.id === item);
    return r >= 0 && !!v.on && !alive(v, r * width(v) + slot(v, at));
  }

  function has(x: Ref): boolean {
    return c.env[x.id].dim === 'total' || !!c.sheets[x.id]?.row.has(item);
  }

  function line(x: Node, list: string[]): string {
    if (x.t !== 'ref' || !has(x) || list.some((l) => idle(x, l))) return no();
    const last = cell(x, list[list.length - 1]).s;
    return `${cell(x, list[0]).s}:${last.slice(last.lastIndexOf('!') + 1)}`;
  }

  // ---------- Одна ячейка ----------
  function cell(x: Node, at: string): S {
    switch (x.t) {
      case 'num':
        return atom(NUMBER(x.v));
      case 'str':
        return no();
      case 'ref': {
        const s = c.sheets[x.id] ?? no();
        const v = c.env[x.id];
        const r = v.dim === 'total' ? s.first : s.row.get(item);
        const k = v.axis.kind === 'none' ? [...s.col.values()][0] : s.col.get(at);
        // Строки нет в этом блоке: торговли не было, это ноль
        if (r === undefined) {
          const none = v.rest[slot(v, at)] ?? NaN;
          if (Number.isNaN(none)) return no();
          // Строка на листе есть, просто пустая: ссылка на неё оживёт, когда число впишут
          const empty = s.blank?.get(item);
          return empty && k && !none ? { s: `${quoteSheet(s.name)}!${k}${empty}+0`, p: 1 } : atom(NUMBER(none));
        }
        if (!k) return no();
        return idle(x, at) ? { s: `${quoteSheet(s.name)}!${k}${r}+0`, p: 1 } : atom(`${quoteSheet(s.name)}!${k}${r}`);
      }
      case 'neg':
        return { s: `-${wrap(cell(x.a, at), 9)}`, p: 2 };
      case 'pct':
        return bin(cell(x.a, at), '/', atom('100'));
      case 'bin': {
        const [ka, kb] = align(x.op, c.memo.get(x.a)!.unit, c.memo.get(x.b)!.unit);
        const [a, b] = [times(cell(x.a, at), ka), times(cell(x.b, at), kb)];
        return ORDER[x.op] ? bin(a, x.op, b) : atom(`IF(${bin(known(a), x.op, known(b)).s},1,0)`);
      }
      case 'call':
        return call(x, at);
    }
  }

  function call(x: Extract<Node, { t: 'call' }>, at: string): S {
    const [a, b] = x.args;
    const v = c.memo.get(a)!;
    const k = even(x.f === 'ЕСЛИ' ? x.args.slice(1) : x.args);
    const each = (f: string) => atom(`${f}(${x.args.map((y, i) => known(times(cell(y, at), k[i])).s).join(',')})`);
    if (SIMPLE[x.f]) return atom(`${SIMPLE[x.f]}(${cell(a, at).s})`);
    /** Число позиций меньше числа строк это ошибка в данных: ответа нет */
    const sized = (s: S): S => (b ? atom(`IF(${cell(b, at).s}>=${counted(a, at).s},${s.s},NA())`) : s);
    if (FOLD[x.f]) return x.args.length > 1 ? each(FOLD[x.f]) : v.dim === 'total' ? cell(a, at) : x.f === 'СУММА' ? total(a, at) : fold(FOLD[x.f], a, at);
    switch (x.f) {
      case 'ДОЛЯ':
        return b ? bin(times(cell(a, at), scale(x)[0]), '/', times(cell(b, at), scale(x)[1])) : bin(cell(a, at), '/', total(a, at));
      case 'СЧЁТ':
        return counted(a, at);
      case 'РАНГ': {
        // У строки без торговли места нет
        if (Number.isNaN(pick(c.memo.get(x)!, item, at) ?? NaN)) return no();
        // Строки без торговли в месте не участвуют. Среди неотрицательных чисел они и так ниже всех
        if (a.t === 'ref' && (!signed(a, at) || !living(a, at, true).length)) return own(a, at, atom(`RANK(${cell(a, at).s},${area(a, at)})`));
        const mine = wrap(cell(a, at), 1);
        return own(a, at, { s: `1+SUM(${masked(a, at, (r) => `IF(${wrap(r, 1)}>${mine},1,0)`, false, true)})`, p: 1 });
      }
      case 'НОРМ':
        return own(a, at, { s: `(${bin(cell(a, at), '-', fold('AVERAGE', a, at)).s})/${fold('STDEV', a, at).s}`, p: 2 });
      case 'МИНМАКС':
        return own(a, at, { s: `(${bin(cell(a, at), '-', fold('MIN', a, at)).s})/(${fold('MAX', a, at).s}-${fold('MIN', a, at).s})`, p: 2 });

      case 'ЛАГ':
        return past(x, at);
      case 'РАЗНОСТЬ':
        return bin(cell(a, at), '-', past(x, at));
      case 'РОСТ': {
        const was = past(x, at);
        return atom(`IF(${known(was).s}>0,(${bin(cell(a, at), '/', was).s}-1)*100,NA())`);
      }
      case 'ИНДЕКС': {
        const past = base(a, b);
        return atom(`IF(${known(past).s}>0,${bin(bin(cell(a, at), '/', past), '*', atom('100')).s},NA())`);
      }
      case 'БАЗА':
        return base(a, b);
      case 'СКОЛЬЗ': {
        const k = b.t === 'num' ? b.v : no();
        const i = v.axis.labels.indexOf(at);
        // До начала ряда окно неполное, и среднего нет
        if (i + 1 < k) return atom('NA()');
        return many('AVERAGE', a, v.axis.labels.slice(i + 1 - k, i + 1));
      }
      case 'НАКОП':
        return many('SUM', a, v.axis.labels.slice(0, v.axis.labels.indexOf(at) + 1));
      case 'CAGR': {
        const l = stretch(x.args);
        const span = (l.length - 1) / (v.axis.kind === 'month' ? 12 : 1);
        return atom(`IF(AND(${known(cell(a, l[0])).s}>0,${known(cell(a, l[l.length - 1])).s}>=0),((${bin(cell(a, l[l.length - 1]), '/', cell(a, l[0])).s})^(1/${span})-1)*100,NA())`);
      }
      case 'СРЕДНЕЕ_ЗА':
        return many('AVERAGE', a, stretch(x.args), false);
      case 'СУММА_ЗА':
        return many('SUM', a, stretch(x.args));
      case 'СТОТКЛ_ЗА':
        return many('STDEV', a, stretch(x.args), false);
      case 'КОРРЕЛ': {
        const own = new Set(c.memo.get(b)!.axis.labels);
        const l = v.axis.labels.filter((k) => own.has(k));
        if (!l.length) return no();
        const [p, q] = [line(a, l), line(b, l)];
        // Меньше трёх общих периодов: корреляции нет
        return atom(`IF(SUMPRODUCT(ISNUMBER(${p})*ISNUMBER(${q}))<3,NA(),CORREL(${p},${q}))`);
      }
      case 'ПОГОДАМ':
        // Год без всех двенадцати месяцев сайт не считает: неизвестный месяц не ноль
        if (v.axis.kind === 'month' && v.axis.labels.filter((l) => l.startsWith(`${at}-`)).length < 12) return atom('NA()');
        return v.axis.kind === 'month' ? many(b?.t === 'str' && yearHow(b.v) === 'mean' ? 'AVERAGE' : 'SUM', a, v.axis.labels.filter((l) => l.startsWith(`${at}-`))) : cell(a, at);

      case 'HHI':
        return bin(bin(fold('SUMSQ', a, at, true), '/', squared(a, at)), '*', atom('10000'));
      case 'HHIН': {
        const k = b ? wrap(cell(b, at), 3) : counted(a, at).s;
        return sized({ s: `(${bin(fold('SUMSQ', a, at, true), '/', squared(a, at)).s}-1/${k})/(1-1/${k})*10000`, p: 2 });
      }
      case 'CR': {
        const k = Math.min(b.t === 'num' ? b.v : no(), v.items.length);
        const r = list(a, at, true);
        return k <= 20 ? { s: `(${Array.from({ length: k }, (_, i) => `IFERROR(LARGE(${r},${i + 1}),0)`).join('+')})/${fold('SUM', a, at, true).s}*100`, p: 2 } : no();
      }
      case 'ТЕЙЛ':
      case 'ЭНТРОПИЯ': {
        const e = plogp(a, at);
        return x.f === 'ТЕЙЛ' ? sized({ s: `LN(${b ? cell(b, at).s : counted(a, at).s})+${e.s}`, p: 1 }) : { s: `-${wrap(e, 2)}`, p: 2 };
      }
      case 'ДЖИНИ': {
        const all = a.t === 'ref' && v.items.length <= PAIRS ? area(a, at) : no();
        const r = `IF(ISNUMBER(${all}),${all},0)`;
        const m = `COUNTIF(${all},">0")`;
        const n = b ? wrap(cell(b, at), 3) : m;
        array = true;
        const s = `SUM((${r}>0)*(TRANSPOSE(${r})>0)*ABS(${r}-TRANSPOSE(${r})))/(2*${n}*${fold('SUM', a, at, true).s})`;
        return b ? sized({ s: `${s}+1-${m}/${n}`, p: 1 }) : { s, p: 2 };
      }

      case 'ФИШЕР':
      case 'ЛАСПЕЙРЕС':
      case 'ПААШЕ':
        return price(x, 'level', at);
      case 'СОПОСТ':
        return price(x, 'cover', at);
      case 'ФИЗОБЪЁМ': {
        const first = v.axis.labels[0];
        const real = (l: string) => bin(total(a, l), '/', price(x, 'level', l));
        return bin(bin(real(at), '/', real(first)), '*', atom('100'));
      }

      case 'ЕСЛИ':
        return atom(`IF(${test(a, (y) => known(cell(y, at))).s},${times(cell(b, at), k[0]).s},${times(cell(x.args[2], at), k[1]).s})`);
      case 'ОКРУГЛ': {
        return atom(`ROUND(${known(cell(a, at)).s},${b ? (b.t === 'num' ? b.v : no()) : 0})`);
      }
      case 'ЕСЛИПУСТО': {
        const or = () => times(cell(b, at), k[1]);
        if (a.t === 'ref' && has(a)) return atom(`IF(ISNUMBER(${cell(a, at).s}),${times(cell(a, at), k[0]).s},${or().s})`);
        // Периода нет в первой части совсем: остаётся вторая
        if (slot(v, at) < 0) return or();
        if (folds(a) && Number.isNaN(pick(v, item, at) ?? NaN)) return no();
        return atom(`IFERROR(${known(times(cell(a, at), k[0])).s},${or().s})`);
      }
      default:
        return no();
    }
  }

  /** Прошлое значение. Если число периодов само считается по данным, его правка должна менять ответ: период выбирает ВЫБОР */
  function past(x: Extract<Node, { t: 'call' }>, at: string): S {
    const [a, b] = x.args;
    const v = c.memo.get(a)!;
    if (!b || !refs(b).size) return cell(a, moved(a, at, lagSize(x, v, c.memo)));
    const all = v.axis.labels.slice(0, v.axis.labels.indexOf(at)).reverse().slice(0, 250);
    if (!all.length) return no();
    const k = cell(b, at).s;
    return atom(`CHOOSE(IF(${k}=INT(${k}),${k},0),${all.map((l) => known(cell(a, l)).s).join(',')})`);
  }

  /** Множители частей, которые складывают или подставляют одну вместо другой: доля рядом с процентами переводится в проценты */
  function even(args: Node[]): number[] {
    return level(...args.map((y) => c.memo.get(y)?.unit ?? { k: 'num' as const }));
  }

  /** Множители двух частей ДОЛЯ: проценты и доля от 0 до 1 приводятся к одному масштабу */
  function scale(x: Extract<Node, { t: 'call' }>): [number, number] {
    return align('/', c.memo.get(x.args[0])!.unit, c.memo.get(x.args[1])!.unit);
  }

  function base(a: Node, b: Node): S {
    const list = periods(b, a);
    return list.length > 1 ? many('AVERAGE', a, list) : list.length ? cell(a, list[0]) : no();
  }

  function price(x: Node, row: 'level' | 'cover', at: string): S {
    const p = c.prices?.get(x) ?? no();
    return atom(`${quoteSheet(p.name)}!${p.col.get(at) ?? no()}${p[row]}`);
  }

  function test(x: Node, get: (y: Node) => S): S {
    if (x.t !== 'bin' || ORDER[x.op]) return get(x);
    const [ka, kb] = align(x.op, c.memo.get(x.a)!.unit, c.memo.get(x.b)!.unit);
    return bin(times(get(x.a), ka), x.op, times(get(x.b), kb));
  }

  // ---------- Сразу все строки ----------
  function area(x: Ref, at: string): string {
    const s = c.sheets[x.id] ?? no();
    const k = (c.env[x.id].axis.kind === 'none' ? [...s.col.values()][0] : s.col.get(at)) ?? no();
    return `${quoteSheet(s.name)}!${k}$${s.first}:${k}$${s.last}`;
  }

  /** Все значения таблицы за период */
  function column(x: Node, at: string): number[] {
    const v = c.memo.get(x)!;
    const k = slot(v, at);
    return v.items.map((_, i) => v.y[i * width(v) + k]);
  }

  /** Блоки с данными, из которых собрано выражение: промежуточные формулы раскрыты. null: в них есть лаги или средние за отрезок */
  function sources(x: Node): Ref[] | null {
    const out: Ref[] = [];
    const visit = (y: Node): boolean =>
      steady(y) &&
      [...refs(y)].every((id) => {
        if (c.env[id].dim === 'total') return true;
        const calc = c.calc?.[id];
        if (calc) return c.memo.has(calc) && visit(calc);
        if (!out.some((r) => r.id === id)) out.push({ t: 'ref', id, at: 0, len: 0 });
        return true;
      });
    return visit(x) ? out : null;
  }

  /** Условие «торговля в строке есть» для блока данных. У сальдо пустая клетка и ноль это разные вещи, у остальных ноль и есть её отсутствие */
  function traded(r: Ref, where: string): string {
    return c.env[r.id].on ? `ISNUMBER(${where})` : `${where}<>0`;
  }
  function any(test: string[]): string {
    return test.length > 1 ? `${test.map((y) => `(${y})`).join('+')}>0` : test[0];
  }

  /**
   * Строка без торговли в свёртки не входит. Она может быть в данных сейчас или появиться после правки, поэтому условие
   * стоит в формуле всегда, когда такая строка меняет ответ: хотя бы на одном листе не ноль.
   * zero: ответ меняет и нулевая строка (среднее, медиана, минимум), а не только ненулевая (сумма).
   */
  function living(x: Node, at: string, zero = false): string[] {
    const v = c.memo.get(x)!;
    // Сумма и счёт по названным строкам берут их все
    if (!zero && v.named) return [];
    const k = slot(v, at);
    const harm = v.items.some((_, i) => {
      const n = i * width(v) + k;
      return !alive(v, n) && !Number.isNaN(v.y[n]) && (zero || v.y[n] !== 0);
    });
    const from = sources(x);
    if (!from) return harm ? no() : [];
    // У показателей, где нет числа, стоит пропуск: в них живая любая строка
    if (from.some((r) => Number.isNaN(c.env[r.id].rest[slot(c.env[r.id], at)] ?? NaN))) return harm ? no() : [];
    if (!harm && !zero && !v.rest[k]) return [];
    // Пустые клетки самого блока функции Excel пропускают и без условия
    if (x.t === 'ref' && !c.calc?.[x.id] && c.env[x.id].on) return [];
    try {
      return [any(from.map((r) => traded(r, area(r, at))))];
    } catch (e) {
      if (harm || !(e instanceof NoExcel)) throw e;
      return [];
    }
  }

  /** Место и шкала есть только у строки с торговлей */
  function own(x: Node, at: string, s: S): S {
    const from = x.t === 'ref' && c.env[x.id].on && !c.calc?.[x.id] ? [x] : living(x, at, true).length ? sources(x)! : [];
    return from.length ? atom(`IF(${any(from.map((r) => traded(r, cell(r, at).s)))},${s.s},NA())`) : s;
  }

  /** Выражение берёт только один и тот же период: без лагов, приростов и средних за отрезок */
  function steady(x: Node): boolean {
    if (x.t === 'bin') return steady(x.a) && steady(x.b);
    if (x.t === 'neg' || x.t === 'pct') return steady(x.a);
    // Условие берёт в каждой строке свою ветвь: какие строки живые, видно, только если блок в нём один
    if (x.t === 'call' && (x.f === 'ЕСЛИ' || x.f === 'ЕСЛИПУСТО') && [...refs(x)].filter((id) => c.env[id].dim !== 'total').length > 1) return false;
    return x.t !== 'call' || (findFunction(x.f)!.group !== 'time' && x.args.every(steady));
  }

  /**
   * Выражение по всем строкам, где строки без данных заменены пустым текстом: функции Excel его пропускают.
   * own: оставить только строки самой таблицы. На листе их может быть больше: порядок строк общий на все блоки.
   */
  function masked(x: Node, at: string, inner: (r: R) => string, own = false, zero = false): string {
    const outer = areas;
    areas = new Set();
    const r = range(x, at);
    const rows = c.memo.get(x)!.items.length;
    const seen = [...areas].map((y) => `ISNUMBER(${y})`);
    const life = living(x, at, zero);
    const when = new Set([...r.ok, ...life, ...(own && !life.length && rows < span(x) ? [seen.length > 1 ? `(${seen.join('+')}>0)` : seen[0]] : [])]);
    areas = new Set([...outer, ...areas]);
    array = true;
    return [...when].reduceRight((y, w) => `IF(${w},${y},"")`, inner(r));
  }

  /** Сколько строк на листе у блоков, из которых собрано выражение */
  function span(x: Node): number {
    const id = [...refs(x)].find((k) => c.env[k].dim !== 'total');
    const s = (id && c.sheets[id]) || no();
    return s.last - s.first + 1;
  }

  /** Список значений для функции свёртки. positive: только строки больше нуля. */
  function list(x: Node, at: string, positive = false): string {
    if (positive && signed(x, at)) return masked(x, at, (r) => `IF(${wrap(r, 1)}>0,${r.s},"")`);
    return x.t === 'ref' && (positive || !living(x, at, true).length) ? area(x, at) : masked(x, at, (r) => r.s, !positive, !positive);
  }

  /** Могут ли в таблице быть отрицательные числа: они есть сейчас или появятся, когда поменяют данные */
  function signed(x: Node, at: string): boolean {
    return x.t !== 'ref' || !!c.calc?.[x.id] || column(x, at).some((v) => v < 0);
  }

  function fold(f: string, x: Node, at: string, positive = false): S {
    if (f === 'SUM' && x.t === 'ref' && !(positive && signed(x, at))) return total(x, at);
    // Среднее по торгующим строкам обходится без формулы массива
    if (f === 'AVERAGE' && x.t === 'ref' && !positive && living(x, at, true)[0] === `${area(x, at)}<>0`) return atom(`AVERAGEIF(${area(x, at)},"<>0")`);
    return atom(`${f}(${list(x, at, positive)})`);
  }

  function squared(x: Node, at: string): S {
    return atom(`${fold('SUM', x, at, true).s}^2`);
  }

  /** Сумма строк. Без условий хватает СУММПРОИЗВ, и формула остаётся обычной. */
  function total(x: Node, at: string): S {
    if (x.t === 'ref') {
      // Готовая сумма под таблицей: формула короче, и Excel не складывает одни и те же строки тысячу раз
      const s = c.sheets[x.id];
      return atom(s?.sum ? `${area(x, at).split(':')[0].replace(/\d+$/, '')}${s.sum}` : `SUM(${area(x, at)})`);
    }
    const r = range(x, at);
    if (!r.ok.length && !living(x, at).length) return atom(`SUMPRODUCT(${r.s})`);
    return atom(`SUM(${masked(x, at, (y) => y.s, filled(x, at))})`);
  }

  /** Дала бы формула не ноль в строке, которой в её блоках нет. Тогда чужие строки листа надо отсечь. */
  function filled(x: Node, at: string): boolean {
    const v = c.memo.get(x)!;
    return !!v.rest[slot(v, at)];
  }

  /** Сколько строк больше нуля */
  function counted(x: Node, at: string): S {
    return x.t === 'ref' ? atom(`COUNTIF(${area(x, at)},">0")`) : atom(`SUM(${masked(x, at, (r) => `IF(${wrap(r, 1)}>0,1,0)`, filled(x, at))})`);
  }

  /** Сумма s·ln(s) по долям s */
  function plogp(x: Node, at: string): S {
    const all = fold('SUM', x, at, true).s;
    return { s: `SUM(${masked(x, at, (r) => `IF(${wrap(r, 1)}>0,${wrap(r, 2)}/${all}*LN(${wrap(r, 2)}/${all}),"")`)})`, p: 9 };
  }

  function range(x: Node, at: string): R {
    const plain = (s: S, ...ok: string[][]): R => ({ ...s, ok: ok.flat() });
    if (x.t === 'num') return plain(atom(NUMBER(x.v)));
    if (x.t === 'str') return no();
    const v = c.memo.get(x)!;
    if (v.dim === 'total') return plain(cell(x, at));
    switch (x.t) {
      case 'ref': {
        const s = c.sheets[x.id] ?? no();
        const r = area(x, at);
        const absent = v.items.length <= s.last - s.first || (!!v.on && !c.calc?.[x.id] && v.items.some((_, i) => !alive(v, i * width(v) + slot(v, at))));
        areas.add(r);
        // Пустая ячейка в арифметике Excel это ноль. Для торговли так и надо, а строку с пропуском исключаем
        if (absent && !Number.isNaN(v.rest[slot(v, at)])) return plain(atom(r), [`ISNONTEXT(${r})`]);
        return plain(atom(r), [`ISNUMBER(${r})`]);
      }
      case 'neg': {
        const a = range(x.a, at);
        return plain({ s: `-${wrap(a, 9)}`, p: 2 }, a.ok);
      }
      case 'pct': {
        const a = range(x.a, at);
        return plain(bin(a, '/', atom('100')), a.ok);
      }
      case 'bin': {
        const [ka, kb] = align(x.op, c.memo.get(x.a)!.unit, c.memo.get(x.b)!.unit);
        const [a, b] = [range(x.a, at), range(x.b, at)];
        const r = bin(times(a, ka), x.op, times(b, kb));
        // Корень из отрицательного числа ответа не имеет: такая строка выпадает, как на сайте
        if (x.op === '^' && !(x.b.t === 'num' && Number.isInteger(x.b.v) && x.b.v > 0)) return plain(r, a.ok, b.ok, [`ISNUMBER(${r.s})`]);
        return plain(ORDER[x.op] ? r : atom(`(${r.s})*1`), a.ok, b.ok, x.op === '/' && c.memo.get(x.b)!.dim !== 'total' ? [`${wrap(b, 1)}<>0`] : []);
      }
      case 'call':
        return rangeCall(x, at, plain);
    }
  }

  function rangeCall(x: Extract<Node, { t: 'call' }>, at: string, plain: (s: S, ...ok: string[][]) => R): R {
    const [a, b] = x.args;
    const av = c.memo.get(a)!;
    const r = range(a, at);
    const was = () => (b && refs(b).size ? no() : range(a, moved(a, at, lagSize(x, av, c.memo))));
    switch (x.f) {
      case 'ДОЛЯ': {
        if (!b) return plain(bin(r, '/', total(a, at)), r.ok);
        const d = range(b, at);
        return plain(bin(times(r, scale(x)[0]), '/', times(d, scale(x)[1])), r.ok, d.ok, c.memo.get(b)!.dim === 'total' ? [] : [`${wrap(d, 1)}<>0`]);
      }
      case 'LN':
      case 'LOG10':
        return plain(atom(`${x.f}(${r.s})`), r.ok, [`${wrap(r, 1)}>0`]);
      case 'КОРЕНЬ':
        return plain(atom(`SQRT(${r.s})`), r.ok, [`${wrap(r, 1)}>=0`]);
      case 'EXP':
        // Число, которого Excel не вмещает, выпадает, как и на сайте
        return plain(atom(`EXP(${r.s})`), r.ok, [`ISNUMBER(EXP(${r.s}))`]);
      case 'МОДУЛЬ':
        return plain(atom(`ABS(${r.s})`), r.ok);
      case 'ЛАГ':
        return was();
      case 'РАЗНОСТЬ':
        return plain(bin(r, '-', was()), r.ok, was().ok);
      case 'РОСТ':
        return plain(bin(atom(`(${bin(r, '/', was()).s}-1)`), '*', atom('100')), r.ok, was().ok, [`${wrap(was(), 1)}>0`]);
      case 'МИН':
      case 'МАКС': {
        if (x.args.length !== 2) return no();
        const other = range(b, at);
        const [m, q] = [times(r, even(x.args)[0]), times(other, even(x.args)[1])];
        return plain({ s: `(${m.s}+${q.s}${x.f === 'МИН' ? '-' : '+'}ABS(${bin(m, '-', q).s}))/2`, p: 2 }, r.ok, other.ok);
      }
      case 'ЕСЛИ': {
        const p = test(a, (y) => range(y, at));
        const [yes, not] = [range(b, at), range(x.args[2], at)];
        const ok = a.t === 'bin' ? [...range(a.a, at).ok, ...range(a.b, at).ok] : r.ok;
        array = true;
        // Строка входит, если известна выбранная ветвь
        const live = (y: R) => (y.ok.length ? y.ok.reduceRight((s, w) => `IF(${w},${s},FALSE)`, 'TRUE') : 'TRUE');
        const both = yes.ok.length || not.ok.length ? [`IF(${p.s},${live(yes)},${live(not)})`] : [];
        const [ky, kn] = even(x.args.slice(1));
        return plain(atom(`IF(${p.s},${times(yes, ky).s},${times(not, kn).s})`), ok, both);
      }
      default:
        return no();
    }
  }
}

/**
 * Те же суммы, что priceSums в functions.ts, формулами Excel: v стоимость, q вес, 0 прошлый период, 1 текущий.
 * Входят только товары, у которых всё это известно и чья цена изменилась не больше чем в cut раз.
 */
export function excelPriceSums(v0: string, v1: string, q0: string, q1: string, cut: number, whole = v1): Record<keyof PriceSums, string> {
  // Ноль в знаменателе заменён единицей: такая строка всё равно не участвует, зато нет деления на ноль
  const safe = (r: string) => `(${r}+(${r}<=0))`;
  const jump = `${v1}/${safe(q1)}/(${safe(v0)}/${safe(q0)})`;
  const keep = `(${v0}>0)*(${v1}>0)*(${q0}>0)*(${q1}>0)${Number.isFinite(cut) ? `*(${jump}<=${cut * EDGE})*(${jump}>=1/${cut * EDGE})` : ''}`;
  return {
    p0q0: `SUMPRODUCT(${keep}*${v0})`,
    p1q0: `SUMPRODUCT(${keep}*${v1}/${safe(q1)}*${q0})`,
    p0q1: `SUMPRODUCT(${keep}*${v0}/${safe(q0)}*${q1})`,
    p1q1: `SUMPRODUCT(${keep}*${v1})`,
    all: `SUMIF(${whole},">0")`,
  };
}

import { en, fnNames } from '@/i18n/t';
import { width, type Val } from '../data/grid';
import { eq, frac, id, num, op, paren, row, sub, sum, sup, text, type F } from '../formula';
import { fmt } from '../format';
import { show, type Unit } from '../unit';
import { evaluate, type Env } from './evaluate';
import { print, type Node } from './parse';

/** Объяснение одного числа: формула с настоящими числами, шаги и строки, из которых оно сложилось. */
export interface Step {
  text: string;
  value: number;
  unit: Unit;
}

export interface Part {
  id: string;
  label: string;
  value: number;
  /** Доля в сумме строк */
  share: number;
}

export interface Explained {
  value: number;
  unit: Unit;
  formula: F;
  steps: Step[];
  parts?: { of: string; unit: Unit; list: Part[] };
}

/** Число в клетке (строка, период). NaN, если такой строки нет; null, если в таблице много строк, а нужна одна. */
export function pick(v: Val, item: string, label: string): number | null {
  const r = v.dim === 'total' ? 0 : v.items.findIndex((i) => i.id === item);
  const c = v.axis.kind === 'none' ? 0 : v.axis.labels.indexOf(label);
  if (r < 0 && item === 'total') return null;
  return c < 0 ? NaN : r < 0 ? v.rest[c] : v.y[r * width(v) + c];
}

const LAGGED = new Set(['РОСТ', 'РАЗНОСТЬ', 'ЛАГ']);

/** На сколько периодов смотрит назад ЛАГ, РАЗНОСТЬ или РОСТ. */
export function lagSize(n: Extract<Node, { t: 'call' }>, v: Val): number {
  const k = n.args[1];
  return k?.t === 'num' ? k.v : n.f === 'РОСТ' && v.axis.kind === 'month' ? 12 : 1;
}

const FN: Record<string, string> = { LN: 'ln', LOG10: 'lg', EXP: 'exp' };

export function explain(n: Node, env: Env, item: string, t: number, memo: Map<Node, Val> = new Map()): Explained {
  const v = evaluate(n, env, memo);
  const label = v.axis.kind === 'none' ? '' : v.axis.labels[t];
  const value = pick(v, item, label) ?? NaN;
  const get = (x: Node, at = label) => pick(memo.get(x) ?? evaluate(x, env, memo), item, at);
  const shift = (x: Node, k: number) => {
    const list = memo.get(x)!.axis.labels;
    return list[list.indexOf(label) - k] ?? '';
  };
  const shown = (x: Node, at = label): F => {
    const a = get(x, at);
    return a === null ? symbolic(x, env) : num(show(a, memo.get(x)!.unit));
  };

  /** Дерево формулы, где вместо блоков стоят числа выбранной точки. */
  const numeric = (x: Node): F => {
    switch (x.t) {
      case 'num':
        return num(plain(x.v));
      case 'str':
        return text(x.v);
      case 'ref':
        return shown(x);
      case 'neg':
        return row(op('−'), numeric(x.a));
      case 'pct':
        return row(numeric(x.a), op('%'));
      case 'bin': {
        const [a, b] = [numeric(x.a), numeric(x.b)];
        return x.op === '/' ? frac(a, b) : x.op === '^' ? sup(paren(a), b) : row(low(x.a, x.op) ? paren(a) : a, op(SIGN[x.op] ?? x.op), low(x.b, x.op) ? paren(b) : b);
      }
      case 'call': {
        const [a, b] = x.args;
        const av = memo.get(a);
        if (x.f === 'ДОЛЯ') {
          const whole = b ? get(b) : (get(a) ?? NaN) / (get(x) ?? NaN);
          return whole === null ? shown(x) : frac(shown(a), num(show(whole, (b ? memo.get(b)! : av!).unit)));
        }
        if (LAGGED.has(x.f) && av) {
          const was = shown(a, shift(a, lagSize(x, av)));
          return x.f === 'ЛАГ' ? was : x.f === 'РАЗНОСТЬ' ? row(shown(a), op('−'), was) : row(paren(row(paren(frac(shown(a), was)), op('−'), num('1'))), op('·'), num('100'));
        }
        if (x.f === 'ИНДЕКС' && av) {
          const now = get(a);
          return now === null ? shown(x) : row(frac(num(show(now, av.unit)), num(show((now / (get(x) ?? NaN)) * 100, av.unit))), op('·'), num('100'));
        }
        if (FN[x.f]) return row(text(FN[x.f]), paren(numeric(a)));
        if (x.f === 'МОДУЛЬ') return row(op('|'), numeric(a), op('|'));
        return shown(x);
      }
    }
  };

  const steps: Step[] = [];
  const seen = new Set<string>();
  let parts: Explained['parts'];
  const walk = (x: Node) => {
    if (x.t === 'num' || x.t === 'str') return;
    if (x.t === 'call') x.args.forEach(walk);
    else if (x.t === 'bin') (walk(x.a), walk(x.b));
    else if (x.t === 'neg' || x.t === 'pct') walk(x.a);
    const xv = memo.get(x);
    const s = print(x);
    if (!xv || seen.has(s)) return;
    seen.add(s);
    const a = get(x);
    if (a !== null) steps.push({ text: s, value: a, unit: xv.unit });
    // Самая внешняя таблица, которую свернули в одно число: её строки и есть слагаемые ответа
    else if (item === 'total') parts = { of: s, unit: xv.unit, list: listParts(xv, label) };
  };
  walk(n);
  return { value, unit: v.unit, formula: eq(numeric(n), num(show(value, v.unit))), steps, parts };
}

function listParts(v: Val, label: string): Part[] {
  const c = v.axis.kind === 'none' ? 0 : v.axis.labels.indexOf(label);
  const list = v.items.map((i, r) => ({ id: i.id, label: i.label, value: v.y[r * width(v) + c] })).filter((x) => x.value);
  const all = list.reduce((s, x) => s + (Number.isNaN(x.value) ? 0 : x.value), 0);
  return list.filter((x) => !Number.isNaN(x.value)).map((x) => ({ ...x, share: x.value / all })).sort((a, b) => b.value - a.value);
}

const SIGN: Record<string, string> = { '*': '·', '-': '−', '>=': '≥', '<=': '≤', '<>': '≠' };
const RANK: Record<string, number> = { '+': 1, '-': 1, '*': 2 };
/** Нужны ли скобки вокруг части формулы внутри действия outer. */
/** Число из формулы. По-английски у года нет запятой: 2013, а не 2,013. */
const plain = (v: number) => (en() && Number.isInteger(v) && v >= 1900 && v <= 2100 ? String(v) : fmt(v, 6));

const low = (x: Node, outer: string) => x.t === 'bin' && (RANK[x.op] ?? (x.op === '/' || x.op === '^' ? 3 : 0)) < (RANK[outer] ?? 3);

/** Формула в общем виде, как в статье: A_i / Σ A_i. */
export function symbolic(n: Node, env: Env): F {
  const s = (x: Node) => symbolic(x, env);
  switch (n.t) {
    case 'num':
      return num(plain(n.v));
    case 'str':
      return text(n.v);
    case 'ref':
      return env[n.id] && env[n.id].dim !== 'total' ? sub(id(n.id), id('i')) : id(n.id);
    case 'neg':
      return row(op('−'), s(n.a));
    case 'pct':
      return row(s(n.a), op('%'));
    case 'bin':
      return n.op === '/' ? frac(s(n.a), s(n.b)) : n.op === '^' ? sup(paren(s(n.a)), s(n.b)) : row(low(n.a, n.op) ? paren(s(n.a)) : s(n.a), op(SIGN[n.op] ?? n.op), low(n.b, n.op) ? paren(s(n.b)) : s(n.b));
    case 'call': {
      const [a, b] = n.args;
      const total = (x: Node) => sum(id('i'), s(x));
      if (n.f === 'СУММА' && n.args.length === 1) return total(a);
      if (n.f === 'ДОЛЯ') return frac(s(a), b ? s(b) : total(a));
      if (n.f === 'HHI') return row(num('10 000'), op('·'), sum(id('i'), sup(paren(frac(s(a), total(a))), num('2'))));
      if (n.f === 'РОСТ') return row(paren(row(frac(s(a), s({ ...n, f: 'ЛАГ' })), op('−'), num('1'))), op('·'), num('100'));
      if (n.f === 'РАЗНОСТЬ') return row(s(a), op('−'), s({ ...n, f: 'ЛАГ' }));
      if (n.f === 'ЛАГ') return sub(paren(s(a)), text(`t−${b?.t === 'num' ? b.v : 1}`));
      if (n.f === 'ИНДЕКС') return row(frac(s(a), sub(paren(s(a)), b.t === 'num' ? num(String(b.v)) : text('база'))), op('·'), num('100'));
      if (FN[n.f]) return row(text(FN[n.f]), paren(s(a)));
      if (n.f === 'МОДУЛЬ') return row(op('|'), s(a), op('|'));
      if (n.f === 'КОРЕНЬ') return sup(paren(s(a)), text('1/2'));
      const args = n.args.flatMap((x, i) => (i ? [op(';'), s(x)] : [s(x)]));
      return row(text(fnNames(n.f)), paren(...args));
    }
  }
}

import { alive, width, type Val } from '../data/grid';
import { eq, frac, id, num, op, paren, row, sub, sum, sup, text, type F } from '../formula';
import { fmt, NBSP } from '../format';
import { align, show, type Unit } from '../unit';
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
  /** when: период, если строки взяты не из того же периода, что и ответ */
  parts?: { of: string; unit: Unit; list: Part[]; when?: string };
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
export function lagSize(n: Extract<Node, { t: 'call' }>, v: Val, memo: Map<Node, Val>): number {
  const k = n.args[1];
  return k ? memo.get(k)!.y[0] : n.f === 'РОСТ' && v.axis.kind === 'month' ? 12 : 1;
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
  /** raw: число в тех единицах, в которых идёт счёт. Нужны там, где ответ от них зависит: ln(5 млрд $) это логарифм тысяч долларов. */
  const shown = (x: Node, at = label, raw = false): F => {
    const a = get(x, at);
    return a === null ? symbolic(x, env) : value1(a, memo.get(x)!.unit, raw);
  };

  /** Дерево формулы, где вместо блоков стоят числа выбранной точки. */
  const numeric = (x: Node, raw = false): F => {
    switch (x.t) {
      case 'num':
        return num(literal(x.v));
      case 'str':
        return text(x.v);
      case 'ref':
        return shown(x, label, raw);
      case 'neg':
        return row(op('−'), low(x.a, '-', true) ? paren(numeric(x.a, raw)) : numeric(x.a, raw));
      case 'pct':
        return row(x.a.t === 'bin' ? paren(numeric(x.a, raw)) : numeric(x.a, raw), op('%'));
      case 'bin': {
        // Сравнение, сумма с простым числом, степень и деньги на деньги зависят от единиц счёта
        const [ua, ub] = [x.a, x.b].map((y) => SCALED.has(memo.get(y)?.unit.k ?? '') && y.t !== 'num');
        // У доллара на человека своего масштаба нет: ответ в единицах счёта, поэтому и числа внутри нужны в них
        const lost = !!memo.get(x)?.unit.mixed;
        const own = raw || (x.op === '^' ? ua : x.op === '*' ? ua && ub || lost : x.op === '/' ? lost : ua !== ub);
        // Долю сравнивают и складывают с процентами в одном масштабе. Если она записана дробью, без знака процента, множитель надо показать
        const scale = align(x.op, memo.get(x.a)!.unit, memo.get(x.b)!.unit);
        const [a, b] = [x.a, x.b].map((y, i) => (scale[i] === 1 || (!own && percents(y)) ? numeric(y, own) : row(low(y, '*') ? paren(numeric(y, own)) : numeric(y, own), op('·'), num('100'))));
        return x.op === '/' ? frac(a, b) : x.op === '^' ? sup(paren(a), b) : row(low(x.a, x.op) ? paren(a) : a, op(SIGN[x.op] ?? x.op), low(x.b, x.op, true) ? paren(b) : b);
      }
      case 'call': {
        const [a, b] = x.args;
        const av = memo.get(a);
        if (x.f === 'ДОЛЯ') {
          const whole = b ? get(b) : columnSum(av!, label);
          return whole === null ? shown(x) : frac(shown(a), num(show(whole, (b ? memo.get(b)! : av!).unit)));
        }
        if (LAGGED.has(x.f) && av) {
          const was = shown(a, shift(a, lagSize(x, av, memo)));
          return x.f === 'ЛАГ' ? was : x.f === 'РАЗНОСТЬ' ? row(shown(a), op('−'), was) : row(paren(row(paren(frac(shown(a), was)), op('−'), num('1'))), op('·'), num('100'));
        }
        if (x.f === 'ИНДЕКС' && av) {
          const now = get(a);
          const want = b.t === 'str' ? b.v : String(memo.get(b)!.y[0]);
          const base = av.axis.labels.filter((l) => l === want || l.startsWith(`${want}-`)).map((l) => get(a, l) ?? NaN);
          return now === null ? shown(x) : row(frac(num(show(now, av.unit)), num(show(base.reduce((s, y) => s + y, 0) / base.length, av.unit))), op('·'), num('100'));
        }
        if (FN[x.f]) return row(text(FN[x.f]), paren(numeric(a, true)));
        if (x.f === 'МОДУЛЬ') return row(op('|'), numeric(a), op('|'));
        return shown(x);
      }
    }
  };

  /** Записана ли доля сразу со знаком процента, а не дробью */
  function percents(x: Node): boolean {
    if (x.t === 'neg') return percents(x.a);
    if (x.t === 'bin') return [x.a, x.b].some((y) => memo.get(y)?.unit.k === 'share' && percents(y));
    if (x.t === 'call' && x.f === 'ДОЛЯ') return get(x.args[1] ?? x.args[0]) === null;
    return x.t !== 'num' && x.t !== 'str';
  }

  const steps: Step[] = [];
  const seen = new Set<string>();
  let parts: Explained['parts'];
  /** at: периоды, из которых часть формулы берёт строки. У ЛАГ и БАЗА они не те, что у ответа */
  const walk = (x: Node, at: string[]) => {
    if (x.t === 'num' || x.t === 'str') return;
    if (x.t === 'call') x.args.forEach((y, i) => walk(y, i ? at : source(x, at)));
    else if (x.t === 'bin') (walk(x.a, at), walk(x.b, at));
    else if (x.t === 'neg' || x.t === 'pct') walk(x.a, at);
    const xv = memo.get(x);
    const s = print(x);
    if (!xv || seen.has(s)) return;
    seen.add(s);
    const a = get(x);
    if (a !== null) steps.push({ text: s, value: a, unit: xv.unit });
    // Самая внешняя таблица, которую свернули в одно число: её строки и есть слагаемые ответа
    else if (item === 'total') parts = { of: s, unit: xv.unit, list: listParts(xv, at), ...(at.join() === label ? {} : { when: at.length > 1 ? at[0].slice(0, 4) : at[0] }) };
  };
  const source = (x: Extract<Node, { t: 'call' }>, at: string[]): string[] => {
    const v = memo.get(x.args[0]);
    if (!v || v.axis.kind === 'none') return at;
    const list = v.axis.labels;
    if (x.f === 'ЛАГ') return at.map((l) => list[list.indexOf(l) - lagSize(x, v, memo)] ?? '');
    if (x.f !== 'БАЗА') return at;
    const b = x.args[1];
    const want = b.t === 'str' ? b.v : String(memo.get(b)!.y[0]);
    return list.filter((l) => l === want || l.startsWith(`${want}-`));
  };
  walk(n, [label]);
  return { value, unit: v.unit, formula: eq(numeric(n), num(show(value, v.unit))), steps, parts };
}

/** Строки, из которых сложилось число. Если периодов несколько, берётся среднее по ним, как у БАЗА */
function listParts(v: Val, at: string[]): Part[] {
  const cols = v.axis.kind === 'none' ? [0] : at.map((l) => v.axis.labels.indexOf(l));
  const one = (k: number) => (counts(v, k) ? v.y[k] : 0);
  const list = v.items.map((i, r) => ({ id: i.id, label: i.label, value: cols.reduce((s, c) => s + one(r * width(v) + c), 0) / cols.length })).filter((x) => x.value);
  const all = list.reduce((s, x) => s + (Number.isNaN(x.value) ? 0 : x.value), 0);
  return list.filter((x) => !Number.isNaN(x.value)).map((x) => ({ ...x, share: x.value / all })).sort((a, b) => b.value - a.value);
}

const SIGN: Record<string, string> = { '*': '·', '-': '−', '>=': '≥', '<=': '≤', '<>': '≠' };
const RANK: Record<string, number> = { '+': 1, '-': 1, '*': 2 };
/** Нужны ли скобки вокруг части формулы внутри действия outer. Справа от минуса они нужны и сумме: A − (B + C). */
const low = (x: Node, outer: string, right = false): boolean => {
  if (x.t === 'neg') return right;
  // Эти функции записываются действиями: ΔA это A − A прошлого года, поэтому скобки нужны и им
  const act = x.t === 'call' ? (x.f === 'РАЗНОСТЬ' ? '-' : x.f === 'РОСТ' || x.f === 'ИНДЕКС' || x.f === 'HHI' ? '*' : null) : x.t === 'bin' ? x.op : null;
  if (!act) return false;
  const own = act === '*' ? 2 : act === '-' ? 1 : RANK[act] ?? (act === '/' || act === '^' ? 3 : 0);
  return own < (RANK[outer] ?? 3) || (right && outer === '-' && own === 1);
};

/** Единицы, у которых масштаб на экране не совпадает с масштабом счёта. */
const SCALED = new Set(['money', 'tons', 'people', 'share', 'percent']);
const value1 = (v: number, u: Unit, raw: boolean): F => {
  if (!raw || !SCALED.has(u.k) || !Number.isFinite(v)) return num(show(v, u));
  const unit = u.k === 'money' ? `${NBSP}тыс.${NBSP}${u.cur === 'rub' ? '₽' : '$'}` : u.k === 'tons' ? `${NBSP}т` : '';
  return num(`${Math.abs(v) >= 1000 ? fmt(v, 0) : String(Number(v.toPrecision(4))).replace('.', ',').replace('-', '−')}${unit}`);
};

/** Входит ли клетка в сумму строк: строка без торговли входит, только если её назвал пользователь */
const counts = (v: Val, k: number) => alive(v, k) || (!!v.named && !!v.y[k]);

/** Сумма строк периода, как её считает ДОЛЯ: без пропусков, а если не торговали совсем, то ноль. */
function columnSum(v: Val, label: string): number {
  const c = v.axis.kind === 'none' ? 0 : v.axis.labels.indexOf(label);
  const col = v.items.flatMap((_, r) => (counts(v, r * width(v) + c) ? [v.y[r * width(v) + c]] : []));
  const y = col.filter((k) => !Number.isNaN(k));
  return y.length ? y.reduce((s, k) => s + k, 0) : col.length ? NaN : 0 * v.rest[c];
}

/** Эти функции сворачивают месяцы в годы или весь ряд в одно число: дальше по месяцам ничего не идёт */
const FOLDED = /^ПОГОДАМ$|^CAGR$|^КОРРЕЛ$|_ЗА$/;
/** Считается ли часть формулы по месяцам. */
const monthly = (n: Node, env: Env): boolean => {
  if (n.t === 'ref') return env[n.id]?.axis.kind === 'month';
  if (n.t === 'call') return !FOLDED.test(n.f) && n.args.some((x) => monthly(x, env));
  return n.t === 'bin' ? monthly(n.a, env) || monthly(n.b, env) : (n.t === 'neg' || n.t === 'pct') && monthly(n.a, env);
};
/** Год пишется слитно: 2021, а не 2 021 */
const plainNum = (v: number) => num(Number.isInteger(v) && v >= 1900 && v <= 2100 ? String(v) : literal(v));
/** Число из формулы: у очень маленьких знаков столько, чтобы они не превратились в ноль */
function literal(v: number): string {
  const a = Math.abs(v);
  return fmt(v, a > 0 && a < 1 ? Math.min(20, Math.max(6, Math.ceil(-Math.log10(a)) + 5)) : 6);
}

/** Формула в общем виде, как в статье: A_i / Σ A_i. */
export function symbolic(n: Node, env: Env): F {
  const s = (x: Node) => symbolic(x, env);
  switch (n.t) {
    case 'num':
      return num(literal(n.v));
    case 'str':
      return text(n.v);
    case 'ref':
      return env[n.id] && env[n.id].dim !== 'total' ? sub(id(n.id), id('i')) : id(n.id);
    case 'neg':
      return row(op('−'), low(n.a, '-', true) ? paren(s(n.a)) : s(n.a));
    case 'pct':
      return row(n.a.t === 'bin' ? paren(s(n.a)) : s(n.a), op('%'));
    case 'bin':
      return n.op === '/' ? frac(s(n.a), s(n.b)) : n.op === '^' ? sup(paren(s(n.a)), s(n.b)) : row(low(n.a, n.op) ? paren(s(n.a)) : s(n.a), op(SIGN[n.op] ?? n.op), low(n.b, n.op, true) ? paren(s(n.b)) : s(n.b));
    case 'call': {
      const [a, b] = n.args;
      const total = (x: Node) => sum(id('i'), low(x, '*') || x.t === 'neg' ? paren(s(x)) : s(x));
      /** То же значение раньше: шаг по умолчанию у РОСТ для месяцев двенадцать, у остальных один */
      const past = () => sub(paren(s(a)), text(`t−${b ? (b.t === 'num' ? b.v : b.t === 'bin' || b.t === 'neg' ? `(${print(b)})` : print(b)) : n.f === 'РОСТ' && monthly(a, env) ? 12 : 1}`));
      if (n.f === 'СУММА' && n.args.length === 1) return total(a);
      if (n.f === 'ДОЛЯ') return frac(s(a), b ? s(b) : total(a));
      if (n.f === 'HHI') return row(num('10 000'), op('·'), sum(id('i'), sup(paren(frac(s(a), total(a))), num('2'))));
      if (n.f === 'РОСТ') return row(paren(row(frac(s(a), past()), op('−'), num('1'))), op('·'), num('100'));
      if (n.f === 'РАЗНОСТЬ') return row(s(a), op('−'), past());
      if (n.f === 'ЛАГ') return past();
      if (n.f === 'ИНДЕКС') return row(frac(s(a), sub(paren(s(a)), b.t === 'num' ? num(String(b.v)) : text('база'))), op('·'), num('100'));
      if (FN[n.f]) return row(text(FN[n.f]), paren(s(a)));
      if (n.f === 'МОДУЛЬ') return row(op('|'), s(a), op('|'));
      if (n.f === 'КОРЕНЬ') return sup(paren(s(a)), text('1/2'));
      const arg = (x: Node) => (x.t === 'num' ? plainNum(x.v) : s(x));
      const args = n.args.flatMap((x, i) => (i ? [op(';'), arg(x)] : [arg(x)]));
      return row(text(n.f), paren(...args));
    }
  }
}

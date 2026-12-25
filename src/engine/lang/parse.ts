import { en, fnNames, t } from '@/i18n/t';
import { FormulaError } from './error';
import { findFunction, FUNCTIONS } from './functions';

/** Разбор формулы. Правила как в русском Excel: запятая внутри числа, аргументы через точку с запятой. */
export interface Span {
  at: number;
  len: number;
}

export type Node = Span &
  (
    | { t: 'num'; v: number }
    | { t: 'str'; v: string }
    | { t: 'ref'; id: string }
    | { t: 'neg' | 'pct'; a: Node }
    | { t: 'bin'; op: BinOp; a: Node; b: Node }
    | { t: 'call'; f: string; args: Node[] }
  );

export type BinOp = '+' | '-' | '*' | '/' | '^' | '>' | '<' | '>=' | '<=' | '=' | '<>';

interface Tok extends Span {
  k: 'num' | 'str' | 'name' | 'op' | 'end';
  v: string;
}

/** Кириллические буквы, которые выглядят как латинские: в русской раскладке их путают чаще всего. */
const LOOK: Record<string, string> = { А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'P', Т: 'T', Х: 'X', У: 'Y' };
export const normalizeId = (s: string) => [...s.toUpperCase()].map((c) => LOOK[c] ?? c).join('');

const OPS = ['>=', '<=', '<>', '+', '-', '*', '/', '^', '%', '(', ')', ';', ',', '>', '<', '='];
const SAME: Record<string, string> = { '−': '-', '–': '-', '×': '*', '·': '*', '÷': '/', '≥': '>=', '≤': '<=', '≠': '<>', '«': '"', '»': '"', '“': '"', '”': '"' };

/** ПОГОДАМ(A; "сумма") по-английски пишут TO_YEARS(A; "sum"): внутри формулы слово всегда русское. */
const HOW = Object.entries({ сумма: ['sum'], среднее: ['average', 'mean'] });
const russian = (s: string) => HOW.find(([, list]) => list.includes(s.trim().toLowerCase()))?.[0] ?? s;

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = SAME[src[i]] ?? src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^\d+(?:[.,]\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ k: 'num', v: num[0].replace(',', '.'), at: i, len: num[0].length });
      i += num[0].length;
      continue;
    }
    const name = /^[\p{L}_][\p{L}\d_]*/u.exec(src.slice(i));
    if (name) {
      out.push({ k: 'name', v: name[0], at: i, len: name[0].length });
      i += name[0].length;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && (SAME[src[j]] ?? src[j]) !== '"') j++;
      if (j >= src.length) throw new FormulaError('Кавычка открыта, но не закрыта', i, 1);
      out.push({ k: 'str', v: russian(src.slice(i + 1, j)), at: i, len: j - i + 1 });
      i = j + 1;
      continue;
    }
    const two = c.length === 2 ? c : OPS.find((o) => o.length === 2 && src.startsWith(o, i));
    const op = two ?? OPS.find((o) => o === c);
    if (!op) throw new FormulaError(`Не понимаю символ «${src[i]}»`, i, 1);
    const len = c.length === 2 ? 1 : op.length;
    out.push({ k: 'op', v: op, at: i, len });
    i += len;
  }
  out.push({ k: 'end', v: '', at: src.length, len: 0 });
  return out;
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}

function suggest(name: string): string {
  const up = name.toUpperCase();
  let best = '';
  let score = Infinity;
  for (const f of FUNCTIONS)
    for (const n of [f.name, ...f.alias]) {
      const s = n.startsWith(up) || up.startsWith(n) ? 1 : distance(up, n);
      if (s < score) [best, score] = [f.name, s];
    }
  return score <= Math.max(2, up.length / 3) ? ` Возможно, вы имели в виду ${best}?` : ' Список функций открывается кнопкой рядом с полем.';
}

const LEVELS: BinOp[][] = [['>', '<', '>=', '<=', '=', '<>'], ['+', '-'], ['*', '/'], ['^']];

export function parse(source: string): Node {
  const lead = /^\s*=/.exec(source)?.[0].length ?? 0;
  const toks = lex(source.slice(lead)).map((t) => ({ ...t, at: t.at + lead }));
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek().k === 'op' && peek().v === v;
  const span = (from: Span, to: Span): Span => ({ at: from.at, len: to.at + to.len - from.at });

  if (peek().k === 'end') throw new FormulaError('Напишите формулу, например A / СУММА(A)');

  function binary(level: number): Node {
    if (level === LEVELS.length) return postfix();
    let a = binary(level + 1);
    while (peek().k === 'op' && (LEVELS[level] as string[]).includes(peek().v)) {
      const op = toks[p++].v as BinOp;
      const b = binary(level + 1);
      a = { t: 'bin', op, a, b, ...span(a, b) };
    }
    return a;
  }

  function postfix(): Node {
    let a = unary();
    while (isOp('%')) a = { t: 'pct', a, ...span(a, toks[p++]) };
    return a;
  }

  function unary(): Node {
    const from = peek();
    if (isOp('-')) {
      p++;
      const a = unary();
      return { t: 'neg', a, ...span(from, a) };
    }
    if (isOp('+')) {
      p++;
      return unary();
    }
    return atom();
  }

  function atom(): Node {
    const t = toks[p++];
    if (t.k === 'num') return { t: 'num', v: Number(t.v), at: t.at, len: t.len };
    if (t.k === 'str') return { t: 'str', v: t.v, at: t.at, len: t.len };
    if (t.k === 'op' && t.v === '(') {
      const inner = binary(0);
      const close = toks[p];
      if (!isOp(')')) throw new FormulaError('Не хватает закрывающей скобки', t.at, 1);
      p++;
      return { ...inner, ...span(t, close) };
    }
    if (t.k === 'name') return isOp('(') ? call(t) : { t: 'ref', id: normalizeId(t.v), at: t.at, len: t.len };
    if (t.k === 'end') throw new FormulaError('Формула обрывается: после действия нужен блок, число или функция', Math.max(0, t.at - 1), 1);
    throw new FormulaError(`Здесь ждал блок, число или функцию, а стоит «${t.v}»`, t.at, t.len);
  }

  function call(name: Tok): Node {
    const f = findFunction(name.v);
    if (!f) throw new FormulaError(`Нет функции «${name.v}».${suggest(name.v)}`, name.at, name.len);
    const open = toks[p++];
    const args: Node[] = [];
    if (!isOp(')')) {
      for (;;) {
        args.push(binary(0));
        if (!isOp(';') && !isOp(',')) break;
        p++;
      }
    }
    const close = toks[p];
    if (!isOp(')')) throw new FormulaError(`У функции ${f.name} не хватает закрывающей скобки`, open.at, 1);
    p++;
    if (args.length < f.min || args.length > f.max)
      throw new FormulaError(`${f.name} пишется так: ${f.sign}. ${args.length < f.min ? 'Не хватает аргументов' : 'Аргументов слишком много'}`, name.at, close.at - name.at + 1);
    return { t: 'call', f: f.name, args, ...span(name, close) };
  }

  const root = binary(0);
  const rest = peek();
  if (rest.k !== 'end') {
    if (isOp(')')) throw new FormulaError('Лишняя закрывающая скобка', rest.at, 1);
    throw new FormulaError(`Между частями формулы нужен знак действия, а стоит «${source.slice(rest.at, rest.at + rest.len)}»`, rest.at, rest.len);
  }
  return root;
}

/** Блоки, на которые ссылается формула. */
export function refs(n: Node, out = new Set<string>()): Set<string> {
  if (n.t === 'ref') out.add(n.id);
  else if (n.t === 'call') n.args.forEach((a) => refs(a, out));
  else if (n.t === 'bin') refs(n.b, refs(n.a, out));
  else if (n.t === 'neg' || n.t === 'pct') refs(n.a, out);
  return out;
}

const PRIORITY: Record<BinOp, number> = { '>': 0, '<': 0, '>=': 0, '<=': 0, '=': 0, '<>': 0, '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };

/** Формула в едином виде: русские имена функций, пробелы вокруг знаков, только нужные скобки. */
/** Число без показателя степени: «1e-8» обратно в формулу не вставить, а «0,00000001» можно. */
export function decimal(v: number): string {
  const s = String(v);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-])(\d+)$/.exec(s);
  if (!m) return s;
  const [, sign, a, b = '', way, power] = m;
  const digits = a + b;
  const k = Number(power);
  return sign + (way === '-' ? `0.${'0'.repeat(k - 1)}${digits}` : digits.padEnd(k + 1, '0'));
}

export function print(n: Node): string {
  switch (n.t) {
    case 'num':
      return en() ? decimal(n.v) : decimal(n.v).replace('.', ',');
    case 'str':
      return `"${t(n.v)}"`;
    case 'ref':
      return n.id;
    case 'neg':
      return `-${n.a.t === 'bin' ? `(${print(n.a)})` : print(n.a)}`;
    case 'pct':
      return `${n.a.t === 'bin' ? `(${print(n.a)})` : print(n.a)}%`;
    case 'call':
      return `${fnNames(n.f)}(${n.args.map(print).join('; ')})`;
    case 'bin': {
      const own = PRIORITY[n.op];
      const left = n.a.t === 'bin' && PRIORITY[n.a.op] < own;
      const right = n.b.t === 'bin' && PRIORITY[n.b.op] <= own;
      return `${left ? `(${print(n.a)})` : print(n.a)} ${n.op} ${right ? `(${print(n.b)})` : print(n.b)}`;
    }
  }
}

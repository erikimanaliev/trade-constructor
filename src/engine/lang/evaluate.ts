import type { Val } from '../data/grid';
import { combine, NUM } from '../unit';
import { FormulaError } from './error';
import { findFunction, type Arg } from './functions';
import { map, scalar, zip } from './ops';
import type { BinOp, Node } from './parse';

/** Блоки, на которые можно ссылаться: A, B, C… */
export type Env = Record<string, Val>;

const APPLY: Record<BinOp, (a: number, b: number) => number> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => (b === 0 ? NaN : a / b),
  // В JavaScript NaN ** 0 = 1, но неизвестное число в любой степени остаётся неизвестным
  '^': (a, b) => (Number.isNaN(a) ? NaN : a ** b),
  '>': (a, b) => +(a > b),
  '<': (a, b) => +(a < b),
  '>=': (a, b) => +(a >= b),
  '<=': (a, b) => +(a <= b),
  '=': (a, b) => +(a === b),
  '<>': (a, b) => +(a !== b),
};

/** Считает формулу. В memo остаются значения всех её частей: из них строится пошаговое объяснение. */
export function evaluate(n: Node, env: Env, memo: Map<Node, Val> = new Map()): Val {
  const done = memo.get(n);
  if (done) return done;
  try {
    const v = compute(n, env, memo);
    memo.set(n, v);
    return v;
  } catch (e) {
    // Ошибка из глубины получает место в тексте: ближайшую часть формулы, где она случилась
    if (e instanceof FormulaError && !e.len) throw new FormulaError(e.message, n.at, n.len);
    throw e;
  }
}

function compute(n: Node, env: Env, memo: Map<Node, Val>): Val {
  switch (n.t) {
    case 'num':
      return scalar(n.v);
    case 'str':
      throw new FormulaError('Текст в кавычках можно писать только внутри функций', n.at, n.len);
    case 'ref': {
      const v = env[n.id];
      const list = Object.keys(env);
      if (!v) throw new FormulaError(`Блока ${n.id} нет.${list.length ? ` Есть ${list.join(', ')}` : ' Добавьте блок данных'}`, n.at, n.len);
      return v;
    }
    case 'neg':
      return map(evaluate(n.a, env, memo), (x) => -x);
    case 'pct':
      return map(evaluate(n.a, env, memo), (x) => x / 100);
    case 'bin': {
      const a = evaluate(n.a, env, memo);
      const b = evaluate(n.b, env, memo);
      const test = '<>='.includes(n.op[0]);
      return zip([a, b], test ? (x, y) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : APPLY[n.op](x, y)) : APPLY[n.op], test ? NUM : combine(n.op, a.unit, b.unit, n.b.t === 'num' ? n.b.v : undefined));
    }
    case 'call':
      return findFunction(n.f)!.run(n.args.map((x): Arg => (x.t === 'str' ? x.v : evaluate(x, env, memo))));
  }
}

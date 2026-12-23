import type { Val } from '../data/grid';
import type { Env } from './evaluate';
import { lagSize, pick } from './explain';
import type { Node } from './parse';

/** Где на листах Excel лежат блоки данных. Строки всех блоков с одной разбивкой идут в одном порядке. */
export interface Sheets {
  [block: string]: { name: string; row: Map<string, number>; first: number; last: number; col: Map<string, string> };
}

interface Ctx {
  sheets: Sheets;
  env: Env;
  memo: Map<Node, Val>;
}

/** Для этой части формулы нет простой записи в одной ячейке: на лист пойдёт число. */
class NoExcel extends Error {}
const no = (): never => {
  throw new NoExcel();
};

const ORDER: Record<string, number> = { '>': 0, '<': 0, '>=': 0, '<=': 0, '=': 0, '<>': 0, '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
type S = { s: string; p: number };
const atom = (s: string): S => ({ s, p: 9 });
const wrap = (x: S, min: number) => (x.p < min ? `(${x.s})` : x.s);
const bin = (a: S, o: string, b: S): S => ({ s: `${wrap(a, ORDER[o])}${o}${wrap(b, ORDER[o] + 1)}`, p: ORDER[o] });

/** Формула ячейки Excel для строки item и периода t или null, если такой формулы нет. */
export function excelCell(n: Node, c: Ctx, item: string, t: number): string | null {
  const label = c.memo.get(n)!.axis.labels[t] ?? '';
  try {
    return cell(n, label).s;
  } catch (e) {
    if (e instanceof NoExcel) return null;
    throw e;
  }

  function moved(x: Node, at: string, k: number): string {
    const list = c.memo.get(x)!.axis.labels;
    return list[list.indexOf(at) - k] ?? no();
  }

  /** Периоды, которые называет аргумент: год, месяц или весь год у месячного ряда. */
  function periods(x: Node | undefined, of: Node): string[] {
    const labels = c.memo.get(of)!.axis.labels;
    if (!x) return no();
    const want = x.t === 'num' ? String(x.v) : x.t === 'str' ? x.v : no();
    return labels.filter((l) => l === want || l.startsWith(`${want}-`));
  }

  function stretch(args: Node[]): string[] {
    const labels = c.memo.get(args[0])!.axis.labels;
    const from = args[1] ? periods(args[1], args[0])[0] : labels[0];
    const to = args[2] ? periods(args[2], args[0]).at(-1)! : labels[labels.length - 1];
    return labels.slice(labels.indexOf(from), labels.indexOf(to) + 1);
  }

  /** Функция от нескольких периодов одной строки. */
  function many(f: string, x: Node, list: string[]): S {
    const run = x.t === 'ref' && list.length > 2 && cell(x, list[0]).s !== '0';
    return atom(`${f}(${run ? `${cell(x, list[0]).s}:${cell(x, list[list.length - 1]).s.split('!')[1]}` : list.map((l) => cell(x, l).s).join(',')})`);
  }

  function cell(x: Node, at: string): S {
    switch (x.t) {
      case 'num':
        return atom(String(x.v));
      case 'str':
        return no();
      case 'ref': {
        const s = c.sheets[x.id] ?? no();
        const v = c.env[x.id];
        const r = v.dim === 'total' ? s.first : s.row.get(item);
        const k = v.axis.kind === 'none' ? [...s.col.values()][0] : s.col.get(at);
        // Строки нет в этом блоке: торговли не было, это ноль
        if (r === undefined) return Number.isNaN(v.fill) ? no() : atom('0');
        return k ? atom(`${s.name}!${k}${r}`) : no();
      }
      case 'neg':
        return { s: `-${wrap(cell(x.a, at), 9)}`, p: 2 };
      case 'pct':
        return bin(cell(x.a, at), '/', atom('100'));
      case 'bin': {
        const r = bin(cell(x.a, at), x.op, cell(x.b, at));
        return ORDER[x.op] ? r : atom(`IF(${r.s},1,0)`);
      }
      case 'call':
        return call(x, at);
    }
  }

  function call(x: Extract<Node, { t: 'call' }>, at: string): S {
    const [a, b] = x.args;
    const v = c.memo.get(a)!;
    const each = (f: string) => atom(`${f}(${x.args.map((y) => cell(y, at).s).join(',')})`);
    const fold = (f: string) => (a.t === 'ref' ? atom(`${f}(${range(a, at).s})`) : no());
    const down = v.dim !== 'total';
    switch (x.f) {
      case 'СУММА':
        if (x.args.length > 1) return each('SUM');
        return !down ? cell(a, at) : a.t === 'ref' ? fold('SUM') : atom(`SUMPRODUCT(${range(a, at).s})`);
      case 'ДОЛЯ':
        return bin(cell(a, at), '/', b ? cell(b, at) : total(a, at));
      case 'СРЕДНЕЕ':
        return x.args.length > 1 ? each('AVERAGE') : fold('AVERAGE');
      case 'МЕДИАНА':
        return x.args.length > 1 ? each('MEDIAN') : fold('MEDIAN');
      case 'МИН':
        return x.args.length > 1 ? each('MIN') : fold('MIN');
      case 'МАКС':
        return x.args.length > 1 ? each('MAX') : fold('MAX');
      case 'СТОТКЛ':
        return fold('STDEV');
      case 'СЧЁТ':
        return a.t === 'ref' ? atom(`COUNTIF(${range(a, at).s},">0")`) : no();
      case 'РАНГ':
        return a.t === 'ref' ? atom(`RANK(${cell(a, at).s},${range(a, at).s})`) : no();
      case 'ЛАГ':
        return cell(a, moved(a, at, lagSize(x, v)));
      case 'РАЗНОСТЬ':
        return bin(cell(a, at), '-', cell(a, moved(a, at, lagSize(x, v))));
      case 'РОСТ':
        return bin({ s: `(${bin(cell(a, at), '/', cell(a, moved(a, at, lagSize(x, v)))).s}-1)`, p: 9 }, '*', atom('100'));
      case 'ИНДЕКС': {
        const base = periods(b, a);
        return bin(bin(cell(a, at), '/', base.length > 1 ? many('AVERAGE', a, base) : cell(a, base[0])), '*', atom('100'));
      }
      case 'БАЗА': {
        const base = periods(b, a);
        return base.length > 1 ? many('AVERAGE', a, base) : cell(a, base[0]);
      }
      case 'СКОЛЬЗ': {
        const k = b.t === 'num' ? b.v : no();
        const i = v.axis.labels.indexOf(at);
        return many('AVERAGE', a, v.axis.labels.slice(i + 1 - k, i + 1));
      }
      case 'НАКОП':
        return many('SUM', a, v.axis.labels.slice(0, v.axis.labels.indexOf(at) + 1));
      case 'CAGR': {
        const l = stretch(x.args);
        const span = (l.length - 1) / (v.axis.kind === 'month' ? 12 : 1);
        return bin({ s: `((${bin(cell(a, l[l.length - 1]), '/', cell(a, l[0])).s})^(1/${span})-1)`, p: 9 }, '*', atom('100'));
      }
      case 'СРЕДНЕЕ_ЗА':
        return many('AVERAGE', a, stretch(x.args));
      case 'СУММА_ЗА':
        return many('SUM', a, stretch(x.args));
      case 'СТОТКЛ_ЗА':
        return many('STDEV', a, stretch(x.args));
      case 'КОРРЕЛ': {
        const l = v.axis.labels;
        const strip = (y: Node) => (y.t === 'ref' ? many('', y, l).s.slice(1, -1) : no());
        return atom(`CORREL(${strip(a)},${strip(b)})`);
      }
      case 'ПОГОДАМ':
        return many(b?.t === 'str' && /^ср/i.test(b.v) ? 'AVERAGE' : 'SUM', a, v.axis.labels.filter((l) => l.startsWith(`${at}-`)));
      case 'HHI':
        return a.t === 'ref' ? bin(bin(fold('SUMSQ'), '/', { s: `${fold('SUM').s}^2`, p: 9 }), '*', atom('10000')) : no();
      case 'HHIН': {
        const n = b ? wrap(cell(b, at), 3) : call({ ...x, f: 'СЧЁТ', args: [a] }, at).s;
        return a.t === 'ref' ? { s: `(${fold('SUMSQ').s}/${fold('SUM').s}^2-1/${n})/(1-1/${n})*10000`, p: 2 } : no();
      }
      case 'CR': {
        const k = b.t === 'num' && b.v <= 10 ? b.v : no();
        const r = a.t === 'ref' ? range(a, at).s : no();
        return { s: `(${Array.from({ length: k }, (_, i) => `LARGE(${r},${i + 1})`).join('+')})/SUM(${r})*100`, p: 2 };
      }
      case 'ТЕЙЛ':
      case 'ЭНТРОПИЯ': {
        const r = a.t === 'ref' ? range(a, at).s : no();
        const e = `SUMPRODUCT(${r}/SUM(${r}),LN(${r}/SUM(${r})+(${r}<=0)))`;
        const n = b ? cell(b, at).s : `COUNTIF(${r},">0")`;
        return x.f === 'ТЕЙЛ' ? { s: `LN(${n})+${e}`, p: 1 } : { s: `-${e}`, p: 2 };
      }
      case 'LN':
        return each('LN');
      case 'LOG10':
        return each('LOG10');
      case 'EXP':
        return each('EXP');
      case 'КОРЕНЬ':
        return each('SQRT');
      case 'МОДУЛЬ':
        return each('ABS');
      case 'ЕСЛИ':
        return each('IF');
      case 'ОКРУГЛ':
        return atom(`ROUND(${cell(a, at).s},${b ? cell(b, at).s : 0})`);
      case 'ЕСЛИПУСТО':
        return cell(Number.isNaN(pick(v, item, at) ?? NaN) ? b : a, at);
      default:
        return no();
    }
  }

  function total(x: Node, at: string): S {
    return atom(`${x.t === 'ref' ? 'SUM' : 'SUMPRODUCT'}(${range(x, at).s})`);
  }

  /** Столбец значений сразу по всем строкам: то, что складывает SUMPRODUCT. */
  function range(x: Node, at: string): S {
    if (x.t === 'num') return atom(String(x.v));
    const v = c.memo.get(x)!;
    if (v.dim === 'total') return cell(x, at);
    if (x.t === 'ref') {
      const s = c.sheets[x.id];
      const k = s.col.get(at) ?? no();
      return atom(`${s.name}!${k}$${s.first}:${k}$${s.last}`);
    }
    if (x.t === 'neg') return { s: `-${wrap(range(x.a, at), 9)}`, p: 2 };
    if (x.t === 'pct') return bin(range(x.a, at), '/', atom('100'));
    if (x.t === 'bin') {
      const r = bin(range(x.a, at), x.op, range(x.b, at));
      // Деление по строкам даёт ошибку на нулях, а внутри SUMPRODUCT её не обойти
      if (x.op === '/' && c.memo.get(x.b)!.dim !== 'total') return no();
      return ORDER[x.op] ? r : atom(`(${r.s})*1`);
    }
    if (x.t === 'call') {
      const [a, b] = x.args;
      if (x.f === 'ДОЛЯ') return b && c.memo.get(b)!.dim !== 'total' ? no() : bin(range(a, at), '/', b ? cell(b, at) : total(a, at));
      if (x.f === 'МОДУЛЬ') return atom(`ABS(${range(a, at).s})`);
      if (x.f === 'ЛАГ') return range(a, moved(a, at, lagSize(x, c.memo.get(a)!)));
      if (x.f === 'РАЗНОСТЬ') return bin(range(a, at), '-', range(a, moved(a, at, lagSize(x, c.memo.get(a)!))));
      if ((x.f === 'МИН' || x.f === 'МАКС') && x.args.length === 2) {
        const [p, q] = [range(a, at), range(b, at)];
        return atom(`(${p.s}+${q.s}${x.f === 'МИН' ? '-' : '+'}ABS(${bin(p, '-', q).s}))/2`);
      }
    }
    return no();
  }
}

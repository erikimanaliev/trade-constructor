import { and, count, fmt, NBSP } from '../format';
import type { Coef, FitColumn, ModelResult, Note, TestResult } from '../outcome';
import type { Term } from '../recipe';
import { quantile, sameSlopes } from '../stats/quantile';
import { groupIds } from './design';
import { covOf, type Fitted } from './estimate';
import type { Frame } from './frame';
import { pText, shiftText, sig, type Estimate, type SayContext } from './say';
import { low, sameTerm, termLabel } from './terms';
import { oneMonth, variable } from './vars';

/** Квантильная регрессия словами: чем отличается эффект у слабых и сильных наблюдений. */

const at = (tau: number) => fmt(tau, 2);
const plain = (t: Term) => !t.sq && !t.by && !t.d && !oneMonth(t.v);

/** Один коэффициент на одном квантиле. Слов «в среднем» здесь быть не может: это не среднее. */
export function sayQuantile(c: SayContext, t: Term, e: Estimate, tau: number, joint = false): string {
  if (!Number.isFinite(e.beta) || !Number.isFinite(e.p)) return '';
  if (e.p >= 0.1) return `Квантиль ${at(tau)}: связь не доказана, коэффициент нельзя отличить от нуля (${pText(e.p)}).`;
  const v = variable(c.data, t.v);
  const Y = low(termLabel(c.data, { ...c.y, ln: undefined }, c.names));
  const x = low(termLabel(c.data, { ...t, ln: undefined }, c.names));
  const weak = e.p >= 0.05 ? ' Значимо только на уровне 10 %.' : '';
  // Рядом стоит квадрат, логарифм или произведение этой же переменной: её коэффициент один на все уровни уже не эффект
  if (joint) return `Квантиль ${at(tau)}: коэффициент ${sig(e.beta)} читается вместе с квадратом, логарифмом или произведением этой же переменной, а не сам по себе.${weak}`;
  if (!plain(t) || c.y.d) return `Квантиль ${at(tau)}: коэффициент ${sig(e.beta)}.${weak}`;
  if (v.dummy) return c.y.ln ? `Квантиль ${at(tau)}: если есть «${v.label}», ${Y} ${shiftText(e.beta)} при прочих равных.${weak}` : `Квантиль ${at(tau)}: если есть «${v.label}», ${Y} отличается на ${sig(e.beta)} при прочих равных.${weak}`;
  if (c.y.ln && t.ln) return `Квантиль ${at(tau)}: если ${x} больше на 1${NBSP}%, ${Y} ${e.beta > 0 ? 'больше' : 'меньше'} на ${sig(Math.abs(e.beta))}${NBSP}% при прочих равных.${weak}`;
  return `Квантиль ${at(tau)}: коэффициент ${sig(e.beta)} при прочих равных.${weak}`;
}

export interface Compared {
  say: string[];
  tests: TestResult[];
}

/** Столбцы с одной и той же моделью на разных квантилях: сравниваем самый низкий и самый высокий. */
export function compare(f: Frame, fits: Fitted[], cols: FitColumn[]): Compared | null {
  const last = fits[fits.length - 1];
  if (!last.quant) return null;
  const same = (m: Fitted) =>
    !!m.quant && sameTerm(m.col.y, last.col.y) && m.col.x.length === last.col.x.length && m.col.x.every((t) => last.col.x.some((u) => sameTerm(t, u))) && m.fe.join() === last.fe.join() && m.col.se === last.col.se && m.cluster.join() === last.cluster.join();
  const list = fits.filter(same).sort((a, b) => a.quant!.tau - b.quant!.tau);
  const [a, b] = [list[0], list[list.length - 1]];
  if (a.quant!.tau === b.quant!.tau) return null;
  const [lo, hi] = [at(a.quant!.tau), at(b.quant!.tau)];
  const c = cols[fits.indexOf(b)];
  const from = cols[fits.indexOf(a)];
  const cov = covOf(f, last.d, last.col);
  const rows = c.coefs.filter((x) => x.name !== 'const').flatMap((x) => {
    const y = from.coefs.find((k) => k.name === x.name);
    const w = y && sameSlopes(a.quant!, b.quant!, [x.name], cov);
    return w ? [{ x, y, w }] : [];
  });
  const tests = rows.map(({ x, y, w }): TestResult => ({
    id: `same-${x.name}`,
    name: `${x.label}: квантили ${lo} и ${hi}`,
    h0: 'коэффициент на обоих квантилях один и тот же',
    stat: w.stat,
    statName: `F(${w.df1}, ${fmt(w.df2, 0)})`,
    p: w.p,
    say: w.p < 0.05 ? `Отличается: ${sig(y!.beta)} и ${sig(x.beta)}.` : `Различие не доказано: ${sig(y!.beta)} и ${sig(x.beta)}.`,
    ok: null,
  }));
  const say: string[] = [];
  const diff = rows.filter(({ w }) => w.p < 0.05);
  const [first] = rows;
  if (first) {
    const { x, y, w } = first;
    const pair = `${sig(y!.beta)} на квантиле ${lo} и ${sig(x.beta)} на квантиле ${hi}`;
    say.push(w.p < 0.05 ? `«${x.label}»: коэффициент ${pair}, различие значимо (${pText(w.p)}).` : `«${x.label}»: коэффициент ${pair}. Доказать, что они разные, нельзя (${pText(w.p)}).`);
  }
  const rest = diff.filter((r) => r !== first);
  if (rest.length) say.push(`Различается на разных квантилях${diff.length > rest.length ? ' ещё' : ''} ${and(rest.slice(0, 3).map(({ x, y }) => `«${x.label}» (${sig(y!.beta)} и ${sig(x.beta)})`))}.`);
  else if (rows.length > 1) say.push(diff.length ? 'У остальных переменных различий не видно.' : 'У остальных переменных различий тоже не видно.');
  return { say, tests };
}

const GRID = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
/** Больше стольких чисел в девяти расчётах браузер считает заметно долго */
const LIMIT = 2_000_000;

/** Коэффициент на девяти квантилях подряд: видно, растёт ли он к сильным наблюдениям */
export function process(f: Frame, m: Fitted, coefs: Coef[]): NonNullable<ModelResult['paths']> {
  const { d, col } = m;
  if (!coefs.length || d.y.length * (d.x.length + 1) > LIMIT) return [];
  const runs = GRID.flatMap((tau) => {
    if (tau === m.quant!.tau) return [{ tau, o: m.quant! }];
    try {
      const o = quantile({ y: d.y, x: d.x, tau, fe: m.fe.map((k) => ({ name: k, id: groupIds(f, d, k) })), cov: covOf(f, d, col) });
      return o.converged ? [{ tau, o }] : [];
    } catch {
      return []; // на краю бывает слишком мало наблюдений, такой квантиль пропускаем
    }
  });
  return coefs.filter((x) => !m.quant!.loose.includes(x.name)).map((x) => {
    const own = runs.filter(({ o }) => o.names.includes(x.name) && !o.loose.includes(x.name));
    const k = (o: (typeof runs)[number]['o']) => o.names.indexOf(x.name);
    return { title: `${x.label}: коэффициент на разных квантилях`, over: 'Квантиль', x: own.map(({ tau }) => at(tau)), at: own.map(({ tau }) => tau), y: own.map(({ o }) => o.beta[k(o)]), lo: own.map(({ o }) => o.ci[k(o)][0]), hi: own.map(({ o }) => o.ci[k(o)][1]) };
  });
}

export function quantileNotes(f: Frame, fits: Fitted[]): Note[] {
  const list = fits.filter((m) => m.quant);
  if (!list.length) return [];
  const what = f.kind === 'pairs' ? 'потоки' : 'страны';
  const out: Note[] = [
    {
      level: 'info', title: 'Что значит квантиль',
      text: `Квантиль 0,1 это не самые маленькие ${what}, а ${what}, у которых показатель гораздо ниже обычного при таких же значениях переменных. Квантиль 0,9 это те, у кого он гораздо выше. ${f.kind === 'pairs' ? 'Пары без торговли в расчёт с логарифмом не входят.' : ''}`.trim(),
    },
  ];
  const loose = [...new Set(list.flatMap((m) => m.quant!.loose.map((x) => m.d.labels.get(x) ?? 'Константа')))];
  if (loose.length) out.push({ level: 'stop', title: 'Оценка не единственная', text: `${and(loose.map((x) => `«${x}»`))}: одинаково хорошо подходит целый отрезок коэффициентов, поэтому число в таблице лишь одно из многих, а ошибок и значимости у него нет. Так бывает, когда показатель принимает мало разных значений. Возьмите другой квантиль или обычную регрессию.` });
  const vague = list.filter((m) => m.quant!.vague);
  if (vague.length) out.push({ level: 'warn', title: 'Ошибки зависят от выбора решения', text: `Квантиль ${and(vague.map((m) => at(m.quant!.tau)))}: коэффициенты в таблице единственные, а эффекты можно немного сдвинуть, и подгонка не изменится. Ошибки считаются по остаткам, поэтому у другого, столь же хорошего решения они и значимость были бы другими. Уровень значимости у границы 5 или 10${NBSP}% здесь ненадёжен.` });
  const few = list.filter((m) => Math.min(m.quant!.tau, 1 - m.quant!.tau) * m.out.n < 10 * m.out.k);
  if (few.length) out.push({ level: 'warn', title: 'На краю мало наблюдений', text: `Квантиль ${and(few.map((m) => at(m.quant!.tau)))}: по одну сторону от него меньше 10 наблюдений на каждый из ${count(Math.max(...few.map((m) => m.out.k)), 'параметра', 'параметров', 'параметров')}. Ошибки там ненадёжны, возьмите квантиль ближе к середине.` });
  return out;
}

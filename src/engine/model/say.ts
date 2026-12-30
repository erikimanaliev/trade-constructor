import { fmt, money, NBSP, pickScale, plural } from '../format';
import type { Method, Term } from '../recipe';
import { withUnit } from '../unit';
import { low, termLabel } from './terms';
import type { DataKind, Variable } from './types';
import { oneMonth, variable } from './vars';

/** Коэффициенты словами. Каждая фраза собирается из вида переменных слева и справа. */

const LEVELS = [0.01, 0.05, 0.1, 1];
/** Сколько знаков нужно p-value, чтобы округление не перенесло его через порог: 0,0996 это ещё не 0,1 */
function pDigits(p: number): number {
  let d = p < 0.01 ? 4 : p < 0.1 ? 3 : 2;
  while (d < 8 && LEVELS.some((a) => p < a !== Number(p.toFixed(d)) < a)) d++;
  return d;
}

export const pText = (p: number) => (Number.isNaN(p) ? 'p не определено' : p < 0.001 ? `p${NBSP}<${NBSP}${fmt(0.001, 3)}` : `p${NBSP}=${NBSP}${fmt(p, pDigits(p))}`);

const UP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** Число с нужным количеством знаков: 1,18; 0,035; 1 250. Меньше десятимиллионной: 4,6·10⁻⁹, иначе вышел бы ноль */
export function sig(v: number, digits = 2): string {
  const a = Math.abs(v);
  if (!a) return '0';
  if (digits - 1 - Math.floor(Math.log10(a)) > 8) {
    const [m, e] = v.toExponential(digits - 1).split('e-');
    return `${fmt(Number(m), digits - 1)}·10⁻${[...e].map((d) => UP[Number(d)]).join('')}`;
  }
  const need = a >= 100 ? 0 : a >= 1 ? digits : digits - 1 - Math.floor(Math.log10(a));
  return fmt(v, need);
}

/** «2,4 раза», «5 раз» */
export function times(r: number): string {
  const s = sig(r, 1);
  return `${s} ${s.includes(',') ? 'раза' : plural(Math.round(r), 'раз', 'раза', 'раз')}`;
}

/** Точка в конце, если её там ещё нет: «п. п.» кончается своей */
export const dot = (s: string) => (s.endsWith('.') ? s : `${s}.`);

export const moreLess = (up: boolean) => (up ? 'больше' : 'меньше');

/** «на 35 %» или «в 2,4 раза» по логарифмическому сдвигу */
export function shiftText(logShift: number): string {
  const r = Math.exp(logShift);
  if (r >= 2) return `${moreLess(true)} в ${times(r)}`;
  if (r <= 0.5) return `${moreLess(false)} в ${times(1 / r)}`;
  const p = (r - 1) * 100;
  return `${moreLess(p > 0)} на ${sig(Math.abs(p), Math.abs(p) < 10 ? 2 : 1)}${NBSP}%`;
}

export interface SayContext {
  data: DataKind;
  method: Method;
  y: Term;
  /** Свои подписи: событие называется так, как его назвал человек */
  names?: Record<string, string>;
}

/** Сколько процентов даёт рост переменной на 1 %. Большой коэффициент это уже не проценты: −101 значит −63 %, а не −101 % */
const elastic = (b: number) => (Math.abs(b) < 5 ? b : (1.01 ** b - 1) * 100);

/** Единица сдвига y, если y не в логарифме */
export function inUnits(c: SayContext, v: number): string {
  const y = variable(c.data, c.y.v);
  const a = Math.abs(v);
  // Меньше сотни долларов: в тысячах с двумя знаками осталось бы «на 0»
  if (y.unit === 'тыс. $') return a < 0.1 ? withUnit(sig(a), pickScale([a], 'usd').label) : money(a, 'usd');
  if (y.unit === '$' && a >= 1e6) return money(a / 1e3, 'usd');
  if (y.unit?.startsWith('%')) return `${sig(a)}${NBSP}п.${NBSP}п.`;
  if (y.unit === 'доля') return `${sig(a * 100)}${NBSP}п.${NBSP}п.`;
  return y.unit && !y.unit.startsWith('$ ') ? `${sig(a)}${NBSP}${y.unit}` : sig(a);
}

const AGO: Record<DataKind, [string, string]> = { pairs: ['год', 'лет'], panel: ['год', 'лет'], series: ['месяц', 'мес.'] };
const during: Record<DataKind, string> = { pairs: 'за год', panel: 'за год', series: 'за месяц' };

/** «расстояние», «нефть Brent (1 месяц назад)» */
function subject(c: SayContext, t: Term): string {
  const known = variable(c.data, t.v);
  const name = c.names?.[t.v] ?? known.as ?? known.label;
  return `${low(name)}${t.lag ? ` (${t.lag}${NBSP}${t.lag === 1 ? AGO[c.data][0] : AGO[c.data][1]} назад)` : ''}`;
}

/** «ВВП растёт», но «инвестиции растут» */
const grows = (x: string) => (/^\S+(ы|и|ые)( |$)|^(высокие|прочие|условия) /.test(x) ? 'растут' : 'растёт');

/** Шаг переменной словами: «на 1 процентный пункт», «на 1 (единица: $ за баррель)» */
const stepOf = (v: Variable) => v.step ?? (v.unit ? `на 1 (единица: ${v.unit})` : 'на 1');

/** Как назвать переменную в кавычках. Квадрат, произведение и прошлое значение это другие переменные, поэтому их имя полное */
const named = (c: SayContext, t: Term) => (t.sq || t.by || t.lag || t.d ? low(termLabel(c.data, t, c.names)) : low(variable(c.data, t.v).label));

export interface Estimate {
  beta: number;
  p: number;
}

/** Форма кривой. Одного значимого квадрата мало: у обоих краёв данных должен быть виден свой наклон (Линд и Мелум, 2010). */
function curve(up: boolean, [low, high]: [number, number] = [0, 0]): string {
  const U = up ? 'Кривая изогнута как U: сначала снижение, потом рост.' : 'Кривая изогнута как перевёрнутая U: сначала рост, потом снижение.';
  if (low < 0.1 && high < 0.1) {
    if (Math.max(low, high) < 0.05) return U;
    if (Math.min(low, high) >= 0.05) return `${U} И снижение, и рост видны только на уровне 10${NBSP}%.`;
    return `${U} ${low > high === up ? `Снижение при этом видно только на уровне 10${NBSP}%.` : `Рост при этом виден только на уровне 10${NBSP}%.`}`;
  }
  if (low >= 0.1 && high >= 0.1) return 'Связь изогнута, но ни рост, ни снижение по отдельности не доказаны.';
  if (up) return low >= 0.1 ? `При больших значениях рост виден, а снижение при малых не доказано (${pText(low)}), поэтому форма U под вопросом.` : `При малых значениях снижение видно, а рост при больших не доказан (${pText(high)}), поэтому форма U под вопросом.`;
  return low >= 0.1 ? `При больших значениях снижение видно, а рост при малых не доказан (${pText(low)}), поэтому перевёрнутая U под вопросом.` : `При малых значениях рост виден, а снижение при больших не доказано (${pText(high)}), поэтому перевёрнутая U под вопросом.`;
}

/** Форму кривой проверяют по наклонам у обоих краёв данных, а не по одному коэффициенту при квадрате */
export const shaped = (ends?: [number, number]) => !!ends && Math.max(...ends) < 0.1;

export function sayCoef(c: SayContext, t: Term, e: Estimate, squared?: { linear: boolean; turn?: string; ends?: [number, number] }): string {
  if (!Number.isFinite(e.beta) || !Number.isFinite(e.p)) return '';
  if (oneMonth(t.v)) return `${variable(c.data, t.v).label} учтён отдельно и на остальные коэффициенты не влияет.`;
  const form = shaped(squared?.ends);
  if (e.p >= 0.1 && form) return squared!.linear ? 'Читается вместе с квадратом этой же переменной.' : `${curve(e.beta > 0, squared!.ends)}${squared!.turn ? ` ${squared!.turn}` : ''} Сам коэффициент при квадрате отдельно незначим (${pText(e.p)}), но форму проверяют по наклонам у обоих краёв данных.`;
  if (e.p >= 0.1) return `Связь не доказана: коэффициент при «${named(c, t)}» нельзя отличить от нуля (${pText(e.p)}).`;
  const weak = e.p >= 0.05 ? ' Значимо только на уровне 10 %.' : '';
  if (squared?.linear) return `Читается вместе с квадратом этой же переменной.${weak}`;
  if (t.sq && !t.by && !squared && (t.ln || t.d || t.lag))
    return `Здесь стоит только «${termLabel(c.data, t, c.names)}», без самой переменной: чем это значение больше, тем ${e.beta > 0 ? 'выше' : 'ниже'} ${low(c.names?.[c.y.v] ?? variable(c.data, c.y.v).label)}. О росте самой переменной это прямо не говорит: направление и сила зависят от её уровня. Обычно вместе с квадратом ставят и саму переменную.${weak}`;
  if (t.sq && !t.by && !squared) {
    const v = variable(c.data, t.v);
    return `Здесь стоит только квадрат, без самой переменной: чем больше «${low(v.label)}» по модулю, тем ${e.beta > 0 ? 'выше' : 'ниже'} ${low(c.names?.[c.y.v] ?? variable(c.data, c.y.v).label)}, и каждый следующий шаг меняет ответ сильнее. Одним числом такой эффект не выразить. Обычно вместе с квадратом ставят и саму переменную.${weak}`;
  }
  if (squared) return `${curve(e.beta > 0, squared.ends)}${squared.turn ? ` ${squared.turn}` : ''}${weak}`;

  const y = c.y;
  const Y = low(c.names?.[y.v] ?? variable(c.data, y.v).label);
  const relative = y.ln || c.method === 'ppml';
  if (t.by) {
    const a = variable(c.data, t.v);
    const b = variable(c.data, t.by.v);
    // Квадрат, изменение или прошлое значение это другая переменная, поэтому множитель называем полностью
    const first = t.sq || t.d || t.lag ? termLabel(c.data, { ...t, by: undefined }, c.names) : a.label;
    if (t.by.sq && (t.by.ln || t.by.d || t.by.lag)) return `Коэффициент при «${first}» меняется вместе с «${termLabel(c.data, t.by, c.names)}»: чем это значение больше, тем коэффициент ${e.beta > 0 ? 'выше' : 'ниже'}.${weak}`;
    if (t.by.sq) return `Коэффициент при «${first}» меняется вместе с квадратом «${low(b.label)}»: чем он больше, тем коэффициент ${e.beta > 0 ? 'выше' : 'ниже'}.${weak}`;
    // У логарифма единица это рост в e раз, а у его изменения сто логарифмических пунктов за период
    const rate = t.by.d && t.by.ln;
    const cond = b.dummy && !t.by.d ? `Когда выполняется «${b.label}»` : t.by.d ? `Когда ${subject(c, t.by)} ${during[c.data]} меняется ${rate ? `на 1${NBSP}лог.${NBSP}п.` : stepOf(b)} больше` : `Когда ${subject(c, t.by)} больше ${t.by.ln ? 'в 2,7 раза' : stepOf(b)}`;
    return `${cond}, коэффициент при «${first}» ${e.beta > 0 ? 'выше' : 'ниже'} на ${sig(Math.abs(e.beta * (rate ? 0.01 : t.by.ln || b.dummy ? 1 : (b.size ?? 1))), 3)}.${weak}`;
  }
  const v = variable(c.data, t.v);
  const x = subject(c, t);
  // Коэффициент модели с логарифмом говорит о среднем геометрическом: у обычного среднего знак бывает другим
  const mean = y.ln && c.method !== 'ppml' ? 'в среднем (геометрическом)' : 'в среднем';
  const ago = t.lag ? ` Считается по состоянию ${t.lag}${NBSP}${t.lag === 1 ? AGO[c.data][0] : AGO[c.data][1]} назад.` : '';
  if (v.dummy && !t.d && y.d) {
    // Слева изменение, поэтому сдвигается темп, а не уровень
    const pace = relative ? `${e.beta > 0 ? '+' : '−'}${sig(Math.abs(e.beta * 100))}${NBSP}лог.${NBSP}п.` : `${e.beta > 0 ? '+' : '−'}${inUnits(c, e.beta)}`;
    return `${t.v === 'event' ? (c.names?.event ? `«${c.names.event}»` : 'Событие') : `«${v.label}»`}: изменение показателя «${Y}» ${during[c.data]} в среднем сдвигается на ${dot(pace)} Это сдвиг темпа, а не разовое изменение уровня.${ago}${weak}`;
  }
  if (v.dummy && !t.d) {
    const effect = relative ? shiftText(e.beta) : `${moreLess(e.beta > 0)} на ${inUnits(c, e.beta)}`;
    if (t.v === 'event')
      return `${c.names?.event ? `«${c.names.event}»` : 'Событие'}: ${Y}${c.data === 'pairs' ? ' выбранных пар' : c.data === 'panel' ? ' выбранных стран' : ''} ${mean} ${effect}, чем было бы по модели без события.${ago}${weak}`;
    const lead = v.when ?? `Если есть «${v.label}»,`;
    return `${lead} ${Y} ${mean} ${effect} при прочих равных.${ago}${weak}`;
  }
  const size = v.size ?? 1;
  const step = stepOf(v);
  // изменения: «если нефть за месяц растёт на 1${NBSP}%, экспорт меняется на +0,35 %»
  if (t.d || y.d) {
    const signed = (n: string, up: boolean) => `${up ? '+' : '−'}${n}`;
    const left = t.d ? `Если ${x} ${during[c.data]} ${grows(x)} ${t.ln ? `на 1${NBSP}%` : step}` : `Если ${x} больше ${t.ln ? `на 1${NBSP}%` : step}`;
    const shift = relative ? (t.ln ? elastic(e.beta) : (Math.exp(e.beta * size) - 1) * 100) : t.ln ? e.beta * Math.log(1.01) : e.beta * size;
    const right = relative ? `${signed(sig(Math.abs(shift)), shift > 0)}${NBSP}%` : signed(inUnits(c, shift), shift > 0);
    return `${left}, ${Y} ${y.d ? `${during[c.data]} ` : ''}в среднем меняется на ${right.replace(/\.$/, '')}.${weak}`;
  }
  if (v.id === 'trend') return `С каждым ${c.data === 'series' ? 'месяцем' : 'годом'} ${Y} в среднем ${relative ? shiftText(e.beta) : `${moreLess(e.beta > 0)} на ${inUnits(c, e.beta)}`} при прочих равных.${weak}`;
  // эластичность читается прямо по коэффициенту: 1 % к b %
  if (relative && t.ln) return `Если ${x} больше на 1${NBSP}%, ${Y} в среднем ${moreLess(e.beta > 0)} на ${sig(Math.abs(elastic(e.beta)))}${NBSP}% при прочих равных.${weak}`;
  if (relative) return `Если ${x} больше ${step}, ${Y} в среднем ${shiftText(e.beta * size)} при прочих равных.${weak}`;
  if (t.ln) return `Если ${x} больше на 10${NBSP}%, ${Y} в среднем ${moreLess(e.beta > 0)} на ${inUnits(c, e.beta * Math.log(1.1))} при прочих равных.${weak}`;
  return `Если ${x} больше ${step}, ${Y} в среднем ${moreLess(e.beta > 0)} на ${inUnits(c, e.beta * size)} при прочих равных.${weak}`;
}

export const label = (c: SayContext, t: Term) => termLabel(c.data, t, c.names);

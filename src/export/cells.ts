import type { Unit } from '@/engine/unit';
import { digitsOf } from '@/engine/unit';
import { ACCENT, INK, INPUT, LINE, MINT, MUTED, STOP, WARN } from './theme';
import type { Cell, Sheet, Style } from './xlsx';

/** Оформление книг Excel: шапки, подписи, числовые форматы. */
export const TITLE: Style = { font: { b: true, size: 15, color: INK } };
export const PART: Style = { font: { b: true, size: 12, color: ACCENT }, bottom: LINE };
export const SUB: Style = { font: { color: MUTED } };
export const TEXT: Style = { wrap: true, v: 'top' };
export const MONO: Style = { font: { mono: true, size: 10 } };
export const HEAD: Style = { font: { b: true }, fill: MINT, bottom: ACCENT, v: 'center' };
export const HEAD_R: Style = { ...HEAD, h: 'right' };
/** Шапка с длинными подписями */
export const HEAD_W: Style = { ...HEAD, wrap: true };
export const CODE: Style = { font: { color: MUTED } };
export const LINK: Style = { font: { u: true, color: ACCENT }, v: 'top' };
/** Клетка без данных: серая, чтобы её не приняли за ноль */
export const EMPTY: Style = { fill: 'E7EBE9' };
export const LEVEL: Record<'info' | 'warn' | 'stop', Style> = {
  info: { font: { color: MUTED }, v: 'top' },
  warn: { font: { b: true, color: WARN }, v: 'top' },
  stop: { font: { b: true, color: STOP }, v: 'top' },
};

export interface Look {
  /** Посчитано формулой */
  live: Style;
  /** Записано числом: исходные данные или ответ, для которого нет формулы */
  fixed: Style;
  liveSum: Style;
}

export function look(num: string): Look {
  return { live: { num }, fixed: { num, font: { color: INPUT } }, liveSum: { num, font: { b: true }, top: LINE } };
}

/** Числовой формат по единице и размеру чисел. Округляется только вид, в ячейке остаётся точное число. */
export function numberFormat(u: Unit, values: ArrayLike<number>): string {
  let max = 0;
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) max = Math.max(max, Math.abs(values[i]));
  const share = u.k === 'share';
  if (share) max *= 100;
  let d = u.k === 'money' || u.k === 'tons' ? (max < 100 ? 2 : 0) : u.k === 'num' ? (max >= 1000 ? 0 : max >= 1 ? 2 : 4) : digitsOf(u);
  // Мелкие числа: два значащих знака у самого большого, иначе весь столбец превратится в нули
  if (max > 0 && max < 10 ** (1 - d)) d = Math.min(10, Math.ceil(-Math.log10(max)) + 1);
  return `${share ? '' : '#,##'}0${d ? `.${'0'.repeat(d)}` : ''}${share ? '%' : ''}`;
}

/** Пишет лист сверху вниз, строка за строкой. */
export class Pen {
  row = 0;
  constructor(readonly sheet: Sheet) {}

  line(...cells: (Cell | string | undefined)[]): number {
    this.row++;
    cells.forEach((c, i) => c !== undefined && this.sheet.set(this.row, i + 1, typeof c === 'string' ? { v: c, s: TEXT } : c));
    return this.row;
  }

  skip(n = 1): void {
    this.row += n;
  }

  /** Заголовок раздела с линией во всю ширину */
  part(text: string, wide: number): void {
    this.skip();
    this.line({ v: text, s: PART }, ...Array.from({ length: wide - 1 }, () => ({ s: PART })));
  }
}

import type { Outcome } from '@/engine/outcome';
import { gapOf, type Unit } from '@/engine/unit';

const field = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const lines = (rows: (string | number | null | undefined)[][]) => `${rows.map((r) => r.map(field).join(',')).join('\r\n')}\r\n`;

/** Единица числа так, как оно записано в файле: деньги в тысячах, доля от 0 до 1. По-английски, как и заголовки столбцов. */
const UNIT: Record<Unit['k'], string> = {
  money: 'thousand USD', tons: 'tons', price: 'USD per kg', share: 'share (0 to 1)', percent: 'percent', pp: 'percentage points', ratio: 'ratio', index: 'index', hhi: 'HHI (0 to 10000)', people: 'persons', count: 'count', num: 'number',
};
export const csvUnit = (u: Unit): string => (u.k === 'money' ? `thousand ${(u.cur ?? 'usd').toUpperCase()}${u.base ? `, constant ${u.base} prices` : ''}` : gapOf(u) ? 'share difference (1 = 100 percentage points)' : u.k === 'share' ? UNIT.share : (u.label ?? UNIT[u.k]));

/**
 * Таблица для R, Python и Stata: одна строка на одно число, разделитель запятая, дробная часть через точку.
 * when: за какие годы свёрнут ответ, у которого своей оси времени нет.
 */
export function answerCsv(o: Outcome, when = ''): string {
  if (o.columns) {
    const c = o.columns;
    const w = c.cols.length;
    return lines([['country', 'id', 'label', ...c.cols.map((x) => x.id), ...(c.texts ?? []).map((x) => x.id)], ...c.rows.map((r, i) => [r.country ?? '', r.item ?? r.id, r.label, ...c.y.subarray(i * w, (i + 1) * w), ...(c.texts ?? []).map((x) => x.v[i])])]);
  }
  const t = o.table;
  if (!t) return '';
  const w = t.axis.labels.length;
  const unit = csvUnit(t.unit);
  return lines([['country', 'item', 'label', 'period', 'value', 'unit'], ...t.rows.flatMap((r, i) => t.axis.labels.map((p, k) => [r.country ?? '', r.item ?? (r.country ? '' : r.id), r.label, p || when, t.y[i * w + k], unit]))]);
}

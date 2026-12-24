import type { Outcome } from '@/engine/outcome';

const field = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const lines = (rows: (string | number | null | undefined)[][]) => `${rows.map((r) => r.map(field).join(',')).join('\r\n')}\r\n`;

/** Таблица для R, Python и Stata: одна строка на одно число, разделитель запятая, дробная часть через точку. */
export function answerCsv(o: Outcome): string {
  if (o.columns) {
    const c = o.columns;
    const w = c.cols.length;
    return lines([['id', 'label', ...c.cols.map((x) => x.id), ...(c.texts ?? []).map((x) => x.id)], ...c.rows.map((r, i) => [r.item ?? r.id, r.label, ...c.y.subarray(i * w, (i + 1) * w), ...(c.texts ?? []).map((x) => x.v[i])])]);
  }
  const t = o.table;
  if (!t) return '';
  const w = t.axis.labels.length;
  return lines([['country', 'item', 'label', 'period', 'value'], ...t.rows.flatMap((r, i) => t.axis.labels.map((p, k) => [r.country ?? '', r.item ?? (r.country ? '' : r.id), r.label, p, t.y[i * w + k]]))]);
}

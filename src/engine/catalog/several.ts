import { sheetNotes } from '../notes';
import type { Row } from '../outcome';
import type { Sheet } from '../recipe';
import { runSheet } from '../sheet';
import { damageOf } from '../unseen';
import type { Store } from '../data/store';
import type { Special } from './types';

/** Одна линия ответа: своя подпись и свой лист. */
export interface Line {
  id: string;
  label: string;
  sheet: Sheet;
}

/** Несколько листов на одном графике: экспорт и импорт, две стороны одного потока, стоимость, цена и объём. */
export async function several(store: Store, lines: Line[]): Promise<Special> {
  const runs = await Promise.all(lines.map((l) => runSheet(store, l.sheet)));
  const notes = (await Promise.all(runs.map((r, i) => sheetNotes(store, lines[i].sheet, r, new Set(lines.map((l) => l.sheet.countries.join())).size > 1)))).flat();
  // Месячные ряды могут кончаться в разные месяцы: ось общая, где ряда нет, там пропуск
  const labels = [...new Set(runs.flatMap((r) => r.table.axis.labels))].sort();
  const rows: Row[] = [];
  const y = new Float64Array(lines.length * labels.length).fill(NaN);
  runs.forEach(({ table }, i) => {
    rows.push({ id: lines[i].id, label: lines[i].label });
    table.axis.labels.forEach((l, t) => (y[i * labels.length + labels.indexOf(l)] = table.y[t]));
  });
  const seen = new Set<string>();
  return {
    table: { axis: { ...runs[0].table.axis, labels }, dim: 'total', rows, y, unit: runs[0].table.unit },
    notes: notes.filter((n) => !seen.has(n.title + n.text) && seen.add(n.title + n.text)),
    broken: (await damageOf(store, runs[0], lines[0].sheet.years)).broken,
    records: runs.reduce((s, r) => s + r.records, 0),
  };
}

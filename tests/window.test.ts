import { describe, expect, test } from 'vitest';
import { INDICATORS } from '@/engine/catalog';
import type { Outcome } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { miniFiles, miniStore, ROWS } from './helpers/mini';

/** Здесь ответ зависит от выбранных лет нарочно: прирост к прошлому году, индекс от первого года, сравнение начала с концом. */
const BY_DESIGN = new Set(['growth', 'index', 'cagr', 'contribution', 'cms', 'miit', 'price-index', 'volume-index', 'price-volume', 'tot', 'corridor', 'margins', 'income-response', 'instability', 'growth-matrix', 'newgoods', 'survival']);

const last = (o: Outcome) => {
  const t = o.table!;
  const w = t.axis.labels.length;
  return new Map(t.rows.map((r, i) => [r.id, t.y[(i + 1) * w - 1]]));
};

describe('число за год не зависит от того, какие ещё годы выбраны', () => {
  // Сыр Кыргызстан вывозил только в 2012 году, а мир торгует им и дальше: в таблице за один 2014 год такой строки нет
  const store = miniStore(miniFiles([...ROWS, ['KGZ', 'RUS', 40610, 2012, 80, 20], ['DEU', 'RUS', 40610, 2014, 300, 60], ['RUS', 'KGZ', 40610, 2014, 90, 30], ['RUS', 'KGZ', 270900, 2012, 70, 90]]));
  const seen: string[] = [];
  for (const ind of INDICATORS.filter((i) => !BY_DESIGN.has(i.id)))
    for (const by of ind.controls.flatMap((c) => (c.k === 'by' ? c.options : [])).concat(ind.controls.some((c) => c.k === 'by') ? [] : ['total']))
      test(`${ind.id}, ${by}`, async () => {
        const run = (years: [number, number]) => {
          const p: Params = { ...ind.defaults, by, years, countries: ['KGZ'], ...(ind.defaults.partner ? { partner: 'RUS' } : {}), products: [] };
          return runRecipe(store, { v: 1, mode: 'indicator', id: ind.id, p, view: {} }).then((d) => d.outcome, () => null);
        };
        const [long, short] = [await run([2012, 2014]), await run([2014, 2014])];
        // Для части показателей в крошечной базе нет файлов: их проверяет сверка на настоящих данных
        if (!long?.table || !short?.table || long.table.axis.kind !== 'year') return;
        seen.push(ind.id);
        const all = last(long);
        for (const [id, v] of last(short)) expect([id, all.get(id)]).toEqual([id, Number.isNaN(v) ? NaN : expect.closeTo(v, 5)]);
      });
  test('проверено достаточно показателей', () => expect(new Set(seen).size).toBeGreaterThan(25));
});

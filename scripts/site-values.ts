/**
 * Числа сайта для страницы «Сверка»: считает их тот же движок, что и в браузере.
 *
 *   npx tsx scripts/site-values.ts > site-values.json
 *   python pipeline/crosscheck/checks.py --site site-values.json ...
 */
import type { Block, Recipe, ReportedBlock, TradeBlock } from '../src/engine/recipe';
import { runRecipe } from '../src/engine/run';
import { trade } from '../src/presets/formulas';
import { diskStore } from './node-store';

const store = diskStore();
const out: Record<string, Record<string, number>> = {};

async function put(name: string, expr: string, blocks: Block[], years: [number, number] = [2012, 2024]) {
  const r: Recipe = { v: 1, mode: 'formula', sheet: { countries: [], years, blocks, expr }, view: {} };
  const t = (await runRecipe(store, r)).outcome.table!;
  if (t.rows.length !== 1) throw new Error(`${name}: ожидали одну строку, получили ${t.rows.length}`);
  out[name] = Object.fromEntries(t.axis.labels.map((l, i) => [l, t.y[i]]));
}
const T = (id: string, p: Partial<TradeBlock>) => trade(id, p);
const R = (who: string, partner: string, flow: 'x' | 'm'): ReportedBlock => ({ id: 'A', kind: 'reported', who, partner, flow, products: [], by: 'total', freq: 'year' });
const ch = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i).padStart(2, '0'));

await put('ru.m', 'A', [T('A', { who: 'RUS', flow: 'm' })]);
await put('ru.x', 'A', [T('A', { who: 'RUS', flow: 'x' })]);
await put('ru.m.cn', 'A', [T('A', { who: 'RUS', flow: 'm', partners: ['CHN'] })]);
await put('ru.m.hhi', 'HHI(A)', [T('A', { who: 'RUS', flow: 'm', by: 'partner' })]);
await put('kz.x', 'A', [T('A', { who: 'KAZ' })]);
await put('kz.m.cn.share', 'A / B * 100', [T('A', { who: 'KAZ', flow: 'm', partners: ['CHN'] }), T('B', { who: 'KAZ', flow: 'm' })]);
await put('cn.x', 'A', [T('A', { who: 'CHN' })]);
await put('cn.x.ru', 'A', [T('A', { who: 'CHN', partners: ['RUS'] })]);
const rca = (who: string, products: string[]) => [T('A', { who, products }), T('B', { who }), T('C', { who: 'world', products }), T('D', { who: 'world' })];
await put('kz.rca.fuels', '(A / B) / (C / D)', rca('KAZ', ['27']));
await put('kz.rca.metals', '(A / B) / (C / D)', rca('KAZ', ch(72, 83)));
await put('uz.rca.textiles', '(A / B) / (C / D)', rca('UZB', ch(50, 63)));
await put('am.rca.food', '(A / B) / (C / D)', rca('ARM', ch(16, 24)));
await put('kz.rca.uranium', '(A / B) / (C / D)', rca('KAZ', ['2844']));
for (const [who, p, f] of [['CHN', 'KGZ', 'x'], ['KGZ', 'CHN', 'm'], ['CHN', 'KAZ', 'x'], ['KAZ', 'CHN', 'm'], ['CHN', 'RUS', 'x']] as const) await put(`rep.${who}.${p}.${f}`, 'A', [R(who, p, f)], [2021, 2025]);
await put('cbr.x', 'ПОГОДАМ(A; "сумма")', [{ id: 'A', kind: 'series', code: 'cbr.x' }], [2012, 2026]);
await put('cbr.m', 'ПОГОДАМ(A; "сумма")', [{ id: 'A', kind: 'series', code: 'cbr.m' }], [2012, 2026]);
await put('fx', 'ПОГОДАМ(A; "среднее")', [{ id: 'A', kind: 'series', code: 'fx.USD' }], [2012, 2025]);
await put('set.x.rub', 'A', [{ id: 'A', kind: 'series', code: 'set.x.rub' }], [2019, 2026]);
await put('gdp.kz', 'A', [{ id: 'A', kind: 'macro', who: 'KAZ', code: 'NY.GDP.MKTP.CD' }], [2012, 2025]);
await put('pop.uz', 'A', [{ id: 'A', kind: 'macro', who: 'UZB', code: 'SP.POP.TOTL' }], [2012, 2025]);
console.log(JSON.stringify(out));

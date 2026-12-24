/**
 * Считает маленькие графики для стартовой страницы тем же движком, что и сайт.
 * Заодно это проверка: если хоть один готовый расчёт не считается, сборка останавливается.
 *
 *   npx tsx scripts/previews.ts [куда.json] [id пресета ...]
 */
import { writeFileSync } from 'node:fs';
import { period } from '../src/engine/format';
import { pText, sig } from '../src/engine/model/say';
import { checkOf } from '../src/engine/model/tasks';
import type { Outcome } from '../src/engine/outcome';
import type { Recipe } from '../src/engine/recipe';
import { INDICATOR } from '../src/engine/catalog';
import { runRecipe } from '../src/engine/run';
import { scaleOf, show } from '../src/engine/unit';
import { PRESETS } from '../src/presets';
import type { Preview } from '../src/ui/data';
import { choose, kindOf } from '../src/ui/view';
import { diskStore } from './node-store';

const num = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(5)) : null);

export function preview(o: Outcome, r: Recipe): Preview {
  const kind = kindOf(o, r.view, r.mode === 'indicator' ? INDICATOR.get(r.id)?.chart : undefined);
  if (o.model) {
    const g = o.model.gaps;
    if (kind === 'fit' && g) {
      const k = g.cols.findIndex((c) => c.id === g.sort);
      const rows = g.rows.map((row, i) => ({ label: row.label, value: g.y[i * g.cols.length + k] })).slice(0, 5);
      return { title: o.title, bars: rows, value: rows[0] && show(rows[0].value, g.cols[k].unit), note: rows[0]?.label };
    }
    const [test] = o.model.tests;
    const [first, second] = o.model.paths ?? [];
    if (r.mode === 'model' && r.model.task === 'forecast') {
      const line = first.y.map((v, i) => num(Number.isFinite(v) ? v : first.also![0].y[i])) as number[];
      return { title: o.title, spark: line, value: sig(line[line.length - 1], 1), note: `${first.title}, ${period(first.x[first.x.length - 1])}` };
    }
    if (first?.also && second) {
      const end = second.y[second.y.length - 1];
      return { title: o.title, spark: [first.y, first.also[0].y].map((v) => v.map(num) as number[]), value: `${end > 0 ? '+' : '−'}${sig(Math.abs(end), 1)}`, note: `${second.title}, ${first.x[first.x.length - 1]}` };
    }
    if (r.mode === 'model' && checkOf(r.model.task) && test) return { title: o.title, spark: o.model.paths![0].y.map(num) as number[], value: test.p === null ? sig(test.stat) : pText(test.p), note: test.name };
    const c = { ...o.model.cols[o.model.cols.length - 1] };
    c.coefs = c.coefs.filter((k) => k.name !== 'const' && !/^m\d+$/.test(k.name));
    const path = o.model.paths?.[0];
    const x = c.coefs[0];
    return {
      title: o.title,
      ...(path ? { spark: path.y.map(num) as number[] } : { bars: c.coefs.slice(0, 5).map((k) => ({ label: k.label, value: k.beta })) }),
      value: x ? sig(x.beta, 3) : '',
      note: x?.label,
    };
  }
  if (o.columns) {
    const c = o.columns;
    const k = c.cols.findIndex((x) => x.id === c.sort);
    const rows = c.rows.map((row, i) => ({ label: row.label, value: c.y[i * c.cols.length + k] })).slice(0, 5);
    return { title: o.title, bars: rows, value: rows[0] && show(rows[0].value, c.cols[k].unit), note: rows[0]?.label };
  }
  const t = o.table!;
  const w = t.axis.labels.length;
  const { rows, at } = choose(t, r.view, kind);
  const sc = scaleOf(t.y, t.unit);
  const value = (i: number) => show(t.y[i * w + at], t.unit, sc);
  const first = rows.find((i) => Number.isFinite(t.y[i * w + at])) ?? rows[0];
  const last = period(t.axis.labels[at]);
  if (kind === 'bar') return { title: o.title, bars: rows.slice(0, 5).map((i) => ({ label: t.rows[i].label, value: t.y[i * w + at] })), value: value(rows[0]), note: `${t.rows[rows[0]].label}, ${last}` };
  // Длинный месячный ряд прореживаем: на картинке в 168 точек больше не видно
  const step = Math.max(1, Math.floor(w / 84));
  const thin = (i: number) => Array.from({ length: w }, (_, k) => k).filter((k) => (w - 1 - k) % step === 0).map((k) => num(t.y[i * w + k])) as number[];
  return { title: o.title, spark: [first, ...rows.filter((i) => i !== first)].slice(0, 4).map(thin), value: value(first), note: rows.length > 1 ? `${t.rows[first].label}, ${last}` : last };
}

const [out = 'public/previews.json', ...only] = process.argv.slice(2);
const store = diskStore();
const all: Record<string, Preview> = {};
let bad = 0;
for (const p of PRESETS) {
  if (only.length && !only.includes(p.id)) continue;
  const began = Date.now();
  try {
    const { outcome: o } = await runRecipe(store, p.recipe);
    all[p.id] = preview(o, p.recipe);
    console.log(`\n== ${p.id}, ${Date.now() - began} мс\n${p.question}\n${o.title}\n   ${o.say.join('\n   ')}\n   [${all[p.id].value} | ${all[p.id].note}]\n   ${o.notes.map((n) => `${n.level}: ${n.title}`).join('; ')}`);
    if (only.length && o.model) for (const c of o.model.cols) console.log(`   ${c.title} ${c.method}, n=${c.n}: ${c.coefs.map((x) => `${x.label} ${sig(x.beta)} (${sig(x.se)})`).join('; ')}`);
  } catch (e) {
    bad++;
    console.error(`\n!! ${p.id}: ${(e as Error).message}\n${(e as Error).stack?.split('\n').slice(1, 5).join('\n')}`);
  }
}
if (!only.length || out !== '-') writeFileSync(out, JSON.stringify(all));
if (bad) process.exit(1);

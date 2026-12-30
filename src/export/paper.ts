import { ref, type Ref } from '@/engine/catalog/refs';
import { normalizeId, print, type Node } from '@/engine/lang';
import { count, period, years } from '@/engine/format';
import type { Outcome } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import { countryLabel } from '@/engine/refs';
import type { SheetRun } from '@/engine/sheetrun';
import { blockText, unitText } from './describe';
import { seriesCodes, sourceLines, type ExportMeta, type SourceLine } from './sources';

/** Что файлы рассказывают о расчёте словами. Excel, Word и Markdown берут это отсюда, поэтому текст везде один. */
export interface BlockLine {
  id: string;
  text: string;
  unit: string;
  /** Текст промежуточной формулы */
  expr?: string;
}

export interface Paper {
  /** Формула, как её написал человек */
  expr?: string;
  /** Блоки, на которые ссылается формула: данные и промежуточные расчёты */
  blocks: BlockLine[];
  /** Для кого и за какие годы */
  scope: string;
  sources: SourceLine[];
  refs: Ref[];
  /** Пары стран, о торговле которых ничего не известно: чья торговля (если стран несколько), с кем, за какие годы */
  gaps: { who?: string; partner: string; code: string; years: string }[];
}

/** Те же слова, что под графиком на странице */
export const LEVEL_SAY = { info: 'К сведению', warn: 'Осторожно', stop: 'Вывод делать нельзя' };

export function paperOf(o: Outcome, recipe: Recipe, meta: ExportMeta, run?: SheetRun): Paper {
  const sources = sourceLines(o.sources, meta.passports, seriesCodes(recipe, run?.blocks), o.long);
  return {
    ...(run ? { expr: print(run.root) } : {}),
    blocks: run ? blockLines(run, meta) : [],
    scope: scope(o, run),
    sources,
    refs: [...new Set([...o.method.refs, ...sources.flatMap((s) => s.paper ?? [])])].map(ref),
    gaps: o.gaps.map((g) => ({ ...(g.who ? { who: countryLabel(g.who) } : {}), partner: countryLabel(g.partner), code: g.partner, years: years(g.years) })),
  };
}

function blockLines(run: SheetRun, meta: ExportMeta): BlockLine[] {
  const [first] = run.runs;
  const me = run.runs.length === 1 && first.id ? countryLabel(first.id, 'g') : undefined;
  return run.blocks.flatMap((b) => {
    const id = normalizeId(b.id);
    const v = first.env[id];
    // Блок есть на листе, но формула на него не ссылается
    if (!v) return [];
    return [{ id, text: blockText(b, meta.passports, me), unit: unitText(v.unit), ...(run.calc[id] ? { expr: print(run.calc[id]) } : {}) }];
  });
}

/** «Беларусь (2022–2024)» или «Россия и Беларусь (2022–2024)» */
export const gapText = (g: Paper['gaps'][number]) => `${g.who ? `${g.who} и ` : ''}${g.partner} (${g.years})`;

function scope(o: Outcome, run?: SheetRun): string {
  const who = (run?.runs ?? []).map((r) => r.label).filter(Boolean);
  const names = who.length > 12 ? count(who.length, 'страна', 'страны', 'стран') : who.join(', ');
  const labels = o.table?.axis.labels ?? [];
  const when = labels.length > 1 ? `${period(labels[0])}–${period(labels[labels.length - 1])}` : labels[0] || (run ? inputPeriod(run) : '');
  return [names, when].filter(Boolean).join('; ');
}

/**
 * За какие годы свёрнут ответ, у которого своей оси времени нет: «СУММА_ЗА(A)» это одно число, и без периода его не прочитать.
 * Граница, заданная в самой формуле («2021» или «2021-04»), берётся из неё, вместо пропущенной стоит край данных.
 */
export function inputPeriod(run: SheetRun): string {
  const bounds: string[] = [];
  const all = Object.values(run.runs[0]?.env ?? {}).flatMap((v) => v.axis.labels.filter(Boolean)).sort();
  const edge = (a: Node | undefined, whole: string | undefined) => (a?.t === 'num' ? String(a.v) : a?.t === 'str' ? a.v : whole);
  const walk = (x: Node): void => {
    if (x.t === 'call') {
      if (x.f.endsWith('_ЗА') || x.f === 'CAGR') {
        bounds.push(...[edge(x.args[1], all[0]), edge(x.args[2], all.at(-1))].flatMap((b) => (b ? [b] : [])));
      }
      x.args.forEach(walk);
    } else if (x.t === 'bin') (walk(x.a), walk(x.b));
    else if (x.t === 'neg' || x.t === 'pct') walk(x.a);
  };
  [run.root, ...Object.values(run.calc)].forEach(walk);
  if (!bounds.length) bounds.push(...all);
  if (!bounds.length) return '';
  const list = bounds.sort();
  const [a, b] = [period(list[0]), period(list[list.length - 1])];
  return a === b ? a : `${a}–${b}`;
}

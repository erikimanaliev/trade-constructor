import { width, type Gap, type Grid, type Val } from './data/grid';
import { NET_FDI, readMacroIndex } from './data/macro';
import { caveats, type Use } from './data/caveats';
import { loadReported } from './data/reported';
import { NotAvailable, type Store } from './data/store';
import { absentNote, oldCodes, silentYears, type Reporting } from './data/reporting';
import { readMeta, readReporting, type OneFlow } from './data/trade';
import { and, count, NBSP, years as spans } from './format';
import { refs, type Node } from './lang';
import { lagSize } from './lang/explain';
import { CUT, priceSums } from './lang/functions';
import type { Note } from './outcome';
import type { Sheet, TradeBlock } from './recipe';
import { BY_CODE, BY_ISO, countryLabel, expandCountries, FOCUS } from './refs';
import { value } from './say';
import type { SheetRun } from './sheetrun';
import { better, betterFor, type Swap } from './swap';
import { show, USD } from './unit';
import { BIG, lostPairs, uncheckedFor } from './unseen';

/**
 * Предупреждения к расчёту. Каждое говорит об этих данных и этих странах, а не «вообще»:
 * общие слова никто не читает, а конкретные годы и суммы помогают решить, верить ли выводу.
 */
const info = (title: string, text: string): Note => ({ level: 'info', title, text });
const warn = (title: string, text: string, swap: Swap[] = []): Note => ({ level: 'warn', title, text, ...(swap.length ? { swap } : {}) });

/** «за 2024 год», «за 2022–2024 годы» */
const forYears = (list: number[]) => `за ${spans(list)} ${list.length > 1 ? 'годы' : 'год'}`;
const more = (n: number, one: string, few: string, many: string) => (n > 0 ? ` и ещё ${count(n, one, few, many)}` : '');

interface Input {
  store: Store;
  sheet: Sheet;
  run: SheetRun;
  /** Годы BACI, которые попали в расчёт */
  span: number[];
  lastYear: number;
  reporting: Reporting;
  trade: TradeBlock[];
  /** Все формулы листа */
  nodes: Node[];
  /** Рядом стоит такой же расчёт для другой страны: без имени непонятно, о чьей торговле речь */
  named?: boolean;
}

const NOTES: ((x: Input) => Note[] | Promise<Note[]>)[] = [vanished, revisions, empty, missing, mirrored, inOldCodes, holes, incomplete, unchecked, versions, smallBase, reexport, macroHoles, sources, monthsAndYears, belowZero, few, mixedPrices, unitPrices, halfWeighed, weightCover, priceCover, unions, sides, lastIsPreliminary];

export async function sheetNotes(store: Store, sheet: Sheet, run: SheetRun, named = false): Promise<Note[]> {
  const trade = run.blocks.filter((b): b is TradeBlock => b.kind === 'trade' && run.runs[0]?.env[b.id.toUpperCase()] !== undefined);
  // Показателям Всемирного банка и рядам ЦБ сведения о выпуске BACI не нужны: если файл не открылся, считаем без него
  const [meta, reporting] = await Promise.all([readMeta(store), readReporting(store)]).catch((e) => {
    if (trade.length) throw e;
    return [{ years: [Infinity, -Infinity] as [number, number] }, { years: {} } as Reporting] as const;
  });
  const [from, to] = sheet.years;
  const span = Array.from({ length: to - from + 1 }, (_, t) => from + t).filter((y) => y >= meta.years[0] && y <= meta.years[1]);
  const x: Input = { store, sheet, run, span, lastYear: meta.years[1], reporting, trade, nodes: [run.root, ...Object.values(run.calc)], named };
  const out = (await Promise.all(NOTES.map((f) => f(x)))).flat();
  const rank = { stop: 0, warn: 1, info: 2 };
  return offerOnce(out.sort((a, b) => rank[a.level] - rank[b.level]));
}

/** Одну и ту же замену предлагаем один раз, у самого важного предупреждения. */
export function offerOnce(notes: Note[]): Note[] {
  const seen = new Set<string>();
  return notes.map(({ swap, ...n }) => {
    const left = (swap ?? []).filter((s) => !seen.has(s.label) && seen.add(s.label));
    return left.length ? { ...n, swap: left } : n;
  });
}

const walk = (n: Node, f: (n: Node) => void): void => {
  f(n);
  if (n.t === 'call') n.args.forEach((a) => walk(a, f));
  else if (n.t === 'bin') (walk(n.a, f), walk(n.b, f));
  else if (n.t === 'neg' || n.t === 'pct') walk(n.a, f);
};
const calls = (x: Input, names: string[]) => {
  const out: Extract<Node, { t: 'call' }>[] = [];
  for (const n of x.nodes) walk(n, (k) => k.t === 'call' && names.includes(k.f) && out.push(k));
  return out;
};

/** Чья торговля считается: страны листа или страна, названная в блоке. */
function reporters(x: Input, b: TradeBlock): string[] {
  if (b.who === 'world') return [];
  return expandCountries(b.who === 'this' ? x.run.runs.map((r) => r.id) : [b.who]).filter((i) => i !== 'world');
}

/** Партнёры, названные в блоках. Длинные списки не разбираем: о них говорят пропуски. */
const named = (x: Input) => [...new Set(x.trade.flatMap((b) => (b.partners.length <= 5 ? expandCountries(b.partners.filter((p) => p !== 'this' && p !== 'all' && p !== 'world')) : [])))];

// ---------- Полнота данных ----------

function empty(x: Input): Note[] {
  if (x.run.table.y.some((v) => !Number.isNaN(v))) return [];
  return [unpaired(x) ?? EMPTY];
}

/** КОРРЕЛ молчит и тогда, когда данные есть: общих периодов мало или один из рядов не меняется. */
function unpaired(x: Input): Note | null {
  const title = 'Корреляция не считается';
  let most = 0;
  for (const n of calls(x, ['КОРРЕЛ']))
    for (const r of x.run.runs) {
      const [a, b] = n.args.map((k) => r.memo.get(k));
      if (!a || !b) continue;
      const at = new Map(b.axis.labels.map((l, t) => [l, t]));
      const row = (v: Val, i: number) => (v.dim === 'total' ? 0 : i);
      for (let i = 0; i < Math.max(a.items.length, b.items.length); i++) {
        const pairs = a.axis.labels.filter((l, t) => at.has(l) && Number.isFinite(a.y[row(a, i) * width(a) + t]) && Number.isFinite(b.y[row(b, i) * width(b) + at.get(l)!])).length;
        most = Math.max(most, pairs);
      }
    }
  if (!most) return null;
  if (most < 3) return { level: 'stop', title, text: `Общих периодов с данными у двух рядов ${most === 1 ? 'один' : 'два'}, а нужно хотя бы три: по двум точкам корреляция всегда равна 1 или −1 и ничего не значит. Возьмите больше лет.` };
  return { level: 'stop', title, text: 'Данные есть, но один из рядов за эти годы не меняется. Корреляция с постоянным числом не определена.' };
}

function missing(x: Input): Note[] {
  const list = x.run.skipped ?? [];
  if (!list.length) return [];
  return [warn('Данные есть не для всех стран', `Не посчитаны: ${and(list.slice(0, 5).map((s) => s.label))}${more(list.length - 5, 'страна', 'страны', 'стран')}. ${list[0].why}`)];
}

/** Страна не передала данные сама: BACI собирает её торговлю по отчётам партнёров. */
function mirrored(x: Input): Note[] {
  const own = [...new Set(x.trade.flatMap((b) => reporters(x, b)))].map((iso) => ({ iso, years: silentYears(x.reporting, iso, x.span) })).filter((s) => s.years.length);
  if (own.length === 1) {
    const { iso, years } = own[0];
    return [warn('Торговля видна только со стороны партнёров', `${countryLabel(iso)} не ${told(countryLabel(iso))} в ООН данные ${forYears(years)} к выходу этой версии BACI. Числа за это время CEPII восстановил по отчётам партнёров.`, better(x.sheet.years, years))];
  }
  if (own.length > 1) {
    const list = own.sort((a, b) => b.years.length - a.years.length).slice(0, 5).map((s) => `${countryLabel(s.iso)} (${spans(s.years)})`);
    return [warn('Часть торговли видна только со стороны партнёров', `К выходу этой версии BACI сами данные в ООН не передали: ${and(list)}${more(own.length - 5, 'страна', 'страны', 'стран')}. Числа за эти годы CEPII восстановил по отчётам их партнёров.`, betterFor(x.sheet.years, own.map((s) => s.years)))];
  }
  const quiet = named(x).map((iso) => ({ iso, years: silentYears(x.reporting, iso, x.span) })).filter((s) => s.years.length);
  if (!quiet.length) return [];
  return [warn('Поток виден только с одной стороны', `К выходу этой версии BACI данные в ООН не передали: ${and(quiet.slice(0, 5).map((s) => `${countryLabel(s.iso)} (${spans(s.years)})`))}${more(quiet.length - 5, 'страна', 'страны', 'стран')}. За эти годы известно только то, что сообщила вторая сторона, сверить не с чем.`)];
}

/** Территории, которых в самой BACI за эти годы нет. О длинном ряде то же самое говорит longNotes. */
function vanished(x: Input): Note[] {
  if (x.store.long || !x.span.length) return [];
  return absentNote([...x.trade.flatMap((b) => reporters(x, b)), ...named(x)], [x.span[0], x.span[x.span.length - 1]]);
}

/** Месячная отчётность по группам идёт в кодах, которыми пользовалась страна, а их состав меняется с новой редакцией. */
function revisions(x: Input): Note[] {
  const fresh = x.run.blocks.filter((b) => b.kind === 'reported' && b.freq === 'month' && (b.by === 'product' || b.products.length));
  if (!fresh.length || x.sheet.years[0] > 2022 || x.sheet.years[1] < 2022) return [];
  return [info('В 2022 году у групп сменился состав', 'Страны перешли на справочник HS 2022 в 2022 году или позже, и часть товаров попала в другие группы. Например, устройства с никотином без горения теперь в группе 24, а раньше жидкости для них шли в группе 38. Скачок в месяц перехода может быть сменой кодов.')];
}

function inOldCodes(x: Input): Note[] {
  if (!x.span.length) return [];
  return oldCodes(x.reporting, [...x.trade.flatMap((b) => reporters(x, b)), ...named(x)], [x.span[0], x.span[x.span.length - 1]]);
}

/** «Россия не передала», «Туркменистан не передал», «Нидерланды не передали» */
function told(name: string): string {
  if (/(ы|США|ОАЭ|Острова|острова)$/.test(name)) return 'передали';
  return /([ая]|ь)$/.test(name) && !/^(Израиль)$/.test(name) ? 'передала' : 'передал';
}

/** Насколько крупным был партнёр, пока о нём было известно: по этому числу пропуски идут от важных к мелким. */
function weightOf(x: Input, partner: string): number {
  let max = 0;
  for (const r of x.run.runs)
    for (const v of Object.values(r.env)) {
      const i = v.dim === 'partner' ? v.items.findIndex((k) => k.id === partner) : -1;
      if (i >= 0) for (const y of v.y.subarray(i * width(v), (i + 1) * width(v))) if (y > max) max = y;
    }
  return max;
}

function holes(x: Input): Note[] {
  const all = x.run.gaps.filter((g) => !g.hidden);
  // Территорию в этом году ещё не считали отдельно: молчание сторон тут ни при чём, отчёт мог быть у обеих
  const apart = (g: Gap, y: number) => !!x.reporting.within?.(g.partner, y);
  const early = new Map<string, Set<number>>();
  for (const g of all) for (const y of g.years) if (apart(g, y)) early.set(g.partner, (early.get(g.partner) ?? new Set()).add(y));
  const list = all.map((g) => ({ ...g, years: g.years.filter((y) => !apart(g, y)) })).filter((g) => g.years.length);
  // О партнёре, названном в расчёте, говорит своё предупреждение: там написано, чья это была статистика
  const before = [...early].filter(([p]) => !named(x).includes(p)).map(([p, y]) => ({ p, y: [...y] }));
  const old = before.length
    ? [warn('Партнёра ещё не считали отдельно', `Отдельной статистики по этой территории за эти годы нет: ${before.slice(0, 4).map((g) => `${countryLabel(g.p)} (${spans(g.y)})`).join(', ')}${more(before.length - 4, 'партнёр', 'партнёра', 'партнёров')}. Это пропуск, а не ноль: торговля записана на соседнюю страну или в BACI её нет.`, better(x.sheet.years, before.flatMap((g) => g.y)))]
    : [];
  if (!list.length) return old;
  const byPartner = new Map<string, Set<number>>();
  for (const g of list) for (const y of g.years) byPartner.set(g.partner, (byPartner.get(g.partner) ?? new Set()).add(y));
  const sorted = [...byPartner].map(([p, y]) => ({ p, y: [...y], w: weightOf(x, p) })).sort((a, b) => b.w - a.w);
  const names = sorted.slice(0, 4).map((g) => `${countryLabel(g.p)} (${spans(g.y)})`);
  const rest = more(sorted.length - 4, 'партнёр', 'партнёра', 'партнёров');
  return [...old, warn('Пропуски вместо чисел', `Ни одна сторона не отчиталась: ${rest ? names.join(', ') : and(names)}${rest}. Это не нули: о торговле просто ничего не известно, и в суммы и доли она не вошла.`, better(x.sheet.years, sorted.filter((g) => g.w >= sorted[0].w / 10).flatMap((g) => g.y)))];
}

/** Сумма по всем партнёрам, в которую не попала торговля молчащих соседей. */
async function incomplete(x: Input): Promise<Note[]> {
  const found = x.run.gaps.filter((g) => g.hidden);
  if (!found.length) return [];
  // Пропуски второй страны (партнёра) подписаны, пропуски самой выбранной нет. Если есть и те, и другие, подписываем все
  const me = x.run.runs[0]?.id;
  const list = found.some((g) => g.who) && me ? found.map((g) => ({ ...g, who: g.who ?? me })) : found;
  const title = 'Итог неполный';
  const single = !list.some((g) => g.who);
  const b = x.trade.find((t) => t.partners.length === 0) ?? x.trade[0];
  if (single) {
    // У каждого партнёра свои годы пропуска: называем вместе только тех, у кого они одни и те же
    const same = new Map<string, Gap[]>();
    for (const g of list.slice(0, 3)) same.set(forYears(g.years), [...(same.get(forYears(g.years)) ?? []), g]);
    const names = [...same].map(([when, l]) => `${and(l.map((g) => countryLabel(g.partner, 'w')))} ${when}`);
    const all = [...new Set(list.flatMap((g) => g.years))];
    const was = b ? await before(x, b, list) : null;
    const rest = more(list.length - 3, 'страной', 'странами', 'странами');
    return [warn(title, x.named && me ? `Нет данных о торговле ${countryLabel(me, 'g')} ${names.join(', ')}${rest}: не отчиталась ни одна сторона.${was ?? ''}` : `Нет данных о торговле ${names.join(', ')}${rest}: не отчиталась ни одна сторона.${was ?? ''}`, better(x.sheet.years, all))];
  }
  // Пара «Россия и Беларусь» встречается с обеих сторон, называем её один раз
  const pairs = new Map<string, { a: string; b: string; years: Set<number> }>();
  for (const g of list) {
    if (!g.who) continue;
    const [a, c] = [g.who, g.partner].sort();
    const p = pairs.get(`${a}|${c}`) ?? { a: g.who, b: g.partner, years: new Set<number>() };
    g.years.forEach((y) => p.years.add(y));
    pairs.set(`${a}|${c}`, p);
  }
  const names = [...pairs.values()].slice(0, 3).map((p) => `${countryLabel(p.a)} ${countryLabel(p.b, 'w')} (${spans([...p.years])})`);
  return [warn(title, `В суммы не вошла торговля, о которой не сообщила ни одна сторона: ${and(names)}${more(pairs.size - 3, 'пара', 'пары', 'пар')}.`, better(x.sheet.years, list.flatMap((g) => g.years)))];
}

/** Разбивки этих товаров по партнёрам на сайте нет, поэтому не видно, чья торговля пропала из части лет. */
async function unchecked(x: Input): Promise<Note[]> {
  if (x.span.length < 2) return [];
  const list = (await Promise.all(x.trade.flatMap((b) => [...new Set(x.run.runs.map((r) => r.id))].map((me) => uncheckedFor(x.store, b, me, x.span))))).filter((u) => u !== null);
  const seen = [...new Map(list.map((u) => [u.who, u])).values()];
  if (!seen.length) return [];
  const u = seen[0];
  return [
    warn(
      'Сравнимость лет не проверена',
      `${countryLabel(u.who)} не ${told(countryLabel(u.who))} в ООН данные ${forYears(u.years)}, а разбивки выбранных товаров по партнёрам на сайте для ${countryLabel(u.who, 'g')} нет. Торговля с теми, кто за эти годы тоже молчал, в сумму не попала, и сколько её было, отсюда не видно. Рост или падение между годами может быть следствием этого пропуска.${seen.length > 1 ? ` То же относится ещё к ${count(seen.length - 1, 'стране', 'странам', 'странам')}.` : ''}`,
    ),
  ];
}

/** Сколько приходилось на выпавших партнёров в ближайший год, когда о них ещё было известно. */
async function before(x: Input, b: TradeBlock, list: Gap[]): Promise<string | null> {
  const me = x.run.runs[0]?.id;
  if (!me || b.partners.length || b.products.length || b.exceptProducts.length || b.exceptPartners.length) return null;
  const last = Math.max(...list.flatMap((g) => g.years));
  const lost = (await lostPairs(x.store, b, me, [last]))?.get(last);
  const parts = [...(lost?.values() ?? [])].filter((p) => list.some((g) => g.partner === p.pair[1]));
  const share = parts.reduce((s, p) => s + p.share, 0);
  if (share < 0.001) return null;
  const at = [...new Set(parts.filter((p) => p.share >= share / 10).map((p) => p.at))];
  const who = parts.length > 1 ? 'них' : /[ая]$|ь$/.test(countryLabel(parts[0].pair[1])) ? 'неё' : 'него';
  return ` ${at.length === 1 ? `В ${at[0]} году` : 'Когда данные были,'} на ${who} приходилось ${show(share, { k: 'share' })} ${b.flow === 'x' ? 'экспорта' : b.flow === 'm' ? 'импорта' : 'товарооборота'}.${share >= BIG ? ' Поэтому разница с другими годами показывает пропуск в данных, а не то, как менялась торговля.' : ''}`;
}

/** Ответ, в котором нет ни одного числа. */
export const EMPTY: Note = { level: 'stop', title: 'Посчитать не удалось', text: 'Для выбранных стран и лет нет ни одного числа. Измените период, страну или товар.' };

/** Одна и та же торговля в BACI по кодам 2012 и 2017 годов может отличаться в разы: CEPII сводит отчёты заново для каждой версии. */
async function versions(x: Input): Promise<Note[]> {
  const year = x.span[x.span.length - 1];
  const found = new Map<string, { who: string; flow: OneFlow; p: string; a: number; b: number }>();
  const { baseYear } = await readMeta(x.store);
  for (const b of x.trade) {
    const who = reporters(x, b).filter((i) => FOCUS.includes(i));
    if (!year || who.length > 5) continue;
    const codes = (list: string[]) => new Set(expandCountries(list).flatMap((p) => BY_ISO.get(p)?.c ?? []));
    const [only, never] = [codes(b.partners), codes(b.exceptPartners)];
    for (const iso of who)
      for (const flow of b.flow === 'x' || b.flow === 'm' ? [b.flow] : (['x', 'm'] as const)) {
        const dir = `baci/f/${iso}/${flow}`;
        if (!(await x.store.has(`${dir}/partners-hs17.parquet`))) continue;
        const [old, fresh] = await Promise.all([x.store.parquet(`${dir}/partners.parquet`), x.store.parquet(`${dir}/partners-hs17.parquet`)]);
        const at = (c: typeof old) => new Map(Array.from({ length: c.p.length }, (_, r) => r).filter((r) => c.t[r] === year - baseYear).map((r) => [c.p[r], c.v[r]]));
        const [m12, m17] = [at(old), at(fresh)];
        // Ряд в кодах 2017 года начинается позже: в другие годы сравнивать не с чем
        if (!m17.size) continue;
        // Итоги по кодам 2017 года в старых файлах округлены до тысячи долларов: расхождение внутри округления не считаем
        const slack = Array.from(fresh.v).some((v) => v % 1) ? 0 : 0.5;
        const all = [...m12.values()].reduce((s, v) => s + v, 0);
        for (const p of new Set([...m12.keys(), ...m17.keys()])) {
          const [v12, v17] = [m12.get(p) ?? 0, m17.get(p) ?? 0];
          const d = Math.max(0, Math.abs(v17 - v12) - slack);
          if (never.has(p) || (only.size ? !only.has(p) : d < all * 0.01)) continue;
          if (d > 0.1 * Math.max(v12, 1)) found.set(`${iso}|${flow}|${p}`, { who: iso, flow, p: BY_CODE.get(p)?.i ?? '', a: v12, b: v17 });
        }
      }
  }
  const list = [...found.values()].sort((a, b) => Math.abs(b.b - b.a) - Math.abs(a.b - a.a));
  if (!list.length) return [];
  const f = list[0];
  const usd = (v: number) => value(v, { k: 'money', cur: 'usd' });
  const pair = f.flow === 'x' ? `экспорт ${countryLabel(f.who, 'g')} ${countryLabel(f.p, 'to')}` : `импорт ${countryLabel(f.who, 'g')} из ${countryLabel(f.p, 'g')}`;
  // Считаем потоки, а не партнёров: экспорт и импорт с одним партнёром это два потока
  const others = list.length - 1;
  const sum = (v: number, codes: number) => (v ? `${usd(v)} по кодам ${codes} года` : `меньше 500 $ или ни одной записи по кодам ${codes} года`);
  return [
    warn(
      'Сумма зависит от версии кодов товаров',
      `В BACI ${pair} в ${year} году: ${sum(f.a, 2012)} и ${sum(f.b, 2017)}. Здесь взяты коды 2012 года, с ними ряд длиннее.${others ? ` Расхождение больше 10 % есть ещё в ${count(others, 'потоке', 'потоках', 'потоках')} (экспорт и импорт с одним партнёром здесь считаются отдельно).` : ''} Проверьте вывод по отчётности самих стран.`,
    ),
  ];
}
async function macroHoles(x: Input): Promise<Note[]> {
  const blocks = x.run.blocks.filter((b) => b.kind === 'macro' && x.run.runs[0]?.env[b.id.toUpperCase()]);
  if (!blocks.length) return [];
  const index = await readMacroIndex(x.store);
  const parts: string[] = [];
  const out: Note[] = [];
  // Числа, которые убрал сам сайт, это не пропуск источника: о них говорит отдельная оговорка
  const removed = (await x.store.has('wb/dropped.json')) ? await x.store.json<Record<string, Record<string, Record<string, unknown>>>>('wb/dropped.json') : {};
  for (const b of blocks) {
    if (b.kind !== 'macro') continue;
    const name = index[b.code]?.name ?? b.code;
    const file = await x.store.json<{ from: number; v: Record<string, (number | null)[]> }>(`wb/${b.code}.json`);
    const known = (y: number) => Object.values(file.v).filter((row) => row[y - file.from] !== null && row[y - file.from] !== undefined).length;
    const axis = x.run.runs[0].env[b.id.toUpperCase()].axis.labels.map(Number);
    if (b.who === 'world') {
      const all = Object.keys(file.v).length;
      const short = axis.map((y) => ({ y, n: known(y) })).filter((c) => c.n < all && c.n);
      if (short.length) {
        const worst = short.reduce((a, c) => (c.n < a.n ? c : a));
        out.push(info('Мир здесь это сумма по странам', `${name}: за ${worst.y} год сложены ${count(worst.n, 'страна', 'страны', 'стран')} из ${all}, по остальным чисел ещё нет. Поэтому сумма немного меньше мирового итога самого Всемирного банка, и часть её прироста может быть добавившимися странами.`));
      }
      continue;
    }
    // Год, за который чисел нет ни у кого: показатель в этот год не собирали
    const never = new Set(axis.filter((y) => !known(y)));
    const inner = [...never].filter((y) => axis.some((k) => k < y && !never.has(k)) && axis.some((k) => k > y && !never.has(k)));
    if (inner.length) parts.push(`${name}: за ${spans(inner)} чисел нет ни у одной страны, показатель собирают не каждый год`);
    const list = (b.who === 'this' ? x.run.runs : x.run.runs.slice(0, 1)).flatMap((r) => {
      const v = r.env[b.id.toUpperCase()];
      const gone = v.axis.labels.flatMap((l, t) => (Number.isNaN(v.y[t]) && !inner.includes(Number(l)) && !removed[b.code]?.[b.who === 'this' ? r.id : b.who]?.[l] ? [Number(l)] : []));
      return gone.length ? [`${b.who === 'this' ? r.label : countryLabel(b.who)} (${spans(gone)})`] : [];
    });
    if (list.length) parts.push(`${name}: ${list.slice(0, 5).join(', ')}${more(list.length - 5, 'страна', 'страны', 'стран')}`);
  }
  return parts.length ? [info('Каких чисел нет у Всемирного банка', `${parts.join('. ')}.`), ...out] : out;
}

/** Число в самом источнике сломано, округлено или относится к другой территории. */
async function sources(x: Input): Promise<Note[]> {
  const uses: Use[] = x.run.blocks.flatMap((b) => {
    const v = b.kind === 'macro' && x.run.runs[0]?.env[b.id.toUpperCase()];
    return v && b.kind === 'macro' ? (b.who === 'this' ? x.run.runs.map((r) => r.id) : [b.who]).filter((iso) => BY_ISO.has(iso)).map((iso) => ({ code: b.code, iso, years: v.axis.labels.map(Number) })) : [];
  });
  return caveats(x.store, uses, x.trade.flatMap((b) => (b.who === 'this' ? x.run.runs.map((r) => r.id) : [b.who])));
}

/** Годовой отчёт и двенадцать месячных страна сдаёт в ООН отдельно, и за старые годы они могут не сойтись. */
async function monthsAndYears(x: Input): Promise<Note[]> {
  const seen = new Map<string, { who: string; year: number; m: number; y: number }>();
  for (const b of x.run.blocks) {
    if (b.kind !== 'reported' || b.by !== 'total' || b.products.length || !x.run.runs[0]?.env[b.id.toUpperCase()]) continue;
    for (const me of b.who === 'this' || b.partner === 'this' ? x.run.runs.map((r) => r.id) : ['']) {
      const load = (freq: 'month' | 'year') =>
        loadReported(x.store, { ...b, freq }, { me, years: x.sheet.years }).catch((e: unknown) => {
          if (e instanceof NotAvailable) return null;
          throw e;
        });
      const [m, y] = await Promise.all([load('month'), load('year')]);
      if (!m || !y) continue;
      const who = b.who === 'this' ? me : b.who;
      y.axis.labels.forEach((l, t) => {
        const list = m.axis.labels.flatMap((k, i) => (k.startsWith(`${l}-`) && !Number.isNaN(m.y[i]) ? [m.y[i]] : []));
        const sum = list.reduce((a, v) => a + v, 0);
        if (list.length === 12 && y.y[t] > 0 && Math.abs(sum / y.y[t] - 1) > 0.05) seen.set(`${who}|${b.partner}|${b.flow}|${l}`, { who, year: Number(l), m: sum, y: y.y[t] });
      });
    }
  }
  if (!seen.size) return [];
  const list = [...seen.values()].sort((a, b) => Math.abs(b.m / b.y - 1) - Math.abs(a.m / a.y - 1));
  const a = list[0];
  return [
    warn(
      'Годовой и месячные отчёты не сходятся',
      `${countryLabel(a.who)}, ${a.year} год: в годовом отчёте ${value(a.y, USD)}, а сумма всех двенадцати месяцев ${value(a.m, USD)}.${list.length > 1 ? ` Больше чем на 5 % отчёты расходятся ещё в ${count(list.length - 1, 'случае', 'случаях', 'случаях')}.` : ''} Страны сдают их в ООН отдельно и уточняют не одновременно, причину этого расхождения сайт не знает. Не вычитайте одно из другого и для выводов о годах берите годовые данные.`,
    ),
  ];
}

/** Чистые прямые инвестиции бывают меньше нуля: объясняем, что это значит, и предупреждаем о темпах роста через ноль. */
function belowZero(x: Input): Note[] {
  const out: Note[] = [];
  const blocks = x.run.blocks.filter((b) => b.kind === 'macro' && (b.code === NET_FDI.in || b.code === NET_FDI.out) && x.run.runs[0]?.env[b.id.toUpperCase()]);
  for (const b of blocks) {
    if (b.kind !== 'macro') continue;
    const list = (b.who === 'this' ? x.run.runs : x.run.runs.slice(0, 1)).flatMap((r) => {
      const v = r.env[b.id.toUpperCase()];
      const minus = v.axis.labels.flatMap((l, t) => (v.y[t] < 0 ? [Number(l)] : []));
      return minus.length ? [`${b.who === 'this' ? r.label : countryLabel(b.who)} (${spans(minus)})`] : [];
    });
    if (!list.length) continue;
    const where = `${list.slice(0, 5).join(', ')}${more(list.length - 5, 'страна', 'страны', 'стран')}`;
    out.push(b.code === NET_FDI.in ? info('Минус в притоке инвестиций', `Он значит, что за год инвесторы вывели из страны больше, чем вложили: ${where}.`) : info('Минус в оттоке инвестиций', `Он значит, что за год компании вернули в страну больше, чем вложили за рубежом: ${where}.`));
  }
  if (!blocks.length) return out;
  const hit = x.run.runs.filter((r) => calls(x, ['РОСТ', 'CAGR', 'ИНДЕКС']).some((n) => r.memo.get(n.args[0])?.y.some((v) => v <= 0))).map((r) => r.label).filter(Boolean);
  if (hit.length) out.push(warn('Темп роста через ноль', `В ряду есть ноль или минус: ${and(hit.slice(0, 5))}${more(hit.length - 5, 'страна', 'страны', 'стран')}. От такой базы процент не считается, и в ответе пропуск, а переход из плюса в минус выглядит как падение больше чем на 100${NBSP}%. Смотрите суммы в долларах или их разность.`));
  return out;
}

// ---------- Что можно и чего нельзя вывести ----------

function few(x: Input): Note[] {
  const { axis } = x.run.table;
  if (axis.kind !== 'year' || axis.labels.length < 2) return [];
  const w = axis.labels.length;
  const filled = axis.labels.filter((_, t) => x.run.table.rows.some((_, i) => !Number.isNaN(x.run.table.y[i * w + t]))).length;
  if (filled >= 5 || filled < 1) return [];
  const n = count(filled, 'год', 'года', 'лет');
  const pairs = x.run.table.rows.some((_, i) => axis.labels.filter((_, t) => !Number.isNaN(x.run.table.y[i * w + t])).length > 1);
  if (!pairs) return [warn(`Всего ${n} с данными`, filled > 1 ? 'Ни в одной строке нет двух лет с данными, поэтому сравнивать годы между собой не с чем.' : 'Сравнить этот год не с чем: за остальные выбранные годы чисел нет.')];
  return [{ level: filled < 3 ? 'warn' : 'info', title: `Всего ${n} с данными`, text: 'Разницу между годами видно, а о тенденции по такому короткому ряду судить рано.' }];
}

const TINY = 1000;

const perHead = (x: Input, id: string): boolean => x.run.blocks.some((b) => b.id.toUpperCase() === id && ((b.kind === 'macro' && /PCAP/.test(b.code)) || (b.kind === 'calc' && !!x.run.calc[id] && [...refs(x.run.calc[id])].some((k) => k !== id && perHead(x, k)))));

/** Какие периоды служат базой: у CAGR это первый из двух, у ИНДЕКС названный, у РОСТ все, от которых есть с чем сравнить. */
function bases(n: Extract<Node, { t: 'call' }>, v: Val, memo: Map<Node, Val>): (t: number) => boolean {
  const { labels } = v.axis;
  if (n.f === 'РОСТ') return ((k) => (t) => t + k < labels.length)(lagSize(n, v, memo));
  const arg = n.args[1];
  if (!arg) return (t) => t === 0;
  const want = arg.t === 'str' ? arg.v : String(memo.get(arg)?.y[0]);
  const list = labels.flatMap((l, t) => (l === want || l.startsWith(`${want}-`) ? [t] : []));
  return n.f === 'CAGR' ? (t) => t === list[0] : (t) => list.includes(t);
}

/** Прирост в процентах от копеечной базы впечатляет, но ничего не значит. */
function smallBase(x: Input): Note[] {
  const { table } = x.run;
  const w = table.axis.labels.length;
  const shown = new Set(table.rows.map((r, i) => ({ r, v: Math.max(...Array.from(table.y.subarray(i * w, (i + 1) * w), (v) => (Number.isNaN(v) ? -Infinity : Math.abs(v)))) })).sort((a, b) => b.v - a.v).slice(0, 30).map((s) => s.r));
  const hit = new Set<string>();
  for (const n of calls(x, ['РОСТ', 'CAGR', 'ИНДЕКС']))
    for (const r of x.run.runs) {
      const v = r.memo.get(n.args[0]);
      // Доллары на человека малы сами по себе: это не маленькая поставка
      if (!v || v.unit.k !== 'money' || [...refs(n.args[0])].some((k) => perHead(x, k))) continue;
      const vw = width(v);
      const base = bases(n, v, r.memo);
      v.items.forEach((it, i) => {
        const line = v.y.subarray(i * vw, (i + 1) * vw);
        if (!line.some((q, t) => base(t) && q > 0 && q < TINY)) return;
        for (const s of shown) if ((s.country ?? '') === r.id && (v.dim === 'total' || s.item === it.id)) hit.add(s.label);
      });
    }
  if (!hit.size) return [];
  const names = [...hit].slice(0, 3);
  return [warn('Рост считается от маленькой базы', `База меньше 1${NBSP}млн${NBSP}$: ${and(names)}${more(hit.size - 3, 'строка', 'строки', 'строк')}. От такой суммы даже обычная поставка даёт сотни процентов.`)];
}

function reexport(x: Input): Note[] {
  const into = x.trade.filter((b) => b.flow === 'm' && b.partners.length === 1 && b.by !== 'partner');
  const out = x.trade.filter((b) => b.flow === 'x' && b.partners.length === 1 && b.by !== 'partner');
  const chain = into.some((a) => out.some((b) => a.who === b.who && a.partners[0] !== b.partners[0]));
  if (!chain) return [];
  return [warn('Совпадение потоков ещё не реэкспорт', 'Страна могла ввезти товар для себя, а вывезти свой такой же. Расчёт показывает, где реэкспорт возможен. Доказать его можно только таможенными документами или данными о происхождении товара.')];
}

function unitPrices(x: Input): Note[] {
  const index = calls(x, ['ФИШЕР', 'ЛАСПЕЙРЕС', 'ПААШЕ', 'ФИЗОБЪЁМ']).length > 0;
  if (!index && x.run.table.unit.k !== 'price' && !x.run.runs.some((r) => [...r.memo.values()].some((v: Val) => v.unit.k === 'price'))) return [];
  return [info('Цена здесь это средняя цена килограмма', 'Внутри одного кода лежат разные товары, поэтому она меняется и от смены ассортимента, а не только от подорожания.')];
}

/** Стоимость всех поставок делят на вес, который известен не у всех: цена выходит завышенной. */
function halfWeighed(x: Input): Note[] {
  const tons = new Set(x.trade.filter((b) => b.weight).map((b) => b.id.toUpperCase()));
  const all = new Set(x.trade.filter((b) => !b.weight && !b.weighed).map((b) => b.id.toUpperCase()));
  const bad = new Set<string>();
  // Блок может стоять в формуле и под именем промежуточной формулы: C = A, а потом C/B
  const leaves = (n: Node): string[] => [...new Set([...refs(n)].flatMap((id) => (x.run.calc[id] ? leaves(x.run.calc[id]) : [id])))];
  const take = (value: Node, weight: Node) => {
    const [v, q] = [leaves(value), leaves(weight)];
    if (q.length && q.every((i) => tons.has(i))) v.filter((i) => all.has(i)).forEach((i) => bad.add(i));
  };
  for (const n of x.nodes)
    walk(n, (k) => {
      if (k.t === 'bin' && k.op === '/') take(k.a, k.b);
      if (k.t === 'call' && ['ФИШЕР', 'ЛАСПЕЙРЕС', 'ПААШЕ', 'ФИЗОБЪЁМ', 'СОПОСТ'].includes(k.f)) take(k.args[0], k.args[1]);
    });
  // Если вес известен у всех поставок, завышать нечему
  const whole = x.run.runs.every((r) => [...tons].every((i) => ((c) => !!c && c[0].every((v, t) => v >= c[1][t] * (1 - 1e-6)))((r.env[i] as Grid | undefined)?.cover)));
  if (!bad.size || whole) return [];
  const names = and([...bad]);
  return [warn('Цена может быть завышена', `В ${bad.size > 1 ? 'блоках' : 'блоке'} ${names} стоимость всех поставок, а вес известен только у части. Выберите там «В долларах, где известен вес».`)];
}

/** Какая часть стоимости попала в расчёт, если для него нужен вес. */
function weightCover(x: Input): Note[] {
  const list = x.run.runs.flatMap((r) =>
    x.trade.flatMap((b) => {
      const g = r.env[b.id.toUpperCase()] as Grid;
      if (!g.cover) return [];
      return g.axis.labels.flatMap((year, t) => (g.cover![1][t] > 0 ? [{ who: r.label, block: b.id, year, share: g.cover![0][t] / g.cover![1][t] }] : []));
    }),
  );
  if (!list.length) return [];
  const worst = list.reduce((a, b) => (b.share < a.share ? b : a));
  if (worst.share > 0.99) return [];
  // Доля другого блока это доля другого потока: сравнивать годы можно только внутри одного
  const last = list.filter((r) => r.who === worst.who && r.block === worst.block).at(-1)!;
  const pct = (n: number) => value(n * 100, { k: 'percent' });
  const kinds = new Set(x.trade.filter((b) => b.weight || b.weighed).map((b) => JSON.stringify([b.who, b.flow, b.partners, b.exceptPartners])));
  const where = `${kinds.size > 1 ? `блок ${worst.block}, ` : ''}${x.run.runs.length > 1 ? `${worst.who}, ` : ''}${worst.year}${NBSP}год`;
  const rest = last.year === worst.year ? '' : ` В ${last.year} году доля ${pct(last.share)}.`;
  const what = x.trade.some((b) => b.weighed) ? 'Цены посчитаны только по таким поставкам.' : 'Поэтому тонн здесь меньше, чем было на самом деле.';
  return [(worst.share < 0.9 ? warn : info)('Вес известен не у всех поставок', `Хуже всего ${where}: вес есть у поставок на ${pct(worst.share)} стоимости.${rest} ${what}`)];
}

/** Индекс цен видит только товары, у которых вес известен два года подряд, а цена не скакнула. Их может быть совсем мало. */
function priceCover(x: Input): Note[] {
  const list = calls(x, ['ФИШЕР', 'ЛАСПЕЙРЕС', 'ПААШЕ', 'ФИЗОБЪЁМ']).flatMap((n) =>
    x.run.runs.flatMap((r) => {
      const [v, q] = n.args.slice(0, 2).map((a) => r.memo.get(a));
      if (!v || !q) return [];
      const cut = (n.args[2] && r.memo.get(n.args[2])?.y[0]) ?? CUT;
      return priceSums(v, q, cut).flatMap((s, t) => (s.all > 0 ? [{ who: r.label, year: v.axis.labels[t], part: s.p1q1 / s.all, cut }] : []));
    }),
  );
  if (!list.length) return [];
  const worst = list.reduce((a, b) => (b.part < a.part ? b : a));
  if (worst.part >= 0.5) return [];
  const part = value(worst.part * 100, { k: 'percent' });
  return [warn('Индекс цен держится на части товаров', `Хуже всего ${x.run.runs.length > 1 ? `${worst.who}, ` : ''}${worst.year}${NBSP}год: в сравнение с прошлым годом вошли товары на ${part} стоимости поставок с известным весом. Остальных не было в прошлом году, или их цена вышла за порог скачка (${worst.cut}). Попробуйте другой порог и сравните ответ.`)];
}

function mixedPrices(x: Input): Note[] {
  const real = x.run.blocks.some((b) => b.kind === 'macro' && /\.KD$/.test(b.code) && x.run.runs[0]?.env[b.id.toUpperCase()]);
  const bases = new Set(x.run.blocks.flatMap((b) => ((u) => (b.kind === 'macro' && u?.k === 'money' ? [u.base ?? 0] : []))(x.run.runs[0]?.env[b.id.toUpperCase()]?.unit)));
  if (bases.size > 1) return [warn('Смешаны текущие и постоянные цены', 'Один показатель Всемирного банка в текущих ценах, другой в постоянных. Складывать и вычитать их нельзя: возьмите оба в одних и тех же ценах.')];
  if (!real || !x.trade.some((b) => !b.weight)) return [];
  return [warn('Смешаны текущие и постоянные цены', 'Торговля здесь в текущих ценах, а показатель Всемирного банка в постоянных. Для доли в ВВП возьмите ВВП в текущих ценах.')];
}

function unions(x: Input): Note[] {
  const outside = (b: TradeBlock, i: string) => b.exceptPartners.includes('this') || expandCountries([i]).every((m) => expandCountries(b.exceptPartners).includes(m));
  // Если вывоз союза уже взят без внутренней торговли, то весь его ввоз рядом нужен только затем, чтобы вычесть союз из мирового рынка
  const settled = (b: TradeBlock, i: string) => b.flow === 'm' && x.trade.some((o) => o.who === b.who && o.flow === 'x' && outside(o, i));
  const groups = [...new Set(x.trade.flatMap((b) => [...(b.who === 'this' ? x.run.runs.map((r) => r.id) : [b.who])].filter((i) => i.startsWith('u:') && !b.partners.length && !outside(b, i) && !settled(b, i))))];
  // У Всемирного банка потоки союза это сумма по странам, и отделить от неё внутренние нельзя
  const flows = x.run.blocks.some((b) => b.kind === 'macro' && b.who === 'this' && /^(BX|BM|TX\.VAL\.MRCH|TM\.VAL\.MRCH)/.test(b.code) && x.run.runs[0]?.env[b.id.toUpperCase()]);
  const inner = flows ? x.run.runs.map((r) => r.id).filter((i) => i.startsWith('u:')) : [];
  if (inner.length) return [info('Потоки между участниками тоже внутри', `${and(inner.map((g) => countryLabel(g)))}: это сумма отчётов стран-участниц, в том числе о торговле и платежах друг с другом. Внешние потоки союза меньше, и доли в них другие. Отделить их по данным Всемирного банка нельзя.`)];
  if (!groups.length) return [];
  return [info('Торговля участников между собой тоже внутри', `Сумма ${and(groups.map((g) => countryLabel(g, 'g')))} складывает торговлю всех участников, в том числе друг с другом. Чтобы оставить только внешнюю, исключите группу из партнёров.`)];
}

function sides(x: Input): Note[] {
  const out: Note[] = [];
  if (x.run.sources.includes('comtrade')) out.push(info('Две стороны считают по-разному', 'Импорт в отчётности стран записан с доставкой и страховкой (СИФ), экспорт без них (ФОБ). Поэтому импорт покупателя обычно на несколько процентов больше экспорта продавца даже без ошибок.'));
  if (x.run.sources.includes('cbr') && x.run.sources.includes('baci') && x.run.blocks.some((b) => b.kind === 'series' && b.code.startsWith('cbr.'))) out.push(info('Банк России и BACI считают по-разному', 'ЦБ использует методологию платёжного баланса, BACI сводит таможенные отчёты стран. Суммы за один год могут расходиться на десятки процентов.'));
  return out;
}

function lastIsPreliminary(x: Input): Note[] {
  if (!x.trade.length || x.span[x.span.length - 1] !== x.lastYear) return [];
  return [info(`${x.lastYear} год предварительный`, 'Часть стран ещё не прислала отчёты. CEPII предупреждает, что последний год в следующей версии BACI может заметно измениться.')];
}


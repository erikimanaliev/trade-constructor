import { width, type Gap, type Grid, type Val } from './data/grid';
import { readMacroIndex } from './data/macro';
import type { Store } from './data/store';
import { loadTrade, readMeta, readReporting, type OneFlow, type Reporting } from './data/trade';
import { and, count, NBSP, years as spans } from './format';
import { refs, type Node } from './lang';
import type { Note } from './outcome';
import type { Sheet, TradeBlock } from './recipe';
import { BY_CODE, BY_ISO, country, countryLabel, expandCountries, FOCUS } from './refs';
import { value, type Broken } from './say';
import type { SheetRun } from './sheetrun';
import { show } from './unit';

/**
 * Предупреждения к расчёту. Каждое говорит об этих данных и этих странах, а не «вообще»:
 * общие слова никто не читает, а конкретные годы и суммы помогают решить, верить ли выводу.
 */
const info = (title: string, text: string): Note => ({ level: 'info', title, text });
const warn = (title: string, text: string): Note => ({ level: 'warn', title, text });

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
}

const NOTES: ((x: Input) => Note[] | Promise<Note[]>)[] = [empty, missing, mirrored, holes, incomplete, versions, smallBase, reexport, macroHoles, few, mixedPrices, unitPrices, halfWeighed, weightCover, unions, sides, lastIsPreliminary];

export async function sheetNotes(store: Store, sheet: Sheet, run: SheetRun): Promise<Note[]> {
  const [meta, reporting] = await Promise.all([readMeta(store), readReporting(store)]);
  const [from, to] = sheet.years;
  const span = Array.from({ length: to - from + 1 }, (_, t) => from + t).filter((y) => y >= meta.years[0] && y <= meta.years[1]);
  const trade = run.blocks.filter((b): b is TradeBlock => b.kind === 'trade' && run.runs[0]?.env[b.id.toUpperCase()] !== undefined);
  const x: Input = { store, sheet, run, span, lastYear: meta.years[1], reporting, trade, nodes: [run.root, ...Object.values(run.calc)] };
  const out = (await Promise.all(NOTES.map((f) => f(x)))).flat();
  const rank = { stop: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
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
const silentYears = (x: Input, iso: string) => x.span.filter((y) => x.reporting.years[String(y)] && !x.reporting.years[String(y)].includes(country(iso).c));

// ---------- Полнота данных ----------

function empty(x: Input): Note[] {
  if (x.run.table.y.some((v) => !Number.isNaN(v))) return [];
  return [EMPTY];
}

function missing(x: Input): Note[] {
  const list = x.run.skipped ?? [];
  if (!list.length) return [];
  return [warn('Данные есть не для всех стран', `Не посчитаны: ${and(list.slice(0, 5).map((s) => s.label))}${more(list.length - 5, 'страна', 'страны', 'стран')}. ${list[0].why}`)];
}

/** Страна не передала данные сама: BACI собирает её торговлю по отчётам партнёров. */
function mirrored(x: Input): Note[] {
  const own = [...new Set(x.trade.flatMap((b) => reporters(x, b)))].map((iso) => ({ iso, years: silentYears(x, iso) })).filter((s) => s.years.length);
  if (own.length === 1) {
    const { iso, years } = own[0];
    return [warn('Торговля видна только со стороны партнёров', `${countryLabel(iso)} не ${told(countryLabel(iso))} в ООН данные ${forYears(years)}. Числа за это время CEPII восстановил по отчётам партнёров.`)];
  }
  if (own.length > 1) {
    const list = own.sort((a, b) => b.years.length - a.years.length).slice(0, 5).map((s) => `${countryLabel(s.iso)} (${spans(s.years)})`);
    return [warn('Часть торговли видна только со стороны партнёров', `Сами данные в ООН не передали: ${and(list)}${more(own.length - 5, 'страна', 'страны', 'стран')}. Числа за эти годы CEPII восстановил по отчётам их партнёров.`)];
  }
  const partners = [...new Set(x.trade.flatMap((b) => (b.partners.length <= 5 ? expandCountries(b.partners.filter((p) => p !== 'this' && p !== 'all' && p !== 'world')) : [])))];
  const quiet = partners.map((iso) => ({ iso, years: silentYears(x, iso) })).filter((s) => s.years.length);
  if (!quiet.length) return [];
  return [warn('Поток виден только с одной стороны', `Данные в ООН не передали: ${and(quiet.slice(0, 5).map((s) => `${countryLabel(s.iso)} (${spans(s.years)})`))}${more(quiet.length - 5, 'страна', 'страны', 'стран')}. За эти годы известно только то, что сообщила вторая сторона, сверить не с чем.`)];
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
  const list = x.run.gaps.filter((g) => !g.hidden);
  if (!list.length) return [];
  const byPartner = new Map<string, Set<number>>();
  for (const g of list) for (const y of g.years) byPartner.set(g.partner, (byPartner.get(g.partner) ?? new Set()).add(y));
  const sorted = [...byPartner].map(([p, y]) => ({ p, y: [...y], w: weightOf(x, p) })).sort((a, b) => b.w - a.w);
  const names = sorted.slice(0, 4).map((g) => `${countryLabel(g.p)} (${spans(g.y)})`);
  const rest = more(sorted.length - 4, 'партнёр', 'партнёра', 'партнёров');
  return [warn('Пропуски вместо чисел', `Ни одна сторона не отчиталась: ${rest ? names.join(', ') : and(names)}${rest}. Это не нули: о торговле просто ничего не известно, и в суммы и доли она не вошла.`)];
}

/** Сумма по всем партнёрам, в которую не попала торговля молчащих соседей. */
async function incomplete(x: Input): Promise<Note[]> {
  const list = x.run.gaps.filter((g) => g.hidden);
  if (!list.length) return [];
  const title = 'Итог неполный';
  const single = !list.some((g) => g.who);
  const b = x.trade.find((t) => t.partners.length === 0) ?? x.trade[0];
  if (single) {
    const names = list.slice(0, 3).map((g) => countryLabel(g.partner, 'w'));
    const all = [...new Set(list.flatMap((g) => g.years))];
    const was = b ? await before(x, b, list) : null;
    return [warn(title, `Нет данных о торговле ${and(names)}${more(list.length - 3, 'страной', 'странами', 'странами')} ${forYears(all)}: не отчиталась ни одна сторона.${was ?? ''}`)];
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
  return [warn(title, `В суммы не вошла торговля, о которой не сообщила ни одна сторона: ${and(names)}${more(pairs.size - 3, 'пара', 'пары', 'пар')}.`)];
}

/** Сколько приходилось на выпавших партнёров в последний год, когда о них ещё было известно. */
async function before(x: Input, b: TradeBlock, list: Gap[]): Promise<string | null> {
  const got = await lost(x.store, b, x.run.runs[0]?.id, list);
  if (!got || got.share < 0.001 || b.partners.length || b.products.length || b.exceptProducts.length || b.exceptPartners.length) return null;
  return ` В ${got.year} году на ${list.length > 1 ? 'них' : /[ая]$|ь$/.test(countryLabel(list[0].partner)) ? 'неё' : 'него'} приходилось ${show(got.share, { k: 'share' })} ${b.flow === 'x' ? 'экспорта' : b.flow === 'm' ? 'импорта' : 'товарооборота'}.${got.share >= BIG ? ' Поэтому разница с прежними годами показывает пропуск в данных, а не то, как менялась торговля.' : ''}`;
}

async function lost(store: Store, b: TradeBlock, me: string | undefined, list: Gap[]): Promise<{ year: number; share: number; by: Map<string, number> } | null> {
  const year = Math.min(...list.flatMap((g) => g.years)) - 1;
  const meta = await readMeta(store);
  if (!me || year < meta.years[0]) return null;
  // Доля считается от оборота, если в расчёте сальдо: у разности двух потоков долей нет
  const g = await loadTrade(store, { ...b, flow: b.flow === 'balance' ? 'turnover' : b.flow, by: 'partner', weight: undefined, weighed: undefined }, { me, years: [year, year] });
  const all = g.y.reduce((s, v) => s + (v || 0), 0);
  const names = new Set(list.map((h) => h.partner));
  const by = new Map(g.items.flatMap((i, n) => (all > 0 && names.has(i.id) ? [[i.id, (g.y[n] || 0) / all] as const] : [])));
  return all > 0 ? { year, share: [...by.values()].reduce((s, v) => s + v, 0), by } : null;
}

/** Ответ, в котором нет ни одного числа. */
export const EMPTY: Note = { level: 'stop', title: 'Посчитать не удалось', text: 'Для выбранных стран и лет нет ни одного числа. Измените период, страну или товар.' };

/** С такой доли пропавших партнёров итог уже нельзя сравнивать с прежними годами. */
const BIG = 0.1;

/**
 * Годы, за которые у страны не виден крупный партнёр: их нельзя сравнивать с остальными и называть разницу снижением.
 * Ключ это страна расчёта, а если она одна, то пустая строка: в такой таблице страна в строках не подписана.
 */
export async function cutOff(store: Store, run: SheetRun): Promise<Broken> {
  const out: Broken = new Map();
  // Поток каждого партнёра в деньгах или тоннах от чужих пропусков не меняется, а доли и суммы меняются
  const plain = run.table.dim === 'partner' && (run.table.unit.k === 'money' || run.table.unit.k === 'tons');
  const one = run.runs.length === 1;
  for (const b of run.blocks) {
    if (b.kind !== 'trade' || b.who === 'world') continue;
    for (const r of run.runs) {
      const me = b.who === 'this' ? r.id : b.who;
      const list = run.gaps.filter((g) => (g.hidden || !plain) && (one || g.who === r.id));
      const got = list.length ? await lost(store, b, me, list) : null;
      if (!got || got.share < BIG) continue;
      const years = out.get(one ? '' : r.id) ?? new Set<string>();
      for (const g of list) if ((got.by.get(g.partner) ?? 0) >= got.share / 10) g.years.forEach((y) => years.add(String(y)));
      out.set(one ? '' : r.id, years);
    }
  }
  return out;
}

/** Одна и та же торговля в BACI по кодам 2012 и 2017 годов может отличаться в разы: CEPII сводит отчёты заново для каждой версии. */
async function versions(x: Input): Promise<Note[]> {
  const year = x.span[x.span.length - 1];
  const seen = new Set<string>();
  const found: { who: string; flow: OneFlow; p: string; a: number; b: number }[] = [];
  for (const b of x.trade) {
    const who = reporters(x, b).filter((i) => FOCUS.includes(i));
    if (!year || who.length > 5) continue;
    for (const iso of who)
      for (const flow of b.flow === 'x' || b.flow === 'm' ? [b.flow] : (['x', 'm'] as const)) {
        const key = `${iso}|${flow}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const dir = `baci/f/${iso}/${flow}`;
        if (!(await x.store.has(`${dir}/partners-hs17.parquet`))) continue;
        const [old, fresh] = await Promise.all([x.store.parquet(`${dir}/partners.parquet`), x.store.parquet(`${dir}/partners-hs17.parquet`)]);
        const t = year - (await readMeta(x.store)).baseYear;
        const at = (c: typeof old) => new Map(Array.from({ length: c.p.length }, (_, r) => r).filter((r) => c.t[r] === t).map((r) => [c.p[r], c.v[r]]));
        const [m12, m17] = [at(old), at(fresh)];
        const all = [...m12.values()].reduce((s, v) => s + v, 0);
        const only = new Set(expandCountries(b.partners).flatMap((p) => BY_ISO.get(p)?.c ?? []));
        for (const [p, v17] of m17) {
          const v12 = m12.get(p) ?? 0;
          const d = Math.abs(v17 - v12);
          if (only.size ? !only.has(p) : d < all * 0.01) continue;
          if (d > 0.1 * Math.max(v12, 1)) found.push({ who: iso, flow, p: BY_CODE.get(p)?.i ?? '', a: v12, b: v17 });
        }
      }
  }
  if (!found.length) return [];
  found.sort((a, b) => Math.abs(b.b - b.a) - Math.abs(a.b - a.a));
  const f = found[0];
  const usd = (v: number) => value(v, { k: 'money', cur: 'usd' });
  const pair = f.flow === 'x' ? `экспорт ${countryLabel(f.who, 'g')} ${countryLabel(f.p, 'to')}` : `импорт ${countryLabel(f.who, 'g')} из ${countryLabel(f.p, 'g')}`;
  const others = found.length - 1;
  return [
    warn(
      'Сумма зависит от версии кодов товаров',
      `В BACI ${pair} в ${year} году: ${usd(f.a)} по кодам 2012 года и ${usd(f.b)} по кодам 2017 года. Здесь взяты коды 2012 года, с ними ряд длиннее.${others ? ` Расхождение больше 10 % есть ещё у ${count(others, 'партнёра', 'партнёров', 'партнёров')}.` : ''} Проверьте вывод по отчётности самих стран.`,
    ),
  ];
}
function macroHoles(x: Input): Promise<Note[]> | Note[] {
  const blocks = x.run.blocks.filter((b) => b.kind === 'macro' && x.run.runs[0]?.env[b.id.toUpperCase()]);
  if (!blocks.length) return [];
  return readMacroIndex(x.store).then((index) => {
    const parts: string[] = [];
    for (const b of blocks) {
      if (b.kind !== 'macro') continue;
      const list = (b.who === 'this' ? x.run.runs : x.run.runs.slice(0, 1)).flatMap((r) => {
        const v = r.env[b.id.toUpperCase()];
        const gone = v.axis.labels.flatMap((l, t) => (Number.isNaN(v.y[t]) ? [Number(l)] : []));
        return gone.length ? [`${b.who === 'this' ? r.label : countryLabel(b.who)} (${spans(gone)})`] : [];
      });
      if (list.length) parts.push(`${index[b.code]?.name ?? b.code}: ${list.slice(0, 5).join(', ')}${more(list.length - 5, 'страна', 'страны', 'стран')}`);
    }
    return parts.length ? [info('Каких чисел нет у Всемирного банка', `${parts.join('. ')}.`)] : [];
  });
}

// ---------- Что можно и чего нельзя вывести ----------

function few(x: Input): Note[] {
  const { axis } = x.run.table;
  if (axis.kind !== 'year' || axis.labels.length < 2) return [];
  const w = axis.labels.length;
  const filled = axis.labels.filter((_, t) => x.run.table.rows.some((_, i) => !Number.isNaN(x.run.table.y[i * w + t]))).length;
  if (filled >= 5 || filled < 1) return [];
  const n = count(filled, 'год', 'года', 'лет');
  return [{ level: filled < 3 ? 'warn' : 'info', title: `Всего ${n} с данными`, text: 'Разницу между годами видно, а о тенденции по такому короткому ряду судить рано.' }];
}

const TINY = 1000;

/** Прирост в процентах от копеечной базы впечатляет, но ничего не значит. */
function smallBase(x: Input): Note[] {
  const { table } = x.run;
  const w = table.axis.labels.length;
  const shown = new Set(table.rows.map((r, i) => ({ r, v: Math.max(...Array.from(table.y.subarray(i * w, (i + 1) * w), (v) => (Number.isNaN(v) ? -Infinity : Math.abs(v)))) })).sort((a, b) => b.v - a.v).slice(0, 30).map((s) => s.r));
  const hit = new Set<string>();
  for (const n of calls(x, ['РОСТ', 'CAGR', 'ИНДЕКС']))
    for (const r of x.run.runs) {
      const v = r.memo.get(n.args[0]);
      if (!v || v.unit.k !== 'money') continue;
      const vw = width(v);
      v.items.forEach((it, i) => {
        const line = v.y.subarray(i * vw, (i + 1) * vw);
        // Первый год ряда тоже база; смотрим на все годы, кроме последнего
        if (!line.subarray(0, Math.max(1, vw - 1)).some((q) => q > 0 && q < TINY)) return;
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
  const take = (value: Node, weight: Node) => {
    const [v, q] = [[...refs(value)], [...refs(weight)]];
    if (q.length && q.every((i) => tons.has(i))) v.filter((i) => all.has(i)).forEach((i) => bad.add(i));
  };
  for (const n of x.nodes)
    walk(n, (k) => {
      if (k.t === 'bin' && k.op === '/') take(k.a, k.b);
      if (k.t === 'call' && ['ФИШЕР', 'ЛАСПЕЙРЕС', 'ПААШЕ', 'ФИЗОБЪЁМ', 'СОПОСТ'].includes(k.f)) take(k.args[0], k.args[1]);
    });
  if (!bad.size) return [];
  const names = and([...bad]);
  return [warn('Цена может быть завышена', `В ${bad.size > 1 ? 'блоках' : 'блоке'} ${names} стоимость всех поставок, а вес известен только у части. Выберите там «В долларах, где известен вес».`)];
}

/** Какая часть стоимости попала в расчёт, если для него нужен вес. */
function weightCover(x: Input): Note[] {
  const list = x.run.runs.flatMap((r) =>
    x.trade.flatMap((b) => {
      const g = r.env[b.id.toUpperCase()] as Grid;
      if (!g.cover) return [];
      return g.axis.labels.flatMap((year, t) => (g.cover![1][t] > 0 ? [{ who: r.label, year, share: g.cover![0][t] / g.cover![1][t], tons: !!b.weight }] : []));
    }),
  );
  if (!list.length) return [];
  const worst = list.reduce((a, b) => (b.share < a.share ? b : a));
  if (worst.share > 0.99) return [];
  const last = list.filter((r) => r.who === worst.who).at(-1)!;
  const pct = (n: number) => value(n * 100, { k: 'percent' });
  const where = `${x.run.runs.length > 1 ? `${worst.who}, ` : ''}${worst.year}${NBSP}год`;
  const rest = last.year === worst.year ? '' : ` В ${last.year} году доля ${pct(last.share)}.`;
  const what = x.trade.some((b) => b.weighed) ? 'Цены посчитаны только по таким поставкам.' : 'Поэтому тонн здесь меньше, чем было на самом деле.';
  return [(worst.share < 0.9 ? warn : info)('Вес известен не у всех поставок', `Хуже всего ${where}: вес есть у поставок на ${pct(worst.share)} стоимости.${rest} ${what}`)];
}

function mixedPrices(x: Input): Note[] {
  const real = x.run.blocks.some((b) => b.kind === 'macro' && /\.KD$/.test(b.code) && x.run.runs[0]?.env[b.id.toUpperCase()]);
  if (!real || !x.trade.some((b) => !b.weight)) return [];
  return [warn('Смешаны текущие и постоянные цены', 'Торговля здесь в текущих ценах, а показатель Всемирного банка в постоянных. Для доли в ВВП возьмите ВВП в текущих ценах.')];
}

function unions(x: Input): Note[] {
  const groups = [...new Set(x.trade.flatMap((b) => [...(b.who === 'this' ? x.run.runs.map((r) => r.id) : [b.who])].filter((i) => i.startsWith('u:') && !b.partners.length && !expandCountries(b.exceptPartners).some((e) => expandCountries([i]).includes(e)))))];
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


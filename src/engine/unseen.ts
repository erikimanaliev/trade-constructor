import { newMoney } from './data/caveats';
import { width, type Grid, type Val } from './data/grid';
import { NotAvailable, type Store } from './data/store';
import { loadGrid, OTHER, readMeta, readReporting, type OneFlow, type Pair } from './data/trade';
import { and, count, NBSP, plural, years as spans } from './format';
import type { Node } from './lang';
import { FUNCTIONS } from './lang/functions';
import type { TableResult } from './outcome';
import type { Sheet, TradeBlock } from './recipe';
import { country, countryLabel, expandCountries } from './refs';
import { change, end, notSameFor, value, type Absent, type Broken } from './say';
import { runSheet } from './sheet';
import type { CountryRun, SheetRun } from './sheetrun';

/**
 * Пары стран, о торговле которых за часть лет не сообщила ни одна сторона. Если пара крупная, годы с ней и без неё
 * сравнивать нельзя: разница покажет пропуск в данных, а не то, как менялась торговля.
 */

/** С такой доли пропавшей торговли год уже нельзя сравнивать с теми, где она учтена. */
export const BIG = 0.1;

/** Сколько приходилось на пару в ближайший год, когда о ней было известно: сначала ищем раньше пропуска, потом позже. */
interface Part {
  pair: Pair;
  share: number;
  at: number;
}
/** Год расчёта и пары, о которых за этот год ничего не известно. */
type Lost = Map<number, Map<string, Part>>;

const keyOf = (p: Pair) => [...p].sort().join('|');

type Flow = Pick<TradeBlock, 'who' | 'flow' | 'partners' | 'exceptPartners' | 'products' | 'exceptProducts' | 'weight'>;

/** Для каждого года: какие пары не видны и какую часть потока они составляли. null, если пропусков нет или поток не разложить по партнёрам. */
export async function lostPairs(store: Store, b: Flow, me: string, years: number[], many?: number): Promise<Lost | null> {
  const named = (list: string[]) => list.map((i) => (i === 'this' ? me : i));
  const except = named(b.exceptPartners);
  const asked = named(b.partners).some((i) => i === 'world' || i === 'all') ? [] : expandCountries(named(b.partners));
  const world = b.who === 'world' || (b.who === 'this' && me === 'world');
  // Мировая торговля с выбранными странами это торговля самих этих стран, только с другой стороны
  // Исключённые партнёры тоже его покупатели или продавцы: их убираем до разворота
  const partners = world ? asked.filter((i) => !expandCountries(except).includes(i)) : asked;
  const who = world ? partners : expandCountries([b.who === 'this' ? me : b.who]);
  // У разности двух потоков долей нет, поэтому для сальдо берём оборот
  const flow = b.flow === 'balance' ? 'turnover' : world && b.flow !== 'turnover' ? OTHER[b.flow as OneFlow] : b.flow;
  const [meta, { years: told }] = await Promise.all([readMeta(store), readReporting(store)]);
  const span = years.filter((y) => y >= meta.years[0] && y <= meta.years[1]);
  if (!who.length || !who.some((i) => span.some((y) => told[y] && !told[y].includes(country(i).c)))) return null;
  const grids = await Promise.all(
    who.map((reporter) =>
      loadGrid(store, { reporter, flow, years: meta.years, by: 'partner', partners: world ? [] : partners, exceptPartners: world ? [] : except, products: b.products, exceptProducts: b.exceptProducts, many }).catch((e: unknown) => {
        if (e instanceof NotAvailable) return null;
        throw e;
      }),
    ),
  );
  if (grids.every((g) => !g)) return null;
  const size = meta.years[1] - meta.years[0] + 1;
  const all = Array.from({ length: size }, (_, t) => grids.reduce((s, g) => s + (g ? g.items.reduce((a, _, i) => a + (g.y[i * size + t] || 0), 0) : 0), 0));
  // Торговлю в тоннах сравниваем по тоннам: доля партнёра в весе бывает совсем не такой, как в долларах
  const tons = b.weight ? await weights(store, b, who, partners, except, flow, meta.years, grids) : null;
  const out: Lost = new Map();
  grids.forEach((g, n) => {
    for (const { partner, years: gap } of g?.gaps ?? []) {
      const i = g!.items.findIndex((x) => x.id === partner);
      const known = (t: number) => i >= 0 && !Number.isNaN(g!.y[i * size + t]);
      for (const y of gap) {
        if (!span.includes(y)) continue;
        const t0 = y - meta.years[0];
        let t = t0;
        while (t >= 0 && !known(t)) t--;
        if (t < 0) for (t = t0; t < size && !known(t); ) t++;
        const share = t < size && all[t] > 0 ? (tons?.(n, partner, t) ?? g!.y[i * size + t] / all[t]) : 0;
        if (!share) continue;
        const pair: Pair = [who[n], partner];
        const at = out.get(y) ?? new Map<string, Part>();
        // Внутри союза пара встречается дважды: поток туда и поток обратно
        at.set(keyOf(pair), { pair, share: share + (at.get(keyOf(pair))?.share ?? 0), at: t + meta.years[0] });
        out.set(y, at);
      }
    }
  });
  return out.size ? out : null;
}

/** Доля партнёра в весе всего потока. null, если веса для этой страны на сайте нет: тогда остаётся доля в долларах. */
async function weights(store: Store, b: Flow, who: string[], partners: string[], except: string[], flow: TradeBlock['flow'], years: [number, number], grids: (Grid | null)[]): Promise<((n: number, partner: string, t: number) => number | null) | null> {
  const names = grids.map((g) => [...new Set((g?.gaps ?? []).map((x) => x.partner))]);
  if (names.flat().length > 12) return null;
  const load = async (reporter: string, only: string[], out: string[]) => {
    try {
      return (await loadGrid(store, { reporter, flow, years, by: 'total', partners: only, exceptPartners: out, products: b.products, exceptProducts: b.exceptProducts, weight: true })).y;
    } catch (e) {
      if (e instanceof NotAvailable) return null;
      throw e;
    }
  };
  const [all, parts] = await Promise.all([Promise.all(who.map((i) => load(i, partners, except))), Promise.all(who.map((i, n) => Promise.all(names[n].map((p) => load(i, [p], [])))))]);
  if (all.some((y) => !y)) return null;
  const total = (t: number) => all.reduce((s, y) => s + (y![t] || 0), 0);
  return (n, partner, t) => {
    const y = parts[n][names[n].indexOf(partner)];
    return y && total(t) > 0 && !Number.isNaN(y[t]) ? y[t] / total(t) : null;
  };
}

/** Страна не отчиталась, а разложить выбранные товары по партнёрам нельзя: её торговля собрана по отчётам партнёров, и кто из них молчал в разные годы, не видно. */
export async function uncheckedFor(store: Store, b: Flow, me: string, years: number[]): Promise<{ who: string; years: number[] } | null> {
  const who = b.who === 'this' ? me : b.who;
  if (who === 'world' || /^[gu]:/.test(who) || !(b.products.length || b.exceptProducts.length)) return null;
  const { years: told } = await readReporting(store);
  const silent = years.filter((y) => told[y] && !told[y].includes(country(who).c));
  if (!silent.length) return null;
  try {
    await loadGrid(store, { reporter: who, flow: b.flow === 'balance' ? 'turnover' : b.flow, years: [years[0], years[years.length - 1]], by: 'partner', products: b.products, exceptProducts: b.exceptProducts });
    return null;
  } catch (e) {
    if (e instanceof NotAvailable) return { who, years: silent };
    throw e;
  }
}

/** Какая часть потока видна только в одном из двух лет */
function apart(l: Lost, a: number, b: number, skip: Set<string>): number {
  const [x, y] = [l.get(a), l.get(b)];
  const only = (p?: Map<string, Part>, q?: Map<string, Part>) => [...(p ?? [])].reduce((s, [k, v]) => s + (q?.has(k) || skip.has(k) ? 0 : v.share), 0);
  return only(x, y) + only(y, x);
}

/** Самые крупные пары, без которых все годы становятся сравнимы. Пусто, если сравнимы и так. */
function odd(list: Lost[], years: number[]): Part[] {
  const fine = (skip: Set<string>) => list.every((l) => years.every((a, i) => years.slice(i + 1).every((b) => apart(l, a, b, skip) < BIG)));
  const skip = new Set<string>();
  const max = new Map<string, Part>();
  for (const l of list) for (const y of years) for (const [k, p] of l.get(y) ?? []) if (p.share > (max.get(k)?.share ?? 0)) max.set(k, p);
  const out: Part[] = [];
  for (const [k, p] of [...max].sort((a, b) => b[1].share - a[1].share)) {
    if (fine(skip)) break;
    // Пара не видна ни за один год: сравнению она не мешает
    if (list.every((l) => years.every((y) => l.get(y)?.has(k)) || years.every((y) => !l.get(y)?.has(k)))) continue;
    skip.add(k);
    out.push(p);
  }
  return out;
}

/** «торговля с Россией», «торговля России с Беларусью» */
const pairName = ([a, b]: Pair, alone: boolean, form: 'n' | 'g') => `${form === 'n' ? 'торговля' : 'торговли'} ${alone ? '' : `${countryLabel(a, 'g')} `}${countryLabel(b, 'w')}`;

/** me это единственная страна расчёта: её торговлю называем без имени. Чужую торговлю, например партнёра в индексе схожести, называем полностью. */
function describe(list: Lost[], years: number[], me?: string): (Pick<NonNullable<ReturnType<Broken['get']>>, 'same' | 'what' | 'without'> & { pairs: Pair[] }) | null {
  const parts = odd(list, years);
  if (!parts.length) return null;
  const alone = parts.every((p) => p.pair[0] === me);
  const missing = years.filter((y) => list.some((l) => parts.some((p) => l.get(y)?.has(keyOf(p.pair)))));
  // У каждой пары могут быть свои годы пропуска
  const together = parts.every((p) => missing.every((y) => list.some((l) => l.get(y)?.has(keyOf(p.pair)))));
  const names = (form: 'n' | 'g') => {
    const shown = parts.slice(0, 2).map((p, i) => (i && alone ? countryLabel(p.pair[1], 'w') : i ? `${countryLabel(p.pair[0], 'g')} ${countryLabel(p.pair[1], 'w')}` : pairName(p.pair, alone, form)));
    return `${parts.length > 2 ? shown.join(', ') : and(shown)}${parts.length > 2 ? ` и ещё ${alone ? count(parts.length - 2, 'страной', 'странами', 'странами') : count(parts.length - 2, 'пары', 'пар', 'пар')}` : ''}`;
  };
  return {
    same: (a, b) => list.every((l) => apart(l, Number(a.slice(0, 4)), Number(b.slice(0, 4)), new Set()) < BIG),
    what: together ? `неизвестна ${names('n')} за ${spans(missing)} ${missing.length > 1 ? 'годы' : 'год'}` : `неизвестна ${names('n')} в разные годы: ${spans(missing)}`,
    without: `без ${names('g')}`,
    pairs: parts.map((p) => p.pair),
  };
}

/** Годы, которые нельзя сравнивать, для показателя со своим алгоритмом: ключ это страна строки. */
export async function unevenYears(store: Store, countries: string[], [from, to]: [number, number], flow: Partial<Flow>): Promise<Broken> {
  const years = Array.from({ length: to - from + 1 }, (_, t) => from + t);
  const out: Broken = new Map();
  await Promise.all(
    countries.map(async (iso) => {
      const l = await lostPairs(store, { who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], ...flow }, iso, years, countries.length);
      const d = l && describe([l], years, iso);
      if (d) out.set(iso, d);
    }),
  );
  return out;
}

const OF = { x: 'экспорта', m: 'импорта', turnover: 'товарооборота', balance: 'товарооборота' };

/** Показатель за один год, для которого не видна большая часть торговли страны: сравнивать годы здесь не нужно, но и само число неточное. */
export async function blindFor(store: Store, countries: string[], year: number, flow: Partial<Flow> = {}, max = 3): Promise<string[]> {
  const found = await Promise.all(
    countries.map(async (iso) => {
      const l = await lostPairs(store, { who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], ...flow }, iso, [year], countries.length);
      const parts = [...(l?.get(year)?.values() ?? [])].sort((a, b) => b.share - a.share);
      const all = parts.reduce((s, p) => s + p.share, 0);
      if (all < BIG) return [];
      // Называем самых крупных, и доли складываем только за один и тот же год
      const big = parts.filter((p) => p.at === parts[0].at && p.share >= all / 10).slice(0, 2);
      return [{ iso, all, big, at: parts[0].at, share: big.reduce((s, p) => s + p.share, 0) }];
    }),
  );
  const list = found.flat().sort((a, b) => b.all - a.all);
  const rest = list.length - max;
  return [
    ...list.slice(0, max).map((x) => end(`${countryLabel(x.iso)}: данные неполные, неизвестна торговля ${and(x.big.map((p) => countryLabel(p.pair[1], 'w')))} за ${year} год. В ${x.at} году это было ${value(x.share, { k: 'share' })} ${OF[flow.flow ?? 'x']}`)),
    ...(rest > 0 ? [`То же относится ещё к ${rest}${NBSP}${plural(rest, 'стране', 'странам', 'странам')} из выбранных.`] : []),
  ];
}

/** Два года в тексте одного показателя: либо их нельзя сравнивать, либо обоим одинаково не хватает крупного партнёра. */
export async function doubtFor(store: Store, countries: string[], years: [number, number], flow: Partial<Flow>): Promise<string[]> {
  const said = notSameFor(await unevenYears(store, countries, years, flow));
  return said.length ? said : blindFor(store, countries, years[1], flow);
}

const GROUP = new Map(FUNCTIONS.flatMap((f) => [f.name, ...f.alias].map((n) => [n, f] as const)));
const each = (n: Node, f: (n: Node) => void): void => {
  f(n);
  if (n.t === 'call') n.args.forEach((a) => each(a, f));
  else if (n.t === 'bin') (each(n.a, f), each(n.b, f));
  else if (n.t === 'neg' || n.t === 'pct') each(n.a, f);
};

/** Что в посчитанном листе искажено пропуском. Числа остаются как есть, меняются слова о них. */
export interface Damage {
  broken: Broken;
  /** Крупные партнёры, у которых вместо числа пропуск: в списке лидеров и в сумме их нет */
  absent: Absent[];
  /** Для тех же ключей: торговля, которую нужно убрать из всех лет, чтобы годы стали сравнимы */
  pairs: Map<string, Pair[]>;
}

export async function damageOf(store: Store, run: SheetRun, years: [number, number]): Promise<Damage> {
  const out: Damage = { broken: new Map(), absent: [], pairs: new Map() };
  const nodes: Node[] = [];
  for (const n of [run.root, ...Object.values(run.calc)]) each(n, (k) => nodes.push(k));
  const calls = nodes.filter((n) => n.t === 'call');
  const used = run.blocks.flatMap((b) => (b.kind === 'trade' && run.runs[0].env[b.id.toUpperCase()] ? [b] : []));
  const one = run.runs.length === 1;
  // Курс до и после смены денег это разные величины: рост между ними не считаем
  for (const b of run.blocks)
    if (b.kind === 'macro' && run.runs[0].env[b.id.toUpperCase()])
      for (const r of run.runs) {
        const iso = b.who === 'this' ? r.id : b.who;
        const cut = newMoney(b.code, iso, r.env[b.id.toUpperCase()].axis.labels.map(Number));
        if (cut) out.broken.set(one ? '' : r.id, cut);
      }
  if (!used.length) return out;
  const { table } = run;
  const span = table.axis.kind === 'none' ? yearsIn(run.runs[0], calls, years) : table.axis.labels.map((l) => Number(l.slice(0, 4)));
  // Строка партнёра от чужих пропусков не меняется, пока строки не складывают и не делят на общий итог
  const plain = table.dim === 'partner' && used.every((b) => b.by === 'partner') && calls.every((c) => ['time', 'math'].includes(GROUP.get(c.f)?.group ?? ''));
  const last = table.axis.labels.length - 1;
  const add = (key: string, list: Lost[], me?: string) => {
    const d = list.length ? describe(list, span, me) : null;
    if (!d) return;
    out.broken.set(key, d);
    out.pairs.set(key, d.pairs);
  };
  const only = (id: string) => {
    const list = expandCountries([id || used[0].who]);
    return list.length === 1 ? list[0] : undefined;
  };
  await Promise.all(
    run.runs.map(async (r) => {
      if (plain) {
        for (const u of new Set(used.flatMap((b) => b.partners.filter((p) => p.startsWith('u:'))))) {
          const list = await Promise.all(used.filter((b) => b.partners.includes(u)).map((b) => lostPairs(store, { ...b, partners: [u] }, r.id, span, run.runs.length)));
          add(one ? u : `${r.id}|${u}`, list.filter((l) => l !== null), only(r.id));
        }
      } else {
        const list = await Promise.all(used.map((b) => lostPairs(store, b, r.id, span, run.runs.length)));
        // Партнёр, которого из-за пропуска выбросили целиком, сравнению лет не мешает
        if (!dropped(r, calls).size) add(one ? '' : r.id, list.filter((l) => l !== null), only(r.id));
      }
    }),
  );
  out.absent = (await Promise.all(run.runs.map((r) => absentOf(store, run, r, used, calls, span, last)))).filter((x) => x !== null);
  return out;
}

/** Годы, из которых сложился ответ без оси времени: они стоят в формуле, а если нет, то это весь период. */
function yearsIn(r: CountryRun, calls: Extract<Node, { t: 'call' }>[], [from, to]: [number, number]): number[] {
  const got = calls.flatMap((c) => {
    const [a, b] = c.args.slice(1).map((x) => r.memo.get(x)).map((v) => (v ? (v as Val).rest[0] : NaN));
    if (!['CAGR', 'СРЕДНЕЕ_ЗА', 'СУММА_ЗА', 'СТОТКЛ_ЗА', 'КОРРЕЛ'].includes(GROUP.get(c.f)?.name ?? '')) return [];
    const [f, l] = GROUP.get(c.f)!.name === 'КОРРЕЛ' ? [from, to] : [a || from, b || to];
    // Темп роста зависит только от двух крайних лет
    return GROUP.get(c.f)!.name === 'CAGR' ? [f, l] : Array.from({ length: Math.max(0, l - f + 1) }, (_, t) => f + t);
  });
  return [...new Set(got.length ? got : [from, to])].sort((x, y) => x - y);
}

/** Строки, которые пропали при сворачивании лет в одно число: хотя бы за год данных нет, и функция вернула пропуск. Значение это известная часть. */
function dropped(r: CountryRun, calls: Extract<Node, { t: 'call' }>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of calls) {
    const [arg, res] = [r.memo.get(c.args[0]), r.memo.get(c)];
    if (!arg || !res || res.dim !== 'partner' || res.axis.kind !== 'none' || arg.axis.kind === 'none') continue;
    const w = width(arg);
    arg.items.forEach((it, i) => {
      if (!Number.isNaN(res.y[i])) return;
      const row = Array.from(arg.y.subarray(i * w, (i + 1) * w));
      if (row.some(Number.isNaN)) out.set(it.id, row.reduce((s, v) => s + (v || 0), 0));
    });
  }
  return out;
}

/** Крупные партнёры без числа: список лидеров и сумма получились без них. */
async function absentOf(store: Store, run: SheetRun, r: CountryRun, used: TradeBlock[], calls: Extract<Node, { t: 'call' }>[], span: number[], last: number): Promise<Absent | null> {
  const { table } = run;
  const gone = dropped(r, calls);
  const w = last + 1;
  const empty = table.dim === 'partner' ? new Set(table.rows.filter((x, i) => (x.country ?? '') === r.id && Number.isNaN(table.y[i * w + last])).map((x) => x.item!)) : new Set(gone.keys());
  const b = used.find((x) => x.by === 'partner');
  const partners = b?.partners.filter((p) => !p.startsWith('u:')) ?? [];
  if (!empty.size || !b || (b.partners.length && !partners.length)) return null;
  const lost = await lostPairs(store, { ...b, partners }, r.id, span, run.runs.length);
  if (!lost) return null;
  const years = table.axis.kind === 'none' ? span : [span[last]];
  const parts = new Map<string, Part>();
  for (const y of years) for (const p of lost.get(y)?.values() ?? []) if (empty.has(p.pair[1]) && p.share > (parts.get(p.pair[1])?.share ?? 0)) parts.set(p.pair[1], p);
  const all = [...parts.values()].reduce((s, p) => s + p.share, 0);
  if (all < BIG) return null;
  const big = [...parts.values()].filter((p) => p.share >= all / 10).sort((x, y) => y.share - x.share).slice(0, 3);
  const list = big.map((p) => p.pair[1]);
  const holes = span.filter((y) => list.some((i) => [...(lost.get(y)?.values() ?? [])].some((p) => p.pair[1] === i)));
  const sum = calls.some((c) => GROUP.get(c.f)?.name === 'СУММА_ЗА') ? [...gone].reduce((s, [, v]) => s + v, 0) : 0;
  return { ...(run.runs.length > 1 ? { who: r.label } : {}), ids: list, years: holes, share: big.reduce((s, p) => s + p.share, 0), at: big[0].at, known: sum, unit: r.env[b.id.toUpperCase()].unit };
}

/** О скольких странах говорим по отдельности */
const NAMED = 3;
/** Год, с которого обычно считают разворот торговли */
const TURN = '2021';

/** То же число без пропавшей торговли во всех годах: такие годы уже можно сравнивать. Причина называется, если в said её ещё нет. */
export async function evenOut(store: Store, sheet: Sheet, table: TableResult, { broken, pairs }: Damage, said: string[] = []): Promise<string[]> {
  if (!pairs.size || (table.dim !== 'country' && table.dim !== 'total')) return [];
  const { labels, kind } = table.axis;
  const w = labels.length;
  const rows = table.rows.flatMap((r, i) => {
    const key = [r.id, r.country ?? '', ''].find((k) => broken.has(k));
    return key === undefined || !pairs.has(key) ? [] : [{ r, key, y: table.y.subarray(i * w, (i + 1) * w), u: broken.get(key)! }];
  });
  const several = table.rows.length > 1;
  // В списке стран рост назван только между сравнимыми годами. Если пропуск в другом году, числа без этой торговли не нужны
  const near = ({ y, u }: (typeof rows)[number]) => {
    const turn = labels.indexOf(TURN);
    const from = turn >= 0 && turn < w - 1 ? turn : 0;
    return several && kind === 'year' && from < w - 1 && !Number.isNaN(y[from] + y[w - 1]) && u.same(labels[from], labels[w - 1]);
  };
  if (rows.length > NAMED) return [end(`У ${rows.length} из ${table.rows.length} стран годы нельзя сравнивать между собой: не видна торговля с крупным партнёром`)];
  const out = await Promise.all(
    rows.map(async (row) => {
      if (near(row)) return [];
      const { r, key, u } = row;
      const clean = await runSheet(store, r.country ? { ...sheet, countries: [r.country] } : sheet, undefined, pairs.get(key)).catch((e: unknown) => {
        if (e instanceof NotAvailable) return null;
        throw e;
      });
      const y = clean?.table.y;
      const lead = `${several ? `${r.label} ` : ''}${u.without} во всех годах`;
      if (kind === 'none') return y && !Number.isNaN(y[0]) ? [end(`${several ? lead : `${lead[0].toUpperCase()}${lead.slice(1)}`}: ${value(y[0], table.unit)}`)] : [];
      const known = y ? [...y.keys()].filter((t) => !Number.isNaN(y[t])) : [];
      if (!y || known.length < 2) return several ? [end(`${r.label}: годы не сравниваем, ${u.what}`)] : [];
      const to = known[known.length - 1];
      const turn = labels.indexOf(TURN);
      const from = turn >= 0 && turn < to && known.includes(turn) ? turn : known[0];
      const c = change(y[from], y[to], table.unit);
      return [end(`${several ? lead : `${lead[0].toUpperCase()}${lead.slice(1)}`}: ${value(y[from], table.unit)} в ${labels[from]} году и ${value(y[to], table.unit)} в ${labels[to]}${c ? `, ${c}` : ''}`)];
    }),
  );
  const reasons = new Map<string, { who: string[]; part: boolean }>();
  for (const row of rows) {
    const { r, u } = row;
    if (!several || [...said, ...out.flat()].some((s) => s.includes(u.what.trim()))) continue;
    const known = reasons.get(u.what);
    reasons.set(u.what, { who: [...(known?.who ?? []), r.label], part: near(row) && (known?.part ?? true) });
  }
  return [...[...reasons].map(([what, { who, part }]) => end(part ? `${and(who)}: не все годы можно сравнивать между собой, ${what}` : `${and(who)}: годы нельзя сравнивать между собой, ${what}`)), ...out.flat()];
}

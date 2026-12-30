import { width, type Gap, type Grid, type Item, type Val } from './data/grid';
import { loadMacro } from './data/macro';
import { loadReported } from './data/reported';
import { blankSeries, loadSeries, SERIES_BY_ID } from './data/series';
import { NotAvailable, type Store } from './data/store';
import { loadTrade, SelfTrade, type Ctx, type Pair } from './data/trade';
import { evaluate, FormulaError, normalizeId, parse, refs, type Env, type Node } from './lang';
import { count } from './format';
import type { Row, SourceId, TableResult } from './outcome';
import type { Block, CalcBlock, Sheet } from './recipe';
import { countryLabel, expandCountries } from './refs';
import type { CountryRun, SheetRun } from './sheetrun';

/** Больше строк ни страница, ни Excel по-человечески не покажут. */
const MAX_ROWS = 60_000;
/** Со стольких стран пишем, сколько уже посчитано */
const MANY = 12;

/** Страны листа: группы раскрываются, группа «как одно целое» остаётся одной строкой. */
export function sheetCountries(tokens: string[]): string[] {
  return [...new Set(tokens.flatMap((t) => (t.startsWith('u:') || t === 'world' ? [t] : expandCountries([t]))))];
}

type DataBlock = Exclude<Block, CalcBlock>;
const isCalc = (b: Block): b is CalcBlock => b.kind === 'calc';

/** Зависит ли блок от страны, для которой считаем. */
export function usesThis(b: DataBlock): boolean {
  if (b.kind === 'series') return false;
  if (b.kind === 'macro') return b.who === 'this';
  if (b.kind === 'reported') return b.who === 'this' || b.partner === 'this';
  return [b.who, ...b.partners, ...b.exceptPartners].includes('this');
}

/** Ошибка в промежуточной формуле называет эту формулу, место в тексте относится к ней же. */
function named<T>(id: string, f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    throw Object.assign(new FormulaError(`Формула ${id}: ${e.message}`, e.at, e.len), { block: id });
  }
}

interface Plan {
  root: Node;
  calc: Record<string, Node>;
  /** Промежуточные формулы в порядке, в котором их нужно считать */
  order: string[];
  /** Блоки данных, на которые кто-нибудь ссылается */
  data: DataBlock[];
}

/** Разбирает формулы и находит порядок: сначала то, от чего зависят другие. */
export function planSheet(sheet: Sheet): Plan {
  const root = parse(sheet.expr);
  const byId = new Map(sheet.blocks.map((b) => [normalizeId(b.id), b]));
  // Два блока с одной буквой: непонятно, какой из них имела в виду формула
  const twice = sheet.blocks.map((b) => normalizeId(b.id)).find((id, i, all) => all.indexOf(id) !== i);
  if (twice) throw new FormulaError(`Два блока с одним именем ${twice}. Удалите лишний`);
  const calc: Record<string, Node> = {};
  const order: string[] = [];
  const data = new Map<string, DataBlock>();
  const path: string[] = [];
  const visit = (n: Node) => {
    for (const id of refs(n)) {
      const b = byId.get(id);
      if (!b) {
        const list = [...byId.keys()];
        const at = place(n, id);
        throw new FormulaError(`Блока ${id} нет.${list.length ? ` Есть ${list.join(', ')}` : ' Добавьте блок данных'}`, at.at, at.len);
      }
      if (!isCalc(b)) {
        data.set(id, b);
        continue;
      }
      if (path.includes(id)) {
        const at = place(n, id);
        throw new FormulaError(`Формулы ссылаются друг на друга по кругу: ${[...path.slice(path.indexOf(id)), id].join(' → ')}`, at.at, at.len);
      }
      if (order.includes(id)) continue;
      path.push(id);
      named(id, () => visit((calc[id] = parse(b.expr))));
      path.pop();
      order.push(id);
    }
  };
  visit(root);
  return { root, calc, order, data: [...data.values()] };
}

/** Блоки, которые стоят только первой частью ЕСЛИПУСТО: если данных в них нет, ответ даёт вторая часть */
function spared(plan: Plan): Set<string> {
  const needed = new Set<string>();
  const seen = new Set<string>();
  const visit = (n: Node, soft: boolean): void => {
    if (n.t === 'ref') {
      const calc = plan.calc[n.id];
      const key = `${n.id}|${soft}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (calc) visit(calc, soft);
      else if (!soft) needed.add(n.id);
    } else if (n.t === 'call') n.args.forEach((x, i) => visit(x, soft || (n.f === 'ЕСЛИПУСТО' && !i)));
    else if (n.t === 'bin') (visit(n.a, soft), visit(n.b, soft));
    else if (n.t === 'neg' || n.t === 'pct') visit(n.a, soft);
  };
  visit(plan.root, false);
  return new Set(plan.data.map((b) => b.id).filter((id) => !needed.has(id)));
}

/** Где в тексте стоит ссылка на блок. */
function place(n: Node, id: string): { at: number; len: number } {
  if (n.t === 'ref') return n.id === id ? n : { at: 0, len: 0 };
  const kids = n.t === 'call' ? n.args : n.t === 'bin' ? [n.a, n.b] : n.t === 'neg' || n.t === 'pct' ? [n.a] : [];
  return kids.map((k) => place(k, id)).find((p) => p.len) ?? { at: 0, len: 0 };
}

function load(store: Store, b: DataBlock, ctx: Ctx): Promise<Grid> {
  switch (b.kind) {
    case 'trade':
      return loadTrade(store, b, ctx);
    case 'macro':
      return loadMacro(store, b.code, b.who === 'this' ? ctx.me : b.who, ctx.years);
    case 'series':
      return loadSeries(store, b.code, ctx.years);
    case 'reported':
      return loadReported(store, b, ctx);
  }
}

const sourceOf = (b: DataBlock): SourceId => (b.kind === 'trade' ? 'baci' : b.kind === 'macro' ? 'wb' : b.kind === 'reported' ? 'comtrade' : (SERIES_BY_ID.get(b.code)?.source ?? 'cbr'));

/** Отдаёт управление, чтобы воркер успел услышать, что расчёт больше не нужен. */
const breathe = () => new Promise<void>((r) => setTimeout(r));

export async function runSheet(store: Store, sheet: Sheet, progress?: (text: string) => void, without?: Pair[]): Promise<SheetRun> {
  const plan = planSheet(sheet);
  if (!plan.data.length) throw new FormulaError('В формуле нет ни одного блока данных. Сошлитесь на блок, например A', 0, sheet.expr.length);
  const perCountry = plan.data.some(usesThis);
  const wanted = perCountry ? sheetCountries(sheet.countries) : [''];
  if (!wanted.length) throw new NotAvailable('Не выбрана ни одна страна.', 'Добавьте страну в первом шаге.');

  const soft = spared(plan);
  // Ряд начинается позже выбранных лет: в ЕСЛИПУСТО это просто пропуск, а не отказ считать
  const orBlank = (b: DataBlock, g: Promise<Grid>) =>
    b.kind === 'series' && soft.has(b.id)
      ? g.catch((e) => {
          if (e instanceof NotAvailable) return blankSeries(b.code, sheet.years);
          throw e;
        })
      : g;
  const shared = new Map<DataBlock, Promise<Grid>>();
  const fetch = (b: DataBlock, me: string) => {
    if (usesThis(b)) return load(store, b, { me, years: sheet.years, many: wanted.length, without });
    if (!shared.has(b)) shared.set(b, orBlank(b, load(store, b, { me, years: sheet.years, without })));
    return shared.get(b)!;
  };

  progress?.(wanted.length < MANY ? 'Загружаю данные' : `Загружаю данные: ${count(wanted.length, 'страна', 'страны', 'стран')}`);
  const skipped: { id: string; label: string; why: string }[] = [];
  const failed: unknown[] = [];
  const loaded = await Promise.all(
    wanted.map(async (me) => {
      try {
        return { me, grids: await Promise.all(plan.data.map((b) => fetch(b, me))) };
      } catch (e) {
        if (!(e instanceof NotAvailable)) throw e;
        failed.push(e);
        // Сама с собой страна не торгует: это не нехватка данных, говорить не о чем
        if (!(e instanceof SelfTrade)) skipped.push({ id: me, label: countryLabel(me), why: e.what });
        return null;
      }
    }),
  );
  const ready = loaded.filter((x) => x !== null);
  if (!ready.length) throw failed.find((e) => !(e instanceof SelfTrade)) ?? failed[0];

  progress?.('Считаю');
  const runs: CountryRun[] = [];
  const gaps = new Map<string, Gap>();
  // Стоимость и вес одной и той же торговли лежат в одних записях: такие блоки считаем один раз
  const records = new Map<string, number>();
  let counted = true;
  const seen = new Set<Grid>();
  let since = Date.now();
  for (const { me, grids } of ready) {
    const env: Env = {};
    plan.data.forEach((b, i) => {
      const g = grids[i];
      env[normalizeId(b.id)] = g;
      if (seen.has(g)) return;
      seen.add(g);
      const { id, ...what } = { ...b, weight: undefined, weighed: undefined };
      const key = `${usesThis(b) ? me : ''}|${JSON.stringify(what)}`;
      records.set(key, Math.max(records.get(key) ?? 0, g.rows));
      if (g.counted === false) counted = false;
      // Блок может быть и не о выбранной стране: «весь импорт России» в расчёте для Казахстана. Пропуски в нём российские
      // Торговля всего мира с одной страной это её собственная торговля
      const whose = b.kind !== 'trade' ? 'this' : b.who === 'world' && b.partners.length === 1 ? b.partners[0] : b.who;
      const owner = whose === 'this' ? me : whose;
      const alone = wanted.length === 1 && owner === me;
      for (const x of g.gaps) addGap(gaps, alone || (b.kind !== 'trade' && !usesThis(b)) ? x : { ...x, who: x.who ?? owner });
    });
    const memo = new Map<Node, Val>();
    for (const id of plan.order) env[id] = named(id, () => evaluate(plan.calc[id], env, memo));
    runs.push({ id: me, label: me && countryLabel(me), env, memo, value: evaluate(plan.root, env, memo) });
    if (Date.now() - since > 60) {
      await breathe();
      since = Date.now();
      progress?.(`Считаю: ${runs.length} из ${ready.length}`);
    }
  }

  return {
    blocks: sheet.blocks,
    root: plan.root,
    calc: plan.calc,
    runs,
    table: assemble(runs, wanted.length > 1, sheet, [plan.root, ...Object.values(plan.calc)]),
    gaps: [...gaps.values()],
    // Ноль значит «неизвестно»: часть чисел взята из готовых сумм
    records: counted ? [...records.values()].reduce((s, n) => s + n, 0) : 0,
    sources: [...new Set(plan.data.map(sourceOf))],
    ...(skipped.length ? { skipped } : {}),
  };
}

function addGap(all: Map<string, Gap>, g: Gap): void {
  const key = `${g.who ?? ''}|${g.partner}|${g.hidden ? 1 : 0}`;
  const old = all.get(key);
  all.set(key, old ? { ...old, years: [...new Set([...old.years, ...g.years])].sort((a, b) => a - b) } : g);
}

/** Своё ли целое у каждой страны: доля Китая в экспорте России и доля Китая в экспорте Армении вместе ничего не дают */
function manyWholes(runs: CountryRun[], nodes: Node[]): boolean {
  const differs = (n: Node): boolean => {
    if (n.t === 'bin') return differs(n.a) || differs(n.b);
    if (n.t === 'neg' || n.t === 'pct') return differs(n.a);
    if (n.t !== 'call') return false;
    if (n.args.some(differs)) return true;
    if (n.f !== 'ДОЛЯ') return false;
    // Общий для всех стран блок загружается один раз, поэтому и таблица у них одна и та же
    const [first, ...rest] = runs.map((r) => r.memo.get(n.args[1] ?? n.args[0]));
    return rest.some((v) => v !== first);
  };
  return nodes.some(differs);
}

/** Одна таблица из результатов по странам: строка это страна, партнёр (товар) или их сочетание. */
function assemble(runs: CountryRun[], several: boolean, sheet: Sheet, nodes: Node[]): TableResult {
  const first = runs[0].value;
  // Месяцы у стран кончаются в разное время: ось общая, где страна ещё не отчиталась, там пропуск
  const same = runs.every((r) => width(r.value) === width(first) && r.value.axis.labels[0] === first.axis.labels[0]);
  const axis = same ? first.axis : { kind: first.axis.kind, labels: [...new Set(runs.flatMap((r) => r.value.axis.labels))].sort() };
  const w = axis.labels.length;
  const rows: { row: Row; y: Float64Array }[] = [];
  let dim = first.dim;
  for (const r of runs) {
    const own = width(r.value);
    const at = same ? 0 : axis.labels.indexOf(r.value.axis.labels[0]);
    r.value.items.forEach((it: Item, i) => {
      let y = r.value.y.subarray(i * own, (i + 1) * own);
      if (!same) (y = new Float64Array(w).fill(NaN)).set(r.value.y.subarray(i * own, (i + 1) * own), at);
      if (r.value.dim === 'total') {
        const id = r.id || 'total';
        rows.push({ row: { id, label: r.label || 'Всего', ...(r.id ? { country: r.id } : {}) }, y });
      } else {
        const id = several ? `${r.id}|${it.id}` : it.id;
        rows.push({ row: { id, label: several ? `${r.label} · ${it.label}` : it.label, ...(r.id ? { country: r.id } : {}), item: it.id }, y });
      }
    });
    if (rows.length > MAX_ROWS) throw new NotAvailable(`Получилось больше ${MAX_ROWS / 1000} тысяч строк: столько не прочитать.`, 'Возьмите меньше стран или укрупните товары до групп.');
  }
  if (dim === 'total' && runs[0].id) dim = 'country';
  // Крупные строки сверху: порядок по последнему периоду, где что-то есть. Выбранные по одной страны остаются в порядке выбора
  const keep = dim === 'country' && !sheet.countries.some((t) => t === 'all' || t.startsWith('g:'));
  if (!keep) {
    let last = w - 1;
    while (last > 0 && rows.every((r) => Number.isNaN(r.y[last]))) last--;
    const at = (y: Float64Array) => (Number.isNaN(y[last]) ? -Infinity : y[last]);
    rows.sort((a, b) => at(b.y) - at(a.y) || 0);
  }
  const y = new Float64Array(rows.length * w);
  rows.forEach((r, i) => y.set(r.y, i * w));
  const unit = sheet.unit ?? first.unit;
  const apart = unit.k === 'share' && first.dim !== 'total' && runs.length > 1 && manyWholes(runs, nodes);
  return { axis, dim, rows: rows.map((r) => r.row), y, unit: apart ? { ...unit, apart } : unit };
}

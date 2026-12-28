import { en } from '@/i18n/t';
import type { Axis } from './data/grid';
import type { MacroInfo } from './data/macro';
import { SERIES_BY_ID } from './data/series';
import type { Flow } from './data/trade';
import { and, capital, fmt, NBSP, plural, years as spans } from './format';
import type { TableResult } from './outcome';
import type { Block, ReportedBlock, TradeBlock } from './recipe';
import { countryLabel, expandCountries, productLabel } from './refs';
import { scaleOf, show, withUnit, type Unit } from './unit';

/**
 * Чтение результатов словами. Только то, что видно в таблице: последнее значение, изменение, лидеры.
 * О причинах здесь не говорится ничего.
 */

const IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const OF = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const TO = ['январю', 'февралю', 'марту', 'апрелю', 'маю', 'июню', 'июлю', 'августу', 'сентябрю', 'октябрю', 'ноябрю', 'декабрю'];
const WHAT = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

const when = (label: string, names: string[], year: string) => (en() ? (label.length > 4 ? `${names[Number(label.slice(5, 7)) - 1]} ${label.slice(0, 4)}` : label) : label.length > 4 ? `${names[Number(label.slice(5, 7)) - 1]} ${label.slice(0, 4)} года` : `${label} ${year}`);
/** «в 2024 году», «в октябре 2026 года» */
export const inPeriod = (label: string) => `в ${when(label, IN, 'году')}`;
/** «с 2012 года», «с октября 2025 года» */
export const sincePeriod = (label: string) => `с ${when(label, OF, 'года')}`;
/** «за 2021 год», «за октябрь 2025 года» */
export const forPeriod = (label: string) => `за ${when(label, WHAT, 'год')}`;

/** Число для текста: крупные деньги без лишних знаков. */
export function value(v: number, u: Unit): string {
  if (u.k !== 'money' || !Number.isFinite(v)) return show(v, u);
  const s = scaleOf([Math.abs(v) * 1.5], u);
  const x = Math.abs(v / s.div);
  return withUnit(fmt(v / s.div, x >= 100 ? 0 : x >= 10 ? 1 : 2), s.label);
}

/** Точка в конце предложения, даже если оно кончается на «п. п.» */
export const end = (s: string) => (s.endsWith('.') ? s : `${en() ? capital(s).trimEnd() : s}.`);

const signed = (s: string) => (s.startsWith('−') ? s : `+${s}`);

/** Разница двух значений со знаком и единицей: «+30,9 п. п.», «−3 млрд $» */
function gap(was: number, now: number, u: Unit): string {
  const d = now - was;
  if (u.k === 'share') return signed(show(d * 100, { k: 'pp' }));
  if (u.k === 'percent' || u.k === 'pp') return signed(show(d, { k: 'pp' }));
  return signed(value(d, u));
}

/** Меняется меньше, чем видно в числах: о таком росте или снижении не говорим */
const SAME = 'почти без изменений';
/** Изменение словами: «рост на 40,7 п. п.», «снижение в 5 раз». null, если сравнивать нельзя. */
export function change(was: number, now: number, u: Unit): string | null {
  if (!Number.isFinite(was) || !Number.isFinite(now)) return null;
  const word = en() ? (now > was ? 'up' : 'down') : now > was ? 'рост' : 'снижение';
  if (u.k === 'share' || u.k === 'percent' || u.k === 'pp') {
    const d = Math.abs(now - was) * (u.k === 'share' ? 100 : 1);
    return d < 0.05 ? SAME : `${word} на ${show(d, { k: 'pp' })}`;
  }
  if (u.k === 'hhi' || u.k === 'count') {
    const d = Math.round(Math.abs(now - was));
    if (!d) return SAME;
    return `${word} на ${fmt(d, 0)}${u.k === 'hhi' ? `${NBSP}${plural(d, 'пункт', 'пункта', 'пунктов')}` : ''}`;
  }
  if (!(was > 0) || !(now > 0)) return null;
  const r = now > was ? now / was : was / now;
  if (r > 100) return `${word} больше чем в 100${NBSP}раз`;
  if (r >= 2) return `${word} в ${timesOf(r)}`;
  const p = Math.abs(now / was - 1) * 100;
  return p < 0.5 ? SAME : `${word} на ${fmt(p, p < 10 ? 1 : 0)}${NBSP}%`;
}

/** «1,3 раза», «5 раз»: во сколько раз одно больше другого */
export function timesOf(r: number): string {
  const x = r >= 10 ? Math.round(r) : Math.round(r * 10) / 10;
  return `${fmt(x, 1)}${NBSP}${Number.isInteger(x) ? plural(x, 'раз', 'раза', 'раз') : 'раза'}`;
}

/** Годы, которые нельзя сравнивать, потому что за часть из них не видна крупная торговля. */
export interface Uneven {
  /** Можно ли сравнивать два периода */
  same(a: string, b: string): boolean;
  /** «неизвестна торговля с Россией за 2022–2024 годы» */
  what: string;
  /** «без торговли с Россией» */
  without: string;
}

/** Ключ это номер строки или страна, а если страна в расчёте одна, то пустая строка: в такой таблице она в строках не подписана. */
export type Broken = Map<string, Uneven>;

/** Крупные партнёры, у которых в ответе пропуск: в список и в сумму они не попали. */
export interface Absent {
  /** Страна, если их в расчёте несколько */
  who?: string;
  ids: string[];
  years: number[];
  /** Часть торговли, которая приходилась на них в году at */
  share: number;
  at: number;
  /** Известная часть их строк, которая не вошла в ответ вместе с пропуском */
  known: number;
  unit: Unit;
}

interface Line {
  label: string;
  /** Код товара */
  code?: string;
  y: Float64Array;
  /** Можно ли сравнивать два периода */
  same(a: number, b: number): boolean;
  uneven?: Uneven;
}

/** Почему нельзя говорить о росте или снижении */
export const notSame = (u: Uneven) => end(`Годы нельзя сравнивать между собой: ${u.what}`);
/** Те же слова для показателей со своим текстом: по предложению на страну. used это страны, чьи крайние годы в тексте всё же сравнили: пропуск у них в другом году */
export function notSameFor(broken: Broken = new Map(), used: string[] = [], max = 3): string[] {
  const list = [...broken];
  const rest = list.length - max;
  return [
    ...list.slice(0, max).map(([iso, u]) => end(used.includes(iso) ? `${countryLabel(iso)}: не все годы можно сравнивать между собой, ${u.what}` : `${countryLabel(iso)}: годы нельзя сравнивать между собой, ${u.what}`)),
    ...(rest > 0 ? [`То же относится ещё к ${rest}${NBSP}${plural(rest, 'стране', 'странам', 'странам')} из выбранных.`] : []),
  ];
}
/** Можно ли сравнивать два года для страны */
export const sameFor = (broken: Broken | undefined, iso: string, a: string | number, b: string | number) => broken?.get(iso)?.same(String(a), String(b)) ?? true;
/** Ответ без оси лет, в который вошли и годы с пропуском, и годы без него */
const mixed = (u: Uneven) => end(`Это число искажено пропуском: ${u.what}, а в остальные годы она учтена`);

const lastOf = (y: ArrayLike<number>) => {
  let t = y.length - 1;
  while (t >= 0 && Number.isNaN(y[t])) t--;
  return t;
};

/** Год, с которого обычно считают разворот торговли: перед санкциями 2022 года. */
const TURN = '2021';

/**
 * Общее чтение любой таблицы, от одного до трёх предложений.
 * О росте и снижении стран из broken не говорим, о крупных партнёрах без числа предупреждаем.
 */
export function sayTable(t: TableResult, broken: Broken = new Map(), absent: Absent[] = []): string[] {
  const w = t.axis.labels.length;
  const lines: Line[] = t.rows.map((r, i) => {
    const uneven = broken.get(r.id) ?? broken.get(r.country ?? '') ?? broken.get('');
    return { label: r.label, code: t.dim === 'product' ? r.item : undefined, y: t.y.subarray(i * w, (i + 1) * w), uneven, same: (a, b) => !uneven || uneven.same(t.axis.labels[a], t.axis.labels[b]) };
  });
  const lost = absent.map((x) => gone(x, t.dim === 'partner'));
  const last = Math.max(-1, ...lines.map((l) => lastOf(l.y)));
  if (last < 0) return [t.axis.kind === 'none' ? 'Данных для расчёта нет.' : `За выбранные ${t.axis.kind === 'year' ? 'годы' : 'месяцы'} данных нет.`];
  if (lines.length === 1) return [...one(lines[0], t.axis, t.unit), ...lost];
  if (lines.length <= 3 && t.dim === 'country' && t.axis.kind !== 'none') return lines.flatMap((l) => brief(l, t.axis, t.unit));
  return [...leaders(lines, last, t, absent.length > 0), ...lost];
}

/** «В списке нет России: за 2022–2024 годы данных об этой торговле нет, а в 2021 году это было 48 % всей торговли.» */
function gone(x: Absent, list: boolean): string {
  const lead = `${x.who ? `${x.who}: в` : 'В'} ${list ? 'списке' : 'этом числе'} нет ${and(x.ids.map((i) => countryLabel(i, 'g')))}`;
  const known = x.known > 0 ? ` Из-за пропусков в ответ не вошли и известные ${value(x.known, x.unit)} за остальные годы.` : '';
  return `${lead}: ${forYears(x.years)} данных об этой торговле нет, а в ${x.at} году это было ${show(x.share, { k: 'share' })} её объёма.${known}`;
}

const forYears = (list: number[]) => `за ${spans(list)} ${list.length > 1 ? 'годы' : 'год'}`;

/** Одна строка во времени. */
function one({ y, same, uneven }: Line, axis: Axis, u: Unit): string[] {
  const last = lastOf(y);
  if (axis.kind === 'none') return [end(`Результат: ${value(y[0], u)}`), ...(uneven ? [mixed(uneven)] : [])];
  const { labels } = axis;
  const first = y.findIndex((v) => !Number.isNaN(v));
  const head = last === y.length - 1 ? `${capital(inPeriod(labels[last]))}${en() ? ':' : ''} ${value(y[last], u)}` : `Последние данные ${forPeriod(labels[last])}: ${value(y[last], u)}`;
  // Для темпов прироста разница между годами мало что значит: важнее лучший и худший год
  const rates = (u.k === 'percent' || u.k === 'pp') && y.some((v) => v < 0);
  const parts: string[] = [];
  if (!Array.from(y).every((v, t) => Number.isNaN(v) || same(t, last))) return [end(head), notSame(uneven!)];
  if (axis.kind === 'month') {
    const c = last >= 12 && !rates ? change(y[last - 12], y[last], u) : null;
    if (c) return [end(`${head}, к ${when(labels[last - 12], TO, 'году')} ${c}`), ...extremes(y, axis, u)];
  } else if (!rates) {
    const base = labels.indexOf(TURN);
    for (const t of new Set([first, base])) {
      const c = t >= 0 && t < last ? change(y[t], y[last], u) : null;
      if (c) parts.push(`${sincePeriod(labels[t])} ${c}${t === first ? ` (было ${value(y[t], u)})` : ''}`);
    }
  }
  return [`${end(head)}${parts.length ? ` ${end(capital(parts.join(', ')))}` : ''}`, ...extremes(y, axis, u)];
}

function extremes(y: Float64Array, axis: Axis, u: Unit): string[] {
  const known = Array.from(y, (v, t) => ({ v, t })).filter((x) => !Number.isNaN(x.v));
  if (known.length < 4) return [];
  const hi = known.reduce((a, b) => (b.v > a.v ? b : a));
  const lo = known.reduce((a, b) => (b.v < a.v ? b : a));
  const last = known[known.length - 1].t;
  if (hi.v === lo.v) return [];
  if (hi.t === last) return ['Это максимум за весь период.'];
  if (lo.t === last) return ['Это минимум за весь период.'];
  return [`Максимум ${value(hi.v, u)} ${inPeriod(axis.labels[hi.t])}, минимум ${value(lo.v, u)} ${inPeriod(axis.labels[lo.t])}.`];
}

/** Строка из короткого списка стран. */
function brief(l: Line, axis: Axis, u: Unit): string[] {
  const last = lastOf(l.y);
  if (last < 0) return [`${l.label}: данных нет.`];
  const from = axis.kind === 'month' ? last - 12 : l.y.findIndex((v) => !Number.isNaN(v));
  const cut = from >= 0 && from < last && !l.same(from, last);
  const c = from >= 0 && from < last && !cut ? change(l.y[from], l.y[last], u) : null;
  return [end(`${l.label}: ${value(l.y[last], u)} ${inPeriod(axis.labels[last])}${c ? `, ${sincePeriod(axis.labels[from])} ${c}` : cut ? `, с прежними годами не сравнить: ${l.uneven!.what}` : ''}`)];
}

const NAMED = 3;
/** Доля от целого осмысленна, когда строки складываются в одно целое */
const ADDS = new Set(['money', 'tons', 'share', 'people']);

function leaders(lines: Line[], last: number, t: TableResult, partial: boolean): string[] {
  const now = lines.filter((l) => !Number.isNaN(l.y[last])).sort((a, b) => b.y[last] - a.y[last]);
  const top = now.slice(0, NAMED);
  const period = t.axis.kind === 'none' ? '' : `${capital(inPeriod(t.axis.labels[last]))} `;
  const all = now.reduce((s, l) => s + l.y[last], 0);
  const sum = top.reduce((s, l) => s + l.y[last], 0);
  // Сумму берём, только если она что-то значит: части одного целого, без отрицательных чисел
  const whole = (t.dim === 'partner' || t.dim === 'product') && ADDS.has(t.unit.k) && !t.unit.apart && now.length > NAMED && now.every((l) => l.y[last] >= 0) && (t.unit.k !== 'share' || all < 1.001);
  const share = whole && all > 0 ? `, вместе ${t.unit.k === 'share' ? show(sum, t.unit) : `${show(sum / all, { k: 'share' })} суммы${partial ? ' по известным строкам' : ''}`}` : '';
  const same = new Map<string, number>();
  for (const l of lines) same.set(l.label, (same.get(l.label) ?? 0) + 1);
  // Разные коды с одним названием, например три вида золота, отличаем по коду
  const called = (l: Line) => {
    if (!l.code || same.get(l.label)! < 2) return short(l.label);
    const [who, what] = l.label.includes(' · ') ? l.label.split(' · ') : ['', l.label];
    return short(`${who ? `${who} · ` : ''}${l.code} ${what}`);
  };
  const names = and(top.map((l) => `${called(l)} (${value(l.y[last], t.unit)})`));
  const out = [end(partial ? `${period}${period ? 'среди' : 'Среди'} известных больше всего: ${names}${share}` : `${period}${period ? 'больше' : 'Больше'} всего: ${names}${share}`)];
  if (t.axis.kind !== 'year') return [...out, ...warned(lines)];

  const turn = t.axis.labels.indexOf(TURN);
  const from = turn >= 0 && turn < last ? turn : 0;
  if (from >= last) return out;
  if (lines.length && lines.every((l) => !l.same(from, last))) return [...out, ...warned(lines)];
  // Сдвиг доли меньше 0,05 пункта в числах не виден. Для денег такого порога нет: у крупной страны и полпроцента это много
  const inPoints = ['share', 'percent', 'pp'].includes(t.unit.k);
  const seen = (l: Line) => /[1-9]/.test(gap(l.y[from], l.y[last], t.unit)) && !(inPoints && change(l.y[from], l.y[last], t.unit) === SAME);
  const moved = lines.filter((l) => l.same(from, last)).map((l) => ({ l, d: l.y[last] - l.y[from] })).filter((x) => Number.isFinite(x.d) && seen(x.l));
  const text = (list: typeof moved) => and(list.map((x) => `${called(x.l)} (${gap(x.l.y[from], x.l.y[last], t.unit)})`));
  const up = moved.filter((x) => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 2);
  const down = moved.filter((x) => x.d < 0).sort((a, b) => a.d - b.d).slice(0, 2);
  const parts = [up.length ? `наибольший рост: ${text(up)}` : '', down.length ? `наибольшее снижение: ${text(down)}` : ''].filter(Boolean);
  if (parts.length) out.push(end(`${capital(sincePeriod(t.axis.labels[from]))} ${parts.join(', ')}`));
  return out;
}

/** Одно предупреждение, если пропуск у всех строк общий, и по одному на страну, если строки это разные страны. */
function warned(lines: Line[]): string[] {
  const bad = lines.filter((l) => l.uneven);
  const kinds = [...new Set(bad.map((l) => l.uneven!))];
  if (kinds.length === 1 && bad.length === lines.length) return [end(`Числа искажены пропуском: ${kinds[0].what}`)];
  return kinds.length ? [end(`Числа искажены пропуском ${bad.length > NAMED ? `в ${bad.length} из ${lines.length} строк` : `в строках: ${and(bad.map((l) => `«${short(l.label)}»`))}`}, потому что ${and(kinds.slice(0, 2).map((k) => k.what))}`)] : [];
}

/** Длинные названия товаров в предложении обрезаются по слову. */
export function short(label: string, max = 48): string {
  return label.length <= max ? label : `${label.slice(0, max).replace(/[\s,;:(]+\S*$/, '')}…`;
}

// ---------- Описание данных ----------

const FLOW: Record<Flow, string> = { x: 'экспорт', m: 'импорт', turnover: 'товарооборот', balance: 'торговый баланс' };
const WORLD: Record<Flow, string> = { x: 'мировой экспорт', m: 'мировой импорт', turnover: 'мировой товарооборот', balance: 'мировой торговый баланс' };

const listed = (list: string[], f: (x: string) => string, more: (n: number) => string) => (list.length <= 3 ? and(list.map(f)) : `${list.slice(0, 2).map(f).join(', ')} и ещё ${more(list.length - 2)}`);

/** Предлог ставится один раз: «из Китая и Турции», но «в Китай и на Кипр» */
function withPartners(flow: Flow, list: string[]): string {
  const more = (n: number) => `${n}${NBSP}${plural(n, 'партнёр', 'партнёра', 'партнёров')}`;
  if (flow === 'm') return `из ${listed(list, (p) => gen(p), more)}`;
  const words = list.map((p) => countryLabel(p, flow === 'x' ? 'to' : 'w'));
  const lead = words[0].split(' ')[0];
  const same = words.every((x) => x.startsWith(`${lead} `));
  return listed(words, (x) => (same && x !== words[0] ? x.slice(lead.length + 1) : x), more);
}

const gen = (token: string) => (/^[gu]:/.test(token) ? `стран ${countryLabel(token, 'g')}` : countryLabel(token, 'g'));

/** «87 «Автомобили…»», «продовольствие и сельхозсырьё» */
export function productWord(token: string): string {
  const name = productLabel(token);
  return token.startsWith('b:') ? `«${name}»` : `${token} «${short(name)}»`;
}

const goods = (list: string[]) => listed(list, productWord, (n) => `${n}${NBSP}${plural(n, 'группа', 'группы', 'групп')} товаров`);

/** Чем занят блок данных, словами: «импорт России из Китая, по товарам». me это страна, для которой считаем. */
export function describeBlock(b: Block, me?: string, macro?: Record<string, MacroInfo>): string {
  switch (b.kind) {
    case 'trade':
      return trade(b, me);
    case 'macro': {
      const who = b.who === 'this' ? me : b.who;
      return `${macro?.[b.code]?.name ?? b.code}${who ? `, ${countryLabel(who)}` : ''}`;
    }
    case 'series':
      return SERIES_BY_ID.get(b.code)?.label ?? b.code;
    case 'reported':
      return reported(b, me);
    case 'calc':
      return b.name || b.expr;
  }
}

const whose = (who: string, me?: string) => (en() ? `of ${who === 'this' && !me ? 'the selected country' : countryLabel(who === 'this' ? me! : who, 'g')}` : who !== 'this' ? countryLabel(who, 'g') : me ? countryLabel(me, 'g') : 'выбранной страны');

function trade(b: TradeBlock, me?: string): string {
  const known = (list: string[]) => list.map((p) => (p === 'this' && me ? me : p));
  const partners = known(b.partners).filter((p) => p !== 'world' && p !== 'all');
  const name = (p: string) => (p === 'this' ? 'выбранной страны' : gen(p));
  const parts = [b.who === 'world' ? WORLD[b.flow] : `${FLOW[b.flow]} ${whose(b.who, me)}`];
  if (partners.includes('this')) parts[0] += b.flow === 'x' ? ' в выбранную страну' : b.flow === 'm' ? ' из выбранной страны' : ' с выбранной страной';
  else if (partners.length) parts[0] += ` ${withPartners(b.flow, partners)}`;
  if (b.exceptPartners.length) parts.push(`кроме ${listed(known(b.exceptPartners), name, (n) => `${n}${NBSP}стран`)}`);
  if (b.products.length) parts.push(goods(b.products));
  if (b.exceptProducts.length) parts.push(`без ${goods(b.exceptProducts)}`);
  if (b.by === 'partner') parts.push('по партнёрам');
  if (b.by === 'product') parts.push(b.level === 2 ? 'по группам товаров' : b.level === 4 ? 'по товарам' : 'по товарам, 6 знаков');
  if (b.weight) parts.push('в тоннах');
  if (b.weighed) parts.push('только поставки с известным весом');
  return parts.join(', ');
}

function reported(b: ReportedBlock, me?: string): string {
  const p = b.partner === 'this' ? me : b.partner;
  const parts = [`${FLOW[b.flow]} ${whose(b.who, me)}${!p || p === 'world' || p === 'all' ? '' : ` ${withPartners(b.flow, [p])}`} по данным самой страны`];
  if (b.products.length) parts.push(goods(b.products));
  if (b.by === 'product') parts.push('по группам товаров');
  if (b.freq === 'month') parts.push('по месяцам');
  return parts.join(', ');
}

/** Сколько стран стоит за выбором: «Россия», «Россия и Казахстан», «10 стран» */
export function countriesPhrase(tokens: string[], form: 'n' | 'g' = 'n'): string {
  if (tokens.length <= 3 && !tokens.some((t) => t === 'all' || t.startsWith('g:'))) return and(tokens.map((t) => countryLabel(t, form)));
  const n = new Set(tokens.flatMap((t) => (t.startsWith('u:') ? [t] : expandCountries([t])))).size;
  return `${n}${NBSP}${form === 'g' ? 'стран' : plural(n, 'страна', 'страны', 'стран')}`;
}

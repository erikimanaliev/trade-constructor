import { suppliers, type Supplied } from '../../calc/dependence';
import { width, yearAxis } from '../../data/grid';
import { NotAvailable, type Store } from '../../data/store';
import { loadGrid, readMeta, readReporting, silentPair } from '../../data/trade';
import { count, fmt, NBSP, years as yearList } from '../../format';
import { eq, frac, id, op, row, sub, sum, sup, text } from '../../formula';
import type { Note } from '../../outcome';
import { makeProductFilter } from '../../products';
import type { Params } from '../../recipe';
import { BY_CODE, country, countryLabel, expandCountries, productLabel } from '../../refs';
import { short } from '../../say';
import { USD } from '../../unit';
import type { Indicator } from '../types';
import { byGoodAndPartner, cell, columnsOf, COUNT, inFocus, labelsOf, listed, mirrored, pct, preliminary, SHARE, span, warn } from './common';

/** Порог Еврокомиссии для концентрации поставщиков: 0,4 по шкале от 0 до 1 */
const EC = 4000;
/** Если на молчащих поставщиков раньше приходилось больше этой части ввоза, о главном поставщике судить нельзя */
const LOST = 0.2;

const main = (p: Params) => (p.partner && p.partner !== 'world' ? p.partner : null);
const nameOf = (code: number) => BY_CODE.get(code)?.n ?? String(code);

/** Какие товары мы считаем: словами, после «товары, …» */
function rule(p: Params): string {
  const from = main(p);
  if (p.variant === 'ec') return `у которых мало поставщиков (HHI больше ${fmt(EC, 0)}), а ввоз больше своего вывоза${from ? ` и главный поставщик ${countryLabel(from)}` : ''}`;
  const n = `не меньше ${pct((p.n ?? 50) / 100)}${NBSP}ввоза`;
  return from ? `по которым ${n} идёт из ${countryLabel(from, 'g')}` : `по которым ${n} даёт одна страна`;
}

interface Year {
  goods: Supplied[];
  total: number;
  /** Товары, которые подошли под правило, и их ввоз */
  tied: Supplied[];
  value: number;
}

/** Поставщики, о которых за год ничего не известно: ближайший известный год и доля во ввозе в нём */
type Hidden = Map<number, { t: number; part: number }>;

interface Imports {
  iso: string;
  records: number;
  /** without: без этих поставщиков */
  year(y: number, without?: Hidden): Year;
  own(k: number, y: number): number;
  hidden(y: number): Hidden;
  /** То же по каждому товару: какую часть его ввоза давали эти поставщики */
  gone(h: Hidden): Map<number, number>;
}

const all = (h: Hidden) => [...h.values()].reduce((s, x) => s + x.part, 0);

async function imports(store: Store, iso: string, p: Params, level: 4 | 6): Promise<Imports> {
  if (!inFocus(iso)) throw new NotAvailable(`Кто поставляет каждый товар, на сайте видно только для стран СНГ и Китая. Для ${countryLabel(iso, 'g')} таких данных нет.`, 'Выберите страну СНГ или Китай.');
  const goods = { products: p.products ?? [], exceptProducts: p.exceptProducts ?? [] };
  const filter = makeProductFilter(goods.products, goods.exceptProducts);
  const [meta, reporting, files, exports] = await Promise.all([
    readMeta(store),
    readReporting(store),
    byGoodAndPartner(store, iso, 'm', filter),
    loadGrid(store, { reporter: iso, flow: 'x', by: 'product', level, years: p.years, ...goods }),
  ]);
  const years = Array.from({ length: meta.years[1] - meta.years[0] + 1 }, (_, t) => meta.years[0] + t);
  const totals = new Map<number, Float64Array>();
  const total = new Float64Array(years.length);
  for (const c of files)
    for (let r = 0; r < c.v.length; r++) {
      if (!filter.test(c.k[r])) continue;
      let s = totals.get(c.p[r]);
      if (!s) totals.set(c.p[r], (s = new Float64Array(years.length)));
      s[c.t[r]] += c.v[r];
      total[c.t[r]] += c.v[r];
    }
  function* flows(ok: (t: number, p: number) => boolean) {
    for (const c of files)
      for (let r = 0; r < c.v.length; r++)
        if (ok(c.t[r], c.p[r]) && filter.test(c.k[r])) yield { k: level === 6 ? c.k[r] : Math.floor(c.k[r] / 100), p: c.p[r], v: c.v[r] };
  }
  const place = new Map(exports.items.map((it, n) => [Number(it.id), n]));
  const own = (k: number, y: number) => {
    const n = place.get(k);
    return n === undefined ? 0 : exports.y[n * width(exports) + y - p.years[0]];
  };
  const from = main(p);
  const picked = (g: Supplied, y: number) =>
    (p.variant === 'ec' ? g.hhi > EC && g.value > own(g.k, y) : g.topShare >= (p.n ?? 50) / 100) && (!from || g.top === country(from).c);
  return {
    iso,
    records: files.reduce((s, c) => s + c.v.length, 0),
    own,
    year(y, without) {
      const list = suppliers(flows((t, c) => t === y - meta.baseYear && !without?.has(c)));
      const tied = list.filter((g) => picked(g, y));
      const value = (l: Supplied[]) => l.reduce((s, g) => s + g.value, 0);
      return { goods: list, total: value(list), tied, value: value(tied) };
    },
    hidden(y) {
      const near = years.map((_, t) => t).sort((a, b) => Math.abs(years[a] - y) - Math.abs(years[b] - y) || a - b);
      const out: Hidden = new Map();
      for (const [code, s] of totals) {
        const who = BY_CODE.get(code)?.i;
        if (!who || s[y - meta.years[0]] || !silentPair(reporting, iso, who, y)) continue;
        const t = near.find((n) => !silentPair(reporting, iso, who, years[n]));
        if (t !== undefined && s[t]) out.set(code, { t, part: s[t] / total[t] });
      }
      return out;
    },
    gone(h) {
      const out = new Map<number, number>();
      for (const year of new Set([...h.values()].map((x) => x.t)))
        for (const g of suppliers(flows((t) => t === year)))
          for (const [c, v] of g.by) if (h.get(c)?.t === year) out.set(g.k, (out.get(g.k) ?? 0) + v / g.value);
      return out;
    },
  };
}

const names = (h: Hidden, max: number) => listed([...h].sort((a, b) => b[1].part - a[1].part).map(([c]) => nameOf(c)), max);

/** О части поставщиков за последний год не известно ничего. Говорим, сколько на них приходилось и как сравнивать годы честно. */
function unseen(im: Imports, [from, to]: [number, number]): Note[] {
  const h = im.hidden(to);
  const lost = all(h);
  if (lost < 0.01 || lost > LOST) return [];
  const part = (y: Year) => pct(y.value / y.total, 1);
  const first = from < to ? im.year(from) : null;
  const same = first ? im.year(from, h) : null;
  const both = first?.total && same?.total && part(first) !== part(same) ? ` Если убрать их и из ${from} года, доля того года будет ${part(same)}, а не ${part(first)}.` : '';
  return [
    warn(
      `${countryLabel(im.iso)}: видны не все поставщики`,
      `О поставках ${countryLabel(im.iso, 'to')} за ${to} год не сообщила ни одна из двух сторон: ${names(h, 3)}. В последний известный год на них приходилось ${pct(lost, 1)} ввоза. Поэтому доли остальных поставщиков завышены.${both}`,
    ),
  ];
}

export const dependence: Indicator = {
  id: 'dependence',
  group: 'concentration',
  name: 'Зависимость от поставщиков',
  short: 'По каким товарам почти весь ввоз идёт из одной страны',
  aka: ['import dependence', 'импортозависимость', 'зависимость от импорта', 'strategic dependencies', 'уязвимость', 'главный поставщик', 'крупнейший поставщик', 'концентрация поставщиков', 'HHI поставщиков', 'зависимость от Китая', 'supply chain', 'цепочки поставок'],
  what: `Показатель находит товары, которые страна ввозит в основном из одного места. По каждому товару видно, кто главный поставщик, какую долю ввоза он даёт и сколько всего поставщиков. Потом ввоз таких товаров складывается: получается, какая часть всего ввоза держится на одной стране. Если из Китая идёт 90${NBSP}% какого-то товара, а ввозят его на миллиарды, здесь он окажется в начале списка.`,
  when: 'Когда нужно узнать, по каким товарам страна уязвима, если главный поставщик уйдёт или поднимет цену. Еврокомиссия и французский центр CEPII ищут зависимости похожим способом, тоже по шести знакам.',
  limits: [
    'Видно только ввоз. Если товар делают внутри страны, зависимость меньше, чем кажется. Данных о производстве на сайте нет, есть только подсказка: свой вывоз этого товара.',
    'Высокая доля одной страны не значит, что её нельзя заменить. Простой товар легко купить в другом месте, а редкую деталь нет, даже если её доля во ввозе мала.',
    'Страна это не одна фирма. У главного поставщика могут быть сотни производителей, и тогда риск меньше, чем при одном заводе.',
    'С 2022 года ввоз России виден только по отчётам продавцов. Товар, который прошёл через третью страну, часто записан за ней, а не за страной, где его сделали.',
    'Список товаров меняется каждый год. В расчёте CEPII каждый пятый товар из списка 2018 года в 2019 году уже не подходил. Для вывода посмотрите несколько лет.',
    'У Еврокомиссии есть ещё одно условие: больше половины ввоза должно идти извне ЕС. Для одной страны весь ввоз внешний, поэтому этого условия здесь нет.',
  ],
  refs: ['ec2021', 'jaravel2021', 'vicard2023', 'hirschman1964'],
  formula: row(
    eq(id('D'), frac(row(sum(row(id('k'), op(':'), sub(id('max'), id('i')), sub(id('s'), id('ik')), op('≥'), sup(id('s'), op('*'))), sub(id('M'), id('k')))), sum(id('k'), sub(id('M'), id('k'))))),
    op(','),
    text(' '),
    eq(sub(id('HHI'), id('k')), row(text('10 000 · '), sum(id('i'), sup(sub(id('s'), id('ik')), text('2'))))),
  ),
  where: [
    ['D', 'доля ввоза, которая приходится на товары с одним главным поставщиком'],
    ['s_ik', 'доля страны i во ввозе товара k'],
    ['s*', 'порог доли главного поставщика'],
    ['M_k', 'весь ввоз товара k'],
    ['HHI_k', 'концентрация поставщиков товара k: 10 000, если поставщик один'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Кто ввозит', max: 5, unions: false },
    { k: 'partner', step: 'data', label: 'Главный поставщик (весь мир значит любой)', world: true },
    { k: 'by', step: 'data', label: 'Показать', options: ['product', 'total'] },
    { k: 'level', step: 'data', options: [4, 6] },
    { k: 'years', step: 'filter' },
    { k: 'products', step: 'filter' },
    { k: 'n', step: 'calc', label: 'Порог доли главного поставщика, %', min: 30, max: 100, hint: 'Для правила Еврокомиссии не нужен' },
    {
      k: 'variant',
      step: 'calc',
      label: 'Какие товары считать зависимыми',
      options: [
        { id: 'share', label: 'По доле', what: 'Одна страна даёт не меньше порога' },
        { id: 'ec', label: 'Правило Еврокомиссии', what: `Поставщиков мало (HHI больше ${fmt(EC, 0)}), а ввозят больше, чем вывозят` },
      ],
    },
  ],
  defaults: { countries: ['RUS'], partner: 'world', by: 'product', level: 6, years: [2019, 2024], products: [], n: 50, variant: 'share' },
  chart: 'bar',
  sources: ['baci'],
  title: (p) => {
    const one = p.countries.length === 1 ? p.countries[0] : '';
    const from = main(p);
    const what = `${p.variant === 'ec' ? 'с малым числом поставщиков' : from ? '' : 'с одним главным поставщиком'}${from ? ` в основном из ${countryLabel(from, 'g')}` : ''}`.trim();
    if (p.by === 'total') return `Доля товаров ${what} во ввозе ${one ? countryLabel(one, 'g') : 'стран'}, ${span(p.years)}`;
    return `${one ? `${countryLabel(one)}: товары` : 'Товары'} ${what}, ${p.years[1]} год`;
  },
  async compute(store, p) {
    const level = p.level === 4 ? 4 : 6;
    const [from, to] = p.years;
    const list = await Promise.all(expandCountries(p.countries).filter((i) => i !== main(p)).map((iso) => imports(store, iso, p, level)));
    if (!list.length) throw new NotAvailable('Страна не поставляет товары сама себе.', 'Выберите другого поставщика.');
    const several = list.length > 1;
    const dark = list.filter((im) => all(im.hidden(to)) > LOST);
    const why = (im: Imports) => `О поставках ${countryLabel(im.iso, 'to')} за ${to} год не сообщили главные поставщики: ${names(im.hidden(to), 2)}. Раньше на всех молчащих приходилось ${pct(all(im.hidden(to)))} ввоза.`;
    const notes = async (seen: Imports[]) => [
      ...seen.flatMap((im) => unseen(im, p.years)),
      ...(await mirrored(store, seen.map((im) => im.iso), p.years)),
      ...(await preliminary(store, to)),
    ];
    const records = list.reduce((s, im) => s + im.records, 0);
    const data = { text: `Ввоз ${several ? count(list.length, 'страны', 'стран', 'стран') : countryLabel(list[0].iso, 'g')} по товарам из ${level === 4 ? 'четырёх' : 'шести'} знаков и странам-поставщикам` };

    if (p.by === 'total') {
      const size = to - from + 1;
      const years = Array.from({ length: size }, (_, t) => from + t);
      const every = list.map((im) => ({ im, y: years.map((y) => (all(im.hidden(y)) > LOST ? null : im.year(y))) }));
      const share = (y: Year | null, code?: number) => (y?.total ? y.tied.reduce((s, g) => s + (code === undefined || g.top === code ? g.value : 0), 0) / y.total : NaN);
      let rows: { id: string; label: string; country: string; item?: string; y: number[] }[];
      if (several || main(p)) rows = every.map(({ im, y }) => ({ id: im.iso, label: countryLabel(im.iso), country: im.iso, y: y.map((x) => share(x)) }));
      else {
        const { im, y } = every[0];
        const last = y.findLast((x) => x?.total) ?? null;
        const top = [...new Set(last?.tied.map((g) => g.top))].sort((a, b) => share(last, b) - share(last, a)).slice(0, 5);
        rows = top.map((code) => ({ id: BY_CODE.get(code)?.i ?? String(code), label: nameOf(code), country: im.iso, item: BY_CODE.get(code)?.i, y: y.map((x) => share(x, code)) }));
        rows.push({ id: 'rest', label: 'Другие страны', country: im.iso, y: y.map((x) => (x?.total ? x.tied.reduce((s, g) => s + (top.includes(g.top) ? 0 : g.value), 0) / x.total : NaN)) });
      }
      if (rows.every((r) => r.y.every(Number.isNaN))) throw new NotAvailable(why(list[0]), 'Возьмите годы, за которые отчитались обе стороны или хотя бы одна.');
      const holes = every.flatMap(({ im, y }) => {
        const gone = years.filter((_, t) => y[t] === null);
        return gone.length ? [`${countryLabel(im.iso)}: ${yearList(gone)}`] : [];
      });
      return {
        table: { axis: yearAxis(from, to), dim: several || main(p) ? 'country' : 'part', rows: rows.map(({ y: _, ...r }) => r), y: Float64Array.from(rows.flatMap((r) => r.y)), unit: SHARE },
        notes: [
          ...(holes.length ? [warn('Есть годы без ответа', `${holes.join('; ')}. За эти годы не отчитались ни сама страна, ни поставщики, на которых раньше приходилось больше ${pct(LOST)} её ввоза. Кто теперь главный, узнать нельзя.`)] : []),
          ...(await notes(list.filter((im) => !dark.includes(im)))),
        ],
        records,
        steps: {
          data,
          filter: { text: `${count(size, 'год', 'года', 'лет')}: ${span(p.years)}` },
          calc: { text: `За каждый год сложили ввоз товаров, ${rule(p)}, и разделили на весь ввоз` },
        },
      };
    }

    const seen = list.filter((im) => !dark.includes(im));
    if (!seen.length) {
      const im = dark[0];
      const y = Array.from({ length: to - 2012 + 1 }, (_, n) => to - n).find((x) => all(im.hidden(x)) <= LOST);
      throw new NotAvailable(`${why(im)} Кто главный теперь, узнать нельзя.`, y ? `Возьмите ${y} год.` : 'Выберите другую страну.');
    }
    const now = seen.map((im) => ({ im, y: im.year(to), was: from < to ? im.year(from) : null, gone: im.gone(im.hidden(to)) }));
    const lines = now.flatMap(({ im, y, was, gone }) => {
      const before = new Map(was?.goods.map((g) => [g.k, g]));
      return y.tied.map((g) => {
        const b = before.get(g.k);
        return { ...g, iso: im.iso, code: String(g.k).padStart(level, '0'), part: g.value / y.total, was: b ? (b.by.get(g.top) ?? 0) / b.value : NaN, own: im.own(g.k, to), gone: gone.get(g.k) ?? 0 };
      });
    });
    if (!lines.length) throw new NotAvailable(`Товаров, ${rule(p)}, ${several ? 'у этих стран' : `у ${countryLabel(seen[0].iso, 'g')}`} в ${to} году нет.`, 'Снизьте порог, выберите другого поставщика или другие товары.');
    const name = await labelsOf(store, lines.toSorted((a, b) => b.value - a.value).map((l) => l.code));
    const told = ({ im, y, was }: (typeof now)[number]) => {
      const say = (x: Year) => `${fmt(x.tied.length, 0)} из ${fmt(x.goods.length, 0)}, ${pct(x.value / x.total, 1)}${NBSP}ввоза`;
      return `${several ? `${countryLabel(im.iso)}: ` : ''}${say(y)}${was?.total ? ` (в ${from}${NBSP}году ${say(was)})` : ''}`;
    };
    return {
      columns: columnsOf<(typeof lines)[number]>(
        lines,
        (l) => ({ id: several ? `${l.iso}|${l.code}` : l.code, label: several ? `${countryLabel(l.iso)} · ${name(l.code)}` : name(l.code), country: l.iso, item: l.code }),
        [
          { id: 'v', label: `Ввоз, ${to}`, unit: USD, get: (l) => l.value },
          { id: 'part', label: 'Доля товара во всём ввозе', unit: SHARE, get: (l) => l.part },
          { id: 'share', label: 'Доля главного поставщика', unit: SHARE, get: (l) => l.topShare },
          ...(from < to ? [{ id: 'was', label: `Доля той же страны в ${from}${NBSP}году`, unit: SHARE, what: 'Пусто, если тогда товар не ввозили', get: (l: (typeof lines)[number]) => l.was }] : []),
          { id: 'hhi', label: 'Концентрация поставщиков (HHI)', unit: { k: 'hhi' }, what: `10 000: поставщик один. Порог Еврокомиссии: ${fmt(EC, 0)}`, get: (l) => l.hhi },
          { id: 'n', label: 'Сколько стран поставляет', unit: COUNT, get: (l) => l.count },
          { id: 'own', label: `Свой вывоз, ${to}`, unit: USD, what: 'Если он есть, товар могут делать и внутри страны. Но это бывает и перепродажа', get: (l) => l.own },
          ...(lines.some((l) => l.gone >= 0.01) ? [{ id: 'gone', label: 'Раньше давали те, о ком теперь нет данных', unit: SHARE, what: `Доля во ввозе товара, последний известный год. Чем она больше, тем сильнее завышена доля главного поставщика за ${to} год`, get: (l: (typeof lines)[number]) => l.gone }] : []),
        ],
        'v',
        { texts: [{ id: 'who', label: 'Главный поставщик', get: (l) => nameOf(l.top) }] },
      ),
      notes: [...dark.map((im) => warn(`${countryLabel(im.iso)}: судить нельзя`, `${why(im)} В таблице этой страны нет.`)), ...(await notes(seen))],
      records,
      steps: {
        data,
        filter: { text: `${to} год${from < to ? `, для сравнения ${from}` : ''}` },
        calc: { text: `Отобрали товары, ${rule(p)}. ${now.map(told).join('; ')}` },
      },
    };
  },
  say({ table: t, columns: c }, p) {
    const last = 'Это показывает, где искать слабое место. Можно ли заменить поставщика, по торговле не видно.';
    if (t) {
      const w = t.axis.labels.length;
      const own = (n: number) => [...t.y.subarray(n * w, (n + 1) * w)];
      // Первый и последний год, за которые есть ответ
      const ends = (y: number[]) => {
        const known = y.flatMap((v, i) => (Number.isNaN(v) ? [] : [`${pct(v, 1)} в ${t.axis.labels[i]}${NBSP}году`]));
        return [...new Set([known[0], known.at(-1)])].join(', ');
      };
      const rows = t.rows.map((r, n) => ({ r, y: own(n) }));
      const parts = t.dim === 'part';
      const told = parts ? [`${countryLabel(rows[0].r.country!)}: ${ends(rows.map((x) => x.y).reduce((a, b) => a.map((v, i) => v + b[i])))}`] : rows.filter((x) => ends(x.y)).map((x) => `${x.r.label}: ${ends(x.y)}`);
      return [
        `Какую часть ввоза составляют товары, ${rule(p)}. ${told.join('; ')}.`,
        ...(parts && rows.length > 1 ? [`Больше всего это товары из ${countryLabel(rows[0].r.id, 'g')}: ${ends(rows[0].y)}.`] : []),
        last,
      ];
    }
    if (!c) return [];
    const who = c.texts!.find((x) => x.id === 'who')!.v;
    const lands = [...new Set(c.rows.map((r) => r.country!))];
    const part = (test: (n: number) => boolean) => c.rows.reduce((s, _, n) => (test(n) ? { n: s.n + 1, v: s.v + cell(c, n, 'part') } : s), { n: 0, v: 0 });
    const each = lands.map((iso) => ({ iso, ...part((n) => c.rows[n].country === iso) }));
    if (lands.length > 1) return [`На товары, ${rule(p)}, в ${p.years[1]}${NBSP}году пришлось: ${each.toSorted((a, b) => b.v - a.v).map((e) => `${pct(e.v, 1)} ввоза ${countryLabel(e.iso, 'g')}`).join(', ')}.`, last];
    const by = [...new Set(who)].map((w) => ({ w, ...part((n) => who[n] === w) })).sort((a, b) => b.v - a.v);
    const iso = (name: string) => [...BY_CODE.values()].find((x) => x.n === name)?.i ?? name;
    // У соседних кодов из шести знаков полные имена начинаются одинаково, поэтому в тексте имя позиции и код
    const biggest = c.rows.slice(0, 3).map((r, n) => `${short(productLabel(r.item!), 60)}${r.item!.length === 6 ? `, код ${r.item}` : ''} (${main(p) ? '' : `${who[n]}, `}${pct(cell(c, n, 'share'))}${cell(c, n, 'gone') > LOST ? ', но видны не все поставщики' : ''})`);
    return [
      `В ${p.years[1]}${NBSP}году ${pct(each[0].v, 1)} ввоза ${countryLabel(lands[0], 'g')} пришлось на товары, ${rule(p)}. Таких товаров ${fmt(c.rows.length, 0)}.`,
      ...(by.length > 1 ? [`Больше всего их из ${countryLabel(iso(by[0].w), 'g')}: ${count(by[0].n, 'товар', 'товара', 'товаров')}, ${pct(by[0].v, 1)} всего ввоза.`] : []),
      `Самые крупные по стоимости: ${biggest.join('; ')}.`,
      last,
    ];
  },
};

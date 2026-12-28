import { twoWay, type TwoFlows, type TwoWay } from '../../calc/iit';
import { width, yearAxis, type Grid } from '../../data/grid';
import { NotAvailable, type Store } from '../../data/store';
import { loadGrid, readMeta, readReporting, silentPair } from '../../data/trade';
import { count, fmt, NBSP, years as yearList } from '../../format';
import { eq, frac, id, num, op, paren, row, sub, sup, sum, text } from '../../formula';
import type { Params } from '../../recipe';
import { countryLabel, expandCountries, productLabel } from '../../refs';
import { notSameFor, sameFor, value } from '../../say';
import { unevenYears } from '../../unseen';
import { USD } from '../../unit';
import type { Indicator } from '../types';
import { cell, columnsOf, inFocus, info, mirrored, pct, preliminary, SHARE, span, warn } from './common';

const PARTS = [
  { id: 'same', name: 'Цены похожи' },
  { id: 'high', name: 'Вывозят дороже' },
  { id: 'low', name: 'Вывозят дешевле' },
  { id: 'unknown', name: 'Цену не сравнить' },
] as const;

const alphaOf = (p: Params) => (p.n ?? 15) / 100;
const gl = (r: TwoWay) => 1 - r.oneWay;
const whom = (p: Params) => countryLabel(p.partner ?? 'world', 'w');

interface Pair {
  iso: string;
  /** Встречные потоки каждого товара за год t, null: за этот год пара не отчиталась */
  at(t: number): Map<string, TwoFlows> | null;
  records: number;
}

/** Торговля страны с партнёром по шести знакам, стоимость и вес в обе стороны. */
async function pair(store: Store, iso: string, p: Params): Promise<Pair> {
  const partner = p.partner === 'world' ? undefined : p.partner;
  if (!inFocus(iso) && !(partner && inFocus(partner)))
    throw new NotAvailable(`Цену ввоза и вывоза сравнивают по шести знакам с весом. Для торговли ${countryLabel(iso, 'g')} ${whom(p)} таких данных на сайте нет.`, 'Возьмите хотя бы одну страну из СНГ или Китай.');
  const q = { reporter: iso, years: p.years, by: 'product' as const, level: 6 as const, products: p.products ?? [], exceptProducts: p.exceptProducts ?? [], ...(partner ? { partners: [partner] } : {}) };
  const [meta, reporting, ...grids] = await Promise.all([
    readMeta(store),
    readReporting(store),
    ...(['x', 'm'] as const).flatMap((flow) => [{}, { weighed: true }, { weight: true }].map((what) => loadGrid(store, { ...q, flow, ...what }))),
  ]);
  const KEYS = ['x', 'wx', 'qx', 'm', 'wm', 'qm'] as const;
  return {
    iso,
    records: grids[0].rows + grids[3].rows,
    at(t) {
      const year = p.years[0] + t;
      if (year < meta.years[0] || year > meta.years[1] || (partner && silentPair(reporting, iso, partner, year))) return null;
      const out = new Map<string, TwoFlows>();
      grids.forEach((g: Grid, n) =>
        g.items.forEach((it, i) => {
          const v = g.y[i * width(g) + t];
          if (!v) return;
          let f = out.get(it.id);
          if (!f) out.set(it.id, (f = { x: 0, wx: 0, qx: 0, m: 0, wm: 0, qm: 0 }));
          f[KEYS[n]] = v;
        }),
      );
      return out;
    },
  };
}

const uv = (flow: string) => sub(sup(id('UV'), id(flow)), id('k'));

export const iit: Indicator = {
  id: 'iit',
  group: 'intra',
  name: 'Внутриотраслевая торговля: горизонтальная и вертикальная',
  short: 'Какая часть торговли встречная и похожи ли цены того, что ввозят и вывозят',
  aka: ['intra-industry trade', 'IIT', 'индекс Грубеля-Ллойда', 'Grubel-Lloyd', 'GL', 'внутриотраслевая торговля', 'горизонтальная торговля', 'вертикальная торговля', 'HIIT', 'VIIT', 'Greenaway Hine Milner', 'встречная торговля'],
  what: `Индекс Грубеля-Ллойда показывает, какая часть торговли встречная: обе страны продают друг другу товары одного и того же кода. Ноль значит, что каждый товар идёт только в одну сторону, 100${NBSP}% значит, что по каждому товару вывоз равен ввозу. Встречную торговлю ещё делят по цене килограмма. Если цены близки, она горизонтальная: страны меняются похожими товарами. Если нет, вертикальная: товары, вероятно, разного качества.`,
  when: 'Когда нужно понять, меняются ли страны похожими товарами или продают друг другу совсем разное, например сырьё в обмен на машины. Это обычный показатель в работах об интеграции и цепочках поставок.',
  limits: [
    'Цена здесь это средняя стоимость килограмма. Внутри одного кода лежат разные вещи, поэтому разница цен не всегда означает разное качество.',
    'Индекс зависит от подробности кодов: чем они крупнее, тем больше торговли выглядит встречной. Здесь взяты шесть знаков, самый подробный уровень BACI.',
    'Со всем миром индекс завышен. Если страна ввозит товар из Китая, а вывозит в Россию, он посчитает это встречной торговлей, хотя с каждой из двух стран она идёт в одну сторону.',
    'Реэкспорт тоже попадает в расчёт и сдвигает индекс в любую сторону. Он растёт, если перепродажа приближает вывоз к ввозу, и падает, если отдаляет, хотя своего производства за этим нет.',
    `Порог условный. Кроме 15${NBSP}% в статьях берут 25${NBSP}%: проверьте вывод и с ним.`,
    'Цена считается только по поставкам, у которых известен вес. Если веса нет у всех поставок товара в одну из сторон, товар попадает в часть «Цену не сравнить».',
    'Граница 1 − α и 1 + α взята у Гринуэя, Хайна и Милнера. Фонтанье и Фройденберг считают нижнюю границу как 1/(1 + α), тогда обе стороны равноправны. При 15 % это 0,87 вместо 0,85.',
  ],
  refs: ['grubel1975', 'greenaway1994', 'greenaway1995', 'fontagne2006'],
  formula: row(
    eq(id('GL'), row(num('1'), op('−'), frac(sum(id('k'), row(op('|'), sub(id('X'), id('k')), op('−'), sub(id('M'), id('k')), op('|'))), sum(id('k'), paren(sub(id('X'), id('k')), op('+'), sub(id('M'), id('k'))))))),
    op(','),
    text(' горизонтальная, если '),
    row(num('1'), op('−'), id('α'), op('≤'), frac(uv('X'), uv('M')), op('≤'), num('1'), op('+'), id('α')),
  ),
  where: [
    ['GL', 'индекс Грубеля-Ллойда: доля встречной торговли во всём обороте'],
    ['X_k, M_k', 'вывоз и ввоз товара k из шести знаков'],
    ['UV', 'стоимость одного килограмма товара k при вывозе (X) и при ввозе (M)'],
    ['α', 'порог: насколько могут отличаться цены, чтобы товары считались похожими'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Страны', max: 10, unions: false },
    { k: 'partner', step: 'data', label: 'С кем торгуют', world: true },
    { k: 'by', step: 'data', label: 'Показать', options: ['total', 'product'] },
    { k: 'years', step: 'filter' },
    { k: 'products', step: 'filter' },
    { k: 'n', step: 'calc', label: 'Порог разницы цен, %', min: 5, max: 50, hint: 'Авторы метода брали 15 и 25' },
    {
      k: 'variant',
      step: 'calc',
      label: 'Что показать по годам',
      options: [
        { id: 'parts', label: 'По цене', what: 'Индекс, разделённый на горизонтальную и вертикальную торговлю' },
        { id: 'gl', label: 'Весь индекс', what: 'Удобно, когда стран несколько' },
      ],
    },
  ],
  defaults: { countries: ['KAZ'], partner: 'RUS', by: 'total', years: [2012, 2024], products: [], n: 15, variant: 'parts' },
  chart: 'area',
  sources: ['baci'],
  title: (p) => `Внутриотраслевая торговля ${p.countries.length === 1 ? countryLabel(p.countries[0], 'g') : 'стран'} ${whom(p)}${p.by === 'product' ? ` по группам товаров` : `, ${span(p.years)}`}`,
  async compute(store, p) {
    const chosen = expandCountries(p.countries).filter((i) => i !== p.partner);
    if (!chosen.length) throw new NotAvailable('Страна не торгует сама с собой.', 'Выберите партнёром другую страну.');
    const [from, to] = p.years;
    const size = to - from + 1;
    const pairs = await Promise.all(chosen.map((iso) => pair(store, iso, p)));
    const alpha = alphaOf(p);
    const count2 = (goods: Iterable<TwoFlows>) => twoWay([...goods], alpha);
    const all = pairs.map((x) => ({ ...x, r: Array.from({ length: size }, (_, t) => x.at(t)).map((g) => g && count2(g.values())) }));
    const seen = all.filter((x) => x.r.some((r) => r && r.total));
    const several = seen.length > 1;
    if (!seen.length) throw new NotAvailable(`О торговле ${countryLabel(chosen[0], 'g')} ${whom(p)} за ${span(p.years)} данных нет: ни одна из сторон не отчиталась или торговли не было.`, 'Возьмите другой период или другую страну.');

    const silent = all.flatMap((x) => {
      const list = x.r.flatMap((r, t) => (r ? [] : [from + t]));
      return list.length ? [`${countryLabel(x.iso)} (${yearList(list)})`] : [];
    });
    // Насколько велика часть, где цену сравнить нельзя: смотрим последний известный год каждой пары
    const vague = seen.flatMap((x) => {
      const r = x.r.filter((y) => y?.total).at(-1)!;
      return gl(r) && r.unknown / gl(r) > 0.05 ? [`${several ? `${countryLabel(x.iso)} ` : ''}${pct(r.unknown / gl(r))}`] : [];
    });
    // Для таблицы по товарам всем странам нужен один и тот же год: последний и первый, за которые видны все
    const whole = (t: number) => seen.every((x) => x.r[t]?.total);
    const span01 = Array.from({ length: size }, (_, t) => t).filter(whole);
    const thin = seen.flatMap((x) => {
      const r = x.r.filter((y) => y?.total).at(-1)!;
      return gl(r) && r.thin / gl(r) > 0.05 ? [`${several ? `${countryLabel(x.iso)} ` : ''}${pct(r.thin / gl(r))}`] : [];
    });
    const common = {
      notes: [
        ...(silent.length ? [warn('Есть годы без данных', `О торговле ${whom(p)} не сообщила ни одна сторона: ${silent.join(', ')}. Это пропуск, а не ноль.`)] : []),
        ...(p.partner === 'world' ? [info('Со всем миром индекс завышен', 'Потоки по всем странам сложены вместе. Товар, который купили в одной стране и продали в другую, выглядит встречной торговлей. Для выводов об отношениях двух стран выберите партнёром страну.')] : []),
        ...(vague.length ? [info('Цену сравнить можно не везде', `Вес части товаров не указан. ${several ? `Доля таких товаров во встречной торговле последнего года: ${vague.join(', ')}` : `В последнем году на них пришлось ${vague[0]} встречной торговли`}.`)] : []),
        ...(thin.length ? [info('Цена части товаров ненадёжна', `Вес у них известен меньше чем для половины стоимости хотя бы в одну из сторон. Доля таких товаров во встречной торговле последнего года: ${thin.join(', ')}. Горизонтальная она или вертикальная, для них сказать уверенно нельзя.`)] : []),
        ...(await mirrored(store, [...seen.map((x) => x.iso), ...(p.partner && p.partner !== 'world' ? [p.partner] : [])], p.years)),
        ...(await preliminary(store, to)),
      ],
      records: pairs.reduce((s, x) => s + x.records, 0),
    };
    const lastOf = (x: (typeof seen)[0]) => x.r.findLastIndex((r) => r?.total);
    const both = seen.map((x) => `${several ? `${countryLabel(x.iso)} ` : ''}${fmt(x.r[lastOf(x)]!.both, 0)}`);
    const steps = {
      data: { text: `Вывоз и ввоз ${several ? count(seen.length, 'страны', 'стран', 'стран') : countryLabel(seen[0].iso, 'g')} ${whom(p)} по товарам из шести знаков, стоимость и вес` },
      filter: { text: `${span(p.years)}. Сколько товаров шло в обе стороны в последнем году: ${both.join(', ')}` },
      calc: { text: `Цены похожи, если вывоз дороже или дешевле ввоза не больше чем на ${pct(alpha)}` },
    };

    if (p.by === 'product') {
      if (!span01.length) throw new NotAvailable(`Нет ни одного года, за который известна торговля всех выбранных стран ${whom(p)}.`, 'Посмотрите страны по одной или возьмите другой период.');
      const [t0, t1] = [span01[0], span01.at(-1)!];
      const rows = seen.flatMap((x) => {
        const split = (t: number) => {
          const groups = new Map<string, TwoFlows[]>();
          for (const [k, f] of x.at(t)!) groups.set(k.slice(0, 2), [...(groups.get(k.slice(0, 2)) ?? []), f]);
          return groups;
        };
        const [now, was] = [split(t1), split(t0)];
        // Группа, которой торговали в первом году и перестали к последнему, остаётся в таблице с нулевым оборотом
        return [...new Set([...now.keys(), ...was.keys()])].map((h) => ({ iso: x.iso, h, r: count2(now.get(h) ?? []), r0: count2(was.get(h) ?? []) }));
      });
      return {
        ...common,
        steps,
        columns: columnsOf(
          rows,
          (x) => ({ id: several ? `${x.iso}|${x.h}` : x.h, label: several ? `${countryLabel(x.iso)} · ${productLabel(x.h)}` : productLabel(x.h), country: x.iso, item: x.h }),
          [
            { id: 'two', label: `Встречная торговля, ${from + t1}`, unit: USD, what: 'По каждому товару дважды меньшее из вывоза и ввоза', get: (x) => (x.r.total ? gl(x.r) * x.r.total : 0) },
            { id: 'gl', label: `Индекс, ${from + t1}`, unit: SHARE, what: 'Какая часть торговли группой встречная', get: (x) => gl(x.r) },
            { id: 'gl0', label: `Индекс, ${from + t0}`, unit: SHARE, what: 'Первый год, за который есть данные всех выбранных стран', get: (x) => gl(x.r0) },
            ...PARTS.map((part) => ({ id: part.id, label: part.name, unit: SHARE, what: 'Доля в торговле группой', get: (x: (typeof rows)[0]) => x.r[part.id] })),
            { id: 'turn', label: 'Вся торговля группой', unit: USD, what: 'Вывоз плюс ввоз', get: (x) => x.r.total },
          ],
          'two',
        ),
      };
    }
    const parts = p.variant !== 'gl';
    const rows = seen.flatMap((x): { iso: string; id: string; label: string; item?: string; y: number[] }[] =>
      parts
        ? PARTS.map((part) => ({ iso: x.iso, id: several ? `${x.iso}:${part.id}` : part.id, label: several ? `${countryLabel(x.iso)}: ${part.name.toLowerCase()}` : part.name, item: part.id, y: x.r.map((r) => (r ? r[part.id] : NaN)) }))
        : [{ iso: x.iso, id: x.iso, label: countryLabel(x.iso), y: x.r.map((r) => (r ? gl(r) : NaN)) }],
    );
    return {
      ...common,
      steps,
      table: {
        axis: yearAxis(from, to),
        dim: parts ? 'part' : 'country',
        rows: rows.map((r) => ({ id: r.id, label: r.label, country: r.iso, ...(r.item ? { item: r.item } : {}) })),
        y: Float64Array.from(rows.flatMap((r) => r.y)),
        unit: SHARE,
      },
      // С одним партнёром такие годы и так пустые, сравнивать нечего
      ...(p.partner === 'world' ? { broken: await unevenYears(store, seen.map((x) => x.iso), p.years, { flow: 'turnover', products: p.products ?? [], exceptProducts: p.exceptProducts ?? [] }) } : {}),
    };
  },
  say({ table: t, columns: c, broken }, p) {
    if (c) {
      const usd = (i: number, col: string) => value(cell(c, i, col), USD);
      return c.rows.slice(0, 2).flatMap((r, i) => (cell(c, i, 'two') > 0 ? [`${i ? 'Дальше' : 'Больше всего встречной торговли в группе'} «${r.label}»: ${usd(i, 'two')} из ${usd(i, 'turn')}, индекс ${pct(cell(c, i, 'gl'))}.`] : []));
    }
    if (!t) return [];
    const w = t.axis.labels.length;
    const sums = new Map<string, number[]>();
    t.rows.forEach((r, n) => {
      const y = [...t.y.subarray(n * w, (n + 1) * w)];
      const was = sums.get(r.country!);
      sums.set(r.country!, was ? was.map((v, i) => v + y[i]) : y);
    });
    const ends = [...sums].flatMap(([iso, y]) => {
      const a = y.findIndex((v) => !Number.isNaN(v));
      const b = y.findLastIndex((v) => !Number.isNaN(v));
      return a < 0 ? [] : [{ iso, a: sameFor(broken, iso, t.axis.labels[a], t.axis.labels[b]) ? a : b, b, was: y[a], now: y[b] }];
    });
    if (!ends.length) return [];
    const told = notSameFor(broken, ends.flatMap((e) => (e.a < e.b ? [e.iso] : [])));
    if (ends.length > 1) {
      ends.sort((x, y) => y.now - x.now);
      const tell = (e: (typeof ends)[0]) => `${countryLabel(e.iso, 'g')}: ${pct(e.now)} в ${t.axis.labels[e.b]} году${e.a < e.b ? `, было ${pct(e.was)} в ${t.axis.labels[e.a]}` : ''}`;
      return [`Больше всего встречной торговли ${whom(p)} у ${tell(ends[0])}.`, `Меньше всего у ${tell(ends[ends.length - 1])}.`, ...told];
    }
    const [e] = ends;
    const out = [`В ${t.axis.labels[e.b]} году на встречную торговлю пришлось ${pct(e.now)} оборота ${countryLabel(e.iso, 'g')} ${whom(p)}: ${e.now > 0 ? 'обе стороны продавали товары одних и тех же кодов' : 'каждый товар шёл только в одну сторону'}.${e.a < e.b ? ` В ${t.axis.labels[e.a]} году ${pct(e.was)}.` : ''}`];
    if (t.dim === 'part' && e.now > 0) {
      const at = (part: string) => t.y[t.rows.findIndex((r) => r.item === part) * w + e.b];
      out.push(`Похожие цены у ${pct(at('same'))} всего оборота. ${countryLabel(e.iso)} вывозит дороже, чем ввозит, у ${pct(at('high'))}, дешевле у ${pct(at('low'))}.`);
    }
    return [...out, ...told];
  },
};

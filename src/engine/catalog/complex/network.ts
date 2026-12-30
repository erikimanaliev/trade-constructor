import { en } from '@/i18n/t';
import { eigenCentrality, pageRank, reverse } from '../../calc/network';
import { NotAvailable, type Store } from '../../data/store';
import { loadGrid, readMeta, readReporting, silentPair, wholeBroads } from '../../data/trade';
import { count, fmt, NBSP } from '../../format';
import { eq, frac, id, num as n0, op, row, sub, sum, text } from '../../formula';
import { makeProductFilter } from '../../products';
import type { Params } from '../../recipe';
import { BY_CODE, country, countryLabel, expandCountries, productLabel } from '../../refs';
import { notSameFor, sameFor } from '../../say';
import { unevenYears } from '../../unseen';
import type { Indicator } from '../types';
import { cell, columnsOf, COUNT, info, listed, LOST, lostPart, num, pct, preliminary, unseen, warn } from './common';

/** С какой вероятностью путь по сети продолжается, а не начинается заново. Обычное значение для PageRank */
const DAMPING = 0.85;

const selling = (p: Params) => p.flow !== 'm';
const role = (p: Params) =>
  selling(p)
    ? { whose: 'продавца', links: 'Стран-покупателей', part: 'Доля в мировом экспорте', of: 'мировом экспорте', own: 'экспорта' }
    : { whose: 'покупателя', links: 'Стран-поставщиков', part: 'Доля в мировом импорте', of: 'мировом импорте', own: 'импорта' };
const except = (p: Params) => (p.exceptProducts?.length ? ` без ${p.exceptProducts.map((t) => `«${productLabel(t)}»`).join(', ')}` : '');
const goodsOf = (p: Params) => (p.products?.length ? p.products.map((t) => `«${productLabel(t)}»`) : []);

interface Net {
  codes: number[];
  at: Map<number, number>;
  edges: { from: number[]; to: number[]; w: number[] };
  records: number;
}

/** Вся торговля года стрелками «продавец, покупатель, тыс. долларов». Товары внутри пары складываются. */
async function net(store: Store, year: number, broads: boolean[]): Promise<Net> {
  const c = await store.parquet(`baci/w/matrix/${year}.parquet`);
  const at = new Map<number, number>();
  const node = (code: number) => at.get(code) ?? (at.set(code, at.size), at.size - 1);
  const pairs = new Map<number, number>();
  for (let r = 0; r < c.v.length; r++) {
    if (!broads[c.g[r]] || !c.v[r]) continue;
    const key = node(c.i[r]) * 1000 + node(c.j[r]);
    pairs.set(key, (pairs.get(key) ?? 0) + c.v[r]);
  }
  const keys = [...pairs.keys()];
  return { codes: [...at.keys()], at, edges: { from: keys.map((k) => Math.floor(k / 1000)), to: keys.map((k) => k % 1000), w: [...pairs.values()] }, records: c.v.length };
}

/** Место по убыванию. Равные значения делят место, последние знаки PageRank при этом не считаем: они зависят от порядка сложения. */
function places(v: Float64Array): number[] {
  const round = [...v].map((x) => Number(x.toPrecision(9)));
  return round.map((x) => 1 + round.filter((y) => y > x).length);
}

function rank(x: Net, p: Params) {
  const pr = pageRank(selling(p) ? reverse(x.edges) : x.edges, x.codes.length, DAMPING);
  return { pr, place: places(pr) };
}

export const network: Indicator = {
  id: 'network',
  group: 'structure',
  name: 'Место в сети мировой торговли',
  short: 'Сколько у страны торговых связей и насколько важны её партнёры',
  aka: ['network analysis', 'сетевой анализ', 'PageRank', 'CheiRank', 'eigenvector centrality', 'центральность', 'сеть торговли', 'world trade network', 'WTN', 'degree', 'число партнёров', 'торговые связи', 'граф'],
  what: 'Торговлю можно представить сетью: страны это узлы, поставки это стрелки между ними. Доля в мировой торговле говорит, сколько страна продаёт. Место в сети говорит ещё и кому. Продавец важен, если на него приходится большая часть ввоза стран, которые сами важны. Так работает PageRank: этим правилом поисковик Google когда-то упорядочивал страницы.',
  when: 'Когда нужно сравнить роль стран в мировой торговле, а не только её объём. Или проверить, стало ли у страны больше покупателей и поставщиков.',
  limits: [
    'Место в сети не говорит, хорошо это или плохо. Важный для других продавец может сам зависеть от одного покупателя.',
    `Часть веса метод раздаёт всем поровну: это ${fmt((1 - DAMPING) * 100, 0)}${NBSP}%, поделённые на число стран. Поэтому у маленьких стран вес обычно, но не всегда больше их доли в торговле, и места внизу списка мало отличаются друг от друга.`,
    'Страны, которые не отчитались, связаны друг с другом невидимо: ни одна сторона не сообщила о поставках. Число связей таких стран занижено, сильнее всего в последние годы у России и Беларуси. Вес тоже искажён, но в какую сторону, сказать нельзя: недостающая стрелка меняет веса всей сети.',
    'Реэкспорт и перевалка увеличивают вес посредников, например Гонконга, Нидерландов и ОАЭ.',
    'По товарам здесь можно выбрать только десять укрупнённых групп: вся сеть по каждому коду слишком велика для браузера.',
  ],
  refs: ['debenedictis2011', 'brin1998', 'bonacich1972'],
  formula: row(
    eq(sub(id('P'), id('i')), row(frac(row(n0('1'), op('−'), id('d')), id('N')), op('+'), id('d'), sum(id('j'), row(sub(id('P'), id('j')), op('·'), frac(sub(id('X'), id('ij')), sub(id('M'), id('j'))))))),
    op(','),
    text(' '),
    eq(id('d'), n0(fmt(0.85, 2))),
  ),
  where: [
    ['P_i', 'вес страны i как продавца, все веса в сумме дают единицу'],
    ['X_ij', 'вывоз страны i в страну j'],
    ['M_j', 'весь ввоз страны j'],
    ['N', 'число стран в сети'],
    ['если M_j = 0', 'страна ничего не ввозит, стрелок от неё нет: её вес делится поровну между всеми N странами'],
    ['d', 'вероятность пройти по стрелке дальше, а не начать заново со случайной страны'],
  ],
  formulaFor: (p) =>
    selling(p)
      ? undefined
      : {
          formula: row(
            eq(sub(id('P'), id('i')), row(frac(row(n0('1'), op('−'), id('d')), id('N')), op('+'), id('d'), sum(id('j'), row(sub(id('P'), id('j')), op('·'), frac(sub(id('X'), id('ji')), sub(id('X'), id('j'))))))),
            op(','),
            text(' '),
            eq(id('d'), n0(fmt(DAMPING, 2))),
          ),
          where: [
            ['P_i', 'вес страны i как покупателя, все веса в сумме дают единицу'],
            ['X_ji', 'вывоз страны j в страну i'],
            ['X_j', 'весь вывоз страны j'],
            ['N', 'число стран в сети'],
            ['если X_j = 0', 'страна ничего не вывозит, стрелок от неё нет: её вес делится поровну между всеми N странами'],
            ['d', 'вероятность пройти по стрелке дальше, а не начать заново со случайной страны'],
          ],
        },
  controls: [
    { k: 'countries', step: 'data', label: 'Страны', max: 260, unions: false, all: true },
    { k: 'flow', step: 'data', options: ['x', 'm'] },
    { k: 'years', step: 'filter' },
    { k: 'products', step: 'filter' },
    { k: 'n', step: 'calc', label: 'Считать связью поставки от, млн $ в год', min: 0, max: 1000, hint: 'На вес страны порог не влияет' },
  ],
  defaults: { countries: ['g:cis', 'CHN'], flow: 'x', years: [2019, 2024], products: [], n: 1 },
  chart: 'bar',
  sources: ['baci'],
  title: (p) => `Место стран в сети торговли: ${selling(p) ? 'экспорт' : 'импорт'}${goodsOf(p).length ? `, ${goodsOf(p).slice(0, 2).join(' и ')}` : ''}${except(p)}, ${p.years[1]} год`,
  async compute(store, p) {
    const broads = wholeBroads(makeProductFilter(p.products ?? [], p.exceptProducts ?? []));
    if (!broads) throw new NotAvailable('Сеть всех стран есть только по десяти укрупнённым группам товаров.', 'Выберите группу целиком, например «Машины, электроника, транспорт».');
    const [from, to] = p.years;
    const [now, was, reporting, { years }] = await Promise.all([net(store, to, broads), from < to ? net(store, from, broads) : null, readReporting(store), readMeta(store)]);
    const { edges, codes, at } = now;
    const size = codes.length;
    const { pr, place } = rank(now, p);
    const then = was && rank(was, p).place;
    const eig = eigenCentrality(edges, size);
    const limit = (p.n ?? 1) * 1000;
    const side = selling(p) ? edges.from : edges.to;
    const world = edges.w.reduce((s, v) => s + v, 0);
    const sums = new Float64Array(size);
    const links = new Float64Array(size);
    edges.w.forEach((v, e) => {
      sums[side[e]] += v;
      if (v >= limit) links[side[e]]++;
    });
    const r = role(p);
    const list = await Promise.all(
      expandCountries(p.countries).map(async (iso) => {
        const me = country(iso).c;
        const n = at.get(me);
        const quiet = (y: number) => !!reporting.years[y] && !reporting.years[y].includes(me);
        const hidden = quiet(from) || quiet(to) ? await loadGrid(store, { reporter: iso, flow: selling(p) ? 'x' : 'm', by: 'partner', years, products: p.products, exceptProducts: p.exceptProducts }) : null;
        const lost = (y: number) => (hidden && quiet(y) ? lostPart(unseen(hidden, y)) : 0);
        const ok = n !== undefined && lost(to) <= LOST;
        const v = (a: ArrayLike<number>) => (ok ? a[n] : NaN);
        const m = was?.at.get(me);
        return {
          iso, off: n === undefined, lost: lost(to), pr: v(pr), place: v(place), was: then && m !== undefined && lost(from) <= LOST ? then[m] : NaN, links: v(links), part: v(sums) / world, eig: v(eig),
          dark: quiet(to) ? codes.filter((c) => BY_CODE.has(c) && c !== me && silentPair(reporting, iso, BY_CODE.get(c)!.i, to)).length : 0,
        };
      }),
    );
    const away = list.filter((x) => x.off);
    const blind = list.filter((x) => !x.off && x.lost > LOST).sort((a, b) => b.lost - a.lost);
    const lostOf = (l: typeof list) => listed(l.map((x) => `${countryLabel(x.iso)} (${pct(x.lost)})`), 5);
    if (away.length + blind.length === list.length)
      throw new NotAvailable(
        away.length ? `${listed(away.map((x) => countryLabel(x.iso)), 5)}: в ${to} году такой торговли в данных нет.` : `Место этих стран за ${to} год узнать нельзя: не отчитались ни они сами, ни партнёры, на которых раньше приходилась большая часть ${r.own}. ${lostOf(blind)}.`,
        'Возьмите другой год или другие страны.',
      );
    const dim = list.filter((x) => x.dark && !Number.isNaN(x.pr)).sort((a, b) => b.lost - a.lost);
    const strong = edges.w.filter((v) => v >= limit).length;
    return {
      columns: columnsOf(
        list,
        (x) => ({ id: x.iso, label: countryLabel(x.iso), country: x.iso }),
        [
          { id: 'pr', label: `Вес ${r.whose} (PageRank)`, unit: { k: 'share', digits: 2 }, what: `Веса всех стран в сумме дают 100${NBSP}%`, get: (x) => x.pr },
          { id: 'place', label: `Место из ${size}`, unit: COUNT, get: (x) => x.place },
          ...(was ? [{ id: 'was', label: `Место в ${from}${NBSP}году`, unit: COUNT, get: (x: (typeof list)[number]) => x.was }] : []),
          { id: 'part', label: r.part, unit: { k: 'share', digits: 2 }, get: (x) => x.part },
          { id: 'links', label: r.links, unit: COUNT, ...(limit ? { what: `Страны, с которыми торговля не меньше ${fmt(p.n!, 2)}${NBSP}млн${NBSP}$ в год` } : {}), get: (x) => x.links },
          ...(list.some((x) => x.dark) ? [{ id: 'dark', label: 'Партнёров, о которых нет данных', unit: COUNT, what: 'Не отчиталась ни сама страна, ни партнёр: есть ли между ними торговля, неизвестно', get: (x: (typeof list)[number]) => x.dark }] : []),
          { id: 'eig', label: 'Центральность по собственному вектору', unit: num(3), what: 'Другой способ: страна важна, если у неё большой оборот с важными странами. У самой важной единица', get: (x) => x.eig },
        ],
        'pr',
      ),
      broken: was ? await unevenYears(store, list.filter((x) => !Number.isNaN(x.was) && !Number.isNaN(x.pr)).map((x) => x.iso), p.years, { flow: selling(p) ? 'x' : 'm', products: p.products, exceptProducts: p.exceptProducts ?? [] }) : undefined,
      notes: [
        ...(blind.length ? [warn('О части стран судить нельзя', `За ${to} год не отчитались ни сами эти страны, ни партнёры, на которых раньше приходилось больше ${pct(LOST)} их ${r.own}: ${lostOf(blind)}. Их место посчитать не по чему.`)] : []),
        ...(dim.length
          ? [warn('Часть связей не видна', `Если за ${to} год не отчитались ни страна, ни её партнёр, связь между ними не видна. В скобках часть ${r.own}, которая приходилась на таких партнёров раньше: ${lostOf(dim)}. Поэтому число связей занижено, а вес искажён${was ? `, и сравнивать их с ${from}${NBSP}годом нужно осторожно` : ''}.`)]
          : []),
        ...(away.length ? [info('У части стран нет места', `В ${to} году такой торговли в данных нет: ${listed(away.map((x) => countryLabel(x.iso)), 5)}.`)] : []),
        ...(await preliminary(store, to)),
      ],
      records: now.records + (was?.records ?? 0),
      steps: {
        data: { text: `Торговля всех стран друг с другом${goodsOf(p).length ? `: ${goodsOf(p).join(', ')}` : ', все товары'}${except(p)}` },
        filter: { text: `${was ? `${from} и ${to} годы` : `${to} год`}. В сети ${count(size, 'страна', 'страны', 'стран')} и ${count(strong, 'связь', 'связи', 'связей')}${limit ? ` от ${fmt(p.n!, 2)}${NBSP}млн${NBSP}$` : ''}: ${pct(strong / (size * (size - 1)))} всех возможных` },
        calc: { text: `Вес ${selling(p) ? 'продавца' : 'покупателя'} посчитан по всей сети сразу, затем показаны выбранные страны` },
      },
    };
  },
  say({ columns: c, broken }, p) {
    if (!c) return [];
    const r = role(p);
    const at = (i: number, col: string) => cell(c, i, col);
    const known = c.rows.flatMap((_, i) => (Number.isNaN(at(i, 'pr')) ? [] : [i]));
    const [, all] = c.cols.find((x) => x.id === 'place')!.label.split(/ из | of /);
    const nth = (v: number) => (en() ? `no. ${fmt(v, 0)}` : `${fmt(v, 0)}-е`);
    const moved = (i: number) => {
      const w = at(i, 'was');
      return Number.isNaN(w) || !sameFor(broken, c.rows[i].id, ...p.years) ? '' : w === at(i, 'place') ? `, как и в ${p.years[0]}${NBSP}году` : ` (в ${p.years[0]}${NBSP}году ${nth(w)})`;
    };
    const tell = (i: number) => `${c.rows[i].label}: ${nth(at(i, 'place'))}${moved(i)}`;
    const [first] = known;
    if (first === undefined) return notSameFor(broken);
    const widest = known.reduce((a, b) => (at(b, 'links') > at(a, 'links') ? b : a), first);
    return [
      `Место по весу ${r.whose} среди ${all} стран в ${p.years[1]}${NBSP}году. ${known.slice(0, 5).map(tell).join('; ')}.`,
      `${c.rows[first].label}: вес ${pct(at(first, 'pr'), 2)}, доля в ${r.of} ${pct(at(first, 'part'), 2)}.`,
      ...(known.length > 1 ? [`${r.links} больше всего у ${countryLabel(c.rows[widest].id, 'g')}: ${fmt(at(widest, 'links'), 0)}.`] : []),
      ...notSameFor(broken, c.rows.flatMap((x) => (sameFor(broken, x.id, ...p.years) ? [x.id] : []))),
    ];
  },
};

import { count, fmt, NBSP } from '../format';
import { eq, id, num, op, paren, row, sub, sum } from '../formula';
import { NotAvailable } from '../data/store';
import type { ColumnsResult, Note, TestResult } from '../outcome';
import type { ModelSpec } from '../recipe';
import { country } from '../refs';
import { placebos, rank, synth, type SynthFit } from '../stats/synth';
import { controlCode } from './code-control';
import { values, type Frame } from './frame';
import { isoSet } from './pairs';
import { scaled } from './scale';
import { dot, inUnits, moreLess, pText, shiftText, sig } from './say';
import type { TaskOut } from './tasks';
import { low, termCode, termLabel } from './terms';
import { variable } from './vars';

/** Меньше стольких лет до события сравнивать нечего */
const PRE = 5;
/** Ошибка подгонки к разбросу самого показателя до события: выше этого двойник страну не повторяет */
const LOOSE = 0.5;
/** Ниже этого подгонка точная до знаков, и отношение ошибок ничего не значит */
const EXACT = 1e-3;

export interface Control extends TaskOut {
  /** Строки, которые вошли в расчёт: страна и доноры за все годы */
  rows: Int32Array;
  lost: number;
  span: [number, number];
  tables: { tab: string; title: string; t: ColumnsResult }[];
  code: { py: string; r: string; stata: string };
}

interface Matrix {
  me: number;
  years: number[];
  /** Сколько лет до события */
  pre: number;
  y: Float64Array;
  donors: { unit: number; iso: string }[];
  X: Float64Array[];
  rows: Int32Array;
  /** Страны с пропусками, которые в доноры не попали */
  holes: number;
}

/** Страна и доноры на общем отрезке без пропусков. Событие делит отрезок на годы до и после. */
export function matrix(f: Frame, spec: ModelSpec): Matrix {
  const { event } = spec;
  const hit = event?.countries?.length === 1 ? event.countries[0] : null;
  if (!event || !hit || /:/.test(hit)) throw new NotAvailable('Синтетический контроль строится для одной страны.', 'Выберите страну, у которой было событие.');
  const v = values(f, spec.cols[0].y);
  const iso = f.keys[0].at;
  const of = new Map<number, number[]>();
  for (let r = 0; r < f.n; r++) {
    if (!f.inside[r]) continue;
    const list = of.get(f.unit[r]);
    if (list) list.push(r);
    else of.set(f.unit[r], [r]);
  }
  const me = [...of].find(([, r]) => iso(r[0]) === hit)?.[0];
  if (me === undefined) throw new NotAvailable(`${country(hit).n}: страны нет в выборке.`, 'Проверьте отбор по странам и по размеру.');
  const own = of.get(me)!;
  const at = own.findIndex((r) => f.time[r] === event.year);
  if (at < 0 || !Number.isFinite(v[own[at]])) throw new NotAvailable(`За ${event.year} год данных нет.`, 'Возьмите другой год события или больше лет.');
  let [from, to] = [at, at];
  while (from > 0 && Number.isFinite(v[own[from - 1]])) from--;
  while (to + 1 < own.length && Number.isFinite(v[own[to + 1]])) to++;
  if (at - from < PRE) throw new NotAvailable(`Лет до события всего ${at - from}, а нужно хотя бы ${PRE}.`, 'Двойник подбирается по годам до события. Возьмите больше лет или показатель с длинным рядом.');
  const skip = isoSet(spec.control?.without);
  const others = [...of].filter(([u, r]) => u !== me && !skip?.has(String(iso(r[0]))));
  const full = others.filter(([, r]) => r.slice(from, to + 1).every((x) => Number.isFinite(v[x])));
  if (full.length < 5) throw new NotAvailable(`Стран для сравнения всего ${full.length}, этого мало.`, 'Расширьте список стран или возьмите другой показатель.');
  const take = (r: number[]) => Float64Array.from(r.slice(from, to + 1), (x) => v[x]);
  return {
    me,
    years: own.slice(from, to + 1).map((r) => f.time[r]),
    pre: at - from,
    y: take(own),
    donors: full.map(([unit, r]) => ({ unit, iso: String(iso(r[0])) })),
    X: full.map(([, r]) => take(r)),
    rows: Int32Array.from([[me, own] as const, ...full].flatMap(([, r]) => r.slice(from, to + 1))).sort(),
    holes: others.length - full.length,
  };
}

const spreadOf = (v: Float64Array) => {
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length);
};
const mean = (v: ArrayLike<number>) => Array.from(v).reduce((s, x) => s + x, 0) / v.length;

/** Синтетический контроль: двойник страны из других стран и проверки, что разрыв с ним не случаен. */
export function control(f: Frame, spec: ModelSpec, progress?: (s: string) => void): Control {
  const m = matrix(f, spec);
  const { y, X, pre, years, donors } = m;
  const event = spec.event!;
  const shift = !!spec.control?.shift;
  const who = country(event.countries![0]);
  const term = spec.cols[0].y;
  const Y = variable('panel', term.v);
  const label = termLabel('panel', term);
  const name = low(Y.label);
  const post = years.length - pre;
  const last = years[years.length - 1];
  const relative = !!term.ln && !term.d;
  /** Изменение логарифма: разрыв это разница темпов, а не сумма в долларах */
  const pace = !!term.ln && !!term.d;

  const fit = synth(y, X, pre, shift);
  progress?.('Проверяю на странах без события');
  const fake = placebos(X, pre, shift);
  const place = rank(fit, fake);
  const loose = fit.before / spreadOf(y.subarray(0, pre));
  // У постоянного показателя разброса нет, и отношение тоже не определено
  const exact = !(loose >= EXACT);
  const idle = Number.isNaN(fit.ratio);
  const rivals = place.of - 1;

  // Событие, которого не было: только годы до настоящего, поэтому настоящее на ответ не влияет
  const back = Math.min(Math.max(2, Math.min(post, 5)), pre - PRE);
  const early = back >= 2 ? pre - back : 0;
  const cut = (v: Float64Array) => v.subarray(0, pre);
  const before = early ? synth(cut(y), X.map(cut), early, shift) : null;
  // Правило то же, что для самого события: если двойник не повторял страну и до мнимого события, отход от него ни о чём не говорит
  const vague = !!before && before.before / spreadOf(y.subarray(0, early)) > LOOSE;
  const calm = before && before.before / spreadOf(y.subarray(0, early)) > EXACT && rank(before, placebos(X.map(cut), early, shift));

  // Тот же расчёт без каждого донора по очереди
  const used = donors.flatMap((d, j) => (fit.w[j] > 0 ? [{ ...d, j, w: fit.w[j] }] : [])).sort((a, b) => b.w - a.w);
  const without = used.map((d) => synth(y, X.filter((_, k) => k !== d.j), pre, shift));
  const end = (s: SynthFit) => s.gap[s.gap.length - 1];
  const ends = without.map(end);
  const steady = ends.every((g) => Math.sign(g) === Math.sign(end(fit)));

  const other = synth(y, X, pre, !shift);
  const otherExact = !(other.before / spreadOf(y.subarray(0, pre)) >= EXACT);
  const otherLoose = other.before / spreadOf(y.subarray(0, pre)) > LOOSE;
  const otherPlace = rank(other, placebos(X, pre, !shift));

  const ctx = { data: 'panel' as const, method: 'ols' as const, y: term };
  /** «больше в 2,4 раза», «меньше на 3,1 п. п.» */
  const points = (g: number) => `${sig(Math.abs(g) * 100)}${NBSP}лог.${NBSP}п.`;
  const gapText = (g: number) => (!g ? 'столько же' : relative ? shiftText(g) : pace ? `${moreLess(g > 0)} на ${points(g)}` : `${moreLess(g > 0)} на ${inUnits(ctx, g)}`);
  /** «+135 %» для таблицы и проверок */
  const short = (g: number) => (!g ? '0' : relative ? `${g > 0 ? '+' : '−'}${sig(Math.abs(Math.expm1(g)) * 100, Math.abs(Math.expm1(g)) < 0.1 ? 2 : 1)}${NBSP}%` : `${g > 0 ? '+' : '−'}${pace ? points(g) : inUnits(ctx, g)}`);
  /** Разрыв числом для графика и таблицы: проценты, лог. пункты или единицы показателя */
  const pct = (g: number) => (relative ? Math.expm1(g) * 100 : pace ? g * 100 : g);
  const lo = Math.min(...ends, end(fit));
  const hi = Math.max(...ends, end(fit));

  const afterGap = fit.gap.subarray(pre);
  const oneSide = afterGap.every((g) => g >= 0) || afterGap.every((g) => g <= 0);
  const range = post > 1 ? `${years[pre]}–${last}` : String(last);
  const good = loose <= LOOSE && !exact;
  const quiet = !calm || vague || calm.p >= 0.1;
  const worse = place.place - 1;
  const say = idle ? [`${who.n} и двойник совпадают во все годы: «${low(Y.label)}» у них одинаковый и до события, и после. Изучать здесь нечего.`] : [
    `«${Y.label}», ${who.n}, ${last} год: ${gapText(end(fit))}, ${end(fit) ? 'чем' : 'сколько'} у двойника, собранного из других стран.`,
    ...(post > 1 ? [afterGap.every((g) => !g) ? `За ${range} годы разрыва нет.` : oneSide ? dot(`В среднем${relative ? ' (геометрическом)' : ''} за ${range} годы ${gapText(mean(afterGap))}`) : `За ${range} годы разрыв менял знак.`] : []),
    ...(loose > LOOSE
      ? ['Двойник плохо повторяет страну и до события, поэтому этому разрыву верить нельзя.']
      : exact
        ? ['До события двойник совпал со страной полностью: стран для сравнения слишком много на такое число лет. Насколько необычен разрыв, по этому расчёту сказать нельзя.']
        : place.p <= 0.1
          ? [`Разрыв необычный: ${worse ? `так же сильно от своих двойников отошли только ${count(worse, 'страна', 'страны', 'стран')} из ${fmt(rivals, 0)}` : `ни одна из ${fmt(rivals, 0)} стран без события не отошла от своего двойника так сильно`} (${pText(place.p)}).`]
          : [`Но влияние события не доказано: так же сильно или сильнее от своих двойников отошли ${count(worse, 'страна', 'страны', 'стран')} из ${fmt(rivals, 0)}, у которых события не было (${pText(place.p)}).`]),
    ...(good && place.p <= 0.1 && !quiet ? [`Однако похожий разрыв появляется и в ${years[early]} году, когда события ещё не было (${pText(calm!.p)}).`] : []),
  ];

  const tests: TestResult[] = [
    { id: 'place', name: 'Плацебо по странам', h0: `после события ${who.n} не отличается от стран, у которых события не было`, stat: exact ? NaN : fit.ratio, statName: 'разрыв после события к ошибке до него', p: exact ? null : place.p, say: exact ? 'Подгонка точная, поэтому отношение не определено.' : `Место ${place.place} из ${place.of}, если событие приписать каждой стране по очереди.`, ok: exact ? false : place.p <= 0.1 && good ? true : null },
    ...(calm && before
      ? [{ id: 'time', name: `Плацебо по времени: ${years[early]} год`, h0: 'до настоящего события страна не отходила от двойника', stat: before.ratio, statName: 'разрыв после события к ошибке до него', p: calm.p, say: vague ? `Проверка ничего не говорит: до ${years[early]} года двойник страну не повторяет.` : quiet ? 'За годы до события необычного разрыва нет, как и должно быть.' : 'Необычный разрыв есть и без события: расчёт ненадёжен.', ok: vague ? null : quiet } satisfies TestResult]
      : []),
    { id: 'match', name: 'Подгонка до события', h0: 'двойник повторяет страну', stat: loose, statName: 'ошибка к разбросу показателя', p: null, say: loose > LOOSE ? 'Двойник не повторяет страну: сравнивать не с чем.' : exact ? 'Совпадение полное, а это признак подгонки под случайные колебания.' : 'Двойник идёт рядом со страной.', ok: good },
    { id: 'loo', name: 'Без одной из стран двойника', h0: 'вывод держится на одной стране', stat: pct(Math.abs(lo) < Math.abs(hi) ? lo : hi), statName: relative ? `наименьший разрыв в ${last} году, %` : pace ? `наименьший разрыв в ${last} году, лог. п.` : `наименьший разрыв в ${last} году`, p: null, say: steady ? `Разрыв остаётся от ${short(lo)} до ${short(hi)}, какую страну ни убери.` : dot(`Без одной из стран разрыв меняет знак: от ${short(lo)} до ${short(hi)}`), ok: steady },
    { id: 'other', name: shift ? 'Без сдвига уровня' : 'Со сдвигом уровня', h0: `после события ${who.n} не отличается от стран, у которых события не было`, stat: otherExact || !Number.isFinite(other.ratio) ? NaN : other.ratio, statName: 'разрыв после события к ошибке до него', p: otherExact ? null : otherPlace.p, say: dot(`Другой вариант метода: разрыв в ${last} году ${short(end(other))}${otherExact ? '' : `, место ${otherPlace.place} из ${otherPlace.of}`}${otherLoose ? '. Но до события такой двойник страну не повторяет, поэтому сравнивать с ним нельзя' : ''}`), ok: otherExact || otherLoose || exact ? null : (otherPlace.p <= 0.1) === (place.p <= 0.1) ? null : false },
  ];

  const notes: Note[] = [
    ...(loose > LOOSE ? [{ level: 'warn' as const, title: 'Двойник не похож на страну', text: `Ошибка подгонки до события это ${fmt(loose * 100, 0)}${NBSP}% обычного разброса показателя. Такое бывает, когда страна больше или меньше всех остальных. Включите сдвиг уровня или возьмите показатель в долях или на душу населения.` }] : []),
    ...(exact || pre < 10 ? [{ level: 'warn' as const, title: 'Мало лет до события', text: `Двойник подобран по ${count(pre, 'году', 'годам', 'годам')} из ${count(donors.length, 'страны', 'стран', 'стран')}. Чем меньше лет и больше стран, тем легче подогнать случайные колебания, и после события двойник уходит сам по себе. Возьмите ряд длиннее или меньше похожих стран.` }] : []),
    ...(!quiet ? [{ level: 'warn' as const, title: 'Разрыв был и до события', text: `Если назначить событие на ${years[early]} год, страна уже отходит от двойника сильнее обычного (${pText(calm!.p)}). Значит, разрыв после настоящего события мог появиться и без него.` }] : []),
    ...(!steady ? [{ level: 'warn' as const, title: 'Вывод зависит от одной страны', text: `Если убрать из двойника одну из стран, разрыв в ${last} году меняет знак.` }] : []),
    ...(rivals < donors.length ? [{ level: rivals < 19 ? ('warn' as const) : ('info' as const), title: 'Часть стран в плацебо не вошла', text: `У ${count(donors.length - rivals, 'страны', 'стран', 'стран')} из ${fmt(donors.length, 0)} двойник совпал с показателем во все годы, например из-за общей валюты. Отношение ошибок у них не определено, поэтому p-value посчитан по остальным.` }] : []),
    ...(rivals < 19 ? [{ level: 'warn' as const, title: 'Мало стран для сравнения', text: `При ${count(rivals, 'стране', 'странах', 'странах')} p-value не может быть меньше ${fmt(1 / (rivals + 1), 2)}, какой бы разрыв ни получился.` }] : []),
    { level: 'info', title: 'Разрыв это ещё не причина', text: `Метод измеряет разрыв ${who.g} с двойником после ${event.year - 1} года, но не говорит, откуда он. Всё остальное, что случилось в стране в те же годы, тоже попало в разрыв. Если событие задело и страны двойника, разрыв искажён: уберите их из сравнения.` },
  ];

  // Графики: в логарифмах люди не думают, поэтому уровень возвращается в обычные единицы
  const plain = (v: Float64Array) => (relative ? v.map(Math.exp) : v);
  const shown = scaled([...plain(y)], Y.unit, relative || (!term.ln && !term.d));
  const twin = [...plain(fit.twin)].map((v) => v / shown.div);
  const x = years.map(String);
  const close = fake.filter((p) => p.fit.before <= 2 * fit.before);
  const edge = (t: number, q: number) => {
    const s = close.map((p) => p.fit.gap[t]).sort((a, b) => a - b);
    const k = (s.length - 1) * q;
    const i = Math.floor(k);
    return pct(s[i] + (k - i) * ((s[i + 1] ?? s[i]) - s[i]));
  };
  const band = close.length >= 20;
  const gaps = [...fit.gap].map(pct);
  const paths: TaskOut['paths'] = [
    { title: `${relative ? Y.label : label}: ${who.n} и двойник${shown.label ? `, ${shown.label}` : ''}`, x, y: shown.v, lo: shown.v, hi: shown.v, mark: String(event.year), name: who.n, also: [{ label: 'двойник', y: twin }] },
    {
      title: `Разрыв с двойником${relative ? ', %' : pace ? ', лог. п.' : Y.unit?.startsWith('%') ? ', п. п.' : ''}`,
      x,
      y: gaps,
      lo: band ? gaps.map((_, t) => edge(t, 0.05)) : gaps,
      hi: band ? gaps.map((_, t) => edge(t, 0.95)) : gaps,
      mark: String(event.year),
      name: who.n,
      ...(band ? { band: '90 % стран без события' } : {}),
    },
  ];

  const T: ColumnsResult = {
    rows: used.map((d) => ({ id: d.iso, label: country(d.iso).n, country: d.iso })),
    cols: [
      { id: 'w', label: 'Вес', unit: { k: 'share' }, what: 'Доля страны в двойнике' },
      { id: 'gap', label: `Разрыв в ${last} году без неё`, unit: relative ? { k: 'percent' } : pace ? { k: 'num', label: 'лог. п.' } : Y.unit?.startsWith('%') ? { k: 'pp' } : { k: 'num' }, what: 'Если убрать страну и собрать двойника заново' },
    ],
    y: Float64Array.from(used.flatMap((d, k) => [d.w, pct(ends[k])])),
    sort: 'w',
  };

  const plainText = [
    `Страна: ${who.n}, событие «${event.label}» с ${event.year} года. Доноры: ${count(donors.length, 'страна', 'страны', 'стран')} с полными данными за ${years[0]}–${last} годы${m.holes ? `, ещё ${fmt(m.holes, 0)} не подошли из-за пропусков` : ''}.`,
    `Веса доноров не меньше нуля и в сумме дают единицу. Они подобраны так, чтобы сумма квадратов отклонений за ${count(pre, 'год', 'года', 'лет')} до события была наименьшей. Сравниваются все годы подряд, а не выбранные: так меньше простора для подгонки.`,
    ...(shift ? ['Со сдвигом уровня: страна и доноры сначала берутся в отклонениях от своих средних до события. Двойник повторяет движение, а не уровень.'] : []),
    `Плацебо по странам: то же самое посчитано для каждого донора, как будто событие было у него. p-value это доля стран, у которых разрыв после события к ошибке до него не меньше, чем у ${who.g}.`,
    ...(calm ? [`Плацебо по времени: событие назначено на ${years[early]} год, взяты только годы до ${event.year}.`] : []),
    ...(band ? [`Полоса на втором графике: разрывы 90 % доноров, у которых ошибка подгонки не больше чем вдвое выше, чем у ${who.g}. Таких ${fmt(close.length, 0)}.`] : []),
  ];

  return {
    title: `${who.n}: ${name} и синтетический двойник, ${years[0]}–${last}`,
    say,
    tests,
    cols: [],
    paths,
    notes,
    formulas: [
      shift
        ? { title: 'Двойник', f: eq(sub(id('Ŷ'), row(num('1'), id('t'))), row(sub(id('Ȳ'), num('1')), op('+'), sum(id('j'), row(sub(id('w'), id('j')), paren(row(sub(id('Y'), id('jt')), op('−'), sub(id('Ȳ'), id('j')))))))) }
        : { title: 'Двойник', f: eq(sub(id('Ŷ'), row(num('1'), id('t'))), sum(id('j'), row(sub(id('w'), id('j')), sub(id('Y'), id('jt'))))) },
      { title: 'Разрыв', f: eq(sub(id('τ'), id('t')), row(sub(id('Y'), row(num('1'), id('t'))), op('−'), sub(id('Ŷ'), row(num('1'), id('t'))))) },
    ],
    where: [['Y', low(label)], ['1', who.n], ['j', 'номер донора'], ['w_j', 'вес донора: не меньше нуля, в сумме единица'], ...(shift ? [['Ȳ', 'среднее за годы до события'] as [string, string]] : []), ['τ_t', 'разрыв со своим двойником'], ['t', 'год']],
    text: plainText,
    refs: ['abadie2010', 'abadie2021', ...(shift ? ['ferman2021'] : [])],
    calc: `Двойник из ${count(used.length, 'страны', 'стран', 'стран')}: ${used.slice(0, 3).map((d) => `${country(d.iso).n} ${fmt(d.w * 100, 0)}${NBSP}%`).join(', ')}${used.length > 3 ? ' и другие' : ''}`,
    rows: m.rows,
    lost: m.holes,
    span: [years[0], last],
    tables: [{ tab: 'Из кого двойник', title: `Из каких стран собран двойник ${who.g}`, t: T }],
    code: controlCode({ me: who.i, y: termCode('panel', term), year: event.year, shift }),
  };
}

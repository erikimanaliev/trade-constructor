import { and, fmt, monthGen } from '../format';
import { eq, id, num, op, paren, row, sub, sup, text, type F } from '../formula';
import type { Method as MethodText } from '../outcome';
import type { FeKey, ModelSpec, Term } from '../recipe';
import { DEPTH } from './dynamic';
import { FE_NAME, SE_NAME, tauOf, type Fitted } from './estimate';
import type { Frame } from './frame';
import { low, sameTerm, termLabel } from './terms';
import type { DataKind } from './types';
import { variable } from './vars';

/** Запись модели формулами и словами: её вставляют в методику статьи. */

const INDEX: Record<DataKind, string> = { pairs: 'ijt', panel: 'it', series: 't' };

/** Символ переменной с индексами и преобразованиями */
export function symbol(kind: DataKind, t: Term, single: boolean): F {
  const v = variable(kind, t.v);
  const [base, full] = v.sym ?? [(v.code ?? v.id).replace(/_/g, '').toUpperCase(), INDEX[kind]];
  // год в индексе не нужен, если он один
  const idx = single ? full.replace('t', '') : full;
  const lagged = t.lag && full.includes('t') ? row(...(full.length > 1 ? [id(full.replace('t', '')), op(',')] : []), id('t'), op('−'), num(String(t.lag))) : id(idx);
  let f: F = idx ? sub(id(base), lagged) : id(base);
  if (t.ln) f = row(op('ln'), f);
  if (t.sq) f = sup(paren(f), num('2'));
  if (t.d) f = row(id('Δ'), f);
  if (t.by) f = row(f, op('·'), symbol(kind, t.by, single));
  return f;
}

const EFFECT: Record<FeKey, [string, string]> = { i: ['π', 'i'], j: ['χ', 'j'], t: ['λ', 't'], c: ['α', 'i'], it: ['π', 'it'], jt: ['χ', 'jt'], ij: ['μ', 'ij'] };

/** Переменные в том виде, в каком они вошли в оценку: без повторов и без убранных */
const regressors = (m: Fitted) => m.col.x.filter((t, k, a) => t.v !== 'season' && !sameTerm(t, m.col.y) && a.findIndex((u) => sameTerm(u, t)) === k && !dropped(m, t));

export function equation(f: Frame, m: Fitted): F {
  const single = f.kind === 'pairs' && f.span[0] === f.span[1];
  const idx = single ? 'ij' : INDEX[f.kind];
  const plus = (a: F[]) => a.flatMap((x, k) => (k ? [op('+'), x] : [x]));
  const xs = regressors(m);
  const { method } = m.col;
  if (method === 'be' || method === 'fd') {
    // Уравнение для средних по стране или для изменений к прошлому году
    const over = (x: F): F => (method === 'fd' ? row(id('Δ'), x.t === 'row' && x.c.some((c) => c.t === 'op' && c.v === '·') ? paren(x) : x) : row(text('сред'), paren(x)));
    const parts = [
      ...(method === 'be' ? [sub(id('β'), num('0'))] : []),
      ...xs.map((t, k) => row(sub(id('β'), num(String(k + 1))), op('·'), over(symbol(f.kind, t, single)))),
      ...m.fe.map((k) => sub(id(EFFECT[k][0]), id(EFFECT[k][1]))),
      over(sub(id('ε'), id(idx))),
    ];
    return eq(over(symbol(f.kind, m.col.y, single)), row(...plus(parts)));
  }
  const right: F[] = [];
  if (method === 'qr') {
    // У каждого квантиля свои коэффициенты, а ошибки в уравнении нет: слева стоит сам условный квантиль
    const q = num(fmt(tauOf(m.col), 2));
    const parts = [...(m.fe.length ? [] : [sub(id('β'), num('0'))]), ...xs.map((t, k) => row(sub(id('β'), num(String(k + 1))), symbol(f.kind, t, single))), ...m.fe.map((k) => sub(id(EFFECT[k][0]), id(EFFECT[k][1])))];
    return eq(row(sub(id('Q'), q), paren(symbol(f.kind, m.col.y, single))), row(...plus(parts)));
  }
  if (method === 'gmm') right.push(sub(id('α'), id('i')));
  else if (!m.fe.length || method === 're') right.push(sub(id('β'), num('0')));
  xs.forEach((t, k) => right.push(row(sub(id('β'), num(String(k + 1))), symbol(f.kind, t, single))));
  if (m.col.x.some((t) => t.v === 'season')) right.push(sub(id('γ'), id('m')));
  for (const k of m.fe) right.push(sub(id(EFFECT[k][0]), id(EFFECT[k][1])));
  if (method === 're') right.push(sub(id('u'), id(f.kind === 'pairs' ? 'ij' : 'i')));
  const y = symbol(f.kind, m.col.y, single);
  if (m.col.method === 'ppml') return eq(y, row(op('exp'), paren(...plus(right)), op('·'), sub(id('ε'), id(idx))));
  return eq(y, row(...plus([...right, sub(id('ε'), id(idx))])));
}

/** Первый шаг двухшагового МНК: заменяемая переменная через инструменты и остальные переменные */
function firstStep(f: Frame, m: Fitted): F[] {
  const single = f.kind === 'pairs' && f.span[0] === f.span[1];
  const idx = single ? 'ij' : INDEX[f.kind];
  const swapped = (m.out.first ?? []).map((x) => m.d.terms.get(x.name)!);
  const others = regressors(m).filter((t) => !swapped.some((s) => sameTerm(s, t)));
  const right = [...m.d.z.map((z) => m.d.terms.get(z.name)!), ...others].map((t, k) => row(sub(id('δ'), num(String(k + 1))), symbol(f.kind, t, single)));
  if (!m.fe.length) right.unshift(sub(id('δ'), num('0')));
  if (m.col.x.some((t) => t.v === 'season')) right.push(sub(id('θ'), id('m')));
  for (const k of m.fe) right.push(sub(id(EFFECT[k][0]), id(EFFECT[k][1])));
  right.push(sub(id('u'), id(idx)));
  return swapped.map((t) => eq(symbol(f.kind, t, single), row(...right.flatMap((x, k) => (k ? [op('+'), x] : [x])))));
}

const dropped = (m: Fitted, t: Term) => m.out.dropped.some((n) => m.d.terms.has(n) && sameTerm(m.d.terms.get(n)!, t));

export function describe(f: Frame, spec: ModelSpec, fits: Fitted[], names: Record<string, string>): MethodText {
  const seen = new Set<string>();
  const formulas: MethodText['formulas'] = [];
  fits.forEach((m, k) => {
    const e = equation(f, m);
    const key = JSON.stringify(e);
    if (!seen.has(key)) formulas.push({ title: fits.length > 1 ? `Столбец ${k + 1}` : undefined, f: e });
    seen.add(key);
    if (m.col.method === 'iv') for (const f1 of firstStep(f, m)) formulas.push({ title: `${fits.length > 1 ? `Столбец ${k + 1}, п` : 'П'}ервый шаг`, f: f1 });
  });
  const single = f.kind === 'pairs' && f.span[0] === f.span[1];
  const where = new Map<string, string>();
  for (const m of fits)
    for (const t of [m.col.y, ...m.col.x, ...(m.col.instruments ?? [])]) {
      for (let u: Term | undefined = t; u; u = u.by) {
        if (u.v === 'season') continue;
        const v = variable(f.kind, u.v);
        const plain = symbol(f.kind, { v: u.v }, single);
        const key = plainText(plain);
        if (!where.has(key)) where.set(key, `${names[u.v] ? `событие «${names[u.v]}»` : low(v.label)}${v.unit ? `, ${v.unit}` : ''}`);
      }
    }
  const effects = [...new Set(fits.flatMap((m) => m.fe))];
  for (const k of effects) where.set(`${EFFECT[k][0]}_${EFFECT[k][1]}`, `фиксированный эффект: ${FE_NAME[f.kind][k]}`);
  if (f.kind === 'pairs') where.set(single ? 'i, j' : 'i, j, t', single ? 'экспортёр и импортёр' : 'экспортёр, импортёр и год');
  if (single && fits.some((m) => [m.col.y, ...m.col.x].some((t) => t.lag))) where.set('t', `${f.span[0]} год`);
  if (f.kind === 'panel') where.set('i, t', 'страна и год');
  if (f.kind === 'series') where.set('t', 'месяц');
  if (fits.some((m) => m.col.method === 'gmm')) where.set('α_i', 'постоянное отличие страны, оно исчезает в разностях');
  if (fits.some((m) => m.col.method === 'qr')) where.set('Q', 'условный квантиль: ниже этого уровня лежит указанная доля наблюдений с такими же переменными');
  if (fits.some((m) => m.col.method === 're')) where.set(f.kind === 'pairs' ? 'u_ij' : 'u_i', `случайный эффект: постоянное отличие ${f.kind === 'pairs' ? 'пары' : 'страны'}, не связанное с переменными`);
  if (fits.some((m) => m.col.method === 'be')) where.set('сред', `среднее ${f.kind === 'pairs' ? 'пары' : 'страны'} за все годы`);
  if (fits.some((m) => m.col.method === 'fd' || m.col.x.some((t) => t.d) || m.col.y.d)) where.set('Δ', f.kind === 'series' ? 'изменение к прошлому месяцу' : 'изменение к прошлому году');
  if (fits.some((m) => m.col.method !== 'qr')) where.set('ε', 'случайная ошибка');
  if (fits.some((m) => m.col.method === 'iv')) where.set('u', 'случайная ошибка первого шага');
  return { formulas, where: [...where], text: steps(f, spec, fits, names), limits: [], refs: literature(f, fits) };
}

function plainText(f: F): string {
  if (f.t === 'sub') return `${plainText(f.a)}_${plainText(f.b)}`;
  return 'v' in f ? f.v : '';
}

/** Работы, на которые ссылаются, когда берут эти методы */
function literature(f: Frame, fits: Fitted[]): string[] {
  const some = (test: (m: Fitted) => boolean) => fits.some(test);
  return [
    ...(f.kind === 'pairs' ? ['anderson2003', 'head2014', 'yotov2016'] : []),
    ...(some((m) => m.col.method === 'ppml') ? ['silva2006', 'correia2020'] : []),
    ...(some((m) => m.col.method === 'iv') ? ['staiger1997', 'hausman1978'] : []),
    ...(some((m) => m.col.method === 're') ? ['swamy1972', 'hausman1978', 'mundlak1978'] : []),
    ...(some((m) => !!m.panel) ? ['wooldridge2010'] : []),
    ...(some((m) => !!m.gmm) ? ['arellano1991', ...(some((m) => !!m.col.gmm?.system) ? ['blundell1998'] : []), 'windmeijer2005', 'roodman2009', 'bond2002', 'nickell1981'] : []),
    ...(some((m) => !!m.quant) ? ['koenker1978', 'koenker1982', 'koenker1999', ...(some((m) => !!m.quant && m.col.se === 'cluster') ? ['parente2016'] : [])] : []),
    ...(some((m) => m.col.se === 'hac') ? ['newey1987'] : []),
    ...(some((m) => m.col.se === 'dk') ? ['driscoll1998'] : []),
    ...(some((m) => m.cluster.length > 1) ? ['cameron2011'] : []),
    ...(some((m) => m.turns.size > 0 && !m.quant) ? ['lind2010'] : []),
  ];
}

const HOW: Record<string, string> = {
  ols: 'Метод наименьших квадратов подбирает коэффициенты так, чтобы сумма квадратов отклонений была наименьшей.',
  ppml: 'PPML (псевдомаксимальное правдоподобие Пуассона) оценивает саму величину, а не её логарифм, поэтому нули остаются в расчёте, а разный разброс у крупных и мелких наблюдений не смещает коэффициенты.',
  iv: 'Двухшаговый МНК: сначала переменную, которая сама зависит от результата, предсказывают инструментами, потом в модель ставят предсказание.',
  re: 'Модель со случайными эффектами считает постоянные отличия стран или пар случайными и не связанными с переменными. Из каждого числа вычитается доля θ среднего по стране, поэтому работают и изменения во времени, и различия между странами. θ получена по методу Свами и Ароры. Если у стран разное число лет, пакет plm в R берёт другую формулу для разброса, поэтому его числа немного отличаются. Сайт считает как xtreg в Stata и linearmodels в Python.',
  be: 'Модель «между странами» сравнивает средние за все годы, а изменения во времени не использует. Каждая страна или пара это одно наблюдение с одинаковым весом.',
  fd: 'Первые разности: вместо уровней берутся изменения к прошлому году, поэтому всё постоянное у страны исчезает. Константы нет. Если соседнего года нет, изменение не считается.',
  gmm: 'Динамическая панель: справа стоит прошлое значение самого показателя. Постоянные отличия стран исчезают в разностях соседних лет, а прошлое значение заменяют инструменты: уровни показателя двухлетней и большей давности (Ареллано и Бонд). Системный вариант добавляет уравнение в уровнях, где инструментами служат прошлые изменения (Бланделл и Бонд). Расчёт в два шага.',
  qr: 'Квантильная регрессия описывает не среднее, а выбранный уровень показателя при данных значениях переменных: квантиль 0,5 это медиана, 0,1 уровень, ниже которого лежит десятая часть наблюдений. Псевдо-R² по Кенкеру и Мачадо сравнивает модель с одной константой.',
};

/** Как посчитаны стандартные ошибки одного столбца */
function errorsOf(f: Frame, m: Fitted): string {
  const { se: s, lags } = m.col;
  if (s === 'cluster') return `Стандартные ошибки сгруппированы (${and(m.cluster.map((k) => FE_NAME[f.kind][k]!))}): внутри группы ошибки могут быть связаны между собой как угодно. Поправка на малое число групп как в fixest и pyfixest.`;
  if (s === 'hac') return `Стандартные ошибки Ньюи-Веста, окно ${lags ?? 'по правилу 4(T/100)^(2/9)'}. ${lags === 0 ? 'При нулевом окне учитывается только разный разброс, а связь соседних месяцев нет: это то же, что ошибки HC1.' : 'Учитывают разный разброс и связь соседних месяцев. Если в рядах есть пропуски, соседними считаются соседние наблюдения, а не календарные месяцы.'}`;
  if (s === 'dk') return `Стандартные ошибки Дрисколла-Края, окно ${lags ?? 'по правилу 4(T/100)^(2/9)'}: учитывают общие для всех стран потрясения${lags === 0 ? '' : ' и связь соседних лет. Соседними считаются годы, которые есть в выборке, даже если между ними пропуск'}. Значимость берётся по распределению Стьюдента с n − k степенями свободы, как в пакете linearmodels. Некоторые программы берут число лет минус один, и тогда p немного другое.`;
  return `Стандартные ошибки ${SE_NAME[s]}.`;
}

function steps(f: Frame, spec: ModelSpec, fits: Fitted[], names: Record<string, string>): string[] {
  const out: string[] = [];
  const [a, b] = f.span;
  if (f.kind === 'pairs') {
    out.push(
      `Наблюдение это торговля одной страны с другой${a === b ? ` за ${a} год` : ` за один год, период ${a}–${b}`}. Потоки взяты из BACI, расстояния и признаки пар из базы Gravity (CEPII), ВВП и население из данных Всемирного банка.`,
      'Если пара стран не торговала, но хотя бы одна из них отчиталась, в расчёт идёт ноль. Если не отчитался никто, пара за этот год исключена.',
      ...(spec.sample.long ? [] : ['Отчёт в кодах старше 2012 года в BACI этой версии не входит, поэтому считается, что его нет.']),
    );
  } else if (f.kind === 'panel') out.push(`Наблюдение это страна за один год, период ${a}–${b}. Пропуски не заполняются: строка без данных хотя бы по одной переменной в столбец не входит.`);
  else out.push(`Наблюдение это один месяц, период с ${monthGen(f.period(f.inside.indexOf(1)))} по ${f.label(f.n - 1)} года.`);
  for (const k of new Set(fits.map((m) => m.col.method))) out.push(HOW[k]);
  fits.forEach((m, k) => {
    if (m.col.method !== 'iv') return;
    const label = (t: Term) => `«${termLabel(f.kind, t, names)}»`;
    out.push(
      `${fits.length > 1 ? `Столбец ${k + 1}: п` : 'П'}еременную ${and((m.out.first ?? []).map((x) => label(m.d.terms.get(x.name)!)))} заменяют инструменты ${and(m.d.z.map((z) => label(m.d.terms.get(z.name)!)))}. F первого шага проверяет, что все инструменты вместе связаны с ней, с теми же стандартными ошибками, что и в таблице. ${m.out.overid ? `Согласованность лишних инструментов проверяет тест ${m.col.se === 'classic' ? 'Саргана' : 'Хансена'}. ` : ''}Тест Дарбина, Ву и Хаусмана проверяет, отличается ли оценка от обычного МНК. R² для этого метода не показываем: он не говорит о качестве модели и бывает отрицательным.`,
    );
  });
  fits.forEach((m, k) => {
    if (!m.gmm) return;
    const own = (m.col.endogenous ?? []).map((n) => m.d.labels.get(n)).filter((n) => n !== undefined);
    out.push(
      `${fits.length > 1 ? `Столбец ${k + 1}: в` : 'В'} инструментах уровни давностью от 2 до ${(m.col.gmm?.depth ?? DEPTH) + 1} лет${m.col.gmm?.wide ? ', отдельный инструмент на каждый год' : ', по одному инструменту на каждую давность'}. ${own.length ? `Так же заменяются переменные, которые сами зависят от результата: ${and(own.map((n) => `«${n}»`))}. ` : ''}Остальные переменные считаются внешними. Всего инструментов ${m.gmm.fit.instruments}, стран ${m.gmm.fit.groups}.`,
    );
  });
  const effects = [...new Set(fits.flatMap((m) => m.fe))];
  if (effects.length)
    out.push(
      `Фиксированные эффекты (${and(effects.map((k) => FE_NAME[f.kind][k]!))}) убирают всё, что у этой группы постоянно, даже если мы этого не измеряем. ${fits.every((m) => !m.fe.length || !['ppml', 'qr'].includes(m.col.method)) ? 'Они вычитаются из переменных перед оценкой, результат такой же, как с отдельной переменной на каждую группу.' : fits.some((m) => m.fe.length && m.col.method === 'qr') ? 'В квантильной регрессии у каждой группы своя переменная: просто вычесть средние здесь нельзя.' : 'В PPML они оцениваются вместе с коэффициентами, шаг за шагом: один раз вычесть средние здесь нельзя.'}`,
    );
  if (fits.some((m) => m.col.method === 're'))
    out.push('Тест Хаусмана сравнивает случайные эффекты с фиксированными. Обычный вариант верен при независимых ошибках с одним разбросом. Устойчивый добавляет в модель средние переменных по стране или паре и проверяет, что они лишние, с ошибками, сгруппированными по стране или паре.');
  if (fits.some((m) => m.gmm)) out.push('Стандартные ошибки динамической панели сгруппированы по странам и исправлены по Виндмейеру: без этой поправки двухшаговый расчёт показывает их слишком маленькими. Значимость берётся по нормальному распределению.');
  if (fits.some((m) => m.quant)) out.push(`Стандартные ошибки квантильной регрессии: плотность ошибок около нуля оценена гауссовым ядром с окном Холла и Шизера${fits.some((m) => m.quant && m.col.se === 'cluster') ? ', вклады наблюдений сложены по группам (Паренте и Сантос Силва, у них самих ядро прямоугольное)' : ''}. Равенство коэффициентов на двух квантилях проверяет тест Вальда с общей ковариацией обеих оценок.`);
  // Одинаковые ошибки описываем один раз, а если у столбцов они разные, называем столбцы
  const kinds = new Map<string, number[]>();
  fits.forEach((m, k) => {
    if (m.gmm || (m.quant && m.col.se !== 'cluster')) return;
    const text = errorsOf(f, m);
    kinds.set(text, [...(kinds.get(text) ?? []), k + 1]);
  });
  for (const [text, list] of kinds) out.push(kinds.size > 1 ? `${list.length > 1 ? 'Столбцы' : 'Столбец'} ${and(list.map(String))}. ${text}` : text);
  if (fits.some((m) => m.turns.size > 0 && !m.quant)) out.push('Форму U или перевёрнутую U проверяет тест Линда и Мелума: наклон у нижнего и у верхнего края данных должен значимо отличаться от нуля и иметь разные знаки.');
  const lost = fits.map((m) => m.d.lost.reduce((s, l) => s + l.n, 0) + f.lost.reduce((s, l) => s + l.n, 0));
  if (Math.max(...lost) > 0) out.push(`Из-за пропусков, нулей под логарифмом и отбора в столбцы не вошло ${and(fits.map((_, k) => fmt(lost[k], 0)))} строк.`);
  void spec;
  return out;
}

export { termLabel, text };

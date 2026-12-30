import { and, count, fmt, NBSP, period } from '../format';
import { eq, id, num, op, row, sub, sup } from '../formula';
import { NotAvailable } from '../data/store';
import { monthLabel } from '../data/series';
import type { ColumnsResult, Note, TestResult } from '../outcome';
import type { ModelSpec } from '../recipe';
import { ahead, dieboldMariano, fitSarima, Z80, Z95 } from '../stats/sarima';
import { ljungBox } from '../stats/series';
import { forecastCode } from './code-forecast';
import type { Frame } from './frame';
import { withUnit } from '../unit';
import { scaled } from './scale';
import { dot, sig } from './say';
import type { Lines, TaskOut } from './tasks';
import { low, termCode } from './terms';
import { variable } from './vars';

/** На сколько месяцев вперёд */
const H = 12;
/** За какие сроки сравниваем точность */
export const STEPS = [1, 3, 6, 12];
export const HOLD = 36;
/** На меньшем числе месяцев тест точности на год вперёд ничего не различает */
const HOLDS = 24;
/** Самая короткая история, по которой модель ещё можно оценить */
const LEAST = 42;

const rms = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length);
const mae = (v: number[]) => v.reduce((s, x) => s + Math.abs(x), 0) / v.length;
const share = (v: boolean[]) => v.filter(Boolean).length / v.length;

/** Ошибки модели и двух простых прогнозов на отложенных месяцах. Каждый прогноз видит только то, что было известно до него */
export function rolling(y: Float64Array, hold: number, s: number) {
  const n = y.length;
  const at = new Map(STEPS.map((h) => [h, { model: [] as number[], last: [] as number[], year: [] as number[], in80: [] as boolean[], in95: [] as boolean[], mean: [] as number[], se: [] as number[], t: [] as number[] }]));
  for (let o = n - hold - H + 1; o < n; o++) {
    const f = ahead(fitSarima(y.slice(0, o), s), H);
    for (const h of STEPS) {
      const t = o + h - 1;
      if (t < n - hold || t >= n) continue;
      const r = at.get(h)!;
      const e = y[t] - f.mean[h - 1];
      r.t.push(t);
      r.model.push(e);
      r.last.push(y[t] - y[o - 1]);
      r.year.push(y[t] - y[t - 12]);
      r.mean.push(f.mean[h - 1]);
      r.se.push(f.se[h - 1]);
      r.in80.push(Math.abs(e) <= Z80 * f.se[h - 1]);
      r.in95.push(Math.abs(e) <= Z95 * f.se[h - 1]);
    }
  }
  return STEPS.map((h) => {
    const r = at.get(h)!;
    const plain = rms(r.last) <= rms(r.year) ? ('last' as const) : ('year' as const);
    const dm = dieboldMariano(r.model, r[plain], h);
    return { h, ...r, plain, dm, better: dm.p < 0.05 && dm.stat < 0, worse: dm.p < 0.05 && dm.stat > 0 };
  });
}

/** Прогноз ряда на год вперёд и честная проверка: точнее ли он, чем повторить последний месяц или прошлый год. */
export function forecast(f: Frame, lines: Lines, spec: ModelSpec): TaskOut {
  const { t: term, v: y, name } = lines.list[0];
  if (term.d || term.sq || term.lag || term.by) throw new NotAvailable('Прогноз строится для самого ряда, а не для его изменений.', 'Уберите преобразования, кроме логарифма.');
  const n = y.length;
  const hold = spec.forecast?.hold ?? HOLD;
  if (hold < HOLDS) throw new NotAvailable(`Для проверки прогноза на ${H} месяцев вперёд нужно хотя бы ${HOLDS} месяца, а выбрано ${hold}.`, 'Проверяйте на 24, 36 или 48 месяцах.');
  if (n - hold - H + 1 < LEAST) throw new NotAvailable(`Месяцев в ряду ${n}, для проверки на ${hold} месяцах этого мало.`, 'Возьмите больше лет или проверяйте на меньшем числе месяцев.');
  const s = spec.forecast?.plain ? 0 : 12;
  const m = fitSarima(y, s);
  const next = ahead(m, H);
  const tests0 = rolling(y, hold, s);
  const info = variable('series', term.v);
  const code = termCode('series', term);

  // Прогноз считается в логарифмах, а показывается в обычных единицах: после экспоненты это медиана
  const back = (v: number) => (term.ln ? Math.exp(v) : v);
  const view = scaled(Array.from(y, back), info.unit, true);
  const out = (v: number) => back(v) / view.div;
  const say1 = (v: number) => `${sig(out(v), Math.abs(out(v)) >= 10 ? 1 : 2)}`;
  const from = f.time[lines.rows[0]];
  const month = (t: number) => monthLabel(from + t);
  const err = (v: number[]) => rms(v) * (term.ln ? 100 : 1 / view.div);
  /** Ошибка ряда, который сам в процентах, меряется в пунктах */
  const errUnit = term.ln ? '%' : view.label === '%' ? 'п. п.' : view.label;
  const errText = (v: number[]) => `${term.ln ? fmt(err(v), 1) : sig(err(v))}${errUnit ? `${NBSP}${errUnit}` : ''}`;
  const NAME = { last: 'повторить последний месяц', year: 'повторить тот же месяц год назад' };
  const inMonths = (h: number[]) => `${and(h.map(String))} ${h[h.length - 1] === 1 ? 'месяц' : h[h.length - 1] < 5 ? 'месяца' : 'месяцев'}`;

  const better = tests0.filter((r) => r.better);
  const worse = tests0.filter((r) => r.worse);
  const unclear = tests0.filter((r) => !r.better && !r.worse);
  const far = tests0[tests0.length - 1];
  const say = [
    better.length
      ? dot(`Модель точнее простого прогноза на ${inMonths(better.map((r) => r.h))} вперёд: ошибка ${and(better.map((r) => `${errText(r.model)} против ${errText(r[r.plain])}`))}${better.length === 1 ? `, если ${NAME[better[0].plain]}` : ''}`)
      : dot(`Не доказано, что модель точнее простого прогноза: на месяц вперёд ошибка ${errText(tests0[0].model)}, а если ${NAME[tests0[0].plain]}, ${errText(tests0[0][tests0[0].plain])}`),
    ...(better.length && unclear.length ? [dot(`На ${inMonths(unclear.map((r) => r.h))} вперёд преимущество не доказано${far.better ? '' : `: на год вперёд ошибка ${errText(far.model)} против ${errText(far[far.plain])}`}`)] : []),
    ...(worse.length ? [`На ${inMonths(worse.map((r) => r.h))} вперёд модель даже хуже простого прогноза.`] : []),
    `На ${period(month(n + H - 1), true)}${NBSP}года, через 12 месяцев после последних данных (${period(month(n - 1), true)}${NBSP}года): ${view.label ? withUnit(say1(next.mean[H - 1]), view.label) : say1(next.mean[H - 1])}, а 95-процентный интервал от ${say1(next.mean[H - 1] - Z95 * next.se[H - 1])} до ${say1(next.mean[H - 1] + Z95 * next.se[H - 1])}.`,
  ];

  // Доли валют в расчётах: за пределами от 0 до 100 % их не бывает
  const bounded = info.id.startsWith('set.') && Array.from({ length: H }, (_, k) => k).some((k) => back(next.mean[k] - Z95 * next.se[k]) < 0 || back(next.mean[k] + Z95 * next.se[k]) > 100);

  // Экспорт, импорт и курсы меньше нуля не бывают, а линейная модель об этом не знает. Сальдо и ставка бывают
  const under = !term.ln && !bounded && ['тыс. $', '₽'].some((u) => info.unit?.startsWith(u)) && term.v !== 'cbr.b' && y.every((v) => v >= 0) && Array.from({ length: H }, (_, k) => next.mean[k] - Z95 * next.se[k]).some((v) => v < 0);
  const minus = under && [...next.mean].some((v) => v < 0);

  const cover = tests0.map((r) => share(r.in95));
  const [cLo, cHi] = [Math.min(...cover), Math.max(...cover)];
  const lb = ljungBox(m.resid, 24, s ? 2 : 1)[23];
  const tests: TestResult[] = [
    ...tests0.map(
      (r): TestResult => ({
        id: `dm${r.h}`,
        name: r.h === 1 ? 'На месяц вперёд: Диболд и Мариано' : `На ${inMonths([r.h])} вперёд: Диболд и Мариано`,
        h0: `модель и простой прогноз (${NAME[r.plain]}) одинаково точны`,
        stat: r.dm.stat,
        statName: 't',
        p: r.dm.p,
        say: `${dot(`Ошибка модели ${errText(r.model)}, простого прогноза ${errText(r[r.plain])}`)} ${r.better ? 'Модель точнее.' : r.worse ? 'Простой прогноз точнее.' : 'Разница не доказана.'}`,
        ok: r.better ? true : r.worse ? false : null,
      }),
    ),
    { id: 'cover', name: 'Интервалы 95 % на отложенных месяцах', h0: 'в интервал попадает 95 % месяцев', stat: cLo * 100, statName: 'наименьшая доля попаданий, %', p: null, say: `${cLo === 1 ? 'Попали все месяцы: интервалы скорее слишком широкие.' : `Попало от ${fmt(cLo * 100, 0)} до ${fmt(cHi * 100, 0)}${NBSP}% месяцев, смотря на какой срок прогноз.`}${cLo < 0.85 ? ' Интервалы слишком узкие: настоящая неопределённость больше.' : ''}`, ok: cLo >= 0.85 },
    { id: 'lb', name: 'Ошибки модели, тест Льюнга-Бокса', h0: 'ошибки модели не связаны с прошлыми', stat: lb.stat, statName: `Q(24)`, p: lb.p, say: lb.p >= 0.05 ? 'Связи с прошлым в ошибках не видно.' : 'В ошибках осталась связь с прошлым: модель взяла из ряда не всё.', ok: lb.p >= 0.05 },
  ];

  const notes: Note[] = [
    ...(!better.length ? [{ level: 'warn' as const, title: 'Преимущество модели не доказано', text: 'Для этого ряда можно взять простой прогноз: заметной точности модель не добавляет. Для курсов и цен на биржевые товары это обычный результат.' }] : []),
    ...(cLo < 0.85 ? [{ level: 'warn' as const, title: 'Интервалы слишком узкие', text: `Обещано 95${NBSP}%, а попало ${fmt(cLo * 100, 0)}${NBSP}% месяцев. Считайте неопределённость больше, чем на графике.` }] : []),
    ...(bounded ? [{ level: 'warn' as const, title: 'Интервал выходит за возможные значения', text: 'Доля не бывает меньше 0 и больше 100 %, а модель об этом не знает. Числа за этими границами читайте как «около границы», а сам прогноз берите с осторожностью.' }] : []),
    ...(under ? [{ level: 'warn' as const, title: minus ? 'Прогноз ушёл ниже нуля' : 'Интервал уходит ниже нуля', text: `«${name}» меньше нуля быть не может, а модель об этом не знает${minus ? ', поэтому и сам прогноз местами отрицательный' : ''}. Включите логарифм: тогда и прогноз, и интервал останутся положительными.` }] : []),
    { level: 'info', title: 'Когда сделан прогноз', text: `Отсчёт идёт от последнего месяца с данными, это ${period(month(n - 1), true)}${NBSP}года. Статистика выходит с задержкой, поэтому первые месяцы прогноза могли уже пройти. Проверка на прошлом сделана по сегодняшней версии ряда: в те месяцы часть чисел ещё не была уточнена.` },
    { level: 'info', title: 'Прогноз не знает о событиях', text: 'Модель продолжает то, что уже было в ряду: темп и сезонность. О санкциях, решениях центрального банка и ценах, которых ещё не было, она не знает. Интервал показывает обычный разброс прошлых лет, а не все возможные события.' },
  ];

  const show = Math.min(n, 60);
  const axis = Array.from({ length: show + H }, (_, i) => month(n - show + i));
  const gap = (k: number) => new Array<number>(k).fill(NaN);
  const fact = view.v.slice(n - show);
  const tail = (g: (k: number) => number) => [...gap(show - 1), fact[show - 1], ...Array.from({ length: H }, (_, k) => out(g(k)))];
  const unit = view.label ? `, ${view.label}` : '';
  const paths: TaskOut['paths'] = [
    {
      title: `${name}: прогноз на год${unit}`,
      x: axis,
      y: [...fact, ...gap(H)],
      lo: tail((k) => next.mean[k] - Z95 * next.se[k]),
      hi: tail((k) => next.mean[k] + Z95 * next.se[k]),
      name: 'факт',
      band: '95 % интервал',
      also: [{ label: 'прогноз', y: tail((k) => next.mean[k]) }],
    },
    ...[tests0[0], far].map((r) => ({
      title: `${r.h === 1 ? 'Проверка: прогнозы, сделанные за месяц' : 'Проверка: прогнозы, сделанные за год'}${unit}`,
      x: r.t.map(month),
      y: r.t.map((t) => view.v[t]),
      lo: r.mean.map((v, k) => out(v - Z95 * r.se[k])),
      hi: r.mean.map((v, k) => out(v + Z95 * r.se[k])),
      name: 'факт',
      band: '95 % интервал',
      also: [{ label: 'прогноз модели', y: r.mean.map(out) }],
    })),
  ];

  const scale0 = mae(Array.from({ length: n - hold - 12 }, (_, t) => y[t + 12] - y[t]));
  const what = term.ln ? ({ k: 'percent' } as const) : ({ k: 'num', label: errUnit } as const);
  const accuracy: ColumnsResult = {
    rows: tests0.map((r) => ({ id: String(r.h), label: count(r.h, 'месяц', 'месяца', 'месяцев') })),
    cols: [
      { id: 'model', label: 'Ошибка модели', unit: what },
      { id: 'last', label: 'Последний месяц', unit: what, what: 'Ошибка, если повторить последний известный месяц' },
      { id: 'year', label: 'Год назад', unit: what, what: 'Ошибка, если повторить тот же месяц год назад' },
      { id: 'mase', label: 'MASE', unit: { k: 'num' }, what: 'Меньше единицы: точнее, чем повторять прошлый год в истории ряда' },
      { id: 'in80', label: 'Попало в 80 %', unit: { k: 'share' } },
      { id: 'in95', label: 'Попало в 95 %', unit: { k: 'share' } },
    ],
    y: Float64Array.from(tests0.flatMap((r) => [err(r.model), err(r.last), err(r.year), mae(r.model) / scale0, share(r.in80), share(r.in95)])),
    sort: 'none',
  };
  const plainUnit = { k: 'num', label: view.label } as const;
  const future: ColumnsResult = {
    rows: Array.from({ length: H }, (_, k) => ({ id: month(n + k), label: period(month(n + k), true) })),
    cols: [
      { id: 'mean', label: 'Прогноз', unit: plainUnit },
      { id: 'lo80', label: '80 %, от', unit: plainUnit },
      { id: 'hi80', label: '80 %, до', unit: plainUnit },
      { id: 'lo95', label: '95 %, от', unit: plainUnit },
      { id: 'hi95', label: '95 %, до', unit: plainUnit },
    ],
    y: Float64Array.from(Array.from({ length: H }, (_, k) => [0, -Z80, Z80, -Z95, Z95].map((z) => out(next.mean[k] + z * next.se[k]))).flat()),
    sort: 'none',
  };

  const B = id('B');
  const lag1 = row(num('1'), op('−'), B);
  const lag12 = row(num('1'), op('−'), sup(B, num('12')));
  const paren = (x: ReturnType<typeof id>) => row(op('('), x, op(')'));
  const yt = sub(id('y'), id('t'));
  return {
    title: `${name}: прогноз на год и его проверка`,
    say,
    tests,
    cols: [],
    paths,
    notes,
    tables: [
      { tab: 'Точность', title: 'Насколько ошибались прогнозы на отложенных месяцах', t: accuracy },
      { tab: 'Прогноз по месяцам', title: `${name}: прогноз по месяцам`, t: future },
    ],
    code: forecastCode({ y: code, hold, seasonal: s > 0, ln: !!term.ln, div: view.div, unit: view.label }),
    formulas: [
      {
        f: s
          ? eq(row(paren(lag1), paren(lag12), yt), row(paren(row(num('1'), op('+'), id('θ'), B)), paren(row(num('1'), op('+'), id('Θ'), sup(B, num('12')))), sub(id('ε'), id('t'))))
          : eq(row(paren(lag1), yt), row(paren(row(num('1'), op('+'), id('θ'), B)), sub(id('ε'), id('t')))),
      },
    ],
    where: [['y', term.ln ? `логарифм ряда «${low(name)}»` : low(name)], ['B', 'сдвиг на месяц назад'], ['θ', `какая часть прошлой ошибки остаётся, здесь ${fmt(m.theta, 2)}`], ...(s ? ([['Θ', `то же для ошибки год назад, здесь ${fmt(m.seasonal, 2)}`]] as [string, string][]) : []), ['ε', 'ошибка прогноза на месяц вперёд'], ['t', 'месяц']],
    text: [
      s
        ? 'Модель ARIMA(0,1,1)(0,1,1)₁₂, она же «модель авиалиний» Бокса и Дженкинса: прирост к прошлому месяцу и к прошлому году с поправкой на недавние ошибки. Темп и сезонность могут медленно меняться.'
        : 'Модель ARIMA(0,1,1), она же простое экспоненциальное сглаживание: прогноз это уровень последних месяцев, где свежие весят больше. Сезонность не учитывается.',
      `Параметры оценены методом максимального правдоподобия по ${count(n, 'месяцу', 'месяцам', 'месяцам')}.${term.ln ? ' Расчёт в логарифмах, поэтому на графике медиана, а интервал несимметричный.' : ''} В интервал входит случайность будущих месяцев, но не входит неточность самих параметров.`,
      `Проверка: последние ${count(hold, 'месяц', 'месяца', 'месяцев')} по очереди предсказаны за 1, 3, 6 и 12 месяцев. Каждый раз модель оценена заново и видит только то, что было известно на тот момент.`,
      `Простых прогнозов два: повторить последний месяц и повторить тот же месяц год назад. Модель сравнивается с тем из них, который на этих месяцах ошибся меньше. Ошибка это корень из среднего квадрата${term.ln ? ' в логарифмах, близко к процентам' : ''}.`,
      'Значимость разницы: тест Диболда и Мариано с поправкой Харви, Лейборна и Ньюболда. На год вперёд соседние прогнозы сильно пересекаются, поэтому тест видит только большие различия.',
    ],
    refs: ['hyndman2008', 'diebold1995', 'harvey1997', 'hyndman2006'],
    calc: `${s ? 'ARIMA(0,1,1)(0,1,1)₁₂' : 'ARIMA(0,1,1)'}, проверка на ${count(hold, 'месяце', 'месяцах', 'месяцах')}`,
  };
}

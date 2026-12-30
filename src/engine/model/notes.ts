import { and, count, fmt, NBSP, years } from '../format';
import type { Note } from '../outcome';
import { countryLabel } from '../refs';
import { METHOD, type Fitted } from './estimate';
import { values, type Frame } from './frame';
import { FTA_LAST } from './pairs';
import { pText, sig } from './say';
import { low, parts, sameTerm, termLabel } from './terms';

/** Честные предупреждения: что в этой модели может обмануть. Каждое появляется только там, где оно к месту. */

const cols = (list: Fitted[], all: Fitted[]) => (all.length < 2 ? '' : list.length === all.length ? 'во всех столбцах' : `${list.length > 1 ? 'в столбцах' : 'в столбце'} ${and(list.map((m) => String(all.indexOf(m) + 1)))}`);
const where = (s: string) => (s ? ` (${s})` : '');

export function modelNotes(f: Frame, fits: Fitted[], extra: { vif: { label: string; v: number }[] }): Note[] {
  const out: Note[] = [];
  const some = (test: (m: Fitted) => boolean) => fits.filter(test);
  const uses = (m: Fitted, v: string) => [m.col.y, ...m.col.x, ...(m.col.method === 'iv' ? (m.col.instruments ?? []) : [])].some((t) => parts(t).includes(v));

  const bad = some((m) => !m.out.converged);
  if (bad.length)
    out.push({
      level: 'stop',
      title: 'Расчёт не сошёлся',
      text: `Оценкам${where(cols(bad, fits))} верить нельзя. Обычно помогает убрать часть переменных или эффектов.`,
    });

  // NaN значит, что F не посчитать: о силе инструментов тогда ничего не известно
  const power = (x: { f: number; eff?: number }) => x.eff ?? x.f;
  const first = fits.flatMap((m, k) => (m.out.first ?? []).map((x) => ({ ...x, many: m.out.first!.length > 1, k, label: low(m.d.labels.get(x.name) ?? x.name) })));
  const blind = first.filter((x) => !Number.isFinite(power(x)));
  if (blind.length)
    out.push({
      level: 'warn',
      title: 'Сила инструментов неизвестна',
      text: 'F первого шага здесь не определена: групп для ошибок меньше, чем нужно для проверки всех инструментов вместе. Возьмите меньше инструментов или другие стандартные ошибки.',
    });
  const weak = first.filter((x) => power(x) < 10);
  // Обычная, эффективная и условная F это разные числа, поэтому у каждой называем вид, а при нескольких столбцах и столбец
  const kindOf = (x: (typeof first)[number]) => (x.many ? 'Условная F первого шага' : x.eff !== undefined ? 'Эффективная F первого шага' : 'F первого шага');
  const each = (x: (typeof first)[number]) => `${x === weak[0] ? kindOf(x) : low(kindOf(x))}${x.many ? ` («${x.label}»)` : ''} ${fmt(power(x), 1)}${fits.length > 1 ? ` в столбце ${x.k + 1}` : ''}`;
  if (weak.length)
    out.push({
      level: 'warn',
      title: 'Слабые инструменты',
      text: `${and(weak.map(each))}, а нужно хотя бы 10. При таких инструментах оценка смещена почти так же, как обычный МНК, и доверительный интервал слишком узкий.`,
    });

  const tools = some((m) => m.col.method === 'iv');
  if (tools.length)
    out.push({
      level: 'warn',
      title: 'Инструмент надо обосновать словами',
      text: `Расчёт верен, если инструмент${where(cols(tools, fits))} влияет на результат только через переменную, которую он заменяет. Проверить это по данным нельзя, поэтому в работе объясните, почему других путей нет. Прошлое значение той же переменной подходит, только если его влияние не дошло до результата напрямую.`,
    });
  const clash = tools.filter((m) => m.out.overid && m.out.overid.p < 0.05);
  if (clash.length)
    out.push({
      level: 'warn',
      title: 'Инструменты противоречат друг другу',
      text: `Разные инструменты дают разные ответы${where(cols(clash, fits))}, ${pText(Math.min(...clash.map((m) => m.out.overid!.p)))}. Значит, хотя бы один из них связан с ошибкой модели или сама модель задана неверно. Какая причина, тест не говорит.`,
    });
  const same = tools.filter((m) => m.out.endogeneity && m.out.endogeneity.p >= 0.1);
  if (same.length)
    out.push({
      level: 'info',
      title: 'Оценка не отличается от обычного МНК',
      text: `Тест Дарбина, Ву и Хаусмана не нашёл разницы${where(cols(same, fits))}. Если инструмент надёжный и сильный, можно взять обычный МНК: он точнее.`,
    });

  const few = some((m) => m.col.se === 'cluster' && Math.min(...(m.out.clusters ?? [Infinity])) < 40);
  if (few.length) {
    const least = few.map((m) => Math.min(...(m.out.clusters ?? [])));
    const g = Math.min(...least);
    const alike = least.every((v) => v === g);
    const each = and(few.map((m, k) => `${fmt(least[k], 0)} в столбце ${fits.indexOf(m) + 1}`));
    out.push({
      level: 'warn',
      title: 'Мало групп для ошибок',
      text: `${alike ? `Ошибки посчитаны по ${count(g, 'группе', 'группам', 'группам')}${where(cols(few, fits))}` : `Групп для ошибок: ${each}`}. Надёжно это работает примерно от 40 групп, при меньшем числе настоящая неопределённость больше показанной.`,
    });
  }

  if (f.kind === 'pairs') {
    const trade = some((m) => m.col.y.v === 'v');
    const single = f.span[0] === f.span[1];
    const ok = (m: Fitted) => (m.fe.includes('it') || (single && m.fe.includes('i'))) && (m.fe.includes('jt') || (single && m.fe.includes('j')));
    const gold = trade.filter((m) => !ok(m) && !(m.fe.includes('i') && m.fe.includes('j')));
    if (gold.length)
      out.push({
        level: 'warn',
        title: 'Не учтены барьеры со всеми остальными странами',
        text: `Торговля пары зависит и от того, насколько дорого обеим странам торговать с прочими. Без эффектов экспортёра и импортёра${where(cols(gold, fits))} коэффициенты смещены: это ошибка МакКаллума, её ещё называют золотой медалью среди ошибок гравитации. Добавьте эффекты экспортёра и импортёра${single ? '' : ' за каждый год'}.`,
      });
    const flat = trade.filter((m) => !single && !ok(m) && !gold.includes(m));
    if (flat.length)
      out.push({
        level: 'info',
        title: 'Эффекты стран одинаковы во все годы',
        text: `За несколько лет барьеры и спрос меняются, поэтому обычно берут эффекты экспортёр-год и импортёр-год${where(cols(flat, fits))}. Здесь эффекты стран постоянны.`,
      });
    const logs = trade.filter((m) => m.col.y.ln && m.d.lost.some((l) => l.why.startsWith('торговли не было')));
    if (logs.length) {
      const m = logs[0];
      const zero = m.d.lost.find((l) => l.why.startsWith('торговли не было'))!.n;
      out.push({
        level: 'info',
        title: 'Нулевая торговля выпала',
        text: `У нуля нет логарифма, поэтому МНК не видит ${count(zero, 'наблюдение', 'наблюдения', 'наблюдений')} без торговли${where(cols(logs, fits))}. Метод PPML их сохраняет и к тому же не искажается из-за разного разброса у крупных и мелких пар.`,
      });
    }
    if (some((m) => uses(m, 'fta')).length)
      out.push({
        level: 'info',
        title: 'Список соглашений неполный',
        text: `${f.carried ? `CEPII ведёт список торговых соглашений до ${FTA_LAST} года, для следующих лет держим значение ${FTA_LAST} года. ` : ''}CEPII берёт соглашения, о которых уведомили ВТО, но часть из них пропускает: например, у пар России с Вьетнамом (с 2016 года) и Сербией стоит ноль, хотя соглашения действовали. Коэффициент может от этого заметно меняться.`,
      });
    if (f.tariffs?.length)
      out.push({
        level: 'info',
        title: `Годы, за которые есть пошлины: ${years(f.tariffs)}`,
        text: `CEPII считает их раз в три года, поэтому остальные годы выпадают из столбцов с пошлиной${where(cols(some((m) => uses(m, 'tariff')), fits))}. Это простое среднее по всем товарам. Антидемпинговых и ответных пошлин и санкций в нём нет.`,
      });
    if (f.silent?.length)
      out.push({
        level: 'info',
        title: 'Часть торговли известна только со слов партнёров',
        text: `Нет отчётов в ООН: ${f.silent.map((s) => `${countryLabel(s.iso)} за ${s.years}`).join('; ')}. Эти потоки BACI берёт из отчётов другой стороны, а торговля двух молчащих стран неизвестна и в расчёт не входит.`,
      });
  }
  out.push(...(f.late ?? []));

  // Описание события остаётся в настройках и после того, как его убрали из переменных: судим по самой модели
  const event = [...fits].reverse().find((m) => m.col.x.some((t) => parts(t).includes('event')));
  if (event && f.treated) {
    const hit = new Set<number>();
    for (const q of event.out.used) if (f.treated[event.d.rows[q]]) hit.add(f.unit[event.d.rows[q]]);
    if (hit.size < 20)
      out.push({
        level: 'warn',
        title: 'Событие коснулось немногих',
        text: `В расчёте ${count(hit.size, f.kind === 'pairs' ? 'затронутая пара' : 'затронутая страна', f.kind === 'pairs' ? 'затронутые пары' : 'затронутые страны', f.kind === 'pairs' ? 'затронутых пар' : 'затронутых стран')}. Когда их меньше двух десятков, обычные стандартные ошибки занижены: относитесь к интервалу как к нижней границе неопределённости.`,
      });
  }

  const past = (m: Fitted) => m.col.x.some((t) => !t.by && (t.lag ?? 0) > 0 && sameTerm({ ...t, lag: 0 }, { ...m.col.y, lag: 0 }));
  const diffed = some((m) => m.col.method === 'fd' && past(m));
  if (diffed.length)
    out.push({
      level: 'warn',
      title: 'Прошлое значение в первых разностях',
      text: `Прошлогоднее изменение показателя и нынешняя ошибка содержат один и тот же прошлый год, поэтому коэффициент при прошлом значении смещён вниз, сколько бы лет ни было${where(cols(diffed, fits))}.${f.kind === 'panel' && !fits.some((m) => m.gmm) ? ' Метод «Динамическая панель (GMM)» берёт для него инструменты из более ранних лет.' : ''}`,
    });

  const nickell = some((m) => m.col.method !== 'fd' && (m.fe.includes('c') || m.fe.includes('ij')) && past(m));
  if (nickell.length)
    out.push({
      level: 'warn',
      title: 'Прошлое значение вместе с эффектами',
      text: `Когда справа стоит вчерашнее значение того же показателя и есть эффекты стран или пар, коэффициент при нём занижен (смещение Никелла). Чем меньше лет, тем сильнее${where(cols(nickell, fits))}.${f.kind === 'panel' && !fits.some((m) => m.gmm) ? ' Без этого смещения считает метод «Динамическая панель (GMM)».' : ''}`,
    });

  const endless = some((m) => !!m.out.endless?.length);
  if (endless.length)
    out.push({
      level: 'warn',
      title: 'У части коэффициентов нет конечной оценки',
      text: `${and([...new Set(endless.flatMap((m) => m.out.endless!.map((x) => m.d.labels.get(x) ?? x)))].map((x) => `«${x}»`))}: по этой выборке PPML может увеличивать или уменьшать такой коэффициент без конца, и модель от этого только лучше предсказывает нули${where(cols(endless, fits))}. Поэтому числа для него нет, это не значит, что влияния нет. Нули, которые модель предсказывает точно, исключены, их ${and(endless.map((m) => fmt(m.out.separated, 0)))}. Остальным коэффициентам они ничего не добавляют, а ошибки занижают.`,
    });

  const drops = fits.flatMap((m) => m.out.dropped.filter((x) => !m.out.endless?.includes(x)).map((x) => m.d.labels.get(x) ?? x.replace(/^year_(\d+)$/, 'год $1')));
  if (drops.length)
    out.push({
      level: 'info',
      title: 'Часть переменных не оценивается',
      text: `${and([...new Set(drops)].map((x) => `«${x}»`))}: такая переменная полностью выражается через другие переменные или эффекты, поэтому отдельно оценить её коэффициент по этой выборке нельзя. Это не значит, что влияния нет. Она убрана.`,
    });

  if (some((m) => m.col.method === 'be').length)
    out.push(f.kind === 'pairs' ? {
      level: 'info',
      title: 'Сравниваются пары стран, а не годы',
      text: 'Коэффициенты метода «Между» говорят, чем отличаются пары стран со средними за период значениями: каждая пара «откуда, куда» это одно наблюдение. Что будет у одной пары при изменении переменной, они не показывают.',
    } : {
      level: 'info',
      title: 'Сравниваются страны, а не годы',
      text: 'Коэффициенты метода «Между странами» говорят, чем отличаются страны со средними за период значениями. Что будет в одной стране при изменении переменной, они не показывают.',
    });

  // Одна переменная может стоять в нескольких столбцах: называем её один раз, с наибольшим VIF
  const worst = new Map<string, number>();
  for (const { label, v } of extra.vif) worst.set(label, Math.max(v, worst.get(label) ?? 0));
  const high = [...worst].map(([label, v]) => ({ label, v })).filter((v) => v.v > 10).sort((a, b) => b.v - a.v);
  if (high.length)
    out.push({
      level: 'warn',
      title: 'Переменные повторяют друг друга',
      text: `${and(high.slice(0, 4).map((v) => `«${v.label}» (VIF ${fmt(v.v, 0)})`))}. При VIF больше 10 трудно отделить влияние одной переменной от другой: ошибки велики, а знак может прыгать. Попробуйте оставить одну из них.`,
    });

  const RATE = 'PA.NUS.FCRF';
  // Логарифм курса в других единицах сдвигается на постоянное число, и его убирают эффекты стран или разности. Курс без логарифма так не спасти
  const still = (m: Fitted) => m.fe.includes('c') || m.col.method === 'fd' || m.col.method === 'gmm';
  const rates = some((m) => f.kind === 'panel' && new Set(Array.from(m.out.used, (q) => f.unit[m.d.rows[q]])).size > 1 && [m.col.y, ...m.col.x, ...(m.col.method === 'iv' ? (m.col.instruments ?? []) : [])].some((t) => [t, ...(t.by ? [t.by] : [])].some((u) => u.v === RATE && !(u.ln && !u.sq && (u.d || (still(m) && !t.by))))));
  if (rates.length)
    out.push({
      level: 'warn',
      title: 'Курсы разных валют несравнимы по уровню',
      text: `Курс показывает, сколько местных денег дают за доллар: у иены это около 150, у фунта меньше 1. Поэтому коэффициент отчасти говорит о том, в каких деньгах ведёт счёт страна, и изменится, если считать не в рублях, а в копейках${where(cols(rates, fits))}. Возьмите логарифм курса вместе с эффектами стран или изменение логарифма.`,
    });

  // Одно и то же число строк ещё не значит, что строки те же: у лагов и пропусков они свои
  const sets = fits.map((m) => new Set(Array.from(m.gmm ? [] : m.out.used, (q) => m.d.rows[q])));
  const full = sets.filter((x) => x.size);
  if (full.length > 1) {
    const union = new Set(full.flatMap((x) => [...x]));
    const common = [...full[0]].filter((r) => full.every((x) => x.has(r))).length;
    if (common < 0.9 * union.size)
      out.push({
        level: common < 0.5 * union.size ? 'warn' : 'info',
        title: 'Столбцы посчитаны по разным наблюдениям',
        text: `${common ? `Во всех столбцах вместе стоят только ${fmt(common, 0)} из ${count(union.size, 'наблюдения', 'наблюдений', 'наблюдений')}` : `Ни одно из ${count(union.size, 'наблюдения', 'наблюдений', 'наблюдений')} не вошло во все столбцы сразу`}: у переменных свои пропуски, а прошлые значения сдвигают годы. Поэтому разница между столбцами может идти от другой выборки, а не от условия, которое вы поменяли.`,
      });
  }

  // У месячного ряда незатронутых нет; у стран и пар их может не остаться после отбора
  const compared = f.kind !== 'series' && !!f.treated && !!event && event.out.used.some((q) => !f.treated![event.d.rows[q]]);
  const own = !!event && (event.fe.includes('c') || event.fe.includes('ij') || ['fd', 'gmm', 're'].includes(event.col.method));
  const common = !!event && event.fe.some((k) => k === 't' || k === 'it' || k === 'jt');
  const who = f.kind === 'pairs' ? 'пар' : 'стран';
  // При нуле у второй переменной: график по годам и сам коэффициент события говорят только об этом случае
  const mods = event ? event.col.x.flatMap((t) => (t.by && t.v === 'event' ? [t.by] : t.by?.v === 'event' ? [{ ...t, by: undefined }] : [])) : [];
  if (event && mods.length && event.col.x.some((t) => t.v === 'event' && !t.by)) {
    const said = mods.map((t) => {
      const v = values(f, t);
      const seen = Array.from(event.out.used, (q) => v[event.d.rows[q]]);
      const [lo, hi] = [Math.min(...seen), Math.max(...seen)];
      return `«${low(termLabel(f.kind, t))}» здесь от ${sig(lo)} до ${sig(hi)}${lo > 0 || hi < 0 ? ', нуля среди данных нет' : ''}`;
    });
    out.push({
      level: 'warn',
      title: 'Эффект события зависит от второй переменной',
      text: `Коэффициент события и график по годам показывают сдвиг только там, где вторая переменная равна нулю. ${and(said)}. Для обычных значений прибавьте к коэффициенту события коэффициент произведения, умноженный на это значение.`,
    });
  }
  if (event && compared && (!own || !common))
    out.push({
      level: 'warn',
      title: 'Событие это не эксперимент',
      text: common
        ? `Эффектов ${who} в модели нет, поэтому в оценку вошла и та разница между выбранными и остальными, которая была ещё до события. Даже если без события все менялись бы одинаково, этого для вывода мало. Добавьте эффекты «${f.kind === 'pairs' ? 'пара стран' : 'страна'}» вместе с эффектами годов.`
        : own
          ? 'Эффектов года в модели нет, поэтому это сравнение выбранных до и после события, а не с остальными. Всё, что за эти годы изменилось у всех сразу, тоже вошло в оценку. Добавьте эффекты годов.'
          : `Эффектов ${who} и годов в модели нет, поэтому в оценку вошли и прежняя разница между выбранными и остальными, и общие для всех перемены за эти годы. Добавьте оба вида эффектов.`,
    });
  else if (event)
    out.push({
      level: 'info',
      title: 'Событие это не эксперимент',
      text: compared
        ? 'Вывод верен, если без события выбранные и остальные вели бы себя одинаково. Посмотрите на годы до события: там отклонения должны быть около нуля.'
        : 'Сравнить не с кем: незатронутых в расчёте нет, поэтому это сравнение до и после. Вывод верен, только если без события всё шло бы так, как предсказывают остальные переменные модели. Любая другая перемена в то же время попадёт в эффект события.',
    });
  else
    out.push({
      level: 'info',
      title: 'Связь это ещё не причина',
      text: 'Модель показывает, что меняется вместе, но не доказывает, что одно вызвало другое. Для вывода о причине нужны событие, инструмент или другие доводы.',
    });
  return out;
}

export const lostText = (list: { why: string; n: number }[]) => list.map((l) => `${fmt(l.n, 0)}${NBSP}строк: ${low(l.why)}`).join('; ');
export { METHOD };

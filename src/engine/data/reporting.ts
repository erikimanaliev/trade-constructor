import { and, count, years as spans } from '../format';
import type { Note } from '../outcome';
import { country, countryLabel } from '../refs';
import { better, type Swap } from '../swap';

/** Кто сам отчитался в ООН за год. */
export interface Reporting {
  years: Record<string, number[]>;
  /** Кто за год отчитался только в кодах старше HS2012 */
  old?: Record<string, number[]>;
  /** Территории в этом году в данных нет: её не выделяли или она входила в статистику другой страны */
  within?(iso: string, year: number): boolean;
}

/** Территории, которых в BACI просто нет: в эти годы ни одной записи ни у кого, хотя торговля была */
export const ABSENT: Record<string, [number, number][]> = {
  PSE: [[1995, 1999]],
  SMR: [[1995, 1999]],
  ASM: [[1995, 1999]],
  GUM: [[1995, 1999]],
  MYT: [[1995, 1999], [2014, 9999]],
  BLM: [[1995, 2012]],
};
export const absent = (iso: string, year: number): boolean => !!ABSENT[iso]?.some(([a, b]) => year >= a && year <= b);

/** Говорит о территориях, которых в эти годы нет в самой BACI. */
export function absentNote(list: string[], years: [number, number]): Note[] {
  const span = Array.from({ length: years[1] - years[0] + 1 }, (_, n) => years[0] + n);
  const gone = [...new Set(list)].filter((iso) => span.some((y) => absent(iso, y)));
  if (!gone.length) return [];
  return [
    {
      level: 'info',
      title: 'За часть лет данных нет совсем',
      text: `${and(gone.map((i) => `${countryLabel(i)} (${ABSENT[i].filter(([a, b]) => a <= years[1] && b >= years[0]).map(([a, b]) => (b === 9999 ? `с ${a} года` : `по ${b} год`)).join(' и ')})`))}: в BACI за эти годы нет ни одной записи. Это пропуск, а не ноль.`,
      swap: better(years, gone.flatMap((i) => span.filter((y) => absent(i, y)))),
    },
  ];
}

/**
 * Чьи отчёты есть в BACI с кодами 2012 года. CEPII переводит отчёты только в более старые коды, поэтому отчёт
 * в кодах 1992–2007 годов сюда не попадает: для расчёта это то же самое, что не отчитаться.
 */
export function heard(r: Reporting): Reporting {
  if (!r.old) return r;
  const years = Object.entries(r.years).map(([y, list]) => {
    const old = new Set(r.old![y] ?? []);
    return [y, old.size ? list.filter((c) => !old.has(c)) : list] as const;
  });
  return { years: Object.fromEntries(years), old: r.old, within: absent };
}

/** За какие из этих лет страна не передала в ООН ничего. Территории, которую ещё не считали отдельно, передавать было нечего. Отчёты в старых кодах сюда не относятся: о них говорит oldCodes. */
export const silentYears = ({ years, old, within }: Reporting, iso: string, span: number[]): number[] =>
  span.filter((y) => !within?.(iso, y) && years[y] && !years[y].includes(country(iso).c) && !old?.[y]?.includes(country(iso).c));

/** Страны, чьи отчёты за часть лет есть в ООН, но в BACI с кодами 2012 года не вошли. dropped: эти годы в расчёт не взяты. */
export function oldCodes({ old }: Reporting, who: string[], [from, to]: [number, number], dropped = false): Note[] {
  const list = [...new Set(who)].flatMap((iso) => {
    const c = country(iso).c;
    const y = Array.from({ length: to - from + 1 }, (_, t) => from + t).filter((v) => old?.[String(v)]?.includes(c));
    return y.length ? [{ iso, y }] : [];
  });
  if (!list.length) return [];
  list.sort((a, b) => b.y.length - a.y.length);
  const names = list.slice(0, 6).map((x) => `${countryLabel(x.iso)} (${spans(x.y)})`);
  const said = list.length > 6 ? `${names.join(', ')} и ещё ${count(list.length - 6, 'страна', 'страны', 'стран')}` : and(names);
  const swap: Swap[] = [{ label: 'Взять длинный ряд', years: [from, to], long: true }];
  return [
    {
      level: 'warn',
      swap,
      title: 'Отчёты в старых кодах сюда не вошли',
      text: dropped
        ? `В кодах старше 2012 года отчитались: ${said}. BACI с кодами HS2012 такие отчёты не берёт и видит только часть торговли этих стран, поэтому показатели по торговле за эти годы в модель не вошли. В длинном ряду, в кодах 1992 года, эти отчёты есть.`
        : `В кодах старше 2012 года отчитались: ${said}. BACI с кодами HS2012 такие отчёты не берёт, и числа собраны по отчётам партнёров. Сверка с BACI в кодах 1992 года показала: экспорт за такие годы обычно занижен примерно на пятую часть, импорт на четверть. Насколько именно, зависит от страны и года, поэтому рост между такими годами может быть и завышен, и занижен. В длинном ряду, в кодах 1992 года, эти отчёты есть.`,
    },
  ];
}

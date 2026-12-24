import { and, count, years as spans } from '../format';
import type { Note } from '../outcome';
import { country, countryLabel } from '../refs';
import type { Swap } from '../swap';

/** Кто сам отчитался в ООН за год. */
export interface Reporting {
  years: Record<string, number[]>;
  /** Кто за год отчитался только в кодах старше HS2012 */
  old?: Record<string, number[]>;
  /** Входила ли территория в статистику другой страны. Есть только у длинного ряда */
  within?(iso: string, year: number): boolean;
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
  return { years: Object.fromEntries(years), old: r.old };
}

/** За какие из этих лет страна не передала в ООН ничего. Отчёты в старых кодах сюда не относятся: о них говорит oldCodes. */
export const silentYears = ({ years, old }: Reporting, iso: string, span: number[]): number[] =>
  span.filter((y) => years[y] && !years[y].includes(country(iso).c) && !old?.[y]?.includes(country(iso).c));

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
        : `В кодах старше 2012 года отчитались: ${said}. BACI с кодами HS2012 такие отчёты не берёт, и числа собраны по отчётам партнёров. Сверка с BACI в кодах 1992 года показала: экспорт за такие годы обычно занижен примерно на пятую часть, импорт на четверть, поэтому рост от них завышен. В длинном ряду, в кодах 1992 года, эти отчёты есть.`,
    },
  ];
}

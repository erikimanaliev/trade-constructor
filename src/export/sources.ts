import { told } from '@/i18n/data';
import { INDICATOR } from '@/engine/catalog';
import type { Store } from '@/engine/data/store';
import { date as day, period } from '@/engine/format';
import type { SourceId } from '@/engine/outcome';
import type { Block, Recipe } from '@/engine/recipe';

/** Откуда данные: названия, условия использования, как сослаться. Версии и даты берутся из паспортов рядом с данными. */
export interface Passport {
  version?: string;
  released?: string;
  checked?: string;
  period?: [string, string];
  /** У ООН месячные отчёты за одни годы, а годовые за другие: period о месяцах, years о годах */
  years?: [string, string];
  records?: number;
}

export interface Passports {
  /** data/sources.json */
  sources: Record<string, Passport>;
  /** baci/meta.json */
  baci?: { version: string; hs: string; years: [number, number]; released?: string; built?: string; long?: { hs: string; years: [number, number] } };
  /** Названия показателей Всемирного банка по коду */
  macro?: Record<string, string>;
}

/** Всё, чего нет в самом расчёте: адрес, дата выгрузки, паспорта данных. */
export interface ExportMeta {
  /** Ссылка «поделиться»: открывает этот же расчёт */
  link: string;
  /** Главная страница сайта */
  site: string;
  /** Дата выгрузки: 2026-12-24 */
  date: string;
  passports: Passports;
  /** Какие страны сами отчитались за год: для серых полос на картинке */
  reporting?: Record<string, number[]>;
}

export async function loadPassports(store: Store): Promise<Passports> {
  const maybe = <T,>(path: string) => store.json<T>(path).catch(() => undefined);
  const [s, baci, wb] = await Promise.all([maybe<Passports>('sources.json'), maybe<NonNullable<Passports['baci']>>('baci/meta.json'), maybe<Record<string, { name: string }>>('wb/index.json')]);
  return { sources: s?.sources ?? {}, baci, macro: wb && Object.fromEntries(Object.entries(wb).map(([k, v]) => [k, told(v.name)])) };
}

export interface Card {
  id: SourceId;
  name: string;
  what: string;
  url: string;
  licence: string;
  /** Запись для списка источников, без версии и даты обращения */
  cite: string;
  /** Научная статья о наборе: код из списка литературы */
  paper?: string;
  bib: { key: string; author: string; title: string; publisher: string; note?: string };
}

export const CARDS: Record<SourceId, Card> = {
  baci: {
    id: 'baci',
    name: 'BACI, CEPII',
    what: 'Торговля товарами между странами по кодам ТН ВЭД (HS). CEPII собирает её из отчётности обеих сторон в UN Comtrade и сводит к одному числу.',
    url: 'https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37',
    licence: 'Открытая лицензия Etalab 2.0: можно использовать свободно, указав источник.',
    cite: 'CEPII. BACI: International Trade Database at the Product-Level',
    paper: 'gaulier2010',
    bib: { key: 'baci', author: 'CEPII', title: 'BACI: International Trade Database at the Product-Level', publisher: 'CEPII' },
  },
  wb: {
    id: 'wb',
    name: 'Показатели Всемирного банка',
    what: 'World Development Indicators и World Governance Indicators: ВВП, население, цены, институты.',
    url: 'https://data.worldbank.org/',
    licence: 'Creative Commons Attribution 4.0 (CC BY 4.0): можно использовать свободно, указав источник.',
    cite: 'World Bank. World Development Indicators',
    bib: { key: 'worldbank', author: 'World Bank', title: 'World Development Indicators', publisher: 'World Bank', note: 'CC BY 4.0' },
  },
  cbr: {
    id: 'cbr',
    name: 'Банк России',
    what: 'Экспорт и импорт товаров по месяцам, официальные курсы, ключевая ставка, валюта расчётов.',
    url: 'https://www.cbr.ru/statistics/',
    licence: 'Открытая статистика. При использовании указывайте источник: Банк России, www.cbr.ru.',
    cite: 'Банк России. Статистика внешнего сектора, курсы валют и ключевая ставка',
    bib: { key: 'cbr', author: 'Банк России', title: 'Статистика внешнего сектора, курсы валют и ключевая ставка', publisher: 'Банк России' },
  },
  comtrade: {
    id: 'comtrade',
    name: 'UN Comtrade',
    what: 'Торговля так, как её сообщила сама страна, без согласования с партнёром.',
    url: 'https://comtradeplus.un.org/',
    licence: 'База ООН. Выгружать и распространять её целиком нельзя, результаты расчётов публикуют с подписью «Source: UN Comtrade».',
    cite: 'United Nations. UN Comtrade Database',
    bib: { key: 'comtrade', author: 'United Nations Statistics Division', title: 'UN Comtrade Database', publisher: 'United Nations' },
  },
  gravity: {
    id: 'gravity',
    name: 'CEPII Gravity',
    what: 'Расстояния, общие границы, языки, история, соглашения для пар стран.',
    url: 'https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=8',
    licence: 'Открытая лицензия Etalab 2.0: можно использовать свободно, указав источник.',
    cite: 'CEPII. Gravity Database',
    paper: 'conte2022',
    bib: { key: 'gravity', author: 'CEPII', title: 'The CEPII Gravity Database', publisher: 'CEPII' },
  },
  macmap: {
    id: 'macmap',
    name: 'CEPII MAcMap-HS6',
    what: 'Пошлины между парами стран с учётом соглашений и льгот. Мы берём простое среднее по 5 052 товарам.',
    url: 'https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=12',
    licence: 'Лицензия CC BY-NC-SA: можно использовать с указанием источника, но не в коммерческих целях. Производные файлы распространяются на тех же условиях.',
    cite: 'CEPII. MAcMap-HS6',
    paper: 'guimbard2012',
    bib: { key: 'macmap', author: 'CEPII', title: 'MAcMap-HS6', publisher: 'CEPII' },
  },
  brent: {
    id: 'brent',
    name: 'Нефть Brent, EIA',
    what: 'Цена барреля Brent в долларах, среднее за месяц.',
    url: 'https://github.com/datasets/oil-prices',
    licence: 'Данные Управления энергетической информации США (EIA), общественное достояние.',
    cite: 'U.S. Energy Information Administration. Europe Brent Spot Price FOB',
    bib: { key: 'brent', author: 'U.S. Energy Information Administration', title: 'Europe Brent Spot Price FOB', publisher: 'EIA' },
  },
};

const CBR: [RegExp, string, string][] = [
  [/^(fx\.|key$)/, 'cbr-rates', 'курсы и ключевая ставка'],
  [/^set\./, 'cbr-settlement', 'валюта расчётов'],
  [/^cbr\./, 'cbr-trade', 'экспорт и импорт'],
];

/** Коды месячных рядов, которые взял расчёт: у Банка России три разных набора с разными датами. un.year и un.month это отчёты ООН. */
export function seriesCodes(r: Recipe, blocks?: Block[]): string[] {
  if (r.mode === 'model') return r.model.data === 'series' ? r.model.cols.flatMap((c) => [c.y, ...c.x, ...(c.instruments ?? [])].flatMap((t) => [t.v, ...(t.by ? [t.by.v] : [])])) : [];
  const used = blocks ?? (r.mode === 'formula' ? r.sheet.blocks : INDICATOR.get(r.id)?.sheet?.(r.p).blocks);
  if (!used && r.mode === 'indicator') return { 'ru-trade-month': ['cbr.x'], settlement: ['set.x'] }[r.id] ?? [];
  return (used ?? []).flatMap((b) => (b.kind === 'series' ? [b.code] : b.kind === 'reported' ? [`un.${b.freq}`] : []));
}

export interface SourceLine extends Card {
  /** «версия 202601», «выпуск 16 декабря 2026» */
  version: string;
  period: string;
  checked: string;
}

/** Источники расчёта с версиями и датами. long: расчёт шёл по длинному ряду BACI */
export function sourceLines(ids: SourceId[], p: Passports, codes: string[] = [], long = false): SourceLine[] {
  const ours = codes.filter((c) => !c.startsWith('un.'));
  return ids.flatMap((id): SourceLine[] => {
    const card = CARDS[id];
    if (id === 'baci') {
      const m = p.baci && { ...p.baci, ...(long ? p.baci.long : {}) };
      return [{ ...card, version: m ? `версия ${m.version}, ${m.hs}` : '', period: m ? m.years.join('–') : '', checked: '' }];
    }
    const keys: [string, string][] = id === 'cbr' ? CBR.filter(([re]) => !ours.length || ours.some((c) => re.test(c))).map(([, k, name]) => [k, name]) : [[id, '']];
    return keys.map(([k, name]) => {
      const s = p.sources[k] ?? {};
      const version = [s.version && `версия ${s.version}`, s.released && `выпуск ${day(s.released)}`].filter(Boolean).join(', ');
      let span = s.period ? (s.period[0] === s.period[1] ? s.period[0] : `${period(s.period[0])}–${period(s.period[1])}`) : '';
      if (id === 'gravity' && span) span = `признаки пар ${span}, соглашения и членство в ВТО и ЕС 1995–${span}`;
      if (s.years) {
        const [byYear, byMonth] = [codes.includes('un.year'), codes.includes('un.month')];
        const whole = s.years.join('–');
        span = byYear === byMonth ? `по годам ${whole}, по месяцам ${span}` : byYear ? whole : span;
      }
      return { ...card, name: name ? `${card.name}: ${name}` : card.name, version, period: span, checked: s.checked ? day(s.checked) : '' };
    });
  });
}

/** Запись для списка использованных источников. */
export const citeSource = (s: SourceLine, date: string) => `${s.cite}${s.version ? `, ${s.version}` : ''} [Электронный ресурс]. URL: ${s.url} (дата обращения: ${date.split('-').reverse().join('.')}).`;

/** Как сослаться на сам расчёт. */
export const citeModel = (title: string, m: ExportMeta) => `${title} [Электронный ресурс] // Конструктор внешней торговли. URL: ${m.link} (дата обращения: ${m.date.split('-').reverse().join('.')}).`;

import { BASIC_INDICATORS } from './basic';
import { CLASS_INDICATORS } from './classes';
import { COMPLEX_INDICATORS } from './complex';
import { CONCENTRATION_INDICATORS } from './concentration';
import { FLOW_INDICATORS } from './flows';
import { LINK_INDICATORS } from './links';
import { MIRROR_INDICATORS, MONEY_INDICATORS } from './mirror';
import { PAIR_INDICATORS } from './pairs';
import { PAYMENT_INDICATORS } from './payments';
import { PRICE_INDICATORS } from './prices';
import { SPECIAL_INDICATORS } from './special';
import { TARIFF_INDICATORS } from './tariffs';
import type { CatalogGroup, Indicator } from './types';

export const CATALOG_GROUPS: { id: CatalogGroup; name: string; what: string }[] = [
  { id: 'flows', name: 'Объёмы и темпы', what: 'Сколько торгуют и как быстро это меняется' },
  { id: 'structure', name: 'Доли и структура', what: 'Из чего и из кого складывается торговля' },
  { id: 'special', name: 'Специализация', what: 'В чём страна сильнее других' },
  { id: 'concentration', name: 'Концентрация и риск', what: 'Насколько торговля зависит от немногих' },
  { id: 'similarity', name: 'Связи стран', what: 'Конкуренты, партнёры и союзы' },
  { id: 'intra', name: 'Внутриотраслевая торговля', what: 'Обмен одинаковыми товарами' },
  { id: 'prices', name: 'Цены и объёмы', what: 'Что выросло: цены или количество' },
  { id: 'tariffs', name: 'Пошлины', what: 'Сколько берут на границе и какие есть льготы' },
  { id: 'complexity', name: 'Сложность экономики', what: 'Чему страна научилась и что ей по силам' },
  { id: 'mirror', name: 'Две стороны и свежие месяцы', what: 'Проверка данных и последние цифры' },
  { id: 'services', name: 'Торговля услугами', what: 'Что страна продаёт и покупает кроме товаров' },
  { id: 'remittances', name: 'Денежные переводы', what: 'Сколько денег люди присылают в страну и отправляют из неё' },
  { id: 'fdi', name: 'Прямые инвестиции', what: 'Вложения иностранных компаний в страну и её компаний за рубежом' },
  { id: 'money', name: 'Деньги и экономика', what: 'ВВП, население, инфляция, курсы, расчёты и нефть' },
];

const ORDER = new Map(CATALOG_GROUPS.map((g, i) => [g.id, i]));

/** Все показатели сайта в порядке разделов каталога. */
export const INDICATORS: Indicator[] = [...FLOW_INDICATORS, ...BASIC_INDICATORS, ...CLASS_INDICATORS, ...SPECIAL_INDICATORS, ...CONCENTRATION_INDICATORS, ...PAIR_INDICATORS, ...LINK_INDICATORS, ...PRICE_INDICATORS, ...TARIFF_INDICATORS, ...COMPLEX_INDICATORS, ...MIRROR_INDICATORS, ...PAYMENT_INDICATORS, ...MONEY_INDICATORS]
  .map((x, i) => ({ x, i }))
  .sort((a, b) => ORDER.get(a.x.group)! - ORDER.get(b.x.group)! || a.i - b.i)
  .map(({ x }) => x);

export const INDICATOR = new Map(INDICATORS.map((i) => [i.id, i]));

const fold = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

/** Поиск по названию, описанию и другим именам. Сначала совпадения в названии. */
export function findIndicators(query: string, list: Indicator[] = INDICATORS): Indicator[] {
  const words = fold(query).split(/[\s,.;:]+/).filter(Boolean);
  if (!words.length) return list;
  const scored = list.flatMap((x) => {
    const name = fold(x.name);
    const aka = fold(x.aka.join(' '));
    const rest = fold(`${x.short} ${x.what} ${x.when}`);
    let score = 0;
    for (const w of words) {
      // Русские окончания: «концентрации» находит «концентрация»
      const stem = w.length > 5 ? w.slice(0, -2) : w;
      const s = name.includes(w) ? 6 : name.includes(stem) ? 5 : aka.includes(w) ? 4 : aka.includes(stem) ? 3 : rest.includes(stem) ? 1 : 0;
      if (!s) return [];
      score += s;
    }
    return [{ x, score }];
  });
  return scored.sort((a, b) => b.score - a.score).map((s) => s.x);
}

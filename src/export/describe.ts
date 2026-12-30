import { en } from '@/i18n/t';
import type { Dimension } from '@/engine/data/grid';
import { SERIES_BY_ID } from '@/engine/data/series';
import { capital } from '@/engine/format';
import type { Block, TradeBlock } from '@/engine/recipe';
import { countryLabel, productLabel } from '@/engine/refs';
import type { Unit } from '@/engine/unit';
import type { Passports } from './sources';

/** Слова для файлов: что лежит в блоке, в каких единицах, как называется строка. */
const MONEY = { usd: 'тыс. долларов США', rub: 'тыс. рублей', cny: 'тыс. юаней' };
const UNIT: Partial<Record<Unit['k'], string>> = {
  tons: 'тонн',
  price: 'долларов за килограмм',
  share: 'доля в процентах',
  percent: 'проценты',
  pp: 'процентные пункты',
  ratio: 'отношение',
  index: 'индекс',
  hhi: 'от 0 до 10 000',
  people: 'человек',
  count: 'штук',
};
export const unitText = (u: Unit) => (u.k === 'money' ? `${MONEY[u.cur ?? 'usd']}${u.base ? ` в ценах ${u.base} года` : ''}` : u.k === 'share' && u.label ? 'разность долей: 1 % в ячейке это 1 процентный пункт' : (u.label ?? UNIT[u.k] ?? 'без единицы измерения'));

export const DIM: Record<Dimension, string> = { total: 'Показатель', partner: 'Партнёр', product: 'Товар', country: 'Страна', part: 'Составляющая' };

/** «Китай, Турция и ещё 12» */
function some(list: string[], label: (t: string) => string, max = 8): string {
  const names = list.map(label);
  return names.length > max ? `${names.slice(0, max).join(', ')} и ещё ${names.length - max}` : names.join(', ');
}

const goods = (t: string) => (/^\d/.test(t) ? `${t} ${productLabel(t)}` : productLabel(t));
const FLOW = { x: 'экспорт', m: 'импорт', turnover: 'оборот', balance: 'сальдо' };

function trade(b: TradeBlock, me?: string): string {
  const name = (t: string) => (t === 'this' ? (me ?? 'страна расчёта') : countryLabel(t));
  const who = (en() ? 'of ' : '') + (b.who === 'this' ? (me ? me : 'страны расчёта') : countryLabel(b.who, 'g'));
  const parts = [`${FLOW[b.flow]} ${b.weight ? 'по весу ' : ''}${who}`];
  if (b.partners.length) parts.push(`${b.partners.length > 1 ? 'партнёры' : 'партнёр'}: ${some(b.partners, name)}`);
  if (b.exceptPartners.length) parts.push(`без партнёров: ${some(b.exceptPartners, name)}`);
  parts.push(b.products.length ? `товары: ${some(b.products, goods, 5)}` : 'все товары');
  if (b.exceptProducts.length) parts.push(`без товаров: ${some(b.exceptProducts, goods, 5)}`);
  if (b.by === 'partner') parts.push('по партнёрам');
  if (b.by === 'product') parts.push(`по товарам, ${b.level} ${b.level === 6 ? 'знаков' : 'знака'} кода`);
  if (b.weighed) parts.push('только поставки с известным весом');
  return parts.join('; ');
}

/** Что лежит в блоке, одной строкой. me: родительный падеж страны, если расчёт для одной страны. */
export function blockText(b: Block, p?: Passports, me?: string): string {
  switch (b.kind) {
    case 'trade':
      return capital(trade(b, me));
    case 'macro':
      return `${p?.macro?.[b.code] ?? 'Показатель Всемирного банка'} (${b.code}), ${b.who === 'this' ? (me ?? 'страна расчёта') : countryLabel(b.who)}`;
    case 'series':
      return SERIES_BY_ID.get(b.code)?.label ?? b.code;
    case 'reported':
      return `${b.flow === 'x' ? 'Экспорт' : 'Импорт'} по отчётности самой страны: ${b.who === 'this' ? (me ?? 'страна расчёта') : countryLabel(b.who)}; партнёр: ${b.partner === 'this' ? (me ?? 'страна расчёта') : countryLabel(b.partner)}; ${b.products.length ? `товары: ${some(b.products, goods, 5)}` : 'все товары'}`;
    case 'calc':
      return b.name ?? `Промежуточная формула ${b.id}`;
  }
}

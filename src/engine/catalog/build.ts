import { en } from '@/i18n/t';
import { id, op, row, sub, sum, type F } from '../formula';
import type { Block, Params, TradeBlock } from '../recipe';
import { countryLabel, productLabel } from '../refs';
import { countriesPhrase } from '../say';
import type { Flow } from '../data/trade';
import type { Control } from './types';

/** Детали, из которых собраны показатели-формулы: блоки данных, слова для заголовков, настройки. */
export const trade = (name: string, p: Partial<TradeBlock>): TradeBlock => ({ id: name, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 2, ...p });
export const macro = (name: string, code: string, who = 'this'): Block => ({ id: name, kind: 'macro', who, code });
export const series = (name: string, code: string): Block => ({ id: name, kind: 'series', code });
export const calc = (name: string, expr: string, label: string): Block => ({ id: name, kind: 'calc', expr, name: label });

export const goods = (p: Params) => ({ products: p.products ?? [], exceptProducts: p.exceptProducts ?? [] });
export const mates = (p: Params) => ({ partners: p.partners ?? [], exceptPartners: p.exceptPartners ?? [] });

/** Склонения слова «экспорт» и его соседей */
export const FLOW: Record<Flow, { n: string; g: string; p: string }> = {
  x: { n: 'экспорт', g: 'экспорта', p: 'экспорте' },
  m: { n: 'импорт', g: 'импорта', p: 'импорте' },
  turnover: { n: 'товарооборот', g: 'товарооборота', p: 'товарообороте' },
  balance: { n: 'сальдо торговли', g: 'сальдо торговли', p: 'сальдо торговли' },
};
export const flowOf = (p: Params) => FLOW[p.flow ?? 'x'];
export const whose = (p: Params) => (en() ? `of ${countriesPhrase(p.countries, 'g')}` : countriesPhrase(p.countries, 'g'));
/** После двоеточия: «Россия, Казахстан» */
export const who = (p: Params) => countriesPhrase(p.countries, 'n');
export const span = (p: Params) => (p.years[0] === p.years[1] ? String(p.years[0]) : `${p.years[0]}–${p.years[1]}`);

/** Хвост заголовка про товары: «: машины и ещё 2» */
export function about(p: Params): string {
  const list = p.products ?? [];
  const name = (t: string) => (t.startsWith('b:') ? productLabel(t) : `${t} ${productLabel(t)}`);
  const cut = (s: string) => (s.length > 44 ? `${s.slice(0, 44).replace(/[\s,;(]+\S*$/, '')}…` : s);
  if (list.length) return `: ${cut(name(list[0]))}${list.length > 1 ? ` и ещё ${list.length - 1}` : ''}`;
  const out = p.exceptProducts ?? [];
  return out.length ? ` без «${cut(productLabel(out[0]))}»${out.length > 1 ? ` и ещё ${out.length - 1}` : ''}` : '';
}
/** Имена выбранных партнёров без исключённых: «Китая и ещё 1» */
export function mateName(p: Params, form?: 'g' | 'w' | 'to'): string {
  const out = new Set(p.exceptPartners ?? []);
  const list = (p.partners ?? []).filter((i) => !out.has(i));
  return list.length ? `${countryLabel(list[0], form)}${list.length > 1 ? ` и ещё ${list.length - 1}` : ''}` : '';
}
export const byWord = (p: Params) => (p.by === 'partner' ? ' по странам-партнёрам' : p.by === 'product' ? ' по товарам' : '');

/** Символы статей: X_ik, M_ik */
export const v = (a: string, b?: string): F => (b ? sub(id(a), id(b)) : id(a));
export const minus = op('−');
export const plus = op('+');
export const times = op('·');
export const r = row;
/** Сумма по индексу: total('k', a, b) это Σ_k a b */
export const total = (index: string, ...body: F[]): F => sum(id(index), body.length === 1 ? body[0] : row(...body));

export const COUNTRIES = (label = 'Страна', max = 8): Control => ({ k: 'countries', step: 'data', label, max, unions: true, all: true });
export const ONE_SHEET = (label = 'Страна', max = 5): Control => ({ k: 'countries', step: 'data', label, max, unions: false });
export const FLOWS = (...options: Flow[]): Control => ({ k: 'flow', step: 'data', options: options.length ? options : ['x', 'm', 'turnover'] });
export const BY = (label: string, ...options: ('total' | 'partner' | 'product')[]): Control => ({ k: 'by', step: 'data', label, options });
export const YEARS: Control = { k: 'years', step: 'filter' };
export const PRODUCTS: Control = { k: 'products', step: 'filter' };
export const PARTNERS: Control = { k: 'partners', step: 'filter' };
export const LEVEL = (...options: (2 | 4 | 6)[]): Control => ({ k: 'level', step: 'data', options: options.length ? options : [2, 4, 6] });
export const ALL: [number, number] = [2012, 2024];

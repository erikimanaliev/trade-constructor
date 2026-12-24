/**
 * Язык сайта. Русский по умолчанию; английский включает переключатель в шапке или ?lang=en в адресе.
 * Язык выбирается один раз при загрузке: смена языка перезагружает страницу, расчёт при этом остаётся в адресе.
 */
export type Lang = 'ru' | 'en';
type Dict = Record<string, string>;

const scope = globalThis as { __lang?: Lang; __dict?: Dict; __names?: Dict };

export const lang = (): Lang => scope.__lang ?? 'ru';
export const en = () => lang() === 'en';

export function use(l: Lang, dict?: Dict, names?: Dict) {
  scope.__lang = l;
  scope.__dict = dict;
  scope.__names = names;
}

/** Строка целиком. Нет перевода: остаётся русская, тест tests/i18n.test.ts такие строки находит. */
export const t = (s: string): string => scope.__dict?.[s] ?? s;

/** Строка с подстановками {0}, {1}: в переводе их можно переставить. */
export const f = (s: string, ...a: unknown[]): string => {
  const out = t(s).replace(/\{(\d+)\}/g, (_, i) => String(a[Number(i)]));
  return scope.__dict ? typo(out) : out;
};

/** Английский набор: кавычки “ ”, знак процента вплотную к числу. */
const typo = (s: string) => s.replace(/«/g, '“').replace(/»/g, '”').replace(/\u00a0%/g, '%');

/** Английское имя группы стран или товаров по коду из справочника: «g:cis», «b:food», «87», «8703». */
export const nameOf = (code: string, ru: string): string => scope.__names?.[code] ?? ru;

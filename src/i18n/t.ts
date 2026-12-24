/**
 * Язык сайта. Русский по умолчанию; английский включает переключатель в шапке или ?lang=en в адресе.
 * Язык выбирается один раз при загрузке: смена языка перезагружает страницу, расчёт при этом остаётся в адресе.
 */
export type Lang = 'ru' | 'en';
type Dict = Record<string, string>;

const scope = globalThis as { __lang?: Lang; __dict?: Dict; __names?: Dict };

export const lang = (): Lang => scope.__lang ?? 'ru';
export const en = () => lang() === 'en';
/** Язык проверки правописания в файлах Word и Excel */
export const docLang = () => (en() ? 'en-US' : 'ru-RU');

export function use(l: Lang, dict?: Dict, names?: Dict) {
  scope.__lang = l;
  scope.__dict = dict;
  scope.__names = names;
}

/** Строка целиком. Нет перевода: остаётся русская, тест tests/i18n.test.ts такие строки находит. */
export const t = (s: string): string => (scope.__dict ? fnNames(scope.__dict[s] ?? s) : s);

/** Строка с подстановками {0}, {1}: в переводе их можно переставить. */
export const f = (s: string, ...a: unknown[]): string => {
  const out = t(s).replace(/\{(\d+)\}/g, (_, i) => String(a[Number(i)]));
  return scope.__dict ? typo(out) : out;
};

/** Английский набор: кавычки “ ”, знак процента вплотную к числу, один предлог вместо двух, английские имена функций. */
const typo = (s: string) =>
  fnNames(
    s
      .replace(/«/g, '“')
      .replace(/»/g, '”')
      .replace(/\u00a0%/g, '%')
      .replace(/\bof (of|to|from) /g, '$1 ')
      .replace(/: of /g, ' of ')
      .replace(/\btrade (?=[A-Z][A-Za-z ]{2,30} with )/g, 'trade of ')
      .replace(/\b((?:19|20)\d\d) year\b(?![-\w])/g, '$1')
      .replace(/([\d,.]+)\u00a0\$(?![\w$])/g, '$$$1')
      .replace(/\u00a0(?=[ ,.;:)]|$)/g, '')
      .replace(/ {2,}(?=\S)/g, ' ')
      .replace(/[ \u00a0]([,.;:])(?=\s|$)/g, '$1'),
  );

const FN: Dict = {
  СУММА: 'SUM', ДОЛЯ: 'SHARE', СРЕДНЕЕ: 'AVERAGE', МЕДИАНА: 'MEDIAN', МИН: 'MIN', МАКС: 'MAX', СТОТКЛ: 'STDEV', СЧЁТ: 'COUNT', РАНГ: 'RANK', НОРМ: 'ZSCORE', МИНМАКС: 'MINMAX',
  ЛАГ: 'LAG', РАЗНОСТЬ: 'DIFF', РОСТ: 'GROWTH', ИНДЕКС: 'INDEX', БАЗА: 'BASE', СКОЛЬЗ: 'MA', НАКОП: 'CUMSUM', СРЕДНЕЕ_ЗА: 'MEAN_OVER', СУММА_ЗА: 'SUM_OVER', СТОТКЛ_ЗА: 'STD_OVER',
  КОРРЕЛ: 'CORREL', ПОГОДАМ: 'TO_YEARS', HHIН: 'HHIN', ТЕЙЛ: 'THEIL', ДЖИНИ: 'GINI', ЭНТРОПИЯ: 'ENTROPY', ФИШЕР: 'FISHER', ЛАСПЕЙРЕС: 'LASPEYRES', ПААШЕ: 'PAASCHE', ФИЗОБЪЁМ: 'VOLUME',
  СОПОСТ: 'COVERAGE', КОРЕНЬ: 'SQRT', МОДУЛЬ: 'ABS', ЕСЛИ: 'IF', ЕСЛИПУСТО: 'IFNA', ОКРУГЛ: 'ROUND',
};
/** Язык формул один и тот же: у каждой функции есть и английское имя, по-английски показываем его. */
export const fnNames = (s: string): string => (scope.__dict ? s.replace(/[A-ZА-ЯЁ_]{2,}/g, (w) => (Object.hasOwn(FN, w) ? FN[w] : w)) : s);

/** Английское имя группы стран или товаров по коду из справочника: «g:cis», «b:food», «87», «8703». */
export const nameOf = (code: string, ru: string): string => scope.__names?.[code] ?? ru;

/** Обратно на русский: для слов сайта, которые попали в ссылку на расчёт. Свои слова человека остаются как есть. */
export const back = (s: string): string => {
  const hit = Object.entries(scope.__dict ?? {}).find(([k, v]) => v === s || fnNames(v) === s || (/[А-ЯЁ]/.test(k) && fnNames(k) === s));
  if (hit) return hit[0];
  const ru = Object.entries(FN);
  return s.replace(/[A-Z_\d]{2,}(?=\()/g, (w) => ru.find(([, v]) => v === w)?.[0] ?? w);
};

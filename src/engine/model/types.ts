import type { SourceId } from '../outcome';
import type { ModelSpec } from '../recipe';

/** Переменная, которую можно взять в модель. Список для страницы лежит в src/engine/model/vars.ts */
export interface Variable {
  id: string;
  /** «ВВП экспортёра» */
  label: string;
  group: string;
  /** Что это и откуда, одно предложение */
  what: string;
  source: SourceId;
  unit?: string;
  /** Обычно берут логарифм */
  log?: boolean;
  /** Переменная «да или нет» */
  dummy?: boolean;
  /** Не меняется во времени: поглощается эффектами пар или стран */
  fixed?: boolean;
  /** За какие годы есть данные, если не за все */
  years?: [number, number];
  /** Короткое латинское имя: так переменная называется в выгруженной таблице и в коде */
  code?: string;
  /** Может стоять слева, то есть быть тем, что объясняем */
  outcome?: boolean;
  /** На сколько сдвигаем переменную, когда объясняем коэффициент: «на 1 процентный пункт». Без шага: «на 1» */
  step?: string;
  /** Размер этого шага в единицах переменной, по умолчанию 1 */
  size?: number;
  /** Начало фразы для переменной «да или нет»: «Между странами с общей границей» */
  when?: string;
  /** Обозначение в формуле: символ и индексы */
  sym?: [string, string];
}

export type DataKind = ModelSpec['data'];

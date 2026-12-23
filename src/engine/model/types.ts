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
}

export type DataKind = ModelSpec['data'];

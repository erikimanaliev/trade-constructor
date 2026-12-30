import type { Broken } from '../say';
import type { Store } from '../data/store';
import type { F } from '../formula';
import type { Band, ColumnsResult, Note, RefId, SourceId, StepInfo, TableResult } from '../outcome';
import type { ChartKind, Params, Sheet } from '../recipe';
import type { SheetRun } from '../sheetrun';

export type CatalogGroup = 'flows' | 'structure' | 'special' | 'concentration' | 'similarity' | 'intra' | 'prices' | 'tariffs' | 'complexity' | 'mirror' | 'services' | 'remittances' | 'fdi' | 'money';

/** Какие настройки показывать. step говорит, к какому шагу конструктора относится настройка. */
export type Control =
  /** whole: показателю нужны группы целиком, отдельная страна ему не подходит */
  | { k: 'countries'; step: 'data'; label: string; max: number; unions: boolean; all?: boolean; whole?: boolean }
  | { k: 'partner'; step: 'data'; label: string; world?: boolean; unions?: boolean; only?: string[] }
  | { k: 'dest'; step: 'data'; label: string }
  | { k: 'region'; step: 'data'; label: string }
  | { k: 'flow'; step: 'data'; options: ('x' | 'm' | 'turnover' | 'balance')[] }
  | { k: 'by'; step: 'data'; label: string; options: ('total' | 'partner' | 'product')[] }
  | { k: 'level'; step: 'data' | 'filter'; options: (2 | 4 | 6)[] }
  | { k: 'years'; step: 'filter'; single?: boolean; min?: number }
  | { k: 'partners'; step: 'filter' }
  | { k: 'products'; step: 'filter' }
  | { k: 'n' | 'base' | 'lag' | 'cut'; step: 'calc'; label: string; min: number; max: number; hint?: string; /** Год должен лежать внутри выбранных лет */ inside?: boolean }
  | { k: 'variant'; step: 'calc'; label: string; options: { id: string; label: string; what: string }[] };

/** То, что возвращает показатель со своим алгоритмом. */
export interface Special {
  table?: TableResult;
  columns?: ColumnsResult;
  notes: Note[];
  records: number;
  /** Годы, в которых не виден крупный партнёр: текст не сравнивает их с остальными */
  broken?: Broken;
  /** Предложения о пропуске за единственный год расчёта: идут после основного текста */
  blind?: string[];
  /** Строк нет, но это и есть ответ: данные за выбранные годы известны, просто ничего не нашлось */
  nothing?: boolean;
  steps?: Partial<Record<'data' | 'filter' | 'calc', StepInfo>>;
}

export interface Indicator {
  id: string;
  group: CatalogGroup;
  /** «Индекс Баласса (RCA)» */
  name: string;
  /** Одна строка для списка */
  short: string;
  /** Другие названия и слова для поиска, в том числе английские */
  aka: string[];
  /** Что показывает, простыми словами */
  what: string;
  /** Когда брать именно его */
  when: string;
  limits: string[];
  refs: RefId[];
  /** Формула как в статьях и обозначения */
  formula: F;
  where: [string, string][];
  /** Формула разновидности, если она другая */
  formulaFor?(p: Params): { formula: F; where?: [string, string][] } | undefined;
  controls: Control[];
  defaults: Params;
  bands?: Band[];
  /** Полосы, если они зависят от разновидности */
  bandsFor?(p: Params): Band[] | undefined;
  chart: ChartKind;
  sources: SourceId[];
  /** Заголовок результата: «Доля Китая в импорте России» */
  title(p: Params): string;
  /** Показатель, который записывается формулой */
  sheet?(p: Params): Sheet;
  /** Оговорки, для которых нужны посчитанные блоки листа */
  notes?(run: SheetRun, p: Params): Note[];
  /** Показатель со своим алгоритмом */
  compute?(store: Store, p: Params): Promise<Special>;
  /** Чтение результата словами. Если не задано, работает общее правило: последний год, изменение, максимум */
  say?(r: { table?: TableResult; columns?: ColumnsResult; broken?: Broken }, p: Params): string[];
}

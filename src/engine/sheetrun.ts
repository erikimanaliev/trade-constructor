import type { Gap, Val } from './data/grid';
import type { Node } from './lang';
import type { SourceId, TableResult } from './outcome';
import type { Block } from './recipe';

/** Посчитанный лист: значения всех блоков и частей формулы. Нужен для объяснений и живых формул Excel. */
export interface CountryRun {
  /** ISO3, 'u:eaeu' или '' для листа без перебора стран */
  id: string;
  label: string;
  /** Значения блоков данных и промежуточных формул по именам A, B, C… */
  env: Record<string, Val>;
  memo: Map<Node, Val>;
  value: Val;
}

export interface SheetRun {
  blocks: Block[];
  /** Разобранные формулы: ответ и промежуточные блоки */
  root: Node;
  calc: Record<string, Node>;
  runs: CountryRun[];
  table: TableResult;
  gaps: Gap[];
  records: number;
  sources: SourceId[];
  /** Страны, для которых таких данных нет: остальные посчитаны без них */
  skipped?: { id: string; label: string; why: string }[];
}

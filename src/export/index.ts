import type { Store } from '@/engine/data/store';
import { modelCsv } from '@/engine/model';
import type { Outcome } from '@/engine/outcome';
import type { Recipe, Sheet } from '@/engine/recipe';
import type { SheetRun } from '@/engine/sheetrun';
import { article, results } from './article';
import { bibFile } from './bib';
import { answerCsv } from './csv';
import { writeDocx, type Picture } from './docx';
import { latexTables } from './latex';
import { markdown } from './markdown';
import { inputPeriod, paperOf } from './paper';
import type { ExportMeta } from './sources';
import { columnsBook, modelBook, sheetBook, tableBook } from './workbook';
import { writeXlsx } from './xlsx';

export type FileKind = 'xlsx' | 'docx' | 'md' | 'csv' | 'tex' | 'bib' | 'py' | 'r' | 'stata';

export interface FileOut {
  name: string;
  mime: string;
  data: Uint8Array | string;
}

export interface ExportInput {
  store: Store;
  recipe: Recipe;
  outcome: Outcome;
  sheet?: Sheet;
  run?: SheetRun;
  meta: ExportMeta;
  /** Картинка графика для Word */
  chart?: Picture;
}

const LETTERS: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
const NAME = 80;

/** «dolya-kitaya-v-importe-rossii-2026-12-24.xlsx»: латиница, чтобы имя пережило любую почту и архив. */
export function fileName(title: string, date: string, ext: string): string {
  const tail = `-${date}.${ext}`;
  const words = [...title.toLowerCase()].map((c) => LETTERS[c] ?? c).join('').split(/[^a-z0-9]+/).filter(Boolean);
  let head = '';
  for (const w of words) {
    if ((head ? head.length + 1 : 0) + w.length + tail.length > NAME) break;
    head += (head && '-') + w;
  }
  return (head || 'raschet') + tail;
}

/** Какие файлы можно получить из этого ответа. */
export function kindsFor(x: Pick<ExportInput, 'outcome'>): FileKind[] {
  return ['xlsx', 'docx', 'md', 'csv', 'tex', 'bib', ...(['py', 'r', 'stata'] as const).filter((k) => x.outcome.model?.code[k])];
}

const MIME: Record<FileKind, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown;charset=utf-8',
  csv: 'text/csv;charset=utf-8',
  tex: 'application/x-tex;charset=utf-8',
  bib: 'application/x-bibtex;charset=utf-8',
  py: 'text/x-python;charset=utf-8',
  r: 'text/plain;charset=utf-8',
  stata: 'text/plain;charset=utf-8',
};
const EXT: Record<FileKind, string> = { xlsx: 'xlsx', docx: 'docx', md: 'md', csv: 'csv', tex: 'tex', bib: 'bib', py: 'py', r: 'R', stata: 'do' };
const LANG: Partial<Record<FileKind, string>> = { py: 'Python', r: 'R', stata: 'Stata' };

export async function makeFile(kind: FileKind, x: ExportInput): Promise<FileOut> {
  return { name: fileName(x.outcome.title, x.meta.date, EXT[kind]), mime: MIME[kind], data: await body(kind, x) };
}

async function body(kind: FileKind, { store, recipe, outcome: o, run, meta, chart }: ExportInput): Promise<Uint8Array | string> {
  const paper = () => paperOf(o, recipe, meta, run);
  switch (kind) {
    case 'xlsx': {
      const book = o.model ? modelBook(o, recipe, meta) : run ? sheetBook(o, run, recipe, meta) : o.columns ? columnsBook(o, recipe, meta) : tableBook(o, recipe, meta);
      return writeXlsx(book.sheets, { title: o.title, date: meta.date });
    }
    case 'docx':
      return writeDocx(o.title, article(o, paper(), recipe.view, meta), meta.date, chart);
    case 'md':
      return markdown(o.title, article(o, paper(), recipe.view, meta));
    case 'tex':
      return latexTables(o.title, results(o, recipe.view), meta.date);
    case 'bib':
      return bibFile(o, paper(), meta);
    case 'csv':
      // Метка в начале файла: без неё Excel показывает кириллицу знаками вопроса
      return `\ufeff${recipe.mode === 'model' ? (await modelCsv(store, recipe.model)).join('') : answerCsv(o, run && inputPeriod(run))}`;
    case 'py':
    case 'r':
    case 'stata': {
      if (!o.model) throw new Error(`Кода для ${LANG[kind]} у этого расчёта нет: он есть у моделей.`);
      return o.model.code[kind];
    }
  }
}

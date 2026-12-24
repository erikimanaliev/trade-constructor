import { parseSync } from 'rolldown/experimental';
import type { Plugin } from 'vite';

/**
 * Перевод без правки кода. При сборке каждая русская строка в коде превращается в вызов словаря:
 *   'Импорт'            -> __t("Импорт")
 *   `В ${year} году`    -> __f("В {0} году", year)
 *   <p>Импорт</p>       -> <p>{__t("Импорт")}</p>
 * По-русски вызов возвращает ту же строку, по-английски берёт перевод из src/i18n/en. Комментарии, ключи объектов,
 * регулярные выражения и названия функций языка формул (заглавными) не трогаются.
 */
export const CYR = /[А-Яа-яЁё]/;
/** Шаблон с кавычками «» тоже проходит через словарь: по-английски кавычки другие. */
const QUOTED = /[А-Яа-яЁё«»]/;
/** Названия функций формул это часть языка, а не текст. */
const TEXT = new Set(['МНК', 'ВВП', 'СНГ', 'ЕАЭС', 'ЦБ', 'ИХХ']);
const isName = (s: string) => /^[А-ЯЁ_]{2,}$/.test(s) && !TEXT.has(s);
/** Единицы и ключи из файлов данных: с ними код сравнивает исходный русский текст. */
const DATA = new Set(['долл. США', 'чел.', 'долл.', 'Всего']);

export interface Found {
  key: string;
  file: string;
}
type Node = { type: string; start: number; end: number; [k: string]: unknown };
interface Edit {
  at: number;
  to: number;
  text: string;
}

export function rewrite(code: string, file: string, found?: Found[]): string | null {
  if (!QUOTED.test(code)) return null;
  const { program, errors } = parseSync(file, code, { sourceType: 'module' });
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
  const edits: Edit[] = [];
  const note = (key: string) => (found?.push({ key, file }), JSON.stringify(key));
  const visit = (n: Node, up: Node | null, slot: string) => {
    if (n.type.startsWith('TS') && !/^TS(AsExpression|SatisfiesExpression|NonNullExpression|TypeAssertion|InstantiationExpression)$/.test(n.type)) return;
    if (n.type === 'ImportDeclaration') return;
    if (n.type === 'Literal' && typeof n.value === 'string' && CYR.test(n.value) && !isName(n.value) && !(DATA.has(n.value) && /\/engine\/data\//.test(file))) {
      if (up?.type === 'Property' && slot === 'key' && !up.computed) return;
      const call = `__t(${note(n.value)})`;
      edits.push({ at: n.start, to: n.end, text: up?.type === 'JSXAttribute' ? `{${call}}` : call });
      return;
    }
    if (n.type === 'JSXText' && CYR.test(n.value as string)) {
      // Пробелы как в React: переносы строк исчезают, пробел рядом с тегом остаётся
      const raw = n.value as string;
      const lines = raw.split('\n');
      const text = lines.map((l, i) => (i ? l.trimStart() : l)).map((l, i, a) => (i < a.length - 1 ? l.trimEnd() : l)).filter((l) => l.trim() || lines.length === 1).join(' ');
      const [, a, core, b] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
      const lead = /^\s*\n/.test(raw) ? '' : a;
      const tail = /\n\s*$/.test(raw) ? '' : b;
      edits.push({ at: n.start, to: n.end, text: `{${lead ? '" "+' : ''}__t(${note(core)})${tail ? '+" "' : ''}}${'\n'.repeat(lines.length - 1)}` });
      return;
    }
    if (n.type === 'TemplateLiteral' && up?.type !== 'TaggedTemplateExpression') {
      const quasis = n.quasis as (Node & { value: { cooked: string } })[];
      const exprs = n.expressions as Node[];
      if (quasis.some((q) => QUOTED.test(q.value.cooked))) {
        const key = quasis.map((q, i) => q.value.cooked + (i < exprs.length ? `{${i}}` : '')).join('');
        let at = n.start;
        exprs.forEach((e, i) => {
          edits.push({ at, to: e.start, text: i ? '),(' : `__f(${note(key)},(` });
          visit(e, n, 'expressions');
          at = e.end;
        });
        edits.push({ at, to: n.end, text: exprs.length ? '))' : `__t(${note(key)})` });
        return;
      }
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (Array.isArray(v)) v.forEach((x) => x && typeof x === 'object' && 'type' in x && visit(x as Node, n, k));
      else if (v && typeof v === 'object' && 'type' in v) visit(v as Node, n, k);
    }
  };
  visit(program as unknown as Node, null, '');
  if (!edits.length) return null;
  edits.sort((a, b) => a.at - b.at || a.to - b.to);
  let out = '';
  let at = 0;
  for (const e of edits) {
    out += code.slice(at, e.at) + e.text;
    at = e.to;
  }
  // Одной строкой с первой, чтобы номера строк в ошибках не съехали
  return `import { t as __t, f as __f } from '@/i18n/t';${out}${code.slice(at)}`;
}

export function i18n(): Plugin {
  return {
    name: 'i18n',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!/\.tsx?$/.test(file) || file.includes('node_modules') || /\/(i18n|tests)\//.test(file)) return null;
      const out = rewrite(code, file);
      return out === null ? null : { code: out, map: null };
    },
  };
}

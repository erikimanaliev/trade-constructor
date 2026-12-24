import { toLatex } from '@/engine/formula';
import type { Grid, Part, Span } from './article';

const escape = (s: string) => s.replace(/([\\`*_[\]<|$])/g, '\\$1');

/** Адреса остаются рабочими ссылками, остальное экранируется. */
function plain(s: string): string {
  return s
    .split(/(https?:\/\/\S*[^\s.,;:)»]|10\.\d{4,}\/\S*[^\s.,;:)»])/)
    .map((x, i) => (i % 2 ? (x.startsWith('http') ? `<${x}>` : `[${escape(x)}](https://doi.org/${x})`) : escape(x)))
    .join('');
}

function span(s: Span): string {
  if (typeof s === 'string') return plain(s);
  if ('f' in s) return `$${toLatex(s.f)}$`;
  if (s.link) return `[${escape(s.t)}](${s.link})`;
  if (s.mono) return `\`${s.t.replace(/`/g, "'")}\``;
  // Пробелы внутри звёздочек ломают выделение
  return s.b ? s.t.replace(/^(\s*)(.*?)(\s*)$/s, (_, a: string, t: string, b: string) => `${a}**${escape(t)}**${b}`) : plain(s.t);
}
const spans = (list: Span[]) => list.map(span).join('');

const MARK: Record<string, string> = { l: ':--', c: ':-:', r: '--:' };
const line = (cells: Span[]) => `| ${cells.map(span).join(' | ')} |`;

function grid(g: Grid, n: number): string[] {
  // Обозначения и другие справочные пары читаются лучше списком
  if (!g.head.length && g.align.length === 2) return [g.rows.map(([a, b]) => `- ${span(a)}: ${span(b)}`).join('\n')];
  const [head = g.rows[0].map(() => ''), ...more] = g.head;
  const table = [line(head), `| ${[...g.align].map((a) => MARK[a] ?? MARK.l).join(' | ')} |`, ...[...more, ...g.rows].map(line)].join('\n');
  return [...(g.caption ? [`**Таблица ${n}.** ${plain(g.caption)}`] : []), table, ...(g.notes ?? []).map(plain)];
}

/** Методика текстом Markdown: открывается где угодно, формулы записаны в LaTeX. */
export function markdown(title: string, parts: Part[]): string {
  const out = [`# ${escape(title)}`];
  let tables = 0;
  let formulas = 0;
  for (const p of parts) {
    if (p.k === 'head') out.push(`## ${escape(p.t)}`);
    else if (p.k === 'text') out.push(spans(p.s));
    else if (p.k === 'list') out.push(p.items.map((x, i) => `${p.ordered ? `${i + 1}.` : '-'} ${spans(x)}`).join('\n'));
    else if (p.k === 'formula') out.push(...(p.title ? [`${plain(p.title)}:`] : []), `$$\n${toLatex(p.f)} \\tag{${++formulas}}\n$$`);
    else if (p.k === 'grid') out.push(...grid(p.g, p.g.caption ? ++tables : tables));
  }
  return `${out.join('\n\n')}\n`;
}

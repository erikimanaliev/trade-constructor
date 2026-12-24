import { toLatex } from '@/engine/formula';
import type { Grid, Span } from './article';

const SIGNS: Record<string, string> = {
  '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  '\u202f': '\\,', '\u2009': '\\,', '\u00a0': '~',
  '−': '$-$', '×': '$\\times$', '·': '$\\cdot$', '≤': '$\\le$', '≥': '$\\ge$', '≈': '$\\approx$', '→': '$\\to$', '²': '$^2$', '³': '$^3$', '₀': '$_0$', '₁': '$_1$',
  α: '$\\alpha$', β: '$\\beta$', γ: '$\\gamma$', δ: '$\\delta$', ε: '$\\varepsilon$', θ: '$\\theta$', λ: '$\\lambda$', μ: '$\\mu$', ρ: '$\\rho$', σ: '$\\sigma$', τ: '$\\tau$', χ: '$\\chi$', Δ: '$\\Delta$', Σ: '$\\Sigma$',
};
const escape = (s: string) => s.replace(/[%&#$_{}]/g, '\\$&').replace(/./gsu, (c) => (c === '\\' ? c : (SIGNS[c] ?? c)));
/** Обратная черта встречается только в чужом тексте, поэтому её меняем до остальных знаков */
const text = (s: string) => s.split('\\').map(escape).join(SIGNS['\\']);

function cell(s: Span): string {
  if (typeof s !== 'string') return 'f' in s ? `$${toLatex(s.f)}$` : text(s.t);
  // «1,161***»: звёздочки значимости поднимаем над строкой
  const [, value, stars] = /^(.*?)(\**)$/s.exec(s)!;
  return text(value) + (stars && value ? `$^{${stars}}$` : stars);
}
const long = (s: Span) => (typeof s === 'string' ? s : 'f' in s ? '' : s.t).length > 40;

function table(g: Grid): string {
  const cols = [...g.align].map((a, i) => (a === 'l' && g.rows.some((r) => r[i] !== undefined && long(r[i])) ? `p{${g.widths[i].toFixed(2)}\\textwidth}` : a)).join('');
  const row = (r: Span[]) => `    ${r.map(cell).join(' & ')} \\\\`;
  const env = g.wide ? 'sidewaystable' : 'table';
  return [
    `\\begin{${env}}${g.wide ? '' : '[htbp]'}`,
    '  \\centering',
    ...(g.caption ? [`  \\caption{${text(g.caption)}}`] : []),
    `  \\begin{tabular}{${cols}}`,
    '    \\toprule',
    ...g.head.map(row),
    ...(g.head.length ? ['    \\midrule'] : []),
    ...g.rows.flatMap((r, i) => (g.rules?.includes(i) && i ? ['    \\midrule', row(r)] : [row(r)])),
    '    \\bottomrule',
    '  \\end{tabular}',
    ...(g.notes?.length ? ['  \\begin{flushleft}\\footnotesize', ...g.notes.map((n) => `    ${text(n)}\\\\`), '  \\end{flushleft}'] : []),
    `\\end{${env}}`,
  ].join('\n');
}

/** Таблицы результатов для вставки в статью. */
export function latexTables(title: string, grids: Grid[], date: string): string {
  const wide = grids.some((g) => g.wide);
  return [
    `% ${title.replace(/\s+/g, ' ')}`,
    `% Конструктор внешней торговли, ${date}`,
    `% В преамбуле нужны: \\usepackage[T2A]{fontenc}, \\usepackage[russian]{babel}, \\usepackage{booktabs}${wide ? ', \\usepackage{rotating}' : ''}`,
    '',
    grids.map(table).join('\n\n'),
    '',
  ].join('\n');
}

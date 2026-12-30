import { toLatex } from '@/engine/formula';
import { en } from '@/i18n/t';
import type { Grid, Span } from './article';

const SIGNS: Record<string, string> = {
  '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  '\u202f': '\\,', '\u2009': '\\,', '\u00a0': '~',
  '−': '$-$', '×': '$\\times$', '·': '$\\cdot$', '≤': '$\\le$', '≥': '$\\ge$', '≈': '$\\approx$', '→': '$\\to$', '²': '$^2$', '³': '$^3$', '₀': '$_0$', '₁': '$_1$', '₂': '$_2$', '′': "$'$", '″': "$''$", '≠': '$\\neq$', '∈': '$\\in$', 'Ŷ': '$\\hat{Y}$', 'Ȳ': '$\\bar{Y}$',
  α: '$\\alpha$', β: '$\\beta$', γ: '$\\gamma$', δ: '$\\delta$', ε: '$\\varepsilon$', θ: '$\\theta$', λ: '$\\lambda$', μ: '$\\mu$', ρ: '$\\rho$', σ: '$\\sigma$', τ: '$\\tau$', χ: '$\\chi$', Δ: '$\\Delta$', Σ: '$\\Sigma$', φ: '$\\varphi$', π: '$\\pi$', Θ: '$\\Theta$',
};
const UP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** «10⁻¹¹»: показатель степени одной группой */
const power = (x: string) => `$^{${[...x].map((c) => (c === '⁻' ? '-' : UP.indexOf(c))).join('')}}$`;
/** Знаков рубля и юаня в шрифтах T2A нет, поэтому они словами */
const money = (s: string) => s.replace(/₽/g, en() ? 'RUB' : 'руб.').replace(/¥/g, en() ? 'CNY' : 'юаней');
const escape = (s: string) =>
  money(s)
    .replace(/[%&#$_{}]/g, '\\$&')
    .replace(/⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+|./gsu, (c) => (c === '\\' ? c : (SIGNS[c] ?? (/^[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(c) ? power(c) : c))));
/** Обратная черта встречается только в чужом тексте, поэтому её меняем до остальных знаков */
export const text = (s: string) => s.split('\\').map(escape).join(SIGNS['\\']);

function cell(s: Span): string {
  if (typeof s !== 'string') return 'f' in s ? `$${toLatex(s.f)}$` : text(s.t);
  // «1,161***»: звёздочки значимости поднимаем над строкой
  const [, value, stars] = /^(.*?)(\**)$/s.exec(s)!;
  return text(value) + (stars && value ? `$^{${stars}}$` : stars);
}
const long = (s: Span) => (typeof s === 'string' ? s : 'f' in s ? '' : s.t).length > 40;

/** Больше строк на одну страницу не помещается: таблица переносится сама */
const PAGE = 35;
/** Столько знаков шапки вместе с отступами столбцов помещается по ширине страницы, дальше заголовки переносятся по словам */
const LINE = 70;
const size = (s: Span) => (typeof s === 'string' ? s : 'f' in s ? '' : s.t).length;

function table(g: Grid): string {
  const split = !g.wide && g.rows.length > PAGE;
  // Широкая шапка сама за край не перейдёт: столбцам нужна ширина. Отступы между столбцами входят в неё же
  const fit = !g.wide && g.head.some((r) => r.reduce((n, s) => n + size(s) + 2.5, 0) > LINE);
  const width = (i: number) => `p{\\dimexpr ${g.widths[i].toFixed(2)}\\textwidth-2\\tabcolsep\\relax}`;
  const cols = [...g.align].map((a, i) => (fit ? `>{\\${a === 'l' ? 'raggedright' : a === 'c' ? 'centering' : 'raggedleft'}\\arraybackslash}${width(i)}` : a === 'l' && g.rows.some((r) => r[i] !== undefined && long(r[i])) ? `p{${g.widths[i].toFixed(2)}\\textwidth}` : a)).join('');
  const row = (r: Span[]) => `    ${r.map(cell).join(' & ')} \\\\`;
  const rows = g.rows.flatMap((r, i) => (g.rules?.includes(i) && i ? ['    \\midrule', row(r)] : [row(r)]));
  const head = ['    \\toprule', ...g.head.map(row), ...(g.head.length ? ['    \\midrule'] : [])];
  const notes = (g.notes ?? []).map((n) => `    ${text(n)}\\\\`);
  if (split)
    return [
      `\\begin{longtable}{${cols}}`,
      ...(g.caption ? [`    \\caption{${text(g.caption)}}\\\\`] : []),
      ...head,
      '    \\endfirsthead',
      ...head,
      '    \\endhead',
      '    \\midrule',
      `    \\multicolumn{${g.align.length}}{r}{\\footnotesize ${text('Продолжение на следующей странице')}} \\\\`,
      '    \\endfoot',
      '    \\bottomrule',
      '    \\endlastfoot',
      ...rows,
      '\\end{longtable}',
      ...(notes.length ? ['\\begin{flushleft}\\footnotesize', ...notes, '\\end{flushleft}'] : []),
    ].join('\n');
  const env = g.wide ? 'sidewaystable' : 'table';
  return [
    `\\begin{${env}}${g.wide ? '' : '[htbp]'}`,
    '  \\centering',
    ...(g.caption ? [`  \\caption{${text(g.caption)}}`] : []),
    `  \\begin{tabular}{${cols}}`,
    ...head,
    ...rows,
    '    \\bottomrule',
    '  \\end{tabular}',
    ...(notes.length ? ['  \\begin{flushleft}\\footnotesize', ...notes, '  \\end{flushleft}'] : []),
    `\\end{${env}}`,
  ].join('\n');
}

/** Таблицы результатов для вставки в статью. */
export function latexTables(title: string, grids: Grid[], date: string): string {
  const wide = grids.some((g) => g.wide);
  const body = grids.map(table).join('\n\n');
  return [
    `% ${title.replace(/\s+/g, ' ')}`,
    `% Конструктор внешней торговли, ${date}`,
    `% В преамбуле нужны: \\usepackage[T2A]{fontenc}, \\usepackage[russian]{babel}, \\usepackage{booktabs}${body.includes('arraybackslash') ? ', \\usepackage{array}' : ''}${body.includes('{longtable}') ? ', \\usepackage{longtable}' : ''}${wide ? ', \\usepackage{rotating}' : ''}`,
    '',
    body,
    '',
  ].join('\n');
}

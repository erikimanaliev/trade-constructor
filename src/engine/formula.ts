import { fnNames } from '@/i18n/t';
/**
 * Формула хранится один раз деревом и выводится четырьмя способами:
 * MathML на странице, LaTeX в Markdown, OMML в Word (там её можно править), обычный текст в Excel.
 */
export type F =
  | { t: 'num' | 'id' | 'text' | 'op'; v: string }
  | { t: 'row'; c: F[] }
  | { t: 'frac'; a: F; b: F }
  | { t: 'sub' | 'sup'; a: F; b: F }
  | { t: 'sum'; under: F; body: F }
  | { t: 'paren'; c: F }
  | { t: 'hat'; c: F };

export const num = (v: string): F => ({ t: 'num', v });
export const id = (v: string): F => ({ t: 'id', v });
export const text = (v: string): F => ({ t: 'text', v: fnNames(v) });
export const op = (v: string): F => ({ t: 'op', v });
export const row = (...c: F[]): F => ({ t: 'row', c });
export const frac = (a: F, b: F): F => ({ t: 'frac', a, b });
export const sub = (a: F, b: F): F => ({ t: 'sub', a, b });
export const sup = (a: F, b: F): F => ({ t: 'sup', a, b });
export const sum = (under: F, body: F): F => ({ t: 'sum', under, body });
export const paren = (...c: F[]): F => ({ t: 'paren', c: c.length === 1 ? c[0] : row(...c) });
export const hat = (c: F): F => ({ t: 'hat', c });
export const eq = (...parts: F[]): F => row(...parts.flatMap((p, i) => (i ? [op('='), p] : [p])));

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Имена функций печатают прямым шрифтом */
const FUNCTION = new Set(['ln', 'exp', 'min', 'max']);
/** «ij» это два индекса подряд, их печатают курсивом. «DIST» это имя переменной, его печатают прямо */
const isIndex = (v: string) => /^[a-z]{2,3}$/.test(v) && !FUNCTION.has(v);
/** «k,t−1» это несколько индексов через знаки: буквы курсивом, знаки и числа прямо */
const isList = (v: string) => /^[a-z]\d?([,−+][a-z0-9])+$/.test(v);

// ---------- MathML ----------
function mathml(f: F): string {
  switch (f.t) {
    case 'num':
      return `<mn>${xml(f.v)}</mn>`;
    case 'id':
      if (isList(f.v)) return `<mrow>${[...f.v].map((c) => (/[a-z]/.test(c) ? `<mi>${c}</mi>` : /\d/.test(c) ? `<mn>${c}</mn>` : `<mo>${c}</mo>`)).join('')}</mrow>`;
      return isIndex(f.v) ? `<mrow>${[...f.v].map((c) => `<mi>${c}</mi>`).join('')}</mrow>` : `<mi>${xml(f.v)}</mi>`;
    case 'text':
      return `<mtext>${xml(f.v)}</mtext>`;
    case 'op':
      return `<mo>${xml(f.v)}</mo>`;
    case 'row':
      return `<mrow>${f.c.map(mathml).join('')}</mrow>`;
    case 'frac':
      return `<mfrac>${mathml(f.a)}${mathml(f.b)}</mfrac>`;
    case 'sub':
    case 'sup':
      return `<m${f.t}>${mathml(f.a)}${mathml(f.b)}</m${f.t}>`;
    case 'sum':
      return `<mrow><munder><mo movablelimits="false">∑</mo>${mathml(f.under)}</munder>${mathml(f.body)}</mrow>`;
    case 'paren':
      return `<mrow><mo>(</mo>${mathml(f.c)}<mo>)</mo></mrow>`;
    case 'hat':
      return `<mover accent="true">${mathml(f.c)}<mo>^</mo></mover>`;
  }
}

export const toMathML = (f: F) => `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">${mathml(f)}</math>`;

// ---------- LaTeX ----------
const GREEK: Record<string, string> = {
  α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ε: '\\varepsilon', θ: '\\theta', λ: '\\lambda', μ: '\\mu', π: '\\pi', ρ: '\\rho', σ: '\\sigma', τ: '\\tau', φ: '\\varphi', χ: '\\chi',
  Δ: '\\Delta', Σ: '\\Sigma',
};
const texText = (s: string) => s.replace(/\\/g, '\\textbackslash{}').replace(/([%&#$_{}])/g, '\\$1');
const OPS: Record<string, string> = { '·': '\\cdot', '×': '\\times', '−': '-', '≤': '\\le', '≥': '\\ge', '≈': '\\approx', '∈': '\\in', '%': '\\%', '≟': '\\overset{?}{=}', 'Δ': '\\Delta ' };

function texId(v: string): string {
  if (isList(v)) return v.replace(/−/g, '-');
  const [, base, primes] = /^(.*?)([′″]*)$/.exec(v)!;
  const letter = GREEK[base] ?? (FUNCTION.has(base) ? `\\${base}` : base.length > 1 && !isIndex(base) ? `\\mathrm{${base}}` : base);
  return letter + primes.replace(/″/g, "''").replace(/′/g, "'");
}

export function toLatex(f: F): string {
  switch (f.t) {
    case 'num':
      return f.v.replace(/[\u202f\u00a0]/g, '\\,').replace(/,(?=\d)/g, '{,}').replace(/%/g, '\\%');
    case 'id':
      return texId(f.v);
    case 'text':
      return `\\text{${texText(f.v)}}`;
    case 'op':
      return OPS[f.v] ?? (FUNCTION.has(f.v) ? `\\${f.v}` : f.v);
    case 'row':
      return f.c.map(toLatex).join(' ');
    case 'frac':
      return `\\frac{${toLatex(f.a)}}{${toLatex(f.b)}}`;
    case 'sub':
      return `${toLatex(f.a)}_{${toLatex(f.b)}}`;
    case 'sup':
      return `${toLatex(f.a)}^{${toLatex(f.b)}}`;
    case 'sum':
      return `\\sum\\limits_{${toLatex(f.under)}} ${toLatex(f.body)}`;
    case 'paren':
      return `\\left( ${toLatex(f.c)} \\right)`;
    case 'hat':
      return `\\hat{${toLatex(f.c)}}`;
  }
}

// ---------- OMML ----------
const run = (s: string, upright: boolean) =>
  `<m:r>${upright ? '<m:rPr><m:sty m:val="p"/></m:rPr>' : ''}<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t xml:space="preserve">${xml(s)}</m:t></m:r>`;

function omml(f: F): string {
  switch (f.t) {
    case 'num':
    case 'text':
      return run(f.v, true);
    case 'op':
      // Отступы вокруг знаков Word ставит сам, а слову вроде ln нужны тонкие пробелы
      return run(/^\p{L}+$/u.test(f.v) ? `\u2009${f.v}\u2009` : f.v, true);
    case 'id':
      return run(f.v, f.v.replace(/[′″*]/g, '').length > 1 && !isIndex(f.v) && !isList(f.v));
    case 'row':
      return f.c.map(omml).join('');
    case 'frac':
      return `<m:f><m:num>${omml(f.a)}</m:num><m:den>${omml(f.b)}</m:den></m:f>`;
    case 'sub':
      return `<m:sSub><m:e>${omml(f.a)}</m:e><m:sub>${omml(f.b)}</m:sub></m:sSub>`;
    case 'sup':
      return `<m:sSup><m:e>${omml(f.a)}</m:e><m:sup>${omml(f.b)}</m:sup></m:sSup>`;
    case 'sum':
      return `<m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/><m:supHide m:val="1"/></m:naryPr><m:sub>${omml(f.under)}</m:sub><m:sup/><m:e>${omml(f.body)}</m:e></m:nary>`;
    case 'paren':
      return `<m:d><m:e>${omml(f.c)}</m:e></m:d>`;
    case 'hat':
      return `<m:acc><m:accPr><m:chr m:val="̂"/></m:accPr><m:e>${omml(f.c)}</m:e></m:acc>`;
  }
}

export const toOmml = (f: F) => `<m:oMathPara><m:oMath>${omml(f)}</m:oMath></m:oMathPara>`;

// ---------- Обычный текст ----------
export function toPlain(f: F): string {
  switch (f.t) {
    case 'num':
    case 'id':
    case 'text':
    case 'op':
      return f.v;
    case 'row':
      return f.c.map(toPlain).join(' ');
    case 'frac':
      return `${wrap(f.a)} / ${wrap(f.b)}`;
    case 'sub':
      return `${toPlain(f.a)}_${toPlain(f.b)}`;
    case 'sup':
      return `${toPlain(f.a)}^${toPlain(f.b)}`;
    case 'sum':
      return `Σ_${toPlain(f.under)} ${toPlain(f.body)}`;
    case 'paren':
      return `(${toPlain(f.c)})`;
    case 'hat':
      return `${toPlain(f.c)}^`;
  }
}

/** Дробь внутри дроби тоже берётся в скобки: a / b / (c / d) иначе прочтут неверно */
const wrap = (f: F) => ((f.t === 'row' && f.c.length > 1) || f.t === 'frac' ? `(${toPlain(f)})` : toPlain(f));

import { describe, expect, test } from 'vitest';
import { eq, frac, id, num, op, paren, row, sub, sum, sup, text, toLatex, toMathML, toOmml, toPlain } from '@/engine/formula';

const share = eq(sub(id('d'), id('t')), row(frac(sub(id('V'), text('Китай')), sum(id('p'), sub(id('V'), id('p')))), op('·'), num('100')));

describe('одна формула, четыре вывода', () => {
  test('LaTeX для Markdown', () => {
    expect(toLatex(share)).toBe('d_{t} = \\frac{V_{\\text{Китай}}}{\\sum\\limits_{p} V_{p}} \\cdot 100');
  });
  test('MathML для страницы', () => {
    const m = toMathML(share);
    expect(m).toContain('<mfrac><msub><mi>V</mi><mtext>Китай</mtext></msub>');
    expect(m).toContain('<munder><mo movablelimits="false">∑</mo><mi>p</mi></munder>');
    expect(m.startsWith('<math')).toBe(true);
  });
  test('OMML для Word: дробь и сумма остаются редактируемыми', () => {
    const o = toOmml(share);
    expect(o).toContain('<m:f><m:num>');
    expect(o).toContain('<m:nary>');
    expect(o).toContain('<m:t xml:space="preserve">Китай</m:t>');
  });
  test('простой текст для подсказок и Excel', () => {
    expect(toPlain(share)).toBe('d_t = V_Китай / Σ_p V_p · 100');
    expect(toPlain(sup(paren(frac(id('a'), id('b'))), num('2')))).toBe('(a / b)^2');
    expect(toPlain(frac(frac(id('a'), id('b')), frac(id('c'), id('d'))))).toBe('(a / b) / (c / d)');
  });
  test('спецсимволы не ломают разметку', () => {
    expect(toMathML(text('A & B < C'))).toContain('A &amp; B &lt; C');
    expect(toOmml(text('A & B'))).toContain('A &amp; B');
    expect(toLatex(text('50 %'))).toBe('\\text{50 \\%}');
  });
});

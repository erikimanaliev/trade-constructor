import { useMemo } from 'react';
import { toMathML, toPlain, type F } from '@/engine/formula';

/** Формула деревом MathML. Текст внутри экранирован в toMathML. */
export function Formula({ f, size, label }: { f: F; size?: 's' | 'm' | 'l'; label?: string }) {
  const html = useMemo(() => toMathML(f), [f]);
  return <div className="formula" data-size={size ?? 'm'} role="math" aria-label={label ?? toPlain(f)} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Символ из списка обозначений: «M_ij» показываем с нижним индексом. */
export function Sym({ s }: { s: string }) {
  const parts = s.split(/,\s*/);
  return (
    <span className="sym">
      {parts.map((p, i) => {
        const [a, ...b] = p.split('_');
        return (
          <span key={i}>
            {i > 0 && ', '}
            {a}
            {b.length > 0 && <sub>{b.join('_')}</sub>}
          </span>
        );
      })}
    </span>
  );
}

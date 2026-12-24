import type { Method } from '@/engine/outcome';
import { ref, refLink } from '@/engine/catalog/refs';
import { Icon } from './icons';
import { Formula, Sym } from './Math';

/** Формулы, обозначения, порядок расчёта, пределы применимости и литература. */
export function MethodView({ m, formulas = true }: { m: Method; formulas?: boolean }) {
  return (
    <div className="method">
      {formulas &&
        m.formulas.map((x, i) => (
          <div key={i} className="method-formula">
            {x.title && <h4>{x.title}</h4>}
            <div className="formula-scroll">
              <Formula f={x.f} size="l" />
            </div>
          </div>
        ))}
      {m.where.length > 0 && (
        <dl className="where">
          {m.where.map(([s, what]) => (
            <div key={s + what}>
              <dt>
                <Sym s={s} />
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      )}
      {m.text.length > 0 && (
        <>
          <h4>Как считали</h4>
          <ol className="method-steps">
            {m.text.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
        </>
      )}
      {m.limits.length > 0 && (
        <>
          <h4>Пределы применимости</h4>
          <ul className="bullets">
            {m.limits.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </>
      )}
      <Literature ids={m.refs} />
    </div>
  );
}

export function Literature({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <>
      <h4>Литература</h4>
      <ul className="lit">
        {ids.map((id) => {
          const r = ref(id);
          const link = refLink(r);
          return (
            <li key={id}>
              {r.authors}
              {r.authors.endsWith('.') ? ' ' : '. '}
              {link ? (
                <a href={link} target="_blank" rel="noreferrer">
                  {r.title}
                  <Icon name="out" size={14} />
                </a>
              ) : (
                r.title
              )}
              {`. ${r.where}. ${r.year}.`}
            </li>
          );
        })}
      </ul>
    </>
  );
}

import { fmt } from '@/engine/format';
import { pText, sig } from '@/engine/model/say';
import type { ModelResult } from '@/engine/outcome';
import { Icon } from '@/ui/icons';
import { ColumnsTable } from '@/ui/Table';

const stars = (p: number) => (p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : '');

/** Таблица регрессии как в статьях: столбцы это модели, под оценкой в скобках стандартная ошибка. */
export function FitTable({ m }: { m: ModelResult }) {
  const names = [...new Map(m.cols.flatMap((c) => c.coefs.map((x) => [x.name, x.label] as const)))];
  const stats = [...new Set(m.cols.flatMap((c) => c.stats.map((s) => s.label)))];
  return (
    <>
      {m.cols.some((c) => c.coefs.length > 0) && (
        <section>
          <h2 className="part">Таблица модели</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Таблица модели">
            <table className="table fit">
              <thead>
                <tr>
                  <th scope="col">Переменная</th>
                  {m.cols.map((c) => (
                    <th key={c.title} scope="col">
                      {c.title}
                      <small>{c.method}</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {names.map(([name, label]) => (
                  <tr key={name}>
                    <th scope="row" title={label}>
                      {label}
                    </th>
                    {m.cols.map((c) => {
                      const x = c.coefs.find((k) => k.name === name);
                      return (
                        <td key={c.title} title={x ? pText(x.p) : undefined}>
                          {x ? (
                            <>
                              <b>
                                {sig(x.beta, 3)}
                                <sup>{stars(x.p)}</sup>
                              </b>
                              <small>{Number.isFinite(x.se) ? `(${sig(x.se, 2)})` : 'ошибка не определена'}</small>
                            </>
                          ) : (
                            <span className="none">{c.dropped.includes(name) ? 'поглощена' : ''}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {stats.map((s, i) => (
                  <tr key={s} className={i ? 'fit-stat' : 'fit-stat fit-first'}>
                    <th scope="row">{s}</th>
                    {m.cols.map((c) => (
                      <td key={c.title}>{c.stats.find((x) => x.label === s)?.value ?? ''}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="chart-note">В скобках стандартная ошибка. Звёздочки: *** p &lt; 0,01, ** p &lt; 0,05, * p &lt; 0,1.</p>
          <Reading m={m} />
        </section>
      )}
      {m.tests.length > 0 && (
        <section>
          <h2 className="part">Проверки модели</h2>
          <ul className="tests">
            {m.tests.map((t) => (
              <li key={t.id} data-ok={t.ok ?? undefined}>
                <Icon name={t.ok === null ? 'info' : t.ok ? 'check' : 'warn'} />
                <div>
                  <b>{t.name}</b>
                  <p>{t.say}</p>
                  <small>
                    Проверяем: {t.h0.slice(0, 1).toLowerCase() + t.h0.slice(1)}. {t.statName} = {fmt(t.stat, 3)}
                    {t.p !== null ? `, ${pText(t.p)}` : t.crit?.length ? `, критические значения: ${t.crit.map((c) => `${fmt(c.value, 2)} (${fmt(c.level * 100, 0)}%)`).join(', ')}` : ''}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {m.gaps && m.gaps.rows.length > 0 && (
        <section>
          <h2 className="part">Факт против модели</h2>
          <ColumnsTable t={m.gaps} />
        </section>
      )}
    </>
  );
}

/** Чтение коэффициентов последнего столбца словами. */
function Reading({ m }: { m: ModelResult }) {
  const c = m.cols[m.cols.length - 1];
  const list = c.coefs.filter((x) => x.say);
  if (!list.length) return null;
  return (
    <details className="reading">
      <summary>
        Что значат числа в столбце {c.title.startsWith('(') ? c.title : `«${c.title}»`}
        <Icon name="down" size={18} className="turn" />
      </summary>
      <dl>
        {list.map((x) => (
          <div key={x.name}>
            <dt>{x.label}</dt>
            <dd>{x.say}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

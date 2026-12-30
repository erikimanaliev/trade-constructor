import { date as day } from '@/engine/format';
import { REPO } from '@/config';
import { useChecks } from '@/ui/data';
import { Icon } from '@/ui/icons';
import { Title } from '@/ui/motion';

export function Check() {
  const c = useChecks();
  const all = c?.groups.flatMap((g) => g.rows) ?? [];
  const good = all.filter((r) => r.ok).length;
  return (
    <main className="wrap page">
      <Title>Сверка</Title>
      <p className="lead">Здесь видно, с чем сравнивали числа сайта, что совпало, что нет и чего проверить не удалось.</p>
      {c === undefined && <p className="muted">Загружаю…</p>}
      {c === null && <p>Таблица сверки сейчас обновляется вместе с данными. Загляните позже.</p>}
      {c && (
        <>
          <p className="check-sum">
            Совпало {good} из {all.length}. {good < all.length && 'У остальных рядом написано, почему числа разные. '}Блоки без своей даты проверены {day(c.date)}.
          </p>
          {c.groups.map((g) => (
            <section key={g.title} className="check-group">
              <h2>{g.title}</h2>
              {g.text && <p className="lead">{g.text}</p>}
              <div className="table-scroll" tabIndex={0} role="region" aria-label={g.title}>
                <table className="table checks">
                  <thead>
                    <tr>
                      <th scope="col">Что сравнивали</th>
                      <th scope="col">На сайте</th>
                      <th scope="col">Для сравнения</th>
                      <th scope="col">Разница</th>
                      <th scope="col">С чем</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => (
                      <tr key={r.what} data-ok={r.ok}>
                        <th scope="row">
                          <Icon name={r.ok ? 'check' : 'warn'} size={18} />
                          <span>
                            {r.what}
                            {r.note && <small>{r.note}</small>}
                          </span>
                        </th>
                        <td data-label="На сайте">{r.ours}</td>
                        <td data-label="Для сравнения">{r.theirs}</td>
                        <td data-label="Разница">{r.diff}</td>
                        <td className="check-src">
                          {r.url ? (
                            <a href={r.url} target="_blank" rel="noreferrer">
                              {r.source}
                            </a>
                          ) : (
                            r.source
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
          {!!c.notChecked?.length && (
            <section className="check-group prose">
              <h2>Чего проверить не удалось</h2>
              <ul className="bullets">
                {c.notChecked.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      <p className="muted">
        Скрипты сверки открыты вместе с кодом сайта:{' '}
        <a href={`${REPO}/tree/main/pipeline/crosscheck`} target="_blank" rel="noreferrer">
          папка crosscheck
        </a>
      </p>
    </main>
  );
}

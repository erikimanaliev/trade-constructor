import { useDeferredValue, useEffect, useState } from 'react';
import { SITE } from '@/config';
import { CATALOG_GROUPS, findIndicators, INDICATORS } from '@/engine/catalog';
import type { Indicator } from '@/engine/catalog/types';
import { capital, plural } from '@/engine/format';
import { NUM, show } from '@/engine/unit';
import { CARDS } from '@/export/sources';
import { indicator } from '@/ui/engine';
import { Icon } from '@/ui/icons';
import { Formula, Sym } from '@/ui/Math';
import { Literature } from '@/ui/MethodView';
import { Title } from '@/ui/motion';

export function Methods({ id }: { id: string }) {
  const one = id ? indicator(id) : undefined;
  useEffect(() => {
    document.title = `${one?.name ?? 'Показатели и методы'} | ${SITE}`;
  }, [one]);
  return one ? <One i={one} /> : <All />;
}

function All() {
  const [q, setQ] = useState('');
  const query = useDeferredValue(q);
  const found = query.trim() ? findIndicators(query) : null;
  return (
    <main className="wrap page">
      <Title>Показатели и методы</Title>
      <p className="lead">
        {INDICATORS.length} {plural(INDICATORS.length, 'показатель', 'показателя', 'показателей')} с формулами, условиями применения и литературой. Любой открывается в конструкторе на настоящих данных.
      </p>
      <label className="find find-big">
        <Icon name="search" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Название или смысл: зависимость, RCA, цены, сложность" aria-label="Найти показатель" enterKeyHint="search" autoComplete="off" spellCheck={false} />
        {q && (
          <button type="button" className="find-x" aria-label="Очистить" onClick={() => setQ('')}>
            <Icon name="close" size={16} />
          </button>
        )}
      </label>
      {found ? (
        <ul className="ms">
          {found.map((i) => (
            <Item key={i.id} i={i} />
          ))}
          {!found.length && <li className="list-none">Ничего не нашлось. Попробуйте другое слово.</li>}
        </ul>
      ) : (
        CATALOG_GROUPS.map((g) => (
          <section key={g.id} className="ms-group">
            <div>
              <h2>{g.name}</h2>
              <p>{g.what}</p>
            </div>
            <ul className="ms">
              {INDICATORS.filter((i) => i.group === g.id).map((i) => (
                <Item key={i.id} i={i} />
              ))}
            </ul>
          </section>
        ))
      )}
    </main>
  );
}

const Item = ({ i }: { i: Indicator }) => (
  <li>
    <a href={`#/m/${i.id}`}>
      <b>{i.name}</b>
      <span>{i.short}</span>
    </a>
  </li>
);

function One({ i }: { i: Indicator }) {
  const group = CATALOG_GROUPS.find((g) => g.id === i.group)!;
  const near = INDICATORS.filter((x) => x.group === i.group && x.id !== i.id);
  const unit = i.sheet?.(i.defaults).unit ?? NUM;
  const bands = i.bandsFor ? i.bandsFor(i.defaults) : i.bands;
  return (
    <main className="wrap page method-page">
      <a className="back" href="#/m">
        <Icon name="left" size={18} />
        Все показатели
      </a>
      <h1>{i.name}</h1>
      <p className="lead">{i.what}</p>
      <div className="formula-scroll method-main">
        <Formula f={i.formula} size="l" />
      </div>
      <p>
        <a className="btn btn-go" href={`#/k/i/${i.id}`}>
          Посчитать
        </a>
      </p>
      {i.where.length > 0 && (
        <dl className="where">
          {i.where.map(([s, what]) => (
            <div key={s + what}>
              <dt>
                <Sym s={s} />
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      )}
      <h2 className="part">Когда брать</h2>
      <p>{capital(i.when)}</p>
      {i.limits.length > 0 && (
        <>
          <h2 className="part">Чего не покажет</h2>
          <ul className="bullets">
            {i.limits.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </>
      )}
      {bands && bands.length > 0 && (
        <>
          <h2 className="part">Границы</h2>
          <ul className="bullets">
            {bands.map((b) => (
              <li key={b.label}>{`${b.to > 1e6 ? `больше ${show(b.from, unit)}` : `от ${show(b.from, unit)} до ${show(b.to, unit)}`}: ${b.label}`}</li>
            ))}
          </ul>
        </>
      )}
      <h2 className="part">Данные</h2>
      <ul className="bullets">
        {i.sources.map((s) => (
          <li key={s}>
            <a href={CARDS[s].url} target="_blank" rel="noreferrer">
              {CARDS[s].name}
            </a>
            : {CARDS[s].what.slice(0, 1).toLowerCase() + CARDS[s].what.slice(1)}
          </li>
        ))}
      </ul>
      {i.aka.length > 0 && <p className="muted aka">Другие названия: {i.aka.join(', ')}</p>}
      <div className="method">
        <Literature ids={i.refs} />
      </div>
      <h2 className="part">Рядом: {group.name.toLowerCase()}</h2>
      <ul className="ms">
        {near.map((x) => (
          <Item key={x.id} i={x} />
        ))}
      </ul>
    </main>
  );
}

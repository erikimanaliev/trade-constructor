import { useDeferredValue, useRef, useState } from 'react';
import { CATALOG_GROUPS, findIndicators, INDICATORS } from '@/engine/catalog';
import type { Indicator } from '@/engine/catalog/types';
import { Icon } from '@/ui/icons';
import { Panel } from '@/ui/Panel';
import { useArrows } from '@/ui/pick/List';

/** Выбор показателя: поиск по названию и смыслу или список по разделам. */
export function Chooser({ now, onPick }: { now: Indicator; onPick(id: string): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [keyed, setKeyed] = useState(false);
  return (
    <div className="chooser">
      <button
        ref={ref}
        type="button"
        className="chooser-now"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          setKeyed(e.detail === 0);
          setOpen(!open);
        }}
      >
        <span>
          <b>{now.name}</b>
          <small>{now.short}</small>
        </span>
        <Icon name="down" />
      </button>
      <Panel open={open} onClose={() => setOpen(false)} anchor={ref} title="Показатель" width={460} instant={keyed}>
        <Search
          now={now.id}
          onPick={(id) => {
            setOpen(false);
            onPick(id);
          }}
        />
      </Panel>
    </div>
  );
}

function Search({ now, onPick }: { now: string; onPick(id: string): void }) {
  const [q, setQ] = useState('');
  const query = useDeferredValue(q);
  const nav = useArrows();
  const found = query.trim() ? findIndicators(query) : null;
  const line = (i: Indicator) => (
    <button key={i.id} type="button" role="option" data-row className="row" aria-selected={i.id === now} onClick={() => onPick(i.id)}>
      <span className="row-text">
        <span>{i.name}</span>
        <small>{i.short}</small>
      </span>
      <Icon name="check" className="row-check" />
    </button>
  );
  return (
    <div className="picker" {...nav}>
      <label className="find">
        <Icon name="search" />
        <input data-focus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Например: концентрация, RCA, цены" aria-label="Найти показатель" enterKeyHint="done" autoComplete="off" spellCheck={false} />
        {q && (
          <button type="button" className="find-x" aria-label="Очистить" onClick={() => setQ('')}>
            <Icon name="close" size={16} />
          </button>
        )}
      </label>
      <div className="list" role="listbox" aria-label="Показатели">
        {found
          ? found.map(line)
          : CATALOG_GROUPS.map((g) => (
              <div key={g.id} role="group" aria-label={g.name}>
                <div className="list-head">{g.name}</div>
                {INDICATORS.filter((i) => i.group === g.id).map(line)}
              </div>
            ))}
        {found?.length === 0 && <p className="list-none">Такого показателя нет. Попробуйте другое слово или соберите его сами: режим «Своя формула».</p>}
      </div>
    </div>
  );
}

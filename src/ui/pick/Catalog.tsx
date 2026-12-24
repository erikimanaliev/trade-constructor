import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Icon } from '../icons';
import { norm } from '../words';
import { useArrows } from './List';

export interface Entry {
  id: string;
  label: string;
  what?: string;
  group?: string;
  /** Другие слова, по которым это ищут */
  more?: string;
  /** Почему выбрать нельзя */
  off?: string;
}

/** Длинный список с поиском и разделами: показатели стран, месячные ряды, переменные, функции. */
export function Catalog({ now, items, onPick, label, hint, mono, none }: { now?: string | string[]; items: Entry[]; onPick(id: string): void; label: string; hint: string; mono?: boolean; none?: ReactNode }) {
  const [q, setQ] = useState('');
  const query = norm(useDeferredValue(q).trim());
  const nav = useArrows();
  const on = new Set(typeof now === 'string' ? [now] : now);
  const found = useMemo(() => {
    if (!query) return null;
    const words = query.split(/\s+/);
    return items
      .map((e) => ({ e, name: norm(e.label), all: norm(`${e.label} ${e.more ?? ''} ${e.what ?? ''} ${e.group ?? ''}`) }))
      .filter((x) => words.every((w) => x.all.includes(w)))
      .sort((a, b) => Number(b.name.startsWith(query)) - Number(a.name.startsWith(query)) || Number(b.name.includes(query)) - Number(a.name.includes(query)))
      .map((x) => x.e);
  }, [items, query]);
  const groups = [...new Set(items.map((e) => e.group ?? ''))];
  const line = (e: Entry) => (
    <button key={e.id} type="button" role="option" data-row className="row" aria-selected={on.has(e.id)} disabled={!!e.off} onClick={() => onPick(e.id)}>
      <span className="row-text">
        <span className={mono ? 'fx-sign' : undefined}>{e.label}</span>
        {(e.off ?? e.what) && <small>{e.off ?? e.what}</small>}
      </span>
      <Icon name="check" className="row-check" />
    </button>
  );
  return (
    <div className="picker" {...nav}>
      <label className="find">
        <Icon name="search" />
        <input data-focus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={hint} aria-label={`${label}: поиск`} enterKeyHint="search" autoComplete="off" />
        {q && (
          <button type="button" className="find-x" aria-label="Очистить" onClick={() => setQ('')}>
            <Icon name="close" size={16} />
          </button>
        )}
      </label>
      <div className="list" role="listbox" aria-label={label}>
        {found
          ? found.map(line)
          : groups.map((g) => (
              <div key={g} role="group" aria-label={g || label}>
                {g && <div className="list-head">{g}</div>}
                {items.filter((e) => (e.group ?? '') === g).map(line)}
              </div>
            ))}
        {found?.length === 0 && <p className="list-none">{none ?? 'Ничего не нашлось. Попробуйте другое слово.'}</p>}
      </div>
    </div>
  );
}

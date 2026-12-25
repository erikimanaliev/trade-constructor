import { useDeferredValue, useMemo, useState } from 'react';
import { count, plural } from '@/engine/format';
import { COUNTRIES, FOCUS, GROUPS, type CountryGroup } from '@/engine/refs';
import { Icon } from '../icons';
import { countryWord, norm } from '../words';
import { useArrows } from './List';

interface Props {
  value: string[];
  onChange(v: string[]): void;
  /** Сколько строк можно выбрать. 1: выбор закрывает список */
  max: number;
  onDone(): void;
  /** Разрешены группы как одно целое */
  unions?: boolean;
  /** Разрешены группы, раскрытые по странам */
  groups?: boolean;
  /** Только группы целиком, без отдельных стран */
  whole?: boolean;
  world?: boolean;
  /** Можно взять весь список стран сразу */
  every?: boolean;
  /** Пустой список значит «все»: подпись этого варианта */
  empty?: string;
  only?: string[];
  /** Страны, которые выбрать нельзя, и почему */
  taken?: string[];
}

/** Выбор одной или нескольких стран: группы, соседи и поиск по всему списку. */
export function Countries({ value, onChange, max, onDone, unions, groups = max > 1, whole, world, every, empty, only, taken = [] }: Props) {
  const [q, setQ] = useState('');
  const query = norm(useDeferredValue(q).trim());
  const nav = useArrows();
  const single = max === 1;
  const has = new Set(value);
  const full = !single && value.length >= max;

  const pick = (t: string) => {
    if (single) {
      onChange([t]);
      return onDone();
    }
    if (t === 'all') return onChange(has.has('all') ? [] : ['all']);
    onChange(has.has(t) ? value.filter((x) => x !== t) : [...value.filter((x) => x !== 'all'), t]);
  };

  const pool = useMemo(() => COUNTRIES.filter((c) => !whole && (!only || only.includes(c.i)) && !taken.includes(c.i)), [only, taken, whole]);
  const found = query ? pool.filter((c) => norm(c.n).includes(query) || norm(c.e).includes(query) || c.i.toLowerCase() === query).sort((a, b) => Number(norm(b.n).startsWith(query)) - Number(norm(a.n).startsWith(query))) : [];
  const near = pool.filter((c) => FOCUS.includes(c.i)).sort((a, b) => FOCUS.indexOf(a.i) - FOCUS.indexOf(b.i));
  const far = pool.filter((c) => !FOCUS.includes(c.i));
  const sets = GROUPS.filter((g) => !only || g.members.every((m) => only.includes(m)));
  const foundSets = query ? sets.filter((g) => norm(g.name).includes(query)) : sets;

  const line = (t: string, label: string, note?: string) => (
    <button key={t} type="button" role="option" data-row className="row" aria-selected={has.has(t)} disabled={full && !has.has(t)} onClick={() => pick(t)}>
      <span className="row-text">
        <span>{label}</span>
        {note && <small>{note}</small>}
      </span>
      <Icon name="check" className="row-check" />
    </button>
  );
  const setRow = (g: CountryGroup) => {
    const n = `${g.members.length} ${plural(g.members.length, 'страна', 'страны', 'стран')}`;
    if (groups && unions && !whole)
      return (
        <div key={g.id} className="row row-split">
          <span className="row-text">
            <span>{g.name}</span>
            <small>{n}</small>
          </span>
          <button type="button" data-row className="chip" aria-pressed={has.has(`g:${g.id}`)} disabled={full && !has.has(`g:${g.id}`)} onClick={() => pick(`g:${g.id}`)}>
            по странам
          </button>
          <button type="button" data-row className="chip" aria-pressed={has.has(`u:${g.id}`)} disabled={full && !has.has(`u:${g.id}`)} onClick={() => pick(`u:${g.id}`)}>
            вместе
          </button>
        </div>
      );
    return line(`${unions ? 'u' : 'g'}:${g.id}`, g.name, n);
  };

  return (
    <div className="picker" {...nav}>
      <label className="find">
        <Icon name="search" />
        <input data-focus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Страна" aria-label="Найти страну" enterKeyHint="done" autoComplete="off" autoCorrect="off" spellCheck={false} />
        {q && (
          <button type="button" className="find-x" aria-label="Очистить" onClick={() => setQ('')}>
            <Icon name="close" size={16} />
          </button>
        )}
      </label>
      {!single && value.length > 0 && (
        <div className="picked">
          {value.map((t) => (
            <button key={t} type="button" className="chip chip-x" onClick={() => onChange(value.filter((x) => x !== t))} aria-label={`Убрать: ${countryWord(t)}`}>
              {countryWord(t)}
              <Icon name="close" size={14} />
            </button>
          ))}
        </div>
      )}
      <div className="list" role="listbox" aria-label="Страны" aria-multiselectable={!single || undefined}>
        {!query && empty && (
          <button type="button" role="option" data-row className="row" aria-selected={!value.length} onClick={() => (onChange([]), onDone())}>
            <span className="row-text">
              <span>{empty}</span>
            </span>
            <Icon name="check" className="row-check" />
          </button>
        )}
        {!query && world && line('world', 'Весь мир')}
        {!query && every && line('all', 'Все страны', count(pool.length, 'страна', 'страны', 'стран'))}
        {(groups || unions) && foundSets.length > 0 && (
          <>
            <div className="list-head">Группы</div>
            {foundSets.map(setRow)}
          </>
        )}
        {query ? (
          <>
            {found.length > 0 && (groups || unions) && foundSets.length > 0 && <div className="list-head">Страны</div>}
            {found.slice(0, 60).map((c) => line(c.i, c.n))}
            {!found.length && !foundSets.length && <p className="list-none">Такой страны в списке нет. Проверьте написание или введите код из трёх букв, например KAZ.</p>}
          </>
        ) : (
          <>
            {near.length > 0 && far.length > 0 && <div className="list-head">СНГ и Китай</div>}
            {near.map((c) => line(c.i, c.n))}
            {far.length > 0 && <div className="list-head">{near.length ? 'Остальные страны' : 'Страны'}</div>}
            {far.map((c) => line(c.i, c.n))}
          </>
        )}
      </div>
      {full && <p className="hint">Выбрано {max}, больше на одном графике не разобрать. Уберите лишнее.</p>}
    </div>
  );
}

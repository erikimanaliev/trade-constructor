import { useDeferredValue, useMemo, useState } from 'react';
import { count } from '@/engine/format';
import { BROADS, CHAPTERS, HEADINGS, LONG_HEADINGS, productLabel } from '@/engine/refs';
import { useNames6 } from '../data';
import { Icon } from '../icons';
import { Segmented } from '../Segmented';
import { norm } from '../words';
import { useArrows } from './List';

interface Props {
  only: string[];
  except: string[];
  onChange(only: string[], except: string[]): void;
  onDone(): void;
  /** Самая подробная разбивка, которая есть в данных */
  deepest?: 2 | 4 | 6;
  single?: boolean;
  max?: number;
  /** Коды длинного ряда: справочник 1992 года */
  long?: boolean;
}

interface Node {
  id: string;
  name: string;
  /** Сколько строк внутри, пусто: глубже идти некуда */
  inside?: string;
}

const chaptersOf = (b: string) => CHAPTERS.filter((c) => c.broad === b);

/** Товары: десять крупных групп, внутри группы ТН ВЭД, внутри позиции и субпозиции. Идём вглубь, как по папкам. */
export function Products({ only, except, onChange, onDone, deepest = 6, single, max = 12, long }: Props) {
  const headings = long ? LONG_HEADINGS : HEADINGS;
  const [mode, setMode] = useState<'only' | 'except'>(except.length && !only.length ? 'except' : 'only');
  const [path, setPath] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const query = norm(useDeferredValue(q).trim());
  const nav = useArrows();
  const list = mode === 'only' ? only : except;
  const at = path[path.length - 1] ?? '';
  const heading = at.length === 4 && !at.startsWith('b:') ? at : null;
  const names6 = useNames6(heading ? heading.slice(0, 2) : /^\d{6}$/.test(query) ? query.slice(0, 2) : null);

  const set = (next: string[]) => (mode === 'only' ? onChange(next, except) : onChange(only, next));
  const pick = (id: string) => {
    if (single) {
      onChange([id], []);
      return onDone();
    }
    // Внутри выбранной группы ничего отдельно не выбираем: меньшее поглощается большим
    const covers = (big: string, small: string) => big !== small && (big.startsWith('b:') ? CHAPTERS.find((c) => c.code === small.slice(0, 2))?.broad === big.slice(2) && !small.startsWith('b:') : small.startsWith(big));
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list.filter((x) => !covers(id, x) && !covers(x, id)), id]);
  };

  const rows: Node[] | null = useMemo(() => {
    const headingsOf = (c: string) => headings.filter((h) => h.code.startsWith(c));
    // У части кодов 1992 года своего названия на сайте нет: показываем название всей позиции
    const sixOf = (h: string) => (headings.find((x) => x.code === h)?.six ?? []).map((id) => ({ id, name: names6?.h6[id]?.[0] ?? productLabel(h) }));
    if (query) {
      const hit = (id: string, name: string) => norm(name).includes(query) || (id.startsWith(query) && /^\d+$/.test(query));
      const six = /^\d{6}$/.test(query) && names6 ? sixOf(query.slice(0, 4)).filter((x) => x.id === query) : [];
      return [
        ...BROADS.filter((b) => hit('', b.name)).map((b) => ({ id: `b:${b.id}`, name: b.name })),
        ...CHAPTERS.filter((c) => hit(c.code, c.name)),
        ...(deepest >= 4 ? headings.filter((h) => hit(h.code, h.name)) : []),
      ]
        .map((x) => ('code' in x ? { id: x.code, name: x.name } : x))
        .concat(deepest >= 6 ? six : [])
        .slice(0, 80);
    }
    if (!at) return BROADS.map((b) => ({ id: `b:${b.id}`, name: b.name, inside: count(chaptersOf(b.id).length, 'группа', 'группы', 'групп') }));
    if (at.startsWith('b:')) return chaptersOf(at.slice(2)).map((c) => ({ id: c.code, name: c.name, inside: deepest >= 4 ? count(headingsOf(c.code).length, 'позиция', 'позиции', 'позиций') : undefined }));
    if (at.length === 2) return headingsOf(at).map((h) => ({ id: h.code, name: h.name, inside: deepest >= 6 ? 'подробнее' : undefined }));
    if (names6 === undefined) return null;
    return sixOf(at);
  }, [query, at, names6, deepest, headings]);

  return (
    <div className="picker" {...nav}>
      {!single && (
        <Segmented
          fill
          size="s"
          label="Как отбирать товары"
          value={mode}
          onChange={(v) => setMode(v as typeof mode)}
          options={[
            { id: 'only', label: only.length ? `Только эти (${only.length})` : 'Только эти' },
            { id: 'except', label: except.length ? `Все, кроме (${except.length})` : 'Все, кроме' },
          ]}
        />
      )}
      <label className="find">
        <Icon name="search" />
        <input data-focus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Товар или код ТН ВЭД" aria-label="Найти товар" enterKeyHint="done" autoComplete="off" spellCheck={false} />
        {q && (
          <button type="button" className="find-x" aria-label="Очистить" onClick={() => setQ('')}>
            <Icon name="close" size={16} />
          </button>
        )}
      </label>
      {!single && list.length > 0 && (
        <div className="picked">
          {list.map((t) => (
            <button key={t} type="button" className="chip chip-x" onClick={() => pick(t)} aria-label={`Убрать: ${productLabel(t)}`}>
              {!t.startsWith('b:') && <span className="code">{t}</span>}
              <span className="chip-text">{productLabel(t)}</span>
              <Icon name="close" size={14} />
            </button>
          ))}
        </div>
      )}
      {!query && at && (
        <button type="button" className="crumb" data-row onClick={() => setPath(path.slice(0, -1))}>
          <Icon name="left" size={18} />
          <span>{productLabel(at)}</span>
        </button>
      )}
      <div className="list" role="listbox" aria-label="Товары" aria-multiselectable={!single || undefined} key={at + query}>
        {!query && !at && mode === 'only' && (
          <button type="button" role="option" data-row className="row" aria-selected={!only.length && !except.length} onClick={() => (onChange([], []), onDone())}>
            <span className="row-text">
              <span>Все товары</span>
            </span>
            <Icon name="check" className="row-check" />
          </button>
        )}
        {rows === null && <p className="list-none">Загружаю названия…</p>}
        {rows?.map((n) => {
          const on = list.includes(n.id);
          const open = !query && n.inside && n.id.length < 6 + (n.id.startsWith('b:') ? 20 : 0);
          return (
            <div key={n.id} className="row-pair">
              <button type="button" role="option" data-row className="row" aria-selected={on} disabled={!single && !on && list.length >= max} onClick={() => pick(n.id)}>
                {!n.id.startsWith('b:') && <span className="code">{n.id}</span>}
                <span className="row-text">
                  <span>{n.name}</span>
                </span>
                <Icon name="check" className="row-check" />
              </button>
              {open && (
                <button type="button" className="row-in" aria-label={`Что внутри: ${n.name}`} title={n.inside} onClick={() => setPath([...path, n.id])}>
                  <Icon name="right" size={18} />
                </button>
              )}
            </div>
          );
        })}
        {rows?.length === 0 && <p className="list-none">Ничего не нашлось. Попробуйте другое слово или код из 2, 4 или 6 цифр.</p>}
      </div>
    </div>
  );
}

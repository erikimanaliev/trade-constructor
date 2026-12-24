import { useState } from 'react';
import type { Note } from '@/engine/outcome';
import type { Swap } from '@/engine/swap';
import { usePossible } from './data';
import { Icon } from './icons';

const ICON = { info: 'info', warn: 'warn', stop: 'stop' } as const;
const RANK = { stop: 0, warn: 1, info: 2 };
const SAY = { info: 'К сведению', warn: 'Осторожно', stop: 'Вывод делать нельзя' };

/** Предупреждения прямо под графиком: заголовки и замены видны всегда, текст по нажатию. Запрет на вывод раскрыт сразу. */
export function Notes({ notes, onSwap }: { notes: Note[]; onSwap?(s: Swap): void }) {
  const list = [...notes].sort((a, b) => RANK[a.level] - RANK[b.level]);
  const possible = usePossible();
  const [flip, setFlip] = useState<Record<string, boolean>>({});
  if (!list.length) return null;
  return (
    <ul className="notes">
      {list.map((n, i) => {
        const swaps = onSwap ? possible(n.swap) : [];
        const open = flip[n.title] ?? (n.level === 'stop');
        return (
          <li key={n.title + i} className="note" data-level={n.level}>
            <button type="button" aria-expanded={open} onClick={() => setFlip({ ...flip, [n.title]: !open })}>
              <Icon name={ICON[n.level]} />
              <span className="sr">{SAY[n.level]}:</span>
              <span className="note-title">{n.title}</span>
              <Icon name="down" size={18} className="turn" />
            </button>
            {open && <p>{n.text}</p>}
            {onSwap && swaps.length > 0 && (
              <div className="note-swap">
                {swaps.map((s) => (
                  <button key={s.label} type="button" className="btn btn-soft btn-small" onClick={() => onSwap(s)}>
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

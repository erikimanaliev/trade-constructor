import { useId, useState } from 'react';
import type { Note } from '@/engine/outcome';
import type { Swap } from '@/engine/swap';
import { usePossible } from './data';
import { Icon } from './icons';
import { noteName } from './noteName';

const ICON = { info: 'info', warn: 'warn', stop: 'stop' } as const;
const RANK = { stop: 0, warn: 1, info: 2 };
const SAY = { info: 'К сведению', warn: 'Осторожно', stop: 'Вывод делать нельзя' };

interface Props {
  notes: Note[];
  onSwap?(s: Swap): void;
}

/**
 * Предупреждения прямо под графиком. Запрет на вывод стоит отдельной строкой и раскрыт сразу.
 * Остальные собраны в одну строку коротких подписей: нажатие открывает под ней полный текст и замену, которую предлагает сайт.
 */
export function Notes({ notes, onSwap }: Props) {
  const list = [...notes].sort((a, b) => RANK[a.level] - RANK[b.level]);
  const stops = list.filter((n) => n.level === 'stop');
  const rest = list.filter((n) => n.level !== 'stop');
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();
  if (!list.length) return null;
  return (
    <section className="notes" aria-label="Предупреждения">
      {stops.map((n, i) => (
        <div key={n.title + i} className="note-stop">
          <button type="button" aria-expanded={!shut[n.title]} onClick={() => setShut({ ...shut, [n.title]: !shut[n.title] })}>
            <Icon name={ICON.stop} />
            <span className="sr">{SAY.stop}:</span>
            <span className="note-title">{n.title}</span>
            <Icon name="down" size={18} className="turn" />
          </button>
          {!shut[n.title] && <p>{n.text}</p>}
          <Swaps list={n.swap} onSwap={onSwap} />
        </div>
      ))}
      {rest.length > 0 && (
        <div className="notes-row">
          {rest.map((n, i) => {
            const on = open === n.title;
            const name = noteName(n.title);
            return [
              <button key={`${n.title}${i}`} type="button" className="note" aria-expanded={on} aria-controls={on ? `${id}${i}` : undefined} onClick={() => setOpen(on ? null : n.title)}>
                <Icon name={ICON[n.level]} size={18} />
                <span className="sr">{SAY[n.level]}:</span>
                <span className="note-name">{name}</span>
              </button>,
              // В разметке текст идёт сразу за своей подписью, а на экране стоит под всей строкой
              on && (
                <div key={`${n.title}${i} text`} id={`${id}${i}`} className="note-text">
                  {name !== n.title && <p className="note-title">{n.title}</p>}
                  <p>{n.text}</p>
                  <Swaps list={n.swap} onSwap={onSwap} />
                </div>
              ),
            ];
          })}
        </div>
      )}
    </section>
  );
}

function Swaps({ list, onSwap }: { list?: Swap[]; onSwap?(s: Swap): void }) {
  const swaps = usePossible()(list);
  if (!onSwap || !swaps.length) return null;
  return (
    <div className="note-swap">
      {swaps.map((s) => (
        <button key={s.label} type="button" className="btn btn-soft btn-small" onClick={() => onSwap(s)}>
          {s.label}
        </button>
      ))}
    </div>
  );
}

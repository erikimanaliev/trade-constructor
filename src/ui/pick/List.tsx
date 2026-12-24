import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons';

export interface Choice<T extends string> {
  id: T;
  label: string;
  what?: ReactNode;
  icon?: IconName;
  disabled?: boolean;
}

/** Стрелки ходят по строкам списка, не попадая в остальные кнопки панели. */
export function useArrows() {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d || !ref.current) return;
    const list = [...ref.current.querySelectorAll<HTMLElement>('[data-row]')].filter((x) => x.offsetParent);
    if (!list.length) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement as HTMLElement);
    list[i < 0 ? (d > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + d))].focus();
  };
  return { ref, onKeyDown };
}

export function List<T extends string>({ value, options, onPick, label }: { value?: T; options: Choice<T>[]; onPick(v: T): void; label: string }) {
  const nav = useArrows();
  return (
    <div className="list" role="listbox" aria-label={label} {...nav}>
      {options.map((o) => (
        <button key={o.id} type="button" role="option" data-row aria-selected={o.id === value} data-focus={o.id === value || undefined} disabled={o.disabled} className="row" onClick={() => onPick(o.id)}>
          {o.icon && <Icon name={o.icon} className="row-icon" />}
          <span className="row-text">
            <span>{o.label}</span>
            {o.what && <small>{o.what}</small>}
          </span>
          <Icon name="check" className="row-check" />
        </button>
      ))}
    </div>
  );
}

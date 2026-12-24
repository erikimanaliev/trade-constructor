import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from './icons';
import { Panel } from './Panel';

interface Props {
  /** Что это за слово: «Партнёр» */
  label: string;
  value: string;
  /** Заголовок панели, если он отличается от подписи */
  title?: string;
  width?: number;
  children(close: () => void): ReactNode;
  foot?(close: () => void): ReactNode;
  disabled?: boolean;
}

/** Слово в предложении, которое можно поменять. Весь конструктор собран из таких слов. */
export function Word({ label, value, title, width, children, foot, disabled }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const toggle = (byKey: boolean) => {
    if (disabled) return;
    setKeyed(byKey);
    setOpen((o) => !o);
  };
  const cut = value.lastIndexOf(' ') + 1;
  return (
    <>
      <span
        ref={ref}
        className="word"
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-disabled={disabled || undefined}
        aria-label={`${label}: ${value}. Изменить`}
        onClick={() => toggle(false)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          toggle(true);
        }}
      >
        <span key={value} className="word-in">
          {value.slice(0, cut)}
          <span className="word-end">
            {value.slice(cut)}
            {!disabled && <Icon name="down" className="word-arrow" />}
          </span>
        </span>
      </span>
      <Panel open={open} onClose={close} anchor={ref} title={title ?? label} width={width} instant={keyed} foot={foot?.(close)}>
        {children(close)}
      </Panel>
    </>
  );
}

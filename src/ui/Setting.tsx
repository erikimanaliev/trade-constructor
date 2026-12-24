import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';
import { Panel } from './Panel';

interface Props {
  label: string;
  value: ReactNode;
  title?: string;
  width?: number;
  disabled?: boolean;
  children(close: () => void): ReactNode;
}

/** Строка настройки: слева что это, справа что выбрано. Нажатие открывает выбор. */
export function Setting({ label, value, title, width = 360, disabled, children }: Props) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="set"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={(e) => {
          setKeyed(e.detail === 0);
          setOpen(!open);
        }}
      >
        <span className="set-label">{label}</span>
        <span className="set-value">{value}</span>
        <Icon name="down" size={16} className="set-arrow" />
      </button>
      <Panel open={open} onClose={close} anchor={ref} title={title ?? label} width={width} instant={keyed} align="end">
        {children(close)}
      </Panel>
    </>
  );
}

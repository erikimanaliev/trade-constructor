import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { PHONE, useLatest, useMedia } from './hooks';
import { Icon } from './icons';

interface Props {
  open: boolean;
  onClose(): void;
  /** Элемент, из которого панель раскрывается */
  anchor: RefObject<HTMLElement | null>;
  title: string;
  width?: number;
  /** Открыта с клавиатуры: появляется сразу, без движения */
  instant?: boolean;
  align?: 'start' | 'end';
  foot?: ReactNode;
  children: ReactNode;
}

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]),a[href],input:not([disabled]),textarea,select,[tabindex="0"]';

/** Меню у слова на большом экране и лист снизу на телефоне: содержимое одно и то же. */
export function Panel({ open, onClose, anchor, title, width = 340, instant, align = 'start', foot, children }: Props) {
  const phone = useMedia(PHONE);
  const [live, setLive] = useState(open);
  const [closing, setClosing] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  const close = useLatest(onClose);
  const id = useId();

  useEffect(() => {
    if (open) {
      setLive(true);
      setClosing(false);
      return;
    }
    if (!live) return;
    setClosing(true);
    const t = setTimeout(() => setLive(false), phone ? 280 : 130);
    return () => clearTimeout(t);
  }, [open, live, phone]);

  const put = useCallback(() => {
    const a = anchor.current;
    const el = box.current;
    if (!a || !el || phone) return;
    const r = a.getClientRects()[0] ?? a.getBoundingClientRect();
    const all = a.getBoundingClientRect();
    const pad = 12;
    const w = Math.min(width, innerWidth - pad * 2);
    const left = Math.max(pad, Math.min(align === 'end' ? all.right - w : r.left - 14, innerWidth - w - pad));
    const below = innerHeight - all.bottom - pad - 8;
    const above = all.top - pad - 8;
    const want = Math.min(el.scrollHeight, 560);
    const down = below >= Math.min(want, 340) || below >= above;
    const x = `${Math.round((align === 'end' ? all.right - 20 : r.left + Math.min(r.width, 60) / 2) - left)}px`;
    setPlace({
      width: w,
      left,
      maxHeight: Math.min(560, down ? below : above),
      ...(down ? { top: all.bottom + 8, transformOrigin: `${x} 0` } : { bottom: innerHeight - all.top + 8, transformOrigin: `${x} 100%` }),
    });
  }, [anchor, phone, width, align]);

  useLayoutEffect(() => {
    if (live) put();
  }, [live, put]);

  useEffect(() => {
    if (!live || closing) return;
    const el = box.current!;
    const back = document.activeElement as HTMLElement | null;
    const first = el.querySelector<HTMLElement>(phone ? '[data-sheet]' : '[data-focus]') ?? el;
    first.focus({ preventScroll: true });
    const out = (e: globalThis.PointerEvent) => {
      const t = e.target as Node;
      if (!el.contains(t) && !anchor.current?.contains(t)) close.current();
    };
    const move = () => put();
    // Escape закрывает и тогда, когда фокус оказался вне листа
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && !el.contains(document.activeElement) && close.current();
    document.addEventListener('keydown', esc);
    document.addEventListener('pointerdown', out, true);
    addEventListener('scroll', move, { passive: true, capture: true });
    addEventListener('resize', move);
    const root = document.documentElement;
    const was = root.style.overflow;
    if (phone) root.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', esc);
      document.removeEventListener('pointerdown', out, true);
      removeEventListener('scroll', move, true);
      removeEventListener('resize', move);
      root.style.overflow = was;
      if (el.contains(document.activeElement) || document.activeElement === document.body) (anchor.current ?? back)?.focus({ preventScroll: true });
    };
  }, [live, closing, phone, anchor, put, close]);

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
    if (e.key !== 'Tab') return;
    const list = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent);
    const [a, z] = [list[0], list[list.length - 1]];
    if (e.shiftKey && (document.activeElement === a || !list.includes(document.activeElement as HTMLElement))) (e.preventDefault(), z?.focus());
    else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a?.focus());
  };

  // Лист тянется за пальцем, вверх с сопротивлением; быстрый смах закрывает и с малого расстояния
  const drag = useRef<{ y: number; t: number; dy: number; id: number } | null>(null);
  const grab = (e: PointerEvent) => {
    if (!phone || drag.current || (e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, t: performance.now(), dy: 0, id: e.pointerId };
    box.current!.style.transition = 'none';
  };
  const pull = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.dy = e.clientY - d.y;
    box.current!.style.transform = `translateY(${d.dy > 0 ? d.dy : -Math.sqrt(-d.dy) * 2}px)`;
  };
  const drop = (e: PointerEvent) => {
    const d = drag.current;
    const el = box.current;
    if (!d || !el || d.id !== e.pointerId) return;
    drag.current = null;
    el.style.transition = '';
    const speed = d.dy / Math.max(1, performance.now() - d.t);
    if (d.dy > el.offsetHeight * 0.35 || (d.dy > 12 && speed > 0.4)) onClose();
    requestAnimationFrame(() => (el.style.transform = ''));
  };

  if (!live) return null;
  return createPortal(
    <>
      {phone && <div className="scrim" data-closing={closing || undefined} onClick={onClose} />}
      <div
        ref={box}
        id={id}
        className={phone ? 'sheet' : 'pop'}
        style={phone ? undefined : place}
        role="dialog"
        aria-modal={phone || undefined}
        aria-label={title}
        tabIndex={-1}
        data-closing={closing || undefined}
        data-instant={instant || undefined}
        onKeyDown={keys}
      >
        {phone && (
          <div className="sheet-head" onPointerDown={grab} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop}>
            <span className="sheet-grip" />
            <h3 data-sheet tabIndex={-1}>
              {title}
            </h3>
            <button type="button" className="round" aria-label="Закрыть" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        )}
        <div className="panel-body">{children}</div>
        {foot && <div className="panel-foot">{foot}</div>}
      </div>
    </>,
    document.body,
  );
}

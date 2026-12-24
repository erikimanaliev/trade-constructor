import gsap from 'gsap';
import { useLayoutEffect, useRef } from 'react';
import { calm } from './hooks';

/** Число, которое перекатывается к новому значению. Текст в DOM всегда настоящий. */
export function Roll({ value, text, className }: { value: number; text(v: number): string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const cur = useRef(value);
  useLayoutEffect(() => {
    const el = ref.current!;
    const from = cur.current;
    if (!Number.isFinite(value) || !Number.isFinite(from) || from === value || calm() || document.hidden) {
      cur.current = value;
      el.textContent = text(value);
      return;
    }
    const st = { v: from };
    const t = gsap.to(st, {
      v: value,
      duration: 0.6,
      ease: 'power3.out',
      onUpdate: () => {
        cur.current = st.v;
        el.textContent = text(st.v);
      },
      onComplete: () => {
        cur.current = value;
        el.textContent = text(value);
      },
    });
    return () => void t.kill();
  });
  return <span ref={ref} className={className} />;
}

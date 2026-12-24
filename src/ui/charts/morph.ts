import gsap from 'gsap';
import { useLayoutEffect, useRef } from 'react';
import { calm } from '../hooks';

/** Всё, что движется на графике, это наборы чисел под именами. */
export type Shape = Map<string, number[]>;

/**
 * Плавно ведёт график от того, что сейчас на экране, к новому состоянию. Прервать можно в любой миг:
 * следующее движение начнётся с текущего положения. DOM обновляется напрямую, без перерисовки React.
 */
export function useMorph(target: Shape, draw: (s: Shape) => void, adapt: (old: Shape) => Shape, opts: { still: string; duration?: number; ready: boolean }) {
  const cur = useRef<Shape>(new Map());
  const frame = useRef('');
  useLayoutEffect(() => {
    if (!opts.ready) return;
    const put = (s: Shape) => {
      cur.current = s;
      draw(s);
    };
    const jump = !cur.current.size || frame.current !== opts.still || calm();
    frame.current = opts.still;
    if (jump) return put(target);
    const from = adapt(cur.current);
    const st = { p: 0 };
    const step = () => {
      const out: Shape = new Map();
      for (const [k, to] of target) {
        const a = from.get(k);
        out.set(k, a ? to.map((v, i) => (Number.isFinite(a[i]) && Number.isFinite(v) ? a[i] + (v - a[i]) * st.p : v)) : to);
      }
      put(out);
    };
    step();
    const tween = gsap.to(st, { p: 1, duration: opts.duration ?? 0.7, ease: 'power3.inOut', onUpdate: step, onComplete: () => put(target) });
    return () => void tween.kill();
    // draw и adapt пересоздаются на каждый показ, а смысл несёт только target
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, opts.ready, opts.still]);
}

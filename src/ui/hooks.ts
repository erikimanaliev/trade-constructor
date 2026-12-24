import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

const queries = new Map<string, MediaQueryList>();
const mq = (q: string) => {
  let m = queries.get(q);
  if (!m) queries.set(q, (m = matchMedia(q)));
  return m;
};

export function useMedia(q: string): boolean {
  return useSyncExternalStore(
    useCallback(
      (cb) => {
        mq(q).addEventListener('change', cb);
        return () => mq(q).removeEventListener('change', cb);
      },
      [q],
    ),
    () => mq(q).matches,
  );
}

export const PHONE = '(max-width: 679px)';
export const calm = () => mq('(prefers-reduced-motion: reduce)').matches;

/** Ширина блока в пикселях. До первого измерения 0. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(Math.round(el.clientWidth));
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Становится true, когда загрузились шрифты: после этого надписи измеряем заново. */
export function useFonts(): boolean {
  const [ok, set] = useState(() => document.fonts.status === 'loaded');
  useEffect(() => {
    if (ok) return;
    let live = true;
    document.fonts.ready.then(() => live && set(true));
    return () => void (live = false);
  }, [ok]);
  return ok;
}

let ctx: CanvasRenderingContext2D | null = null;
const cache = new Map<string, number>();
export function textWidth(text: string, size = 13, weight = 400): number {
  const key = `${size}|${weight}|${text}`;
  const old = cache.get(key);
  if (old !== undefined) return old;
  ctx ??= document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * size * 0.56;
  ctx.font = `${weight} ${size}px 'Golos Text Variable', Arial, sans-serif`;
  const w = ctx.measureText(text).width;
  if (document.fonts.status === 'loaded') cache.set(key, w);
  return w;
}

/** Укорачивает надпись до нужной ширины, по возможности по границе слова. */
export function clip(text: string, max: number, size = 13, weight = 400): string {
  if (textWidth(text, size, weight) <= max) return text;
  let lo = 1;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (textWidth(`${text.slice(0, mid).trimEnd()}…`, size, weight) <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

export function useLatest<T>(v: T): RefObject<T> {
  const r = useRef(v);
  useLayoutEffect(() => {
    r.current = v;
  });
  return r;
}

/** Показался ли блок на экране. Один раз и навсегда. */
export function useSeen<T extends Element>(margin = '-80px'): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, set] = useState(false);
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && set(true), { rootMargin: margin });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen, margin]);
  return [ref, seen];
}

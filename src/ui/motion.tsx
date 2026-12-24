import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import { useRef, type ReactNode } from 'react';
import { calm } from './hooks';

gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText);
export { gsap, SplitText, useGSAP };

/** Название страницы встаёт на место построчно, как на главной. */
export function Title({ children }: { children: string }) {
  const el = useRef<HTMLHeadingElement>(null);
  useGSAP(() => {
    if (calm()) return;
    gsap.from(SplitText.create(el.current, { type: 'lines' }).lines, { y: 28, opacity: 0, duration: 0.9, stagger: 0.08, ease: 'expo.out' });
  });
  return (
    <h1 ref={el} className="title">
      {children}
    </h1>
  );
}

/** Заголовок раздела встаёт на место один раз, когда до него долистали. */
export function Rise({ children, className }: { children: ReactNode; className?: string }) {
  const el = useRef<HTMLHeadingElement>(null);
  useGSAP(() => {
    if (calm()) return;
    gsap.from(el.current, { y: 28, opacity: 0, duration: 0.9, ease: 'expo.out', scrollTrigger: { trigger: el.current, start: 'top 92%', once: true } });
  });
  return (
    <h2 ref={el} className={className}>
      {children}
    </h2>
  );
}

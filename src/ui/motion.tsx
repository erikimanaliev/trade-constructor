import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import { useRef, type CSSProperties, type ReactNode } from 'react';
import { calm } from './hooks';

gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText);
export { gsap, SplitText, useGSAP };

/** Чертёжная сетка плаката: колонки с зазором и строки в клетку. */
export const Grid = () => (
  <div className="poster-grid" aria-hidden="true">
    <div className="poster-cols">
      {Array.from({ length: 12 }, (_, i) => (
        <i key={i} />
      ))}
    </div>
    <div className="poster-rows" />
  </div>
);

/** Название страницы: одно крупное слово стоит на линии сетки, как на главной. */
export function Title({ children }: { children: string }) {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (calm()) return;
      const word = SplitText.create('.title-word', { type: 'words,chars', mask: 'chars', charsClass: 'poster-char' });
      gsap
        .timeline()
        .from('.poster-cols i', { scaleY: 0, duration: 0.7, stagger: 0.018, ease: 'power3.inOut' }, 0)
        .from('.poster-rows', { clipPath: 'inset(0 100% 0 0)', duration: 0.8, ease: 'power3.inOut' }, 0)
        .from(word.chars, { yPercent: 105, duration: 0.8, stagger: 0.018, ease: 'expo.out' }, 0.12);
    },
    { scope: root },
  );
  return (
    <div ref={root} className="title">
      {/* Кегль подбирается по числу букв: короткое слово крупнее, длинное не вылезает за сетку */}
      <div className="title-in" style={{ '--len': children.length } as CSSProperties}>
        <Grid />
        <h1 className="title-word">{children}</h1>
      </div>
    </div>
  );
}

/** Заголовок раздела: строки поднимаются из-под линии один раз, когда до него долистали. */
export function Rise({ children, className }: { children: ReactNode; className?: string }) {
  const el = useRef<HTMLHeadingElement>(null);
  useGSAP(() => {
    if (calm()) return;
    SplitText.create(el.current, {
      type: 'lines',
      mask: 'lines',
      linesClass: 'rise',
      autoSplit: true,
      onSplit: (s) => gsap.from(s.lines, { yPercent: 110, duration: 0.9, stagger: 0.07, ease: 'expo.out', scrollTrigger: { trigger: el.current, start: 'top 90%', once: true } }),
    });
  });
  return (
    <h2 ref={el} className={className}>
      {children}
    </h2>
  );
}

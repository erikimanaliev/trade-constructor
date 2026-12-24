import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import { useRef } from 'react';
import cargo from '@/assets/cargo.webp';
import shadow from '@/assets/cargo-shadow.webp';
import { INDICATORS } from '@/engine/catalog';
import { plural } from '@/engine/format';
import { PRESETS } from '@/presets';
import { useBaci } from '@/ui/data';
import { calm } from '@/ui/hooks';

gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText);

/** Первый экран как плакат: два слова, сетка и один красный предмет. */
export function Poster() {
  const root = useRef<HTMLElement>(null);
  const years = useBaci()?.years ?? [2012, 2024];

  // Одна сцена при открытии: сетка чертится, буквы встают на линии, контейнер опускается на место.
  useGSAP(
    () => {
      if (calm()) return;
      const words = SplitText.create('.poster-word', { type: 'chars', mask: 'chars', charsClass: 'poster-char' });
      gsap
        .timeline({ defaults: { ease: 'expo.out' } })
        .from('.poster-cols i', { scaleY: 0, duration: 1.1, stagger: 0.025, ease: 'power3.inOut' }, 0)
        .from('.poster-rows', { clipPath: 'inset(0 100% 0 0)', duration: 1.2, ease: 'power3.inOut' }, 0.05)
        .from(words.chars, { yPercent: 105, duration: 1, stagger: 0.028 }, 0.3)
        .from('.cargo-box', { y: -190, duration: 1.5, ease: 'power3.out' }, 0.35)
        .from('.cargo-box', { opacity: 0, duration: 0.35, ease: 'none' }, 0.35)
        .from('.cargo-shadow', { opacity: 0, scale: 0.86, duration: 1.5, ease: 'power3.out' }, 0.35)
        .from('.poster-late', { opacity: 0, duration: 0.6, stagger: 0.07, ease: 'power1.out' }, 1);

      // При прокрутке слова расходятся, как створки, а груз отстаёт от страницы
      const scrub = { trigger: root.current, start: 'top top', end: 'bottom top', scrub: 0.6 };
      gsap.to('.poster-a', { xPercent: 9, ease: 'none', scrollTrigger: scrub });
      gsap.to('.poster-b', { xPercent: -9, ease: 'none', scrollTrigger: scrub });
      gsap.to('.cargo', { yPercent: 14, ease: 'none', scrollTrigger: scrub });
    },
    { scope: root },
  );

  return (
    <section ref={root} className="wrap poster">
      <div className="poster-in">
        <div className="poster-grid" aria-hidden="true">
          <div className="poster-cols">
            {Array.from({ length: 12 }, (_, i) => (
              <i key={i} />
            ))}
          </div>
          <div className="poster-rows" />
        </div>
        <h1 aria-label="Внешняя торговля">
          <span className="poster-a" aria-hidden="true">
            <span className="poster-word">внешняя</span>
          </span>
          <span className="poster-b" aria-hidden="true">
            <span className="poster-word">торговля</span>
          </span>
        </h1>
        <div className="cargo" aria-hidden="true">
          <img className="cargo-shadow" src={shadow} alt="" width={900} height={558} />
          <img className="cargo-box" src={cargo} alt="" width={1400} height={868} fetchPriority="high" />
        </div>
        <ul className="poster-facts">
          <li className="poster-late">
            {INDICATORS.length} {plural(INDICATORS.length, 'показатель', 'показателя', 'показателей')}
          </li>
          <li className="poster-late">
            {PRESETS.length} {plural(PRESETS.length, 'готовый расчёт', 'готовых расчёта', 'готовых расчётов')}
          </li>
          <li className="poster-late">
            данные {years[0]}–{years[1]}
          </li>
        </ul>
        <div className="poster-text">
          <p className="poster-late">
            <span>Считайте показатели и модели внешней торговли на открытых данных. Без кода, с формулами и источниками.</span>
          </p>
          {/* Обёртка: у самой кнопки свой CSS-переход, он спорил бы с GSAP */}
          <div className="poster-late">
            <a className="btn btn-main" href="#/k">
              Открыть конструктор
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

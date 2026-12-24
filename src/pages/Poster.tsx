import { useRef } from 'react';
import cargo from '@/assets/cargo.webp';
import shadow from '@/assets/cargo-shadow.webp';
import { INDICATORS } from '@/engine/catalog';
import { plural } from '@/engine/format';
import { PRESETS } from '@/presets';
import { useBaci } from '@/ui/data';
import { calm } from '@/ui/hooks';
import { Grid, gsap, SplitText, useGSAP } from '@/ui/motion';

/** Первый экран как плакат: два слова, сетка и один красный предмет. */
export function Poster() {
  const root = useRef<HTMLElement>(null);
  const years = useBaci()?.years ?? [2012, 2024];

  // Одна сцена при открытии: сетка чертится, контейнер въезжает по полу, и верхнее слово встаёт на его крышу.
  useGSAP(
    () => {
      if (calm()) return;
      const split = (el: string) => SplitText.create(el, { type: 'chars', mask: 'chars', charsClass: 'poster-char' }).chars;
      const top = split('.poster-a .poster-word');
      const floor = split('.poster-b .poster-word');
      gsap
        .timeline({ defaults: { ease: 'expo.out' } })
        .from('.poster-cols i', { scaleY: 0, duration: 1.1, stagger: 0.025, ease: 'power3.inOut' }, 0)
        .from('.poster-rows', { clipPath: 'inset(0 100% 0 0)', duration: 1.2, ease: 'power3.inOut' }, 0.05)
        .from('.cargo-box, .cargo-shadow', { xPercent: 26, duration: 1.4, ease: 'power3.out' }, 0.25)
        .from('.cargo-box, .cargo-shadow', { opacity: 0, duration: 0.4, ease: 'none' }, 0.25)
        .from(floor, { yPercent: 105, duration: 1, stagger: 0.028 }, 0.3)
        .from(top, { yPercent: 105, duration: 1, stagger: 0.028 }, 0.75)
        .from('.poster-late', { opacity: 0, duration: 0.6, stagger: 0.07, ease: 'power1.out' }, 1);

      // При прокрутке слова расходятся, как створки. Верхнее стоит на грузе и едет вместе с ним
      const scrub = { trigger: root.current, start: 'top top', end: 'bottom top', scrub: 0.6 };
      const shift = () => root.current!.clientWidth * 0.05;
      gsap.to(['.poster-a', '.cargo'], { x: shift, ease: 'none', scrollTrigger: scrub });
      gsap.to('.poster-b', { x: () => -shift(), ease: 'none', scrollTrigger: scrub });
    },
    { scope: root },
  );

  return (
    <section ref={root} className="wrap poster">
      <div className="poster-in">
        <Grid />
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
          <img className="cargo-box" src={cargo} alt="" width={900} height={558} fetchPriority="high" />
        </div>
        <ul className="poster-facts">
          <li className="poster-late">
            <span>
              {INDICATORS.length} {plural(INDICATORS.length, 'показатель', 'показателя', 'показателей')}
            </span>
          </li>
          <li className="poster-late">
            <span>
              {PRESETS.length} {plural(PRESETS.length, 'готовый расчёт', 'готовых расчёта', 'готовых расчётов')}
            </span>
          </li>
          <li className="poster-late">
            <span>
              данные {years[0]}–{years[1]}
            </span>
          </li>
        </ul>
        <div className="poster-text">
          <p className="poster-late">
            <span>Считайте показатели и модели внешней торговли на открытых данных. Без кода, с формулами и источниками.</span>
          </p>
          {/* Обёртка: у самой кнопки свой CSS-переход, он спорил бы с GSAP */}
          <div className="poster-late poster-go">
            <a className="btn btn-main" href="#/k">
              Открыть конструктор
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

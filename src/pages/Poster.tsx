import { useRef } from 'react';
import cargo from '@/assets/cargo.webp';
import shadow from '@/assets/cargo-shadow.webp';
import { INDICATORS } from '@/engine/catalog';
import { plural } from '@/engine/format';
import { calm } from '@/ui/hooks';
import { Icon } from '@/ui/icons';
import { gsap, SplitText, useGSAP } from '@/ui/motion';

/** Первый экран: фраза, одна красная кнопка и контейнер, который стоит сам по себе. */
export function Poster() {
  const root = useRef<HTMLElement>(null);

  // Спокойная сцена при открытии: строки и кнопка встают на место, контейнер подъезжает справа.
  // Двигаются только обёртки и прозрачность, поэтому кнопку можно нажать в любой момент.
  useGSAP(
    () => {
      if (calm()) return;
      const lines = SplitText.create('.poster h1', { type: 'lines' }).lines;
      gsap
        .timeline({ defaults: { ease: 'expo.out', duration: 1.1 } })
        .from(lines, { y: 34, opacity: 0, stagger: 0.09 }, 0.05)
        .from('.poster-late', { y: 22, opacity: 0, stagger: 0.1 }, 0.35)
        .from('.cargo-in', { x: 90, duration: 1.7, ease: 'power3.out' }, 0.1)
        .from('.cargo-in', { opacity: 0, duration: 0.7, ease: 'power1.out' }, 0.1);
      // При прокрутке контейнер чуть отстаёт от текста
      gsap.to('.cargo', { yPercent: 9, ease: 'none', scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom top', scrub: 0.8 } });
    },
    { scope: root },
  );

  return (
    <section ref={root} className="wrap poster">
      <div className="poster-text">
        <h1>Посчитайте внешнюю торговлю любой страны</h1>
        <p className="poster-late">
          {INDICATORS.length} {plural(INDICATORS.length, 'показатель', 'показателя', 'показателей')} и готовые модели на открытых данных. Без кода, с формулами и источниками.
        </p>
        {/* Обёртка: у самой кнопки свой CSS-переход, он спорил бы с GSAP */}
        <div className="poster-late">
          <a className="btn btn-go btn-big" href="#/k">
            Открыть конструктор
            <Icon name="right" size={22} />
          </a>
        </div>
      </div>
      <div className="cargo" aria-hidden="true">
        <div className="cargo-in">
          <img className="cargo-shadow" src={shadow} alt="" width={1500} height={930} />
          <img src={cargo} alt="" width={1500} height={930} fetchPriority="high" />
        </div>
      </div>
    </section>
  );
}

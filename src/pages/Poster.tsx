import { useRef } from 'react';
import cargo from '@/assets/cargo.webp';
import shadow from '@/assets/cargo-shadow.webp';
import { INDICATORS } from '@/engine/catalog';
import { plural } from '@/engine/format';
import { calm } from '@/ui/hooks';
import { Icon } from '@/ui/icons';
import { gsap, SplitText, useGSAP } from '@/ui/motion';
import { crane, words } from './posterScene';

/** Первый экран: фраза, одна красная кнопка и контейнер, который стоит сам по себе. */
export function Poster() {
  const root = useRef<HTMLElement>(null);

  // Двигаются только сдвиг и прозрачность, поэтому кнопку можно нажать в любой момент
  useGSAP(
    (_, contextSafe) => {
      if (calm()) return;
      const el = root.current!;
      const get = (q: string) => el.querySelector(q)!;
      const phone = innerWidth < 860;
      const split = SplitText.create(get('h1'), { type: 'lines', mask: 'lines', linesClass: 'ln' });
      const text = words(split.lines, get('.poster-text > p'), get('.poster-act')).eventCallback('onComplete', () => split.revert());

      // На компьютере груз приходит из-за верхнего края окна, на телефоне из светлой дымки под кнопкой
      const stage = get('.cargo-in').getBoundingClientRect();
      const lift = phone ? stage.height * 0.68 : Math.max(360, stage.top + scrollY + stage.height * 0.82);
      const box = get('.cargo-box') as HTMLImageElement;
      const load = crane({ rig: get('.cargo-rig'), box, shadow: get('.cargo-shadow'), ropes: get('.cargo-ropes g') }, lift).pause(0);

      const still = import.meta.env.VITE_DRAFT && new URLSearchParams(location.search).get('t');
      if (still) (text.pause(+still), load.pause(+still));
      else {
        const go = contextSafe!(() => void load.play());
        box.decode().then(go, go);
      }

      // При прокрутке контейнер спокойно уезжает и уступает место графику
      gsap.to(get('.cargo'), { xPercent: phone ? 24 : 42, yPercent: 8, ease: 'power1.in', scrollTrigger: { trigger: el, start: 'top top', end: 'bottom 12%', scrub: 0.8 } });
    },
    { scope: root },
  );

  return (
    <section ref={root} className="wrap poster">
      <div className="poster-text">
        <h1>Посчитайте внешнюю торговлю любой страны</h1>
        <p>
          {INDICATORS.length} {plural(INDICATORS.length, 'показатель', 'показателя', 'показателей')} и готовые модели на открытых данных. Без кода, с формулами и источниками.
        </p>
        {/* Обёртка: у самой кнопки свой CSS-переход, он спорил бы с GSAP */}
        <div className="poster-act">
          <a className="btn btn-go btn-big" href="#/k">
            Открыть конструктор
            <Icon name="right" size={22} />
          </a>
        </div>
      </div>
      <div className="cargo" aria-hidden="true">
        <div className="cargo-in">
          <img className="cargo-shadow" src={shadow} alt="" width={1500} height={930} />
          <div className="cargo-rig">
            <img className="cargo-box" src={cargo} alt="" width={1500} height={930} fetchPriority="high" />
            {/* Тросы к четырём верхним углам; без анимации их не видно */}
            <svg className="cargo-ropes" viewBox="0 0 1500 930">
              <g>
                <path d="M745-330V-2400M745-330 277 263M745-330 447 322M745-330 1027 191M745-330 1232 235" />
                <circle cx="745" cy="-330" r="13" />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </section>
  );
}

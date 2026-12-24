import { useRef } from 'react';
import cargo from '@/assets/cargo.webp';
import shadow from '@/assets/cargo-shadow.webp';
import { INDICATORS } from '@/engine/catalog';
import { plural } from '@/engine/format';
import { calm } from '@/ui/hooks';
import { Icon } from '@/ui/icons';
import { gsap, SplitText, useGSAP } from '@/ui/motion';
import { crane, words } from './posterScene';
import { drawRig, PIVOT, slings } from './ropes';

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
      const place = get('.cargo-in') as HTMLElement;
      const stage = place.getBoundingClientRect();
      const unit = stage.width / 1500;
      const above = (stage.top + scrollY) / unit;
      const lift = phone ? 930 * 0.68 : Math.max(580, above + 930 * 0.82);
      const box = get('.cargo-box') as HTMLImageElement;
      box.style.transformOrigin = `${PIVOT.x / 15}% ${PIVOT.y / 9.3}%`;

      // Холст для тросов живёт только пока идёт сцена
      const canvas = document.createElement('canvas');
      const top = phone ? 0 : -Math.max(0, above);
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.className = 'cargo-ropes';
      canvas.width = Math.round(stage.width * dpr);
      canvas.height = Math.round((400 - top) * unit * dpr);
      canvas.style.cssText = `top:${top * unit}px;width:${stage.width}px;height:${canvas.height / dpr}px`;
      place.append(canvas);
      const c = canvas.getContext('2d')!;
      // Крюк виден под шапкой сайта, но не ложится на контейнер
      const sim = slings(lift, phone ? -260 : Math.max(-330, Math.min(-90, 64 / unit + 60 - above)));

      const load = crane(get('.cargo-shadow'), lift, (p, t) => {
        box.style.transform = `translate3d(0,${p.y * unit}px,0) rotate(${p.tilt}rad) translateY(${(1 - p.press) * (738 - PIVOT.y) * unit}px) scaleY(${p.press})`;
        sim.to(t);
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, canvas.width, canvas.height);
        c.scale(unit * dpr, unit * dpr);
        c.translate(0, -top);
        drawRig(c, sim, lift, top);
      }).pause(0);
      const done = () => {
        canvas.remove();
        box.style.transform = '';
      };
      load.eventCallback('onComplete', done);
      box.style.transform = `translate3d(0,${-lift * unit}px,0)`;

      const still = import.meta.env.VITE_DRAFT && new URLSearchParams(location.search).get('t');
      if (still) (text.pause(+still), load.pause(+still, false));
      else {
        const go = contextSafe!(() => void load.play());
        box.decode().then(go, go);
      }

      // При прокрутке контейнер спокойно уезжает и уступает место графику
      gsap.to(get('.cargo'), { xPercent: phone ? 24 : 42, yPercent: 8, ease: 'power1.in', scrollTrigger: { trigger: el, start: 'top top', end: 'bottom 12%', scrub: 0.8 } });
      return done;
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
          <img className="cargo-box" src={cargo} alt="" width={1500} height={930} fetchPriority="high" />
        </div>
      </div>
    </section>
  );
}

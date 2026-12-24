import { useRef } from 'react';
import cargo from '@/assets/cargo.webp';
import shadow from '@/assets/cargo-shadow.webp';
import rig from '@/assets/rig.webp';
import { INDICATORS } from '@/engine/catalog';
import { plural } from '@/engine/format';
import { calm } from '@/ui/hooks';
import { Icon } from '@/ui/icons';
import { gsap, SplitText, useGSAP } from '@/ui/motion';
import { aim, crane, follow, OUT, rewind, words } from './posterScene';
import { drawRig, GONE, PIVOT, slings } from './ropes';

/** Груз, стропы и их связь с прокруткой при нынешнем размере экрана. */
function scene(el: HTMLElement, art: HTMLImageElement, intro: { t: number }) {
  const get = (q: string) => el.querySelector<HTMLElement>(q)!;
  const phone = innerWidth < 860;
  const [lane, cargo, place, box] = ['.cargo-lane', '.cargo', '.cargo-in', '.cargo-box'].map(get);
  cargo.style.top = '';
  const rect = cargo.getBoundingClientRect();
  const y = rect.top + scrollY;
  const unit = place.offsetWidth / 1500;

  // На компьютере груз приходит из-за верхнего края окна, на телефоне из светлой дымки под кнопкой
  const above = (y + place.offsetTop) / unit;
  const lift = phone ? 930 * 0.68 : Math.max(580, above + 930 * 0.82);
  box.style.transformOrigin = `${PIVOT.x / 15}% ${PIVOT.y / 9.3}%`;

  const canvas = document.createElement('canvas');
  const top = phone ? 0 : -Math.max(0, above);
  // Не меньше двух точек на пиксель: иначе проволоки троса рябят на обычном экране
  const dpr = Math.max(2, Math.min(3, devicePixelRatio || 1));
  canvas.className = 'cargo-ropes';
  canvas.width = Math.round(place.offsetWidth * dpr);
  canvas.height = Math.round((400 - top) * unit * dpr);
  canvas.style.cssText = `top:${top * unit}px;width:${place.offsetWidth}px;height:${canvas.height / dpr}px`;
  place.append(canvas);
  const c = canvas.getContext('2d')!;
  // Крюк виден под шапкой сайта, но не ложится на контейнер
  const sim = slings(lift, phone ? -260 : Math.max(-330, Math.min(-90, 64 / unit + 90 - above)));

  const load = crane(get('.cargo-shadow'), lift, (p, t) => {
    box.style.transform = t < OUT ? `translate3d(0,${p.y * unit}px,0) rotate(${p.tilt}rad) translateY(${(1 - p.press) * (738 - PIVOT.y) * unit}px) scaleY(${p.press})` : '';
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    // Лист не загрузился: контейнер двигается без тросов
    if (t >= OUT || !art.naturalWidth) return;
    c.imageSmoothingQuality = 'high';
    c.scale(unit * dpr, unit * dpr);
    c.translate(0, -top);
    drawRig(c, art, sim.at(t), lift, top);
  }).pause(0);

  // Пока кран спускается и цепляет груз, контейнер стоит на экране на месте, а страница листается (position: sticky)
  const room = lane.getBoundingClientRect().bottom - rect.bottom;
  if (!phone) cargo.style.top = `${y}px`;
  const hold = phone ? 170 : Math.max(140, room);
  // На низком экране контейнер сначала должен показаться целиком
  const start = Math.max(0, y + rect.height - innerHeight);
  const goal = () => aim(scrollY - start, hold);
  const roll = { p: goal(), v: 0 };
  const show = () => void load.time(Math.min(intro.t, rewind(roll.p)), false);
  const tick = (_: number, ms: number) => {
    const to = goal();
    if (to === roll.p && !roll.v) return;
    follow(roll, to, ms / 1000);
    show();
  };
  gsap.ticker.add(tick);
  load.time(0.001, false);
  show();
  return {
    show,
    end() {
      gsap.ticker.remove(tick);
      load.revert();
      canvas.remove();
      box.style.transform = cargo.style.top = '';
    },
  };
}

/** Первый экран: фраза, одна красная кнопка и контейнер, который стоит сам по себе. */
export function Poster() {
  const root = useRef<HTMLElement>(null);

  // Двигаются только сдвиг и прозрачность, поэтому кнопку можно нажать в любой момент
  useGSAP(
    (_, contextSafe) => {
      if (calm()) return;
      const el = root.current!;
      const get = <T extends Element = HTMLElement>(q: string) => el.querySelector<T>(q)!;
      const split = SplitText.create(get('h1'), { type: 'lines', mask: 'lines', linesClass: 'ln' });
      const text = words(split.lines, get('.poster-text > p'), get('.poster-act')).eventCallback('onComplete', () => split.revert());
      const still = import.meta.env.VITE_DRAFT && new URLSearchParams(location.search).get('t');
      if (still) text.pause(+still);

      const box = get<HTMLImageElement>('.cargo-box');
      const art = new Image();
      art.src = rig;
      /** Секунда сцены открытия. Прокрутка мотает ту же сцену назад: кран приходит, цепляет груз и уносит. */
      const intro = { t: 0 };
      let stage = scene(el, art, intro);
      const go = contextSafe!(() => {
        if (still) return ((intro.t = +still), stage.show());
        gsap.to(intro, { t: GONE, duration: GONE * 1.35, ease: 'none', onUpdate: () => stage.show() });
      });
      Promise.allSettled([box.decode(), art.decode()]).then(go);

      // Размер экрана поменялся: сцена собирается заново на том же месте
      let size = `${el.offsetWidth} ${el.offsetHeight}`;
      const watch = new ResizeObserver(() => {
        const now = `${el.offsetWidth} ${el.offsetHeight}`;
        if (now === size) return;
        size = now;
        stage.end();
        stage = scene(el, art, intro);
      });
      watch.observe(el);
      return () => (watch.disconnect(), stage.end());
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
      <div className="cargo-lane" aria-hidden="true">
        <div className="cargo">
          <div className="cargo-in">
            <img className="cargo-shadow" src={shadow} alt="" width={1500} height={930} />
            <img className="cargo-box" src={cargo} alt="" width={1500} height={930} fetchPriority="high" />
          </div>
        </div>
      </div>
    </section>
  );
}

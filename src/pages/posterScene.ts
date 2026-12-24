import gsap from 'gsap';

/**
 * Сцена открытия главной: кран опускает контейнер на тросах, строки заголовка выходят из-под маски, последней встаёт кнопка.
 * Здесь только время и кривые, без разметки: по этому же коду собирается ролик для просмотра.
 */
export const LAND = 1.2;

/** Груз на длинном тросе: качнулся туда и обратно и затих к моменту касания. */
const sway = (p: number) => 1 - Math.cos(p * Math.PI * 2.5) * (1 - p) ** 2;
/** Тень собирается, только когда груз уже близко к земле. */
const near = (p: number) => (1 - (1 - p) ** 3) ** 9;

type T = gsap.TweenTarget;

/** Последнюю строку глаз ждёт меньше, чем первую: промежутки сокращаются. */
const STEP = [0, 0.11, 0.2, 0.27, 0.33, 0.38];

export function words(lines: object[], note: T, button: T) {
  const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
  lines.forEach((l, i) => tl.fromTo(l, { yPercent: 118 }, { yPercent: 0, duration: 0.95 }, 0.1 + (STEP[i] ?? 0.42)));
  return tl.fromTo(note, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8 }, 0.55).fromTo(button, { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8 }, 0.75);
}

export function crane(p: { rig: T; box: T; shadow: T; ropes: T }, lift: number) {
  return gsap
    .timeline()
    .fromTo(p.rig, { y: -lift }, { y: 0, duration: LAND, ease: 'power2.out' }, 0)
    .fromTo(p.rig, { rotation: 1.5 }, { rotation: 0, duration: LAND, ease: sway }, 0)
    .fromTo(p.shadow, { opacity: 0, scale: 1.2 }, { opacity: 1, scale: 1, duration: LAND, ease: near }, 0)
    // Вес: корпус чуть проседает на рессоре и отпускает
    .fromTo(p.box, { scaleY: 1 }, { scaleY: 0.984, duration: 0.1, ease: 'sine.out' }, LAND - 0.05)
    .to(p.box, { scaleY: 1, duration: 0.4, ease: 'power3.out' }, LAND + 0.05)
    // Тросы отцеплены и уходят вверх
    .fromTo(p.ropes, { y: 0 }, { y: -1000, duration: 0.55, ease: 'power2.in' }, LAND + 0.03)
    .fromTo(p.ropes, { opacity: 1 }, { opacity: 0, duration: 0.25, ease: 'none' }, LAND + 0.33);
}

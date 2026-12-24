import gsap from 'gsap';
import { GONE, LAND, pose, type Pose } from './ropes';

/**
 * Сцена открытия главной: кран опускает контейнер на стропах, строки заголовка выходят из-под маски, последней встаёт кнопка.
 * Здесь только время и кривые, без разметки: по этому же коду собирается ролик для просмотра.
 */

/** Тень собирается, только когда груз уже близко к земле. */
const near = (p: number) => (1 - (1 - p) ** 3) ** 9;

type T = gsap.TweenTarget;

/** С этой секунды кран уже за краем экрана: рисовать нечего. */
export const OUT = 2.2;

/**
 * Прокрутка в секунды сцены, задом наперёд. От 0 до 1 пустой кран спускается и цепляет груз, от 1 до 2 уносит его вверх.
 * Подъём начинается сразу: по самой сцене груз у земли почти стоит, и прокрутка казалась бы пустой.
 */
export const rewind = (p: number) => (p <= 1 ? OUT - (OUT - LAND) * Math.max(0, p) : LAND * (1 - Math.min(1, p - 1) ** 0.55));

/** Последнюю строку глаз ждёт меньше, чем первую: промежутки сокращаются. */
const STEP = [0, 0.11, 0.2, 0.27, 0.33, 0.38];

export function words(lines: object[], note: T, button: T) {
  const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
  lines.forEach((l, i) => tl.fromTo(l, { yPercent: 118 }, { yPercent: 0, duration: 0.95 }, 0.1 + (STEP[i] ?? 0.42)));
  return tl.fromTo(note, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8 }, 0.55).fromTo(button, { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8 }, 0.75);
}

/** Груз и стропы считаются из одного времени: каждый кадр отдаёт положение контейнера и текущую секунду. */
export function crane(shadow: T, lift: number, frame: (p: Pose, t: number) => void) {
  const tl = gsap.timeline({ onUpdate: () => frame(pose(tl.time(), lift), tl.time()) });
  return tl.fromTo(shadow, { opacity: 0, scale: 1.2 }, { opacity: 1, scale: 1, duration: LAND, ease: near }, 0).to({}, { duration: GONE - LAND }, LAND);
}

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

/** Работа крана по прокрутке: до 1 спускается и цепляет груз, до HOOKED выбирает слабину, до AWAY уносит. */
const HOOKED = 1.35;
export const AWAY = 2.35;
const HOOK = 1.5;
const soft = (u: number) => u * u * (3 - 2 * u);

/** Работа крана в секунды сцены, задом наперёд. К зацепу кран притормаживает, груз отрывает от земли медленно. */
export function rewind(p: number) {
  if (p <= 0) return OUT;
  if (p < 1) return HOOK + (OUT - HOOK) * (1 - p) ** 1.6;
  if (p < HOOKED) return HOOK + (LAND - HOOK) * soft((p - 1) / (HOOKED - 1));
  return LAND * (1 - Math.min(1, (p - HOOKED) / (AWAY - HOOKED)) ** 0.7);
}

/** Куда крану пора прийти, когда страница прокручена на s. За hold контейнер успевает простоять на месте. */
export const aim = (s: number, hold: number) => (s < hold * 0.6 ? Math.max(0, s / (hold * 0.6)) : s < hold * 0.8 ? 1 : Math.min(AWAY, 1 + ((s - hold * 0.8) / (hold * 1.2)) * (AWAY - 1)));

/**
 * Кран тяжёлый: за прокруткой идёт сам, с разгоном, торможением и пределом скорости.
 * Колесо мыши крутит рывками, а груз от них не дёргается. Возвращает новые место и скорость.
 */
export function follow(at: { p: number; v: number }, to: number, seconds: number) {
  const [pull, top] = [4.5, 0.85];
  for (let left = Math.min(seconds, 0.1); left > 0; left -= 1 / 120) {
    const dt = Math.min(left, 1 / 120);
    at.v = Math.max(-top, Math.min(top, at.v + (pull * pull * (to - at.p) - 2 * pull * at.v) * dt));
    at.p += at.v * dt;
  }
  if (Math.abs(to - at.p) < 0.0005 && Math.abs(at.v) < 0.002) (at.p = to), (at.v = 0);
  return at;
}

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

/**
 * Стальные стропы крана. Каждая это цепочка точек, которые держат расстояние между собой (метод Верле):
 * под грузом натянута, после посадки провисает, отцеплённый хвост летит за крюком с опозданием.
 * Координаты в точках картинки контейнера, 1500 на 930. Без DOM: то же самое рисует и страница, и ролик.
 */
export const LAND = 1.2;
/** Скобы раскрываются, кран тянет вверх. */
const FREE = LAND + 0.34;
/** К этому времени всё ушло за край: расчёт останавливается. */
export const GONE = 2.4;

export interface Pose {
  y: number;
  /** Наклон груза и крюка вместе, в радианах: один маятник с точкой подвеса высоко над окном */
  tilt: number;
  /** Просадка корпуса на землю */
  press: number;
}
interface P {
  x: number;
  y: number;
}
interface Node extends P {
  px: number;
  py: number;
  /** Подвижность: 0 у закреплённого конца, меньше единицы у тяжёлой скобы */
  w: number;
}

/** Один кадр: точки каждой стропы от крюка до угла. */
export interface Shot {
  t: number;
  ropes: P[][];
}

export const PIVOT = { x: 745, y: -1300 };
const GROUND = 738;
/** Верхние углы контейнера: сначала дальние, потом ближние, чтобы ближние стропы рисовались поверх. */
const CORNERS: P[] = [
  { x: 279, y: 262 },
  { x: 1027, y: 192 },
  { x: 449, y: 320 },
  { x: 1231, y: 236 },
];
/** Край крыши под дальними и ближними стропами: сквозь него трос не проваливается. */
const ROOF = [
  [CORNERS[0], CORNERS[1]],
  [CORNERS[0], CORNERS[1]],
  [CORNERS[2], CORNERS[3]],
  [CORNERS[2], CORNERS[3]],
];
const N = 18;
const DT = 1 / 240;
const G = 2600;
const smooth = (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

export function pose(t: number, lift: number): Pose {
  const p = Math.min(1, t / LAND);
  const d = Math.max(0, t - LAND + 0.05) / 0.1;
  return { y: -lift * (1 - p) ** 3, tilt: 0.026 * Math.cos(p * Math.PI * 2.5) * (1 - p) ** 1.6, press: 1 - 0.016 * d * Math.exp(1 - d) };
}

const place = (q: P, s: Pose): P => {
  const [x, y] = [q.x - PIVOT.x, GROUND + (q.y - GROUND) * s.press - PIVOT.y];
  const [c, k] = [Math.cos(s.tilt), Math.sin(s.tilt)];
  return { x: PIVOT.x + x * c - y * k, y: PIVOT.y + x * k + y * c + s.y };
};

export function slings(lift: number, apex: number) {
  /** Крюк: под грузом трос чуть вытянут, после посадки кран опускает его ещё немного, потом тянет вверх с разгоном. */
  const hook = (t: number): P => {
    const s = pose(t, lift);
    const load = 12 * Math.max(0, 1 - t / LAND);
    const up = Math.max(0, t - FREE);
    return place({ x: PIVOT.x, y: apex - load + 20 * smooth((t - LAND + 0.04) / 0.3) - 2100 * up * up }, { ...s, press: 1 });
  };
  const ends = (t: number) => CORNERS.map((c) => place(c, pose(t, lift)));
  const line = (a: P, b: P, i: number): P => ({ x: a.x + ((b.x - a.x) * i) / (N - 1), y: a.y + ((b.y - a.y) * i) / (N - 1) });

  const ropes = CORNERS.map((c, k) => {
    const [now, was] = [
      [hook(0), ends(0)[k]],
      [hook(-DT), ends(-DT)[k]],
    ] as const;
    const nodes: Node[] = Array.from({ length: N }, (_, i) => {
      const [a, b] = [line(now[0], now[1], i), line(was[0], was[1], i)];
      return { ...a, px: b.x, py: b.y, w: i === 0 || i === N - 1 ? 0 : 1 };
    });
    return { nodes, rest: Math.hypot(c.x - PIVOT.x, c.y - apex) / (N - 1), free: FREE + k * 0.025, roof: ROOF[k] };
  });

  let step = 0;
  const tick = () => {
    const t = ++step * DT;
    const h = hook(t);
    const e = ends(t);
    ropes.forEach(({ nodes, rest, free, roof }, k) => {
      const loose = t >= free;
      const tail = nodes[N - 1];
      if (loose) tail.w = 0.22;
      const drag = loose ? 0.9955 : 0.99;
      for (const q of nodes) {
        if (!q.w) continue;
        const [x, y] = [q.x, q.y];
        q.x += (x - q.px) * drag;
        q.y += (y - q.py) * drag + G * DT * DT;
        q.px = x;
        q.py = y;
      }
      nodes[0].x = h.x;
      nodes[0].y = h.y;
      if (!loose) (tail.x = e[k].x), (tail.y = e[k].y), (tail.px = tail.x), (tail.py = tail.y);
      const pull = (a: Node, b: Node, len: number, hard: number, bend = false) => {
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const now = Math.hypot(dx, dy) || 1e-6;
        const sum = a.w + b.w;
        // Трос тянет, но не толкает: слабина уходит вниз под своим весом, а не гармошкой
        if (!sum || (bend ? now >= len : now <= len)) return;
        const f = ((now - len) / now / sum) * hard;
        a.x += dx * f * a.w;
        a.y += dy * f * a.w;
        b.x -= dx * f * b.w;
        b.y -= dy * f * b.w;
      };
      for (let n = 0; n < 24; n++) {
        for (let i = 1; i < N; i++) pull(nodes[i - 1], nodes[i], rest, 1);
        // Стальной трос жёсткий: не складывается углом, а у обжатых концов почти не гнётся
        for (let i = 2; i < N; i++) {
          const near = i < 5 || i > N - 4;
          pull(nodes[i - 2], nodes[i], rest * (near ? 1.99 : 1.96), near ? 0.6 : 0.3, true);
        }
        if (t > LAND)
          for (const q of nodes) {
            if (!q.w || q.x < roof[0].x || q.x > roof[1].x) continue;
            const y = roof[0].y + ((q.x - roof[0].x) / (roof[1].x - roof[0].x)) * (roof[1].y - roof[0].y) - 5;
            if (q.y > y) q.y = y;
          }
      }
    });
  };

  // Каждый шаг остаётся в записи: прокрутка мотает сцену в обе стороны
  const shot = () => ropes.map(({ nodes }) => nodes.map(({ x, y }) => ({ x, y })));
  const film = [shot()];

  return {
    ropes,
    /** Стропы в нужную секунду. Считается вперёд равными шагами, поэтому результат не зависит от частоты экрана, назад берётся из записи. */
    at(t: number): Shot {
      const i = Math.floor(t / DT);
      while (step <= i) (tick(), film.push(shot()));
      const u = t / DT - i;
      return { t, ropes: film[i].map((r, k) => r.map((q, j) => ({ x: q.x + (film[i + 1][k][j].x - q.x) * u, y: q.y + (film[i + 1][k][j].y - q.y) * u }))) };
    },
  };
}

type Ctx = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'translate' | 'rotate' | 'scale' | 'drawImage'>;

/** Лист с такелажем из scripts/rig.py: все детали сняты в Blender с тем же светом, что и контейнер. Размеры в точках картинки, на листе их вдвое больше. */
const PX = 2;
const SHEET = {
  /** Начало координат на нижней дуге кольца. Последние две точки ширины не берём: дальше на листе начинается трос */
  hook: { x: 0, y: 0, w: 78, h: 210, ox: 40, oy: 200 },
  /** Строка на каждые 10° поворота троса, в строке два шага свивки */
  rope: { x: 80, y: 0, h: 14, lay: 66, turns: 18 },
  /** Кадр на каждые 30° поворота. Петля для крюка, под ней петля со скобой для угла */
  end: { x: 0, y: 252, w: 48, h: 102, ox: 24, oy: 90, turns: 12 },
};
/** Расстояние от конца стропы до середины обжимной втулки: в ней трос и кончается. */
const FERRULE = 74;
/** Канаты крана расходятся по краям шкива. */
const SHEAVE = 22;

/** Плавная кривая по точкам с шагом по длине около 6. */
function curve(nodes: P[]): P[] {
  const out: P[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const [a, b, c, d] = [nodes[Math.max(0, i - 1)], nodes[i], nodes[i + 1], nodes[Math.min(nodes.length - 1, i + 2)]];
    const k = Math.max(2, Math.round(Math.hypot(c.x - b.x, c.y - b.y) / 6));
    for (let j = 0; j < k; j++) {
      const u = j / k;
      const at = (p: number, q: number, r: number, s: number) => 0.5 * (2 * q + (r - p) * u + (2 * p - 5 * q + 4 * r - s) * u * u + (3 * q - p - 3 * r + s) * u ** 3);
      out.push({ x: at(a.x, b.x, c.x, d.x), y: at(a.y, b.y, c.y, d.y) });
    }
  }
  return out;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Кладёт снимок троса вдоль линии. Строку выбирает по наклону куска: блик остаётся со стороны света, как бы трос ни качался. */
function wire(c: Ctx, art: CanvasImageSource, pts: P[], thick = 1) {
  const { x, y, h, lay, turns } = SHEET.rope;
  let at = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len) continue;
    // Трос не отличить от перевёрнутого на 180°, поэтому хватает половины круга. Перевёрнутый кусок читается с конца
    const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const row = Math.round(mod(deg, 180) / (180 / turns)) % turns;
    const back = Math.abs(mod(deg - row * (180 / turns) + 90, 360) - 90) > 90;
    const from = back ? b : a;
    // Кусок чуть длиннее шага, чтобы на изгибе не было щелей
    const cut = len / thick + 0.7;
    const phase = mod(back ? -(at + len) / thick : at / thick, lay);
    c.save();
    c.translate(from.x, from.y);
    c.rotate(((deg + (back ? 180 : 0)) * Math.PI) / 180);
    c.drawImage(art, (x + phase) * PX, (y + row * h) * PX, cut * PX, h * PX, 0, (-h / 2) * thick, cut * thick, h * thick);
    c.restore();
    at += len;
  }
}

/** Конец стропы: петля и втулка, у контейнера ещё и скоба. */
function fitting(c: Ctx, art: CanvasImageSource, end: P, from: P, bolted: boolean, thick: number) {
  const { x, y, w, h, ox, oy, turns } = SHEET.end;
  const turn = Math.atan2(end.y - from.y, end.x - from.x) - Math.PI / 2;
  const k = mod(Math.round((turn / Math.PI / 2) * turns), turns);
  c.save();
  c.translate(end.x, end.y);
  c.rotate(turn);
  c.scale(thick, thick);
  c.drawImage(art, (x + k * w) * PX, (y + (bolted ? h : 0)) * PX, w * PX, h * PX, -ox, -oy, w, h);
  c.restore();
}

/** Крюковая подвеска: два каната вверх, блок, крюк и кольцо, на котором сидят стропы. */
function block(c: Ctx, art: CanvasImageSource, h: P, tilt: number, top: number) {
  const { x, y, w, h: tall, ox, oy } = SHEET.hook;
  c.save();
  c.translate(h.x, h.y);
  c.rotate(tilt);
  for (const s of [-SHEAVE, SHEAVE]) {
    const pts: P[] = [];
    for (let q = -160; q > top - h.y - 100; q -= 60) pts.push({ x: s, y: q });
    wire(c, art, pts);
  }
  c.drawImage(art, x * PX, y * PX, w * PX, tall * PX, -ox, -oy, w, tall);
  c.restore();
}

/** Весь такелаж в точках картинки. art: лист из scripts/rig.py, top: верхний край холста. */
export function drawRig(c: Ctx, art: CanvasImageSource, { t, ropes }: Shot, lift: number, top: number) {
  const h = ropes[0][0];
  ropes.forEach((nodes, k) => {
    // Ближние стропы ложатся поверх крюка и чуть толще дальних
    if (k === 2) block(c, art, h, pose(t, lift).tilt, top);
    const thick = k < 2 ? 0.92 : 1.04;
    const pts = curve(nodes);
    const end = nodes[N - 1];
    const far = (a: P) => (q: P) => Math.hypot(q.x - a.x, q.y - a.y) >= FERRULE * thick;
    const a = pts.findIndex(far(h));
    const b = pts.findLastIndex(far(end));
    if (a < 0 || b <= a) return;
    wire(c, art, pts.slice(a, b + 1), thick);
    fitting(c, art, h, pts[a], false, thick);
    fitting(c, art, end, pts[b], true, thick);
  });
}

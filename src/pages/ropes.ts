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
        // Стальной трос жёсткий: не складывается углом
        for (let i = 2; i < N; i++) pull(nodes[i - 2], nodes[i], rest * 1.9, 0.12, true);
        if (t > LAND)
          for (const q of nodes) {
            if (!q.w || q.x < roof[0].x || q.x > roof[1].x) continue;
            const y = roof[0].y + ((q.x - roof[0].x) / (roof[1].x - roof[0].x)) * (roof[1].y - roof[0].y) - 5;
            if (q.y > y) q.y = y;
          }
      }
    });
  };

  return {
    ropes,
    /** Досчитать до нужной секунды равными шагами: результат не зависит от частоты экрана. */
    to(t: number) {
      while ((step + 1) * DT <= t) tick();
      return hook(step * DT);
    },
    time: () => step * DT,
  };
}

type Ctx = Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'stroke' | 'fill' | 'arc' | 'save' | 'restore' | 'translate' | 'rotate' | 'closePath' | 'quadraticCurveTo' | 'ellipse'> & {
  strokeStyle: unknown;
  fillStyle: unknown;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
};
const STEEL = { edge: '#4d586b', body: '#8e99ab', light: '#d5dae2', strand: '#5f6b80', dark: '#2f3b52' };
const WIDTH = 8.5;

/** Плавная кривая по точкам, шаг по длине 3: по ней ложатся и тело троса, и пряди. */
function curve(nodes: P[]): (P & { nx: number; ny: number })[] {
  const out: (P & { nx: number; ny: number })[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const [a, b, c, d] = [nodes[Math.max(0, i - 1)], nodes[i], nodes[i + 1], nodes[Math.min(nodes.length - 1, i + 2)]];
    const k = Math.max(2, Math.round(Math.hypot(c.x - b.x, c.y - b.y) / 3));
    for (let j = 0; j < k; j++) {
      const u = j / k;
      const at = (p: number, q: number, r: number, s: number) => 0.5 * (2 * q + (r - p) * u + (2 * p - 5 * q + 4 * r - s) * u * u + (3 * q - p - 3 * r + s) * u ** 3);
      const by = (p: number, q: number, r: number, s: number) => 0.5 * (r - p + 2 * (2 * p - 5 * q + 4 * r - s) * u + 3 * (3 * q - p - 3 * r + s) * u * u);
      const [dx, dy] = [by(a.x, b.x, c.x, d.x), by(a.y, b.y, c.y, d.y)];
      const l = Math.hypot(dx, dy) || 1;
      // Нормаль всегда к свету, вверх и влево
      const s = dx / l - dy / l > 0 ? 1 : -1;
      out.push({ x: at(a.x, b.x, c.x, d.x), y: at(a.y, b.y, c.y, d.y), nx: (dy / l) * s, ny: (-dx / l) * s });
    }
  }
  return out;
}

function wire(c: Ctx, pts: ReturnType<typeof curve>, w: number) {
  const run = (off: number, width: number, color: string) => {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p.x + p.nx * off, p.y + p.ny * off) : c.moveTo(p.x + p.nx * off, p.y + p.ny * off)));
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  };
  c.lineCap = 'round';
  c.lineJoin = 'round';
  run(0, w, STEEL.edge);
  run(w * 0.08, w * 0.7, STEEL.body);
  run(w * 0.2, w * 0.24, STEEL.light);
  // Пряди навиты наискосок
  c.beginPath();
  for (let i = 0; i + 2 < pts.length; i += 3) {
    const [a, b] = [pts[i], pts[i + 2]];
    c.moveTo(a.x - a.nx * w * 0.42, a.y - a.ny * w * 0.42);
    c.lineTo(b.x + b.nx * w * 0.42, b.y + b.ny * w * 0.42);
  }
  c.lineWidth = 1.5;
  c.strokeStyle = STEEL.strand;
  c.stroke();
}

function bent(c: Ctx, draw: () => void, w: number) {
  for (const [k, color] of [
    [1, STEEL.dark],
    [0.62, STEEL.body],
    [0.2, STEEL.light],
  ] as const) {
    c.beginPath();
    draw();
    c.lineWidth = w * k;
    c.strokeStyle = color;
    c.stroke();
  }
}

/** Скоба на конце стропы: петля троса, дуга и палец. */
function shackle(c: Ctx, end: P, from: P) {
  c.save();
  c.translate(end.x, end.y);
  c.rotate(Math.atan2(end.y - from.y, end.x - from.x) - Math.PI / 2);
  bent(c, () => c.ellipse(0, -30, 7, 13, 0, 0, Math.PI * 2), 5.5);
  bent(c, () => (c.moveTo(-9, 2), c.lineTo(-9, -10), c.quadraticCurveTo(-9, -22, 0, -22), c.quadraticCurveTo(9, -22, 9, -10), c.lineTo(9, 2)), 7);
  bent(c, () => (c.moveTo(-14, 2), c.lineTo(14, 2)), 7.5);
  c.restore();
}

/** Крюковая подвеска: два каната вверх, блок, крюк и кольцо, на котором сидят стропы. */
function block(c: Ctx, h: P, tilt: number, top: number) {
  c.save();
  c.translate(h.x, h.y);
  c.rotate(tilt);
  const up = curve([{ x: 0, y: top - h.y - 200 }, { x: 0, y: -150 }]);
  for (const x of [-15, 15]) wire(c, up.map((p) => ({ ...p, x: p.x + x })), WIDTH);
  bent(c, () => (c.moveTo(0, -70), c.lineTo(0, -46), c.quadraticCurveTo(26, -34, 24, -10), c.quadraticCurveTo(18, 12, -2, 11), c.quadraticCurveTo(-20, 9, -21, -9)), 15);
  c.beginPath();
  c.moveTo(-27, -160);
  c.quadraticCurveTo(0, -178, 27, -160);
  c.lineTo(32, -92);
  c.quadraticCurveTo(0, -60, -32, -92);
  c.closePath();
  c.fillStyle = STEEL.dark;
  c.fill();
  c.beginPath();
  c.moveTo(-20, -154);
  c.quadraticCurveTo(-8, -163, 0, -164);
  c.lineTo(-6, -80);
  c.quadraticCurveTo(-18, -84, -25, -94);
  c.closePath();
  c.fillStyle = '#46546f';
  c.fill();
  c.beginPath();
  c.arc(0, -122, 9, 0, Math.PI * 2);
  c.fillStyle = STEEL.body;
  c.fill();
  c.beginPath();
  c.arc(-2, -124, 3.5, 0, Math.PI * 2);
  c.fillStyle = STEEL.light;
  c.fill();
  bent(c, () => c.ellipse(0, 10, 15, 13, 0, 0, Math.PI * 2), 6.5);
  c.restore();
}

/** Весь такелаж в точках картинки. top: верхний край холста. */
export function drawRig(c: Ctx, s: ReturnType<typeof slings>, lift: number, top: number) {
  const t = s.time();
  const h = s.ropes[0].nodes[0];
  for (const { nodes } of s.ropes) {
    const pts = curve(nodes);
    // Трос входит в петлю скобы, а не кончается точно в углу
    wire(c, pts.slice(3, Math.max(8, pts.length - 13)), WIDTH);
    shackle(c, nodes[N - 1], pts[Math.max(0, pts.length - 14)]);
  }
  block(c, h, pose(t, lift).tilt, top);
}

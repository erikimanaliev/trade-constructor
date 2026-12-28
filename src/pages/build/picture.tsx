import { createRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import cyrillic from '@fontsource-variable/inter/files/inter-cyrillic-opsz-normal.woff2?url';
import latin from '@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2?url';
import { date as day, period } from '@/engine/format';
import type { Outcome } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import { seriesCodes, sourceLines, type ExportMeta } from '@/export/sources';
import { BLUE, INK, PAPER } from '@/ui/charts/palette';
import { textWidth } from '@/ui/hooks';
import { ResultChart } from '@/ui/ResultChart';
import type { Mark } from '@/ui/charts/common';
import { choose, kindOf, marksOf } from '@/ui/view';
import { wishOf } from './wish';

/**
 * Картинка для статьи: график рисуется заново в одной и той же ширине, сверху заголовок, снизу источник.
 * Шрифт лежит внутри файла, поэтому картинка выглядит одинаково на любом компьютере.
 */
const W = 960;
const PAD = 32;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let font: Promise<string> | undefined;
const face = () =>
  (font ??= Promise.all(
    [cyrillic, latin].map(async (u) => {
      const b = new Uint8Array(await (await fetch(u)).arrayBuffer());
      let s = '';
      for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
      return btoa(s);
    }),
  ).then(([c, l]) =>
    [
      [c, 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'],
      [l, 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215'],
    ]
      .map(([data, range]) => `@font-face{font-family:'Inter Variable';font-weight:400 900;src:url(data:font/woff2;base64,${data}) format('woff2');unicode-range:${range}}`)
      .join(''),
  ));

/** Делит строку на части не шире max. */
function wrap(text: string, max: number, size: number, weight = 400): string[] {
  const out: string[] = [];
  let line = '';
  // Слово длиннее строки режем: иначе название из одного длинного слова уходит за край
  const words = text.split(' ').flatMap((w) => {
    const list: string[] = [];
    for (let rest = w; rest; ) {
      let n = rest.length;
      while (n > 1 && textWidth(rest.slice(0, n), size, weight) > max) n--;
      list.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    return list;
  });
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && textWidth(next, size, weight) > max) {
      out.push(line);
      line = w;
    } else line = next;
  }
  return line ? [...out, line] : out;
}

function Stage({ recipe, out, marks, svg }: { recipe: Recipe; out: Outcome; marks: Mark[]; svg: RefObject<SVGSVGElement | null> }) {
  const kind = kindOf(out, recipe.view, wishOf(recipe));
  if (kind === 'table') return null;
  return <ResultChart out={out} kind={kind} view={recipe.view} marks={marks} svg={svg} height={420} />;
}

/** Подписи цветов, которых нет внутри самого графика */
function legendOf(host: Element): { text: string; color: string }[] {
  return [...host.querySelectorAll<HTMLElement>('.legend li')].map((li) => ({ text: li.textContent ?? '', color: getComputedStyle(li.querySelector('.key')!).backgroundColor }));
}

export async function picture(recipe: Recipe, out: Outcome, meta: ExportMeta): Promise<{ svg: string; width: number; height: number; png(): Promise<Uint8Array> } | null> {
  const marks = marksOf(out, recipe, meta.reporting);
  const host = document.createElement('div');
  host.style.cssText = `position:absolute;left:-20000px;top:0;width:${W - PAD * 2}px`;
  document.body.append(host);
  const root = createRoot(host);
  const ref = createRef<SVGSVGElement>();
  try {
    flushSync(() => root.render(<Stage recipe={recipe} out={out} marks={marks} svg={ref} />));
    // Часть графиков подгружается отдельно, а первый показ рисуется слева направо: ждём готовой картинки
    for (let i = 0; i < 60 && !ref.current; i++) await new Promise((r) => setTimeout(r, 50));
    if (!ref.current) return null;
    await new Promise((r) => setTimeout(r, 1700));
    const chart = ref.current.cloneNode(true) as SVGSVGElement;
    // Длинная карта по месяцам шире листа: на картинке она сжимается целиком, и подписи строк стоят в её начале
    chart.querySelector('.chart-names')?.removeAttribute('transform');
    const [room, own] = [W - PAD * 2, ref.current.clientWidth];
    const small = own > room ? room / own : 1;
    const ch = ref.current.clientHeight * small;
    // Когда графиков несколько, в картинку идёт первый, со своими подписями и единицей
    const frame = ref.current.closest('.chart') ?? host;
    const legend = legendOf(frame);
    // У столбцов год выбран ползунком, а его на картинке нет
    const t = out.table;
    const when = t && t.axis.labels.length > 1 && kindOf(out, recipe.view, wishOf(recipe)) === 'bar' ? period(t.axis.labels[choose(t, recipe.view, 'bar').at], true) : '';
    const sub = [frame.querySelector('.chart-sub')?.textContent, when].filter(Boolean).join(', ');

    const title = wrap(out.title, W - PAD * 2, 24, 600);
    const lines = sourceLines(out.sources, meta.passports, seriesCodes(recipe), out.long).map((s) => [s.name, s.period].filter(Boolean).join(', '));
    const foot = wrap(`Источник: ${lines.join('; ')}. Расчёт: ${meta.site.replace(/^https?:\/\//, '').replace(/\/$/, '')}, ${day(meta.date)}`, W - PAD * 2, 14);
    let y = PAD + 22;
    const parts: string[] = [];
    title.forEach((t) => (parts.push(`<text x="${PAD}" y="${y}" font-size="24" font-weight="600" fill="${BLUE}">${esc(t)}</text>`), (y += 31)));
    y += 2;
    const under = wrap(sub, W - PAD * 2, 16, 600);
    under.forEach((t) => (parts.push(`<text x="${PAD}" y="${y}" font-size="16" font-weight="600" fill="${INK}">${esc(t)}</text>`), (y += 22)));
    if (under.length) y += 4;
    let x = PAD;
    for (const l of legend) {
      const w = textWidth(l.text, 14) + 42;
      if (x + w > W - PAD && x > PAD) (x = PAD), (y += 22);
      parts.push(`<rect x="${x}" y="${y - 9}" width="11" height="11" fill="${l.color}"/><text x="${x + 18}" y="${y}" font-size="14" fill="${INK}">${esc(l.text)}</text>`);
      x += w;
    }
    if (legend.length) y += 14;
    chart.removeAttribute('style');
    chart.setAttribute('x', String(PAD));
    chart.setAttribute('y', String(y));
    if (small < 1) {
      chart.setAttribute('width', String(room));
      chart.setAttribute('height', String(ch));
    }
    chart.setAttribute('overflow', 'visible');
    chart.querySelectorAll('[style]').forEach((e) => e.removeAttribute('style'));
    // На сайте обводки подписей цвета бумаги, а картинка для статьи белая
    parts.push(new XMLSerializer().serializeToString(chart).replaceAll(PAPER, '#ffffff'));
    y += ch + 34;
    foot.forEach((t) => (parts.push(`<text x="${PAD}" y="${y}" font-size="14" fill="${INK}">${esc(t)}</text>`), (y += 20)));
    const H = Math.ceil(y + PAD - 18);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="'Inter Variable',Inter,Arial,sans-serif"><style>${await face()}text{font-variant-numeric:tabular-nums}</style><rect width="${W}" height="${H}" fill="#fff"/>${parts.join('')}</svg>`;
    return { svg, width: W, height: H, png: () => raster(svg, W, H) };
  } finally {
    root.unmount();
    host.remove();
  }
}

async function raster(svg: string, w: number, h: number, scale = 2.5): Promise<Uint8Array> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  const ctx = c.getContext('2d')!;
  ctx.scale(scale, scale);
  // Шрифт внутри картинки разбирается не сразу: первый проход его прогревает
  ctx.drawImage(img, 0, 0, w, h);
  await new Promise((r) => setTimeout(r, 120));
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('браузер не смог нарисовать картинку');
  return new Uint8Array(await blob.arrayBuffer());
}

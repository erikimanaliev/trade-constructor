import { count, NBSP } from '../format';
import type { Note, TestResult } from '../outcome';
import { hausman } from '../stats/panel';
import type { Fitted } from './estimate';
import type { Frame } from './frame';
import { pText } from './say';

/** Можно ли верить случайным эффектам: тест Хаусмана, обычный и устойчивый к связи ошибок внутри страны. */
export function hausmanTests(f: Frame, m: Fitted): { tests: TestResult[]; notes: Note[] } {
  const { d } = m;
  const at = (v: Int32Array) => Int32Array.from(d.rows, (r) => v[r]);
  const h = hausman({ y: d.y, x: d.x, unit: at(f.unit), time: at(f.time), years: m.fe.includes('t') });
  if (!h.names.length)
    return { tests: [], notes: [{ level: 'info', title: 'Тест Хаусмана не посчитан', text: 'Он сравнивает переменные, которые меняются во времени, а в этой модели таких нет.' }] };
  const whose = f.kind === 'pairs' ? 'пар' : 'стран';
  const h0 = `постоянные отличия ${whose} не связаны с переменными модели`;
  const n = new Set(Array.from(m.out.used, (q) => f.unit[d.rows[q]])).size;
  // Устойчивый тест группирует ошибки по стране: он надёжен при многих странах и считает их независимыми друг от друга
  const few = n < 40 ? ` Устойчивый тест считает ошибки по ${count(n, f.kind === 'pairs' ? 'паре' : 'стране', f.kind === 'pairs' ? 'парам' : 'странам', f.kind === 'pairs' ? 'парам' : 'странам')}, а надёжен примерно от 40, поэтому p-value здесь приблизительное.` : '';
  const across = m.col.se === 'dk' || m.cluster.includes('t') ? ` Устойчивый тест считает ${f.kind === 'pairs' ? 'пары' : 'страны'} независимыми друг от друга, а выбранные вами ошибки допускают общие для всех потрясения: их этот тест не учитывает.` : '';
  const verdict = (p: number) => (p < 0.05 ? 'Отвергается: случайные эффекты дают смещённые оценки.' : 'Не отвергается: смещение случайных эффектов не доказано.');
  const tests: TestResult[] = [];
  if (h.robust)
    tests.push({
      id: 'hausman-robust', name: `Тест Хаусмана, устойчивый к связи ошибок внутри ${f.kind === 'pairs' ? 'пары' : 'страны'}`, h0,
      stat: h.robust.stat, statName: `F(${h.robust.df1}; ${h.robust.df2})`, p: h.robust.p, say: `${verdict(h.robust.p)}${few}${across}`, ok: h.robust.p >= 0.05,
    });
  if (h.classic) {
    const rough = m.col.se !== 'classic';
    tests.push({
      id: 'hausman', name: 'Тест Хаусмана, обычный', h0, stat: h.classic.stat, statName: `χ²(${h.classic.df})`, p: h.classic.p,
      say: `${verdict(h.classic.p)}${rough ? ' Верен, только если ошибки независимы и с одним разбросом, поэтому при ваших ошибках смотрите на устойчивый вариант.' : ''}`,
      ok: rough && h.robust ? null : h.classic.p >= 0.05,
    });
  }
  const main = m.col.se === 'classic' && h.classic ? h.classic : (h.robust ?? h.classic);
  if (!main)
    return { tests, notes: [{ level: 'warn', title: 'Тест Хаусмана не посчитан', text: `Проверить, связаны ли постоянные отличия ${whose} с переменными, по этой выборке нельзя: средние переменных выражаются друг через друга. Поэтому условие случайных эффектов здесь остаётся предположением.` }] };
  const bad = main.p < 0.05;
  const care = main === h.robust ? `${few}${across}` : '';
  return {
    tests,
    notes: [
      bad
        ? { level: 'warn', title: 'Случайные эффекты здесь не подходят', text: `Тест Хаусмана (${pText(main.p)}) показывает, что постоянные отличия ${whose} связаны с переменными, и оценка смещена. Возьмите МНК с эффектом «${f.kind === 'pairs' ? 'пара стран' : 'страна'}» или первые разности.${care}` }
        : { level: 'info', title: 'Условие случайных эффектов', text: `Метод верен, только если постоянные отличия ${whose} не связаны с переменными. Тест Хаусмана этого не опроверг (${pText(main.p)}), но и не доказал:${NBSP}при малом числе ${whose} он часто не замечает связи.${care}` },
    ],
  };
}

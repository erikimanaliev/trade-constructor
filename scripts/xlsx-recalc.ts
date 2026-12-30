/**
 * Проверка живых формул Excel: книга строится по одним данным, потом данные на листах меняются, LibreOffice пересчитывает,
 * и каждый ответ сравнивается с тем, что по новым данным считает сам сайт.
 * Запуск: npx tsx scripts/xlsx-recalc.ts (нужен soffice).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { width, type Val } from '../src/engine/data/grid';
import { evaluate, parse, type Env } from '../src/engine/lang';
import type { Outcome } from '../src/engine/outcome';
import type { SheetRun } from '../src/engine/sheetrun';
import { USD, type Unit } from '../src/engine/unit';
import { sheetBook } from '../src/export/workbook';
import { writeXlsx } from '../src/export/xlsx';

type Table = Record<string, number[]>;
const YEARS = ['2021', '2022', '2023', '2024'];
const val = (dim: Val['dim'], rows: Table, unit: Unit = USD, gap = 0, sides = false): Val => {
  const y = Float64Array.from(Object.values(rows).flat());
  return { ...(sides ? { on: Uint8Array.from(y, (v) => +!Object.is(v, O)) } : {}), axis: { kind: 'year', labels: YEARS }, dim, items: Object.keys(rows).map((id) => ({ id, label: id })), y, unit, rest: dim === 'total' ? y : new Float64Array(4).fill(gap), ...(sides || rows.KAZ?.includes(0) ? {} : { named: true }) };
};
const X = NaN;
/** У сальдо: торговли не было. Обычный ноль у него значит, что вывезли столько же, сколько ввезли */
const O = -0;
/** Данные до правки и после неё: появляются и исчезают пропуски, нули меняются на торговлю и обратно */
const WAS: Record<string, [Val['dim'], Table, Unit, number]> = {
  A: ['partner', { CHN: [20, 30, 60, 70], DEU: [30, 30, 20, 25], KAZ: [5, 20, 20, 10], USA: [7, 9, 11, X] }, USD, 0],
  B: ['partner', { CHN: [10, 12, 13, 14], DEU: [4, 5, 6, 7], KAZ: [1, 2, 3, 4], USA: [2, 2, 2, 2] }, { k: 'tons' }, 0],
  R: ['total', { total: [100, 200, 400, X] }, USD, 0],
  P: ['total', { total: [50, 60, 70, 80] }, USD, 0],
  Z: ['partner', { CHN: [20, 30, 60, 70], DEU: [4, 5, 6, 7], KAZ: [1, 0, 3, 4] }, USD, 0],
  S: ['partner', { CHN: [3, 4, 5, 6] }, USD, 0],
  G: ['partner', { CHN: [5, 0, -4, 3], DEU: [O, 2, 6, O], KAZ: [-3, 1, O, 8] }, USD, 0],
  C: ['partner', { CHN: [10, 24, 30, 44], DEU: [5, 6, 9, 9] }, USD, 0],
  D: ['partner', { CHN: [1, 2, 3, 4], DEU: [1, 1, 2, 2] }, { k: 'tons' }, 0],
  K: ['total', { total: [1, 1, 2, 1] }, { k: 'num' }, 0],
  U: ['total', { total: [40, 50, 60, 70] }, { k: 'percent' }, 0],
  H: ['total', { total: [0.5, 0.6, 0.7, 0.8] }, { k: 'share' }, 0],
};
const NOW: Record<string, Table> = {
  A: { CHN: [20, 30, 2, 70], DEU: [30, X, 20, 25], KAZ: [5, 20, 90, 10], USA: [7, 9, 11, 12] },
  B: { CHN: [10, 12, 13, 14], DEU: [4, 5, 6, X], KAZ: [1, 2, 25, 4], USA: [2, 2, 2, 2] },
  R: { total: [100, X, 400, 300] },
  P: { total: [50, 60, 500, 20] },
  Z: { CHN: [20, 30, 0, 70], DEU: [4, 0, 6, 0], KAZ: [1, 2, 3, 0] },
  S: { CHN: [3, 4, 5, 6], DEU: [1, 1, 9, 2] },
  G: { CHN: [5, 0, 0, 3], DEU: [O, 2, O, 4], KAZ: [-3, 0, 7, 8] },
  C: { CHN: [0, 24, 30, 44], DEU: [0, 6, 9, 9] },
  D: { CHN: [1, 2, 3, 4], DEU: [1, 1, 2, 5] },
  K: { total: [2, 1, 1, 3] },
  U: { total: [40, 50, 30, 70] },
  H: { total: [0.5, 0.6, 0.7, 0.2] },
};
const FORMULAS = `A/B
A-B
СУММА(A)
СУММА(A/B)
СУММА(A-B)
СУММА((A-B)^0,5)
СУММА(1/МАКС(A;B))
СУММА(МИН(A;B)^2)
СРЕДНЕЕ(A)
СРЕДНЕЕ(A/B)
МЕДИАНА(A*2)
СТОТКЛ(A)
СЧЁТ(A-B)
HHI(A)
HHI(A-B)
HHIН(A;4)
CR(A;2)
CR(A-B;3)
ТЕЙЛ(A)
ТЕЙЛ(A-B;4)
ЭНТРОПИЯ(A)
ДЖИНИ(A)
ДЖИНИ(A;4)
ДОЛЯ(A)
ДОЛЯ(P;R)
РАНГ(A)
НОРМ(A)
МИНМАКС(B)
КОРЕНЬ(R-150)
КОРЕНЬ(P-60)
LN(P-60)
100/(P-50)
ЕСЛИ(R>150;1;0)
ЕСЛИ(R>P;R;P)
ЕСЛИ(РОСТ(P)>5%;1;0)
ЕСЛИПУСТО(R;P)
ЕСЛИПУСТО(100/(P-50);0)
СУММА(R;P)
СРЕДНЕЕ(R;P)
МАКС(R;P)
ОКРУГЛ(P/40-2,75;0)
ОКРУГЛ(-P/100;0)
ЛАГ(R)
РАЗНОСТЬ(R)
РОСТ(R)
РОСТ(P-60)
ИНДЕКС(R;2021)
ИНДЕКС(P-60;2023)
БАЗА(R;2022)
СКОЛЬЗ(R;2)
СКОЛЬЗ(R;3)
НАКОП(R)
CAGR(R;2021;2023)
СУММА_ЗА(R;2021;2023)
СУММА_ЗА(A;2021;2022)
СРЕДНЕЕ_ЗА(R;2021;2024)
СРЕДНЕЕ_ЗА(R*2;2021;2024)
СТОТКЛ_ЗА(R;2021;2024)
КОРРЕЛ(R;P)
КОРРЕЛ(A;P)
СУММА(ЕСЛИ(A>B;A;B))
СУММА(ЕСЛИ(A>15;1;0))
СРЕДНЕЕ(РОСТ(A))
ФИШЕР(A;B)
ФИШЕР(A;B;1,5)
ЛАСПЕЙРЕС(A;B;100)
ФИШЕР(C;D)
ПААШЕ(C;D)
СОПОСТ(A;B)
ФИЗОБЪЁМ(A;B;100)
(1+5%)*P
СРЕДНЕЕ(Z)
МЕДИАНА(Z)
МИН(Z)
МАКС(Z)
СТОТКЛ(Z)
РАНГ(Z)
НОРМ(Z)
МИНМАКС(Z)
СРЕДНЕЕ(Z*2)
РАНГ(Z*2)
СУММА(Z+1)
СЧЁТ(Z)
A+S
СУММА(A+S)
СРЕДНЕЕ(A+S)
ЕСЛИПУСТО(S;7)
СРЕДНЕЕ(G)
МЕДИАНА(G)
МИН(G)
РАНГ(G)
НОРМ(G)
СУММА(G)
G+A
СРЕДНЕЕ(G*2)
СРЕДНЕЕ(G+Z)
СУММА_ЗА(G;2021;2023)
ЛАГ(P;СРЕДНЕЕ_ЗА(K;2021;2021))
РОСТ(P;СРЕДНЕЕ_ЗА(K;2021;2021))
РАЗНОСТЬ(A;СРЕДНЕЕ_ЗА(K;2021;2021))
ДОЛЯ(U;H)
ДОЛЯ(H;U)
СУММА(EXP(A/2))
СУММА(EXP(A*20))
ДОЛЯ(A)*100`.split('\n');

const env = (t: (id: string) => Table): Env => Object.fromEntries(Object.entries(WAS).map(([id, [dim, , unit, gap]]) => [id, val(dim, t(id), unit, gap, id === 'G')]));
const before = env((id) => WAS[id][1]);
const after = env((id) => NOW[id]);
const dir = mkdtempSync(join(tmpdir(), 'recalc-'));
const cells: { file: string; expr: string; item: string; year: string; row: number; col: number; want: number; live: boolean }[] = [];

FORMULAS.forEach((expr, n) => {
  const root = parse(expr);
  const memo = new Map();
  const value = evaluate(root, before, memo);
  const right = evaluate(parse(expr), after);
  const used = Object.keys(WAS).filter((id) => new RegExp(`(^|[^А-ЯA-Z])${id}([^А-ЯA-Z]|$)`).test(expr));
  const small = Object.fromEntries(used.map((id) => [id, before[id]]));
  const blocks = used.map((id) => ({ id, kind: 'trade' as const, who: 'RUS', flow: 'x' as const, partners: [], exceptPartners: [], products: [], exceptProducts: [], by: WAS[id][0] as 'partner' | 'total', level: 2 as const }));
  const table = { axis: value.axis, dim: value.dim, rows: value.items.map((i) => ({ id: i.id, label: i.label, item: i.id })), y: value.y, unit: value.unit };
  const run: SheetRun = { blocks, root, calc: {}, runs: [{ id: '', label: '', env: small, memo, value }], table, gaps: [], records: 0, sources: ['baci'] };
  const none = { text: '' };
  const o: Outcome = { title: expr, say: [], notes: [], steps: { data: none, filter: none, calc: none, view: none }, sources: [], method: { formulas: [], where: [], text: [], limits: [], refs: [] }, gaps: [], records: 0, table };
  const meta = { link: 'https://example.org/', site: 'https://example.org/', date: '2026-12-24', passports: { sources: {}, baci: { version: '1', hs: 'HS2012', years: [2012, 2024] } } } as never;
  const book = sheetBook(o, run, { v: 1, view: {}, mode: 'formula', sheet: { countries: [], years: [2021, 2024], blocks, expr } }, meta);
  // Правка данных: то же, что сделал бы человек в своей книге
  for (const id of used) {
    const s = book.sheets.find((x) => x.name === `Данные ${id}`)!;
    s.rows.slice(4).forEach((r) => {
      const key = WAS[id][0] === 'total' ? 'total' : r?.[1]?.v;
      const now = NOW[id][String(key)];
      if (now && r[0]?.v && !r[2]?.f) now.forEach((v, t) => (r[2 + t] = { ...r[2 + t], v: Object.is(v, O) ? null : Number.isNaN(v) ? 'н/д' : v }));
    });
  }
  const file = `f${n}.xlsx`;
  writeFileSync(join(dir, file), writeXlsx(book.sheets, { title: expr, date: '2026-12-24' } as never, false));
  const s = book.sheets.find((x) => x.name === 'Результат')!;
  const w = width(value);
  value.items.forEach((it, i) => {
    for (let t = 0; t < w; t++) {
      const k = right.items.findIndex((x) => x.id === it.id);
      cells.push({ file, expr, item: it.id, year: value.axis.labels[t], row: 6 + i, col: 3 + t, want: right.y[k * w + t], live: !!s.get(6 + i, 3 + t)?.f });
    }
  });
});
execFileSync('soffice', ['--headless', '--convert-to', 'ods', '--outdir', join(dir, 'out'), ...FORMULAS.map((_, n) => join(dir, `f${n}.xlsx`))], { stdio: 'ignore' });
writeFileSync(join(dir, 'cells.json'), JSON.stringify(cells.map((c) => ({ ...c, want: Number.isNaN(c.want) ? null : c.want }))));
const py = `
import json,sys,os,zipfile,xml.etree.ElementTree as E
d=sys.argv[1]; N={'t':'urn:oasis:names:tc:opendocument:xmlns:table:1.0','o':'urn:oasis:names:tc:opendocument:xmlns:office:1.0'}
q=lambda p,n:'{%s}%s'%(N[p],n); cache={}
def load(f):
    r=E.fromstring(zipfile.ZipFile(os.path.join(d,'out',f.replace('xlsx','ods'))).read('content.xml'))
    t=[x for x in r.iter(q('t','table')) if x.get(q('t','name'))=='Результат'][0]; g=[]
    for row in t.iter(q('t','table-row')):
        c=[]
        for x in row:
            if x.tag not in (q('t','table-cell'),q('t','covered-table-cell')): continue
            v=float(x.get(q('o','value'))) if x.get(q('o','value')) else (''.join(x.itertext()) or None)
            c+= [v]*min(int(x.get(q('t','number-columns-repeated'),1)),50)
        g+=[c]*min(int(row.get(q('t','number-rows-repeated'),1)),50)
    return g
bad=0; fixed={}; n=0
for c in json.load(open(os.path.join(d,'cells.json'))):
    if not c['live']: fixed[c['expr']]=fixed.get(c['expr'],0)+1; continue
    n+=1; g=cache.get(c['file']) or cache.setdefault(c['file'],load(c['file']))
    r=g[c['row']-1]; v=r[c['col']-1] if len(r)>=c['col'] else None; w=c['want']
    ok = isinstance(v,float) and abs(v-w)<=1e-8*max(1,abs(w)) if w is not None else v=='н/д'
    if not ok: bad+=1; print('РАСХОЖДЕНИЕ',c['expr'],c['item'],c['year'],'сайт',w,'книга',v)
print('клеток с формулой:',n,'расхождений:',bad); print('без формулы:',fixed); sys.exit(bad>0)
`;
writeFileSync(join(dir, 'read.py'), py);
try {
  process.stdout.write(readFileSync(join(dir, 'cells.json')).length ? execFileSync('python3', ['-I', join(dir, 'read.py'), dir]) : '');
} catch (e) {
  process.stdout.write((e as { stdout: Buffer }).stdout);
  process.exitCode = 1;
}

import { EXPR_MAX } from '@/engine/share';
import { fnNames } from '@/i18n/t';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { FUNCTIONS, findFunction, GROUPS, normalizeId, type Fn } from '@/engine/lang';
import type { Fault } from '@/ui/engine';
import { Icon } from '@/ui/icons';
import { Panel } from '@/ui/Panel';
import { Catalog, type Entry } from '@/ui/pick/Catalog';

const WORD = /[A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё]*$/;
const TOKEN = /"[^"]*"?|[A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё]*|\d+(?:[.,]\d+)?|\s+|./gu;
/** Знаки, до которых на телефоне далеко тянуться */
const SIGNS: [string, string][] = [
  ['+', '+'],
  ['−', '-'],
  ['×', '*'],
  ['÷', '/'],
  ['(', '('],
  [')', ')'],
  [';', '; '],
];

const same = (a: string, b: string) => a.toUpperCase().replace(/Ё/g, 'Е') === b.toUpperCase().replace(/Ё/g, 'Е');
const starts = (name: string, w: string) => name.toUpperCase().replace(/Ё/g, 'Е').startsWith(w.toUpperCase().replace(/Ё/g, 'Е'));

const PALETTE: Entry[] = FUNCTIONS.map((f) => ({ id: f.name, label: f.sign, what: f.what, group: GROUPS.find((g) => g.id === f.group)!.name, more: f.alias.join(' ') }));

/** Функция, внутри скобок которой стоит курсор. */
function around(s: string, caret: number): Fn | undefined {
  let deep = 0;
  for (let i = caret - 1; i >= 0; i--) {
    if (s[i] === ')') deep++;
    else if (s[i] === '(' && deep-- === 0) {
      const w = WORD.exec(s.slice(0, i))?.[0];
      return w ? findFunction(w) : undefined;
    }
  }
  return undefined;
}

interface Props {
  value: string;
  onChange(s: string): void;
  /** Разбирает набранное и возвращает ошибку, не считая */
  check(s: string): Fault | null;
  /** Ошибка расчёта: формула разобрана, но данные к ней не подходят */
  fault?: Fault | null;
  /** Буквы блоков и что в них лежит */
  blocks: { id: string; what: string }[];
  label: string;
}

/** Поле формулы: подсветка, подсказки функций и место ошибки. */
export function FormulaInput({ value, onChange, check, fault, blocks, label }: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  const func = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState(value);
  const [caret, setCaret] = useState(value.length);
  const [focus, setFocus] = useState(false);
  const [quiet, setQuiet] = useState(true);
  const [pick, setPick] = useState(0);
  const [open, setOpen] = useState(false);
  const sent = useRef(value);
  const next = useRef<number | null>(null);

  // Формулу поменяли снаружи: отмена или другой пример
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setDraft(value);
  }, [value]);

  // Пока человек печатает, ошибку не показываем: недописанная формула почти всегда ошибочна
  useEffect(() => {
    setQuiet(false);
    const t = setTimeout(() => setQuiet(true), 900);
    return () => clearTimeout(t);
  }, [draft]);

  useLayoutEffect(() => {
    if (next.current === null || !box.current) return;
    box.current.focus();
    box.current.setSelectionRange(next.current, next.current);
    setCaret(next.current);
    next.current = null;
  }, [draft]);

  const wrong = useMemo(() => check(draft), [check, draft]);
  const error = wrong ?? (draft === value ? fault : null) ?? null;
  const shown = error && (quiet || !focus) ? error : null;

  const edit = (s: string) => {
    setDraft(s);
    setPick(0);
    if (s !== sent.current && !check(s)) {
      sent.current = s;
      onChange(s);
    }
  };
  const insert = (text: string, at: number, from = box.current?.selectionStart ?? caret, to = box.current?.selectionEnd ?? caret) => {
    next.current = from + at;
    edit(draft.slice(0, from) + text + draft.slice(to));
  };
  const call = (f: Fn, from?: number) => {
    const name = fnNames(f.name);
    const el = box.current;
    const a = from ?? el?.selectionStart ?? caret;
    const b = el?.selectionEnd ?? caret;
    const inside = from === undefined ? draft.slice(a, b) : '';
    if (from !== undefined && draft[b] === '(') return insert(name, name.length + 1, a, b);
    insert(`${name}(${inside})`, name.length + 1 + inside.length + (inside ? 1 : 0), a, b);
  };

  const word = WORD.exec(draft.slice(0, caret))?.[0] ?? '';
  const isBlock = blocks.some((b) => normalizeId(b.id) === normalizeId(word));
  const hits =
    focus && word.length > 1 && !isBlock && !(findFunction(word) && draft[caret] === '(')
      ? FUNCTIONS.filter((f) => [f.name, ...f.alias].some((n) => starts(n, word)))
          .sort((a, b) => Number(same(b.name, word)) - Number(same(a.name, word)))
          .slice(0, 4)
      : [];
  const inside = focus && !hits.length ? around(draft, caret) : undefined;

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (hits.length) call(hits[pick] ?? hits[0], caret - word.length);
      else box.current?.blur();
    } else if (hits.length && e.key === 'Tab') {
      e.preventDefault();
      call(hits[pick] ?? hits[0], caret - word.length);
    } else if (hits.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setPick((pick + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length);
    }
  };

  let pos = 0;
  const paint = [...draft.matchAll(TOKEN)].map(([t], k) => {
    const at = pos;
    pos += t.length;
    const bad = shown?.len && at < shown.at! + shown.len && pos > shown.at!;
    const called = draft.slice(pos).trimStart().startsWith('(');
    const kind = /^[A-Za-zА-Яа-яЁё_]/.test(t) ? (called ? 'fn' : blocks.some((b) => normalizeId(b.id) === normalizeId(t)) ? 'ref' : '') : /^\d/.test(t) ? 'num' : '';
    return (
      <span key={k} data-k={kind || undefined} data-bad={bad || undefined}>
        {t}
      </span>
    );
  });

  return (
    <div className="fx" data-bad={shown ? true : undefined}>
      <div className="fx-field">
        <div className="fx-paint" aria-hidden="true">
          {paint}
          {'\u200b'}
        </div>
        <textarea
          maxLength={EXPR_MAX}
          ref={box}
          rows={1}
          value={draft}
          aria-label={label}
          aria-invalid={!!shown}
          aria-describedby="fx-help"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          enterKeyHint="done"
          onChange={(e) => {
            setCaret(e.target.selectionStart);
            edit(e.target.value.replace(/\n/g, ' '));
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={keys}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
        />
      </div>
      <div className="fx-help" id="fx-help">
        {hits.length > 0 ? (
          <ul className="fx-hits">
            {hits.map((f, k) => (
              <li key={f.name}>
                <button type="button" tabIndex={-1} data-on={k === pick || undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => call(f, caret - word.length)}>
                  <b className="fx-sign">{f.sign}</b>
                  <small>{f.what}</small>
                </button>
              </li>
            ))}
          </ul>
        ) : shown ? (
          <p className="fx-error" role="alert">
            <Icon name="warn" size={18} />
            <span>
              {shown.text || shown.title}
              {shown.text && shown.title !== 'Расчёт не получился' && <b> {shown.title}</b>}
            </span>
          </p>
        ) : (
          inside && (
            <p className="fx-in">
              <b className="fx-sign">{inside.sign}</b> {inside.what}
            </p>
          )
        )}
      </div>
      <div className="fx-keys" onPointerDown={(e) => (e.target as HTMLElement).closest('.fx-func') || e.preventDefault()}>
        {blocks.map((b) => (
          <button key={b.id} type="button" className="fx-ref" title={b.what} aria-label={`Вставить блок ${b.id}: ${b.what}`} onClick={() => insert(b.id, b.id.length)}>
            {b.id}
          </button>
        ))}
        {SIGNS.map(([name, text]) => (
          <button key={name} type="button" className="fx-key" aria-label={`Вставить ${name}`} onClick={() => insert(text, text.length)}>
            {name}
          </button>
        ))}
        <button ref={func} type="button" className="fx-func" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="func" size={18} />
          Функции
        </button>
      </div>
      <Panel open={open} onClose={() => setOpen(false)} anchor={func} title="Функции" width={440} align="end">
        <Catalog
          mono
          items={PALETTE}
          label="Функции"
          hint="Например: доля, рост, цены"
          onPick={(id) => {
            setOpen(false);
            call(findFunction(id)!);
          }}
        />
      </Panel>
    </div>
  );
}

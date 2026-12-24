import { useRef, useState } from 'react';
import type { FileKind } from '@/export';
import type { Outcome } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import { useMedia, PHONE } from '@/ui/hooks';
import { Icon, type IconName } from '@/ui/icons';
import { Panel } from '@/ui/Panel';
import { linkOf } from './address';
import { download, exportMeta } from './files';

type Kind = FileKind | 'png' | 'svg';

const FILES: { id: Kind; label: string; what: string; icon: IconName }[] = [
  { id: 'xlsx', label: 'Excel', what: 'Таблица, данные и живые формулы там, где они есть', icon: 'table' },
  { id: 'docx', label: 'Word', what: 'Методика для статьи: формулы, источники, график', icon: 'file' },
  { id: 'png', label: 'Картинка PNG', what: 'График с подписью и источником', icon: 'line' },
  { id: 'svg', label: 'Картинка SVG', what: 'Тот же график, тянется без потери качества', icon: 'line' },
  { id: 'csv', label: 'CSV', what: 'Числа одной длинной таблицей для R, Python, Stata', icon: 'table' },
  { id: 'md', label: 'Markdown', what: 'Методика простым текстом', icon: 'file' },
  { id: 'tex', label: 'LaTeX', what: 'Таблица результата', icon: 'func' },
  { id: 'bib', label: 'BibTeX', what: 'Источники и литература', icon: 'file' },
];
const CODE: typeof FILES = [
  { id: 'py', label: 'Код Python', what: 'Читает CSV с этой страницы и повторяет модель', icon: 'code' },
  { id: 'r', label: 'Код R', what: 'То же в R: lm, sandwich, fixest', icon: 'code' },
  { id: 'stata', label: 'Код Stata', what: 'То же в Stata. Запуском этот код не проверен', icon: 'code' },
];

export function Actions({ recipe, out, undo, redo, canUndo, canRedo }: { recipe: Recipe; out: Outcome | null; undo(): void; redo(): void; canUndo: boolean; canRedo: boolean }) {
  return (
    <div className="actions">
      <div className="actions-undo" hidden={!canUndo && !canRedo}>
        <button type="button" className="round" aria-label="Отменить" title="Отменить" disabled={!canUndo} onClick={undo}>
          <Icon name="undo" />
        </button>
        <button type="button" className="round" aria-label="Вернуть" title="Вернуть" disabled={!canRedo} onClick={redo}>
          <Icon name="redo" />
        </button>
      </div>
      <Share recipe={recipe} title={out?.title} />
      <Save recipe={recipe} out={out} />
    </div>
  );
}

function Share({ recipe, title }: { recipe: Recipe; title?: string }) {
  const [done, setDone] = useState(false);
  const [manual, setManual] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const phone = useMedia(PHONE);
  const link = linkOf(recipe);
  const share = async () => {
    if (phone && navigator.share) {
      // Отказ в окне «поделиться» это не ошибка
      await navigator.share({ title, url: link }).catch(() => {});
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {
      setManual(true);
    }
  };
  return (
    <>
      <button ref={ref} type="button" className="btn btn-soft" onClick={share}>
        <Icon name={done ? 'check' : 'link'} />
        <span aria-live="polite">{done ? 'Скопировано' : 'Ссылка'}</span>
      </button>
      <Panel open={manual} onClose={() => setManual(false)} anchor={ref} title="Ссылка на этот расчёт" align="end" width={420}>
        <label className="find">
          <Icon name="link" />
          <input data-focus readOnly value={link} aria-label="Ссылка на этот расчёт" onFocus={(e) => e.target.select()} />
        </label>
        <p className="hint" style={{ marginTop: 14 }}>
          Скопируйте адрес: он откроет этот же расчёт со всеми настройками.
        </p>
      </Panel>
    </>
  );
}

function Save({ recipe, out }: { recipe: Recipe; out: Outcome | null }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [error, setError] = useState('');
  const save = async (kind: Kind) => {
    if (busy || !out) return;
    setBusy(kind);
    setError('');
    try {
      await download(kind, recipe, out, await exportMeta(recipe));
      setOpen(false);
    } catch (e) {
      setError(`Файл не собрался: ${(e as Error).message || 'неизвестная ошибка'}. Попробуйте другой формат.`);
    } finally {
      setBusy(null);
    }
  };
  const list = out?.model ? [...FILES, ...CODE.filter((x) => out.model!.code[x.id as 'py'])] : FILES;
  return (
    <>
      <button ref={ref} type="button" className="btn btn-go" disabled={!out} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="download" />
        Скачать
      </button>
      <Panel open={open} onClose={() => setOpen(false)} anchor={ref} title="Скачать" align="end" width={380}>
        <div className="list">
          {list.map((f) => (
            <button key={f.id} type="button" className="row" disabled={busy !== null && busy !== f.id} aria-busy={busy === f.id || undefined} onClick={() => save(f.id)}>
              <Icon name={f.icon} className="row-icon" />
              <span className="row-text">
                <span>{busy === f.id ? 'Собираю файл…' : f.label}</span>
                <small>{f.what}</small>
              </span>
            </button>
          ))}
        </div>
        {error && <p className="hint">{error}</p>}
      </Panel>
    </>
  );
}

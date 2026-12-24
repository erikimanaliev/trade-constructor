import { useState } from 'react';
import { Segmented } from '../Segmented';
import { Countries } from './Countries';

/** Страны-партнёры: взять только этих или всех, кроме этих. */
export function Partners({ only, except, onChange, onDone }: { only: string[]; except: string[]; onChange(only: string[], except: string[]): void; onDone(): void }) {
  const [mode, setMode] = useState<'only' | 'except'>(except.length && !only.length ? 'except' : 'only');
  return (
    <div className="picker">
      <Segmented<'only' | 'except'>
        fill
        size="s"
        label="Как отбирать партнёров"
        value={mode}
        onChange={setMode}
        options={[
          { id: 'only', label: only.length ? `Только эти (${only.length})` : 'Только эти' },
          { id: 'except', label: except.length ? `Все, кроме (${except.length})` : 'Все, кроме' },
        ]}
      />
      <Countries key={mode} max={12} groups={false} unions value={mode === 'only' ? only : except} onChange={(v) => (mode === 'only' ? onChange(v, except) : onChange(only, v))} onDone={onDone} empty={mode === 'only' ? 'Все партнёры' : undefined} />
    </div>
  );
}

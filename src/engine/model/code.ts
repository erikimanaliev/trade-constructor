import type { ModelResult } from '../outcome';
import type { ModelSpec } from '../recipe';
import type { Fitted } from './estimate';
import type { Frame } from './frame';

export function codeFor(f: Frame, spec: ModelSpec, fits: Fitted[]): ModelResult['code'] {
  void f;
  void spec;
  void fits;
  return { py: '', r: '', stata: '' };
}

/// <reference lib="webworker" />
import { load } from '@/i18n/load';
import type { Ask, open, Reply } from './session';

/** Расчёты идут здесь, чтобы страница не замирала. Тот же код умеет работать и без воркера, см. client.ts */
let session: ReturnType<typeof open> | undefined;

/** Язык приходит именем воркера. Словарь нужен раньше кода расчётов, поэтому код загружается вторым. */
const ready = load(self.name === 'en' ? 'en' : 'ru').then(() => import('./session'));

self.onmessage = async ({ data }: MessageEvent<{ base?: string; id: number; ask: Ask }>) => {
  const { faultOf, open } = await ready;
  if (data.base) session = open(data.base);
  const send = (r: Reply) => self.postMessage(r);
  try {
    send({ id: data.id, ok: await session!.answer(data.ask, (text) => send({ id: data.id, progress: text })) });
  } catch (e) {
    send({ id: data.id, fault: faultOf(e) });
  }
};

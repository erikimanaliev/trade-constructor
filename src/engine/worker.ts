/// <reference lib="webworker" />
import { faultOf, open, type Ask, type Reply } from './session';

/** Расчёты идут здесь, чтобы страница не замирала. Тот же код умеет работать и без воркера, см. client.ts */
let session: ReturnType<typeof open> | undefined;

self.onmessage = async ({ data }: MessageEvent<{ base?: string; id: number; ask: Ask }>) => {
  if (data.base) session = open(data.base);
  const send = (r: Reply) => self.postMessage(r);
  try {
    send({ id: data.id, ok: await session!.answer(data.ask, (text) => send({ id: data.id, progress: text })) });
  } catch (e) {
    send({ id: data.id, fault: faultOf(e) });
  }
};

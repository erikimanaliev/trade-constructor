import type { Swap } from '../swap';
import { parquetRead } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';

export type Columns = Record<string, ArrayLike<number>>;

/** Откуда расчёты берут файлы. В браузере это сеть, в тестах и при сборке память или диск. */
export interface Store {
  json<T>(path: string): Promise<T>;
  parquet(path: string): Promise<Columns>;
  has(path: string): Promise<boolean>;
  /** Длинный ряд: коды товаров 1992 года */
  long?: boolean;
}

export async function decodeParquet(file: ArrayBuffer): Promise<Columns> {
  const chunks = new Map<string, ArrayLike<number>[]>();
  await parquetRead({
    file,
    compressors,
    onChunk: (c) => {
      const list = chunks.get(c.columnName) ?? [];
      list.push(c.columnData as unknown as ArrayLike<number>);
      chunks.set(c.columnName, list);
    },
  });
  const out: Columns = {};
  for (const [name, parts] of chunks) {
    if (parts.length === 1 && typeof parts[0][0] !== 'bigint') {
      out[name] = parts[0];
      continue;
    }
    const all = new Float64Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) for (let i = 0; i < p.length; i++) all[at++] = Number(p[i]);
    out[name] = all;
  }
  return out;
}

/** Ошибка сети или отсутствующий файл: показываем человеку, а не прячем. */
export class LoadError extends Error {
  constructor(
    readonly path: string,
    readonly status: number,
  ) {
    super(status === 404 ? `Файл данных ${path} не найден` : `Не удалось загрузить ${path}${status ? ` (код ${status})` : ''}. Проверьте соединение и попробуйте ещё раз`);
    this.name = 'LoadError';
  }
}

/** Таких данных на сайте нет. Сообщение говорит, чего именно нет и что выбрать вместо этого. */
export class NotAvailable extends Error {
  constructor(
    /** Чего нет */
    readonly what: string,
    /** Что поменять, чтобы расчёт получился */
    readonly hint = '',
    /** Готовая замена одним нажатием */
    readonly swap: Swap[] = [],
  ) {
    super(hint ? `${what} ${hint}` : what);
    this.name = 'NotAvailable';
  }
}

export function httpStore(base: string): Store {
  const cache = new Map<string, Promise<unknown>>();
  const keep = <T,>(key: string, make: () => Promise<T>): Promise<T> => {
    let p = cache.get(key) as Promise<T> | undefined;
    if (!p) {
      p = make();
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    return p;
  };
  const get = async (path: string) => {
    let r: Response;
    try {
      r = await fetch(base + path);
    } catch {
      throw new LoadError(path, 0);
    }
    if (!r.ok) throw new LoadError(path, r.status);
    return r;
  };
  return {
    json: <T,>(path: string) => keep(path, async () => (await (await get(path)).json()) as T),
    parquet: (path) => keep(path, async () => decodeParquet(await (await get(path)).arrayBuffer())),
    has: (path) => keep(`?${path}`, async () => (await fetch(base + path, { method: 'HEAD' })).ok),
  };
}

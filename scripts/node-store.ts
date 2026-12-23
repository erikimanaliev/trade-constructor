import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { decodeParquet, LoadError, type Columns, type Store } from '../src/engine/data/store';

const ROOT = resolve(import.meta.dirname, '..');

/** Где лежат файлы данных: мелкие в репозитории, куски BACI отдельно, потому что весят больше ста мегабайт. */
export function resolveData(path: string): string {
  return path.startsWith('baci/') ? join(process.env.BACI_DIR ?? join(ROOT, '.baci'), path.slice(5)) : join(ROOT, 'data', path);
}

/** То же хранилище, что в браузере, только с диска: для сверки, сборки стартовой страницы и тестов на настоящих данных. */
export function diskStore(): Store {
  const cache = new Map<string, Promise<unknown>>();
  const keep = <T,>(key: string, make: () => Promise<T>) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key) as Promise<T>;
  };
  const read = async (path: string) => {
    const file = resolveData(path);
    if (!existsSync(file)) throw new LoadError(path, 404);
    return readFile(file);
  };
  return {
    json: <T,>(path: string) => keep(path, async () => JSON.parse((await read(path)).toString('utf8')) as T),
    parquet: (path) =>
      keep<Columns>(path, async () => {
        const b = await read(path);
        return decodeParquet(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
      }),
    has: async (path) => existsSync(resolveData(path)),
  };
}

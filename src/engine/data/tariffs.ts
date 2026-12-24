import type { Store } from './store';

/** Пошлины CEPII MAcMap: экспортёр i, импортёр j, год y, средняя пошлина t в процентах. Раз в три года. */
export const TARIFF_YEARS = [2010, 2013, 2016, 2019];

export interface Tariffs {
  i: ArrayLike<number>;
  j: ArrayLike<number>;
  y: ArrayLike<number>;
  t: ArrayLike<number>;
}

export const readTariffs = async (store: Store): Promise<Tariffs> => (await store.parquet('macmap/tariffs.parquet')) as unknown as Tariffs;

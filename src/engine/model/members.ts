import { GROUPS } from '../refs';

/** Кто в каком союзе состоял в данном году. ВТО и Евросоюз лежат в data/gravity/members.json, их готовит pipeline/gravity.py. */
export interface Members {
  /** Год вступления в ВТО */
  wto: Record<string, number>;
  eu: string[];
  euFrom: Record<string, number>;
  euTo: Record<string, number>;
}

const group = (id: string) => new Set(GROUPS.find((g) => g.id === id)!.members);
const CIS = group('cis');
const EXUSSR = group('exussr');

export type Club = 'wto' | 'eu' | 'eaeu' | 'cis' | 'exussr';

export function inClub(club: Club, iso: string, year: number, m?: Members): boolean {
  switch (club) {
    case 'wto':
      return iso in m!.wto && year >= m!.wto[iso];
    case 'eu':
      return m!.eu.includes(iso) && year >= (m!.euFrom[iso] ?? 0) && year <= (m!.euTo[iso] ?? 9999);
    case 'eaeu':
      // с 2010 по 2014 год это Таможенный союз трёх стран
      return (year >= 2010 && (iso === 'RUS' || iso === 'BLR' || iso === 'KAZ')) || (year >= 2015 && (iso === 'ARM' || iso === 'KGZ'));
    case 'cis':
      return CIS.has(iso);
    case 'exussr':
      return EXUSSR.has(iso);
  }
}

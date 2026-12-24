import type { Store } from '../data/store';
import { sheetNotes } from '../notes';
import type { Note } from '../outcome';
import type { Params, Sheet, TradeBlock } from '../recipe';
import type { Broken } from '../say';
import { runSheet } from '../sheet';
import { damageOf } from '../unseen';
import { trade } from './build';

/**
 * Предупреждения и сравнимость лет для показателя со своим алгоритмом.
 * Считается простой лист «вся торговля этих стран»: у него те же пропуски, что и у самого показателя.
 */
export async function background(store: Store, countries: string[], years: Params['years'], flow: Partial<TradeBlock>): Promise<{ notes: Note[]; broken: Broken }> {
  const sheet: Sheet = { countries, years, blocks: [trade('A', flow)], expr: 'A' };
  const run = await runSheet(store, sheet);
  const [notes, damage] = await Promise.all([sheetNotes(store, sheet, run), damageOf(store, run, years)]);
  return { notes, broken: damage.broken };
}

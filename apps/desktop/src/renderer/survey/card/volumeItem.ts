/**
 * The comparison a new volume starts with. Apart from the card and free of any store, so the
 * measurement store can give it to a volume as it is drawn.
 */
import type { BaseSpec, ComparisonItem } from '@aio/schema';
import { newItemId } from '@aio/survey';

/** The default base of a new volume: a triangulated surface through the pile's toe. */
export const DEFAULT_BASE: BaseSpec = { kind: 'smart' };

/** A new volume's comparison: the default base (Toe surface) under the current survey. */
export function volumeItem(taken: readonly { id: string }[]): ComparisonItem {
  return { id: newItemId(taken), from: DEFAULT_BASE, to: { kind: 'current' }, useDeadband: false };
}

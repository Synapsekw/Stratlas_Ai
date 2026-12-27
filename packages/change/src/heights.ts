import type { ChangeSet } from '@aio/schema';

/**
 * Whether the volumes of a surface change set can be trusted in height: `unchecked` when the job
 * found too little unchanged ground to compare the two dates, `old` when the set is from before
 * `change.surface` recorded the check (it could then miss surveys that lean or sit apart), null
 * when the heights agree or the set holds no surface volumes.
 */
export function heightsDoubt(
  set: Pick<ChangeSet, 'producer' | 'stats'>,
): 'unchecked' | 'old' | null {
  if (set.producer !== 'change.surface') return null;
  const checked = set.stats.heightsChecked;
  if (checked === undefined) return 'old';
  return checked === 0 ? 'unchecked' : null;
}

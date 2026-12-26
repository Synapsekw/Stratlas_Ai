/**
 * A person accepts the app's own calculation for piles it moved from the old stockpile kit's
 * (Volumetrics Phase 2, option A). An ordinary edit: it waits for Save (or Autosave), one Undo
 * takes it back, and a read-only project offers none.
 */
import type { ComparisonResult, SurveyMeasurement } from '@aio/schema';
import { acceptMethodReview, methodReviewOf } from '@aio/survey';
import { t } from '@aio/ui';
import { authorName } from '../author';
import { compareStore, isStale, seriesStale } from './compareStore';
import { replaceMeasurements, setMeasureNote } from './measureStore';

/** A date's new figure as the card shows it: null while it is missing, refused or stale. */
export function newFigure(m: SurveyMeasurement, r: ComparisonResult | undefined): number | null {
  if (!r || r.status === 'refused' || r.status === 'stale') return null;
  // the headline goes by the stored figure's fingerprint, a dated row by its date's
  const stored = m.results.some((x) => x.fingerprint === r.fingerprint);
  const stale = stored ? isStale(compareStore.getState(), m, r) : seriesStale(m, r);
  return stale ? null : r.netM3;
}

/** The pile waits for review and has a new, current figure to accept. */
export function canAcceptMethod(m: SurveyMeasurement): boolean {
  const review = methodReviewOf(m);
  return review?.pending === true && review.rows.some((r) => newFigure(m, r.now) !== null);
}

/** Accept the new figures of those of `ms` that can be; how many were. */
export function acceptMethod(ms: readonly SurveyMeasurement[]): number {
  const at = new Date().toISOString();
  const next = ms.filter(canAcceptMethod).map((m) => acceptMethodReview(m, at, authorName()));
  if (next.length === 0) return 0;
  const seq = replaceMeasurements(next, { undoable: true });
  if (seq === null) return 0;
  setMeasureNote({
    text: t('vol.method.accepted', { count: next.length }),
    danger: false,
    undo: true,
  });
  return next.length;
}

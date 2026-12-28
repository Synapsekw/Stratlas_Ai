/**
 * A person accepts the app's own calculation for piles it moved from the old stockpile kit's
 * (Volumetrics Phase 2, option A). An ordinary edit: it waits for Save (or Autosave), one Undo
 * takes it back, and a read-only project offers none.
 */
import type { ComparisonResult, SurveyMeasurement } from '@aio/schema';
import { acceptMethodReview, methodReviewOf, seriesApplies } from '@aio/survey';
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

/**
 * The pile waits for review and everything to review is there: a current figure, and an answer
 * (a figure, or that there can be none) on every date of the project it had an old figure on. A
 * comparison without a side that follows the date is worked out once, so only its figure counts.
 */
export function canAcceptMethod(m: SurveyMeasurement): boolean {
  const review = methodReviewOf(m);
  if (review?.pending !== true) return false;
  const headline = m.results.find((r) => r.item === m.items[0]?.id);
  const figures = [headline, ...review.rows.map((r) => r.now)];
  if (!figures.some((r) => newFigure(m, r) !== null)) return false;
  const item = m.items[0];
  if (!item || !seriesApplies(item)) return true;
  const captures = new Set(compareStore.getState().captures.map((c) => c.id));
  return review.rows.every(
    (r) => !captures.has(r.capture) || r.now?.status === 'refused' || newFigure(m, r.now) !== null,
  );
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

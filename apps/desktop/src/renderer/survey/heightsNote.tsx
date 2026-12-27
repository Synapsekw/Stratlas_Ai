/**
 * What is said beside a figure between two surveys whose heights do not agree over the ground that
 * did not change (`ComparisonResult.heights`), or could not be compared. The figure itself is never
 * changed or held back. One wording for the volume card, the pile panel, Cut & fill and the
 * reports; nothing is said of surveys that agree, or of a figure on a base.
 */
import { formatNumber, fromSI, localeOf, unitLabel, type NumberLocale } from '@aio/geo';
import type { ComparisonResult, SurfaceHeights, SurveyUnits } from '@aio/schema';
import type { TimeRow } from '@aio/survey';
import { t, useT } from '@aio/ui';
import type { ReactElement } from 'react';

export interface HeightsNote {
  tone: 'warn' | 'muted';
  text: string;
}

/** The surveys differ in height: a volume between them may be wrong. */
export const heightsDiffer = (h: SurfaceHeights | undefined): boolean =>
  h !== undefined && h.state !== 'level' && h.state !== 'unknown';

/** The note for one comparison, or null when there is nothing to say. */
export function heightsNote(
  h: SurfaceHeights | undefined,
  units: Pick<SurveyUnits, 'distance'>,
  locale: NumberLocale = localeOf(units.distance),
): HeightsNote | null {
  if (!h || h.state === 'level') return null;
  if (h.state === 'unknown') return { tone: 'muted', text: t('vol.heights.unknown') };
  const unit = unitLabel(units.distance);
  const bare = (m: number) => formatNumber(fromSI(m, 'distance', units.distance), 2, locale);
  const signed = (m = 0) => `${m > 0 ? '+' : ''}${bare(m)} ${unit}`;
  if (h.state === 'offset') {
    const by = h.offsetM ?? 0;
    return {
      tone: 'warn',
      text: t(by < 0 ? 'vol.heights.lower' : 'vol.heights.higher', {
        by: `${bare(Math.abs(by))} ${unit}`,
      }),
    };
  }
  const span = { low: signed(h.lowM), high: signed(h.highM) };
  return {
    tone: 'warn',
    text:
      h.state === 'bent'
        ? t('vol.heights.bent', span)
        : // the same number in any unit: so many per hundred
          t('vol.heights.lean', {
            ...span,
            slope: formatNumber(h.slopeMPer100M ?? 0, 1, locale),
            unit,
          }),
  };
}

/** The note as text, for a table's status or a file's note column; '' when there is none. */
export const heightsText = (
  r: Pick<ComparisonResult, 'heights' | 'status'> | null | undefined,
  units: Pick<SurveyUnits, 'distance'>,
): string => (r && r.status !== 'refused' ? (heightsNote(r.heights, units)?.text ?? '') : '');

function Note({ tone, text }: HeightsNote): ReactElement {
  return (
    <p
      className={tone === 'warn' ? 'notice warn small' : 'small faint'}
      role="note"
      data-testid="survey-heights"
      data-tone={tone}
    >
      {text}
    </p>
  );
}

/** The note under one comparison's figures. */
export function HeightsWarning({
  heights,
  units,
  locale,
}: {
  heights: SurfaceHeights | undefined;
  units: Pick<SurveyUnits, 'distance'>;
  locale?: NumberLocale;
}): ReactElement | null {
  // the text follows the language of the app
  useT();
  const note = heightsNote(heights, units, locale);
  return note && <Note {...note} />;
}

/** The dates of a volume over time whose two surveys differ in height, or could not be compared. */
export function HeightsOverTime({
  rows,
  dateOf,
}: {
  rows: readonly TimeRow[];
  dateOf: (r: TimeRow) => string;
}): ReactElement | null {
  useT();
  const on = (pick: (h: SurfaceHeights | undefined) => boolean) =>
    rows
      .filter((r) => r.valueM3 !== null && pick(r.heights))
      .map(dateOf)
      .join(', ');
  const differ = on(heightsDiffer);
  const unknown = on((h) => h?.state === 'unknown');
  if (!differ && !unknown) return null;
  return (
    <>
      {differ && <Note tone="warn" text={t('vol.heights.dates', { dates: differ })} />}
      {unknown && <Note tone="muted" text={t('vol.heights.datesUnknown', { dates: unknown })} />}
    </>
  );
}

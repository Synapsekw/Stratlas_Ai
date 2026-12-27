/**
 * The project's survey dates as `densityOn` reads them (volumetrics redesign, Stage C): a capture
 * id to its date, from the manifest's captures. Pure, so every reader of a dated density (the
 * pile panel, the volume card, the 3D callouts, the Materials pane) shares it without a store.
 * Also the date whose figures show, and when a figure shown is another date's.
 */
import type { SiteMaterial } from '@aio/schema';
import { densityOn, type CaptureDateOf, type TimeRow } from '@aio/survey';
import { formatDate } from '@aio/ui';

/** A capture and its ISO date ('' or absent: no date). */
export interface DatedCapture {
  id: string;
  date?: string;
}

/** A capture's date as milliseconds, null for an undated or unknown capture. */
export function captureDateOf(captures: readonly DatedCapture[]): CaptureDateOf {
  const at = new Map<string, number>();
  for (const c of captures) {
    if (!c.date) continue;
    const t = Date.parse(c.date.slice(0, 10));
    if (Number.isFinite(t)) at.set(c.id, t);
  }
  return (capture) => at.get(capture) ?? null;
}

/** The dated captures, oldest first (undated ones left out). */
export function datedCaptures(captures: readonly DatedCapture[]): DatedCapture[] {
  const dateOf = captureDateOf(captures);
  return captures
    .filter((c) => dateOf(c.id) !== null)
    .sort((a, b) => (dateOf(a.id) ?? 0) - (dateOf(b.id) ?? 0));
}

/**
 * Rows over time weighed date by date: each row's tonnes at the material's density on its own
 * date (`densityOn`), so a density edited from a later date leaves the earlier dates' tonnes as
 * they were. No material, or no density on a date: no tonnes there.
 */
export function weighRows<R extends Pick<TimeRow, 'capture' | 'valueM3' | 'tonnes'>>(
  rows: readonly R[],
  material: SiteMaterial | null | undefined,
  dateOf: CaptureDateOf,
): R[] {
  return rows.map((r) => {
    const d = material ? densityOn(material, r.capture, dateOf) : null;
    return { ...r, tonnes: r.valueM3 !== null && d !== null ? r.valueM3 * d : null };
  });
}

/**
 * The survey date whose figures the rows, labels and cards show: the date in focus (the notch's)
 * when the project has it, else the latest survey date; null without one.
 */
export function captureInFocus(
  focus: string | null,
  manifest: { captures: readonly { id: string; date: string }[] } | null,
): string | null {
  // with no project open there is nothing to check the focus against
  if (manifest === null) return focus;
  const captures = manifest.captures;
  if (focus !== null && captures.some((c) => c.id === focus)) return focus;
  return [...captures].sort((a, b) => a.date.localeCompare(b.date)).at(-1)?.id ?? null;
}

/** A figure shown on another date than the one in focus: both as a sentence names them. */
export interface FiguresElsewhere {
  /** The capture in focus. */
  capture: string;
  /** The date the figures are from, and the one in focus. */
  figures: string;
  focus: string;
}

/**
 * The figures shown are of `shown` while another survey date is in focus (the latest one when none
 * is, `captureInFocus`): the two dates, with the year only when they differ in it, or by their
 * labels when a day cannot tell them apart. Null when they are one date, nothing is shown, or the
 * project does not list the date.
 */
export function figuresElsewhere(
  shown: string | null,
  focus: string | null,
  captures: readonly { id: string; date: string; label: string }[],
): FiguresElsewhere | null {
  const asked = captureInFocus(focus, { captures });
  if (shown === null || asked === null || shown === asked) return null;
  const a = captures.find((c) => c.id === shown);
  const b = captures.find((c) => c.id === asked);
  if (!a || !b) return null;
  const sameDay = a.date.slice(0, 10) === b.date.slice(0, 10);
  const year = a.date.slice(0, 4) !== b.date.slice(0, 4);
  const name = (c: { date: string; label: string }) =>
    sameDay || !c.date ? c.label : formatDate(c.date, { year });
  return { capture: asked, figures: name(a), focus: name(b) };
}

/**
 * The line that says which flight an imported finding was taken on and when: "Flight 3, 1 Nov
 * 2026, 08:15:30 UTC". The issue card and the issue register report print the same line.
 */
import { formatClock, formatDate, t } from '@aio/ui';

/** The day and the UTC clock of an ISO time: "1 Nov 2026, 08:15:30 UTC". */
export function captureTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return `${formatDate(new Date(ms).toISOString())}, ${formatClock(ms)} UTC`;
}

/**
 * The flight and capture time of a finding as one line, or null when it has neither. A flight
 * the export itself named "Flight 3" is not printed as "Flight Flight 3".
 */
export function flightLine(
  flight: { name: string; capturedAt: string | null } | null | undefined,
): string | null {
  if (!flight) return null;
  const name = flight.name.trim().replace(/^flight\s+(?=\S)/i, '');
  const time = flight.capturedAt ? captureTime(flight.capturedAt) : '';
  if (name && time) return t('fly.card.flightAt', { flight: name, time });
  if (name) return t('fly.card.flight', { flight: name });
  return time ? t('fly.card.capturedAt', { time }) : null;
}

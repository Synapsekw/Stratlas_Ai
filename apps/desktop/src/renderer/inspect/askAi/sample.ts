/** Photos a try-out looks at before the full run. */
export const TRIAL_PHOTOS = 3;

/** At most `n` of the list, spread evenly over it (a flight's first photos all look alike). */
export function sampleItems<T>(items: readonly T[], n: number): T[] {
  if (items.length <= n) return [...items];
  return Array.from(
    { length: n },
    (_, k) => items[Math.floor(((k + 0.5) * items.length) / n)],
  ).filter((x): x is T => x !== undefined);
}

import type { ReportRow } from '@aio/project/export';

/** Keep the printed crop, mask and caption attached to the first decodable photo. */
export async function loadPhoto<T>(
  row: Pick<ReportRow, 'photo' | 'photoCandidates' | 'photoFallback'>,
  read: (path: string) => Promise<T | null>,
): Promise<T | null> {
  const tried = new Set<string>();
  for (const pick of row.photoCandidates ?? [row.photo]) {
    if (!pick?.src || tried.has(pick.src)) continue;
    tried.add(pick.src);
    let image: T | null;
    try {
      image = await read(pick.src);
    } catch {
      // An unavailable asset or decoder failure can affect just one sighting.
      continue;
    }
    if (image === null) continue;
    if (pick !== row.photo) {
      row.photo = pick;
      row.photoFallback = true;
    }
    return image;
  }
  return null;
}

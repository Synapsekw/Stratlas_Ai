import {
  defectMarks,
  spaceOfIssue,
  spaceOfLayer,
  type Issue,
  type PhotoRef,
  type ProjectManifest,
} from '@aio/schema';
import { photoCandidates, type PhotoPick } from './facts';

export interface InspectionPhoto extends PhotoPick {
  kind: 'original' | 'marked' | 'thermal';
  /** Null if the selected picture or its sighting has been removed. */
  item: PhotoRef | null;
  capturedUtcMs: number | null;
  /** One-based snapshot number within the finding, zero for a stale selection. */
  snapshot: number;
}

type Ref = Pick<PhotoPick, 'layer' | 'photo'>;

const keyOf = (p: Ref) => JSON.stringify([p.layer, p.photo]);
const rank = { original: 0, marked: 1, thermal: 2 };
function baseOf(p: InspectionPhoto) {
  if (p.kind === 'thermal') return p.photo.replace(/-thermal$/, '');
  if (p.kind === 'marked') return p.photo.replace(/-annotated$/, '');
  return p.photo;
}

const kindOf = (photo: string, thermal: boolean) =>
  thermal ? 'thermal' : photo.endsWith('-annotated') ? 'marked' : 'original';

/**
 * Imported sightings list originals, then marked pictures, then thermal pictures. A point on
 * the original can be much smaller than the full-frame box on its marked copy. Match by
 * snapshot, never by the position of a sighting in that list or just by the area of its box.
 */
export function inspectionPhotoOptions(m: ProjectManifest, issue: Issue): InspectionPhoto[] {
  const space = spaceOfIssue(m, issue);
  const photos = new Map<string, InspectionPhoto>();
  const snapshots = issue.external?.snapshots ?? [];
  for (const pick of photoCandidates(m, issue)) {
    const key = keyOf(pick);
    if (photos.has(key)) continue;
    const layer = m.layers.find((l) => l.id === pick.layer);
    const item =
      layer?.kind === 'photos' && spaceOfLayer(layer, m) === space
        ? (layer.items.find((i) => i.id === pick.photo) ?? null)
        : null;
    const kind = kindOf(pick.photo, pick.thermal);
    photos.set(key, {
      ...pick,
      src: item ? pick.src : null,
      item,
      kind,
      capturedUtcMs: item?.takenAt ? Date.parse(item.takenAt) : null,
      snapshot: 0,
    });
  }

  const options = [...photos.values()];
  const groups = new Map<string, number>();
  let next = snapshots.length + 1;
  for (const p of options) {
    let base = baseOf(p);
    // The importer caps IDs at 119 characters plus a dash and eight hex digits. A marked
    // copy may be capped even when the original ID still fits. Match only a unique prefix.
    if (
      p.kind === 'original' &&
      /^.{119}-[a-f0-9]{8}$/.test(p.photo) &&
      !snapshots.includes(p.photo)
    ) {
      const prefix = p.photo.slice(0, 119);
      const matches = snapshots.filter(
        (id) => id.length >= 119 && id.length <= 128 && id.startsWith(prefix),
      );
      if (matches.length === 1 && matches[0]) {
        base = matches[0];
        p.kind = 'marked';
      }
    }
    const key = keyOf({ layer: p.layer, photo: base });
    const known = snapshots.indexOf(base);
    p.snapshot = known >= 0 ? known + 1 : (groups.get(key) ?? next++);
    groups.set(key, p.snapshot);
  }
  // A shortened thermal ID has lost its suffix. Only attach it when the layer and capture
  // identify a single snapshot. The lone snapshot of an older import may have no clock.
  for (const p of options) {
    if (p.kind !== 'thermal' || p.photo.endsWith('-thermal')) continue;
    const possible = options.filter(
      (q) =>
        q.layer === p.layer &&
        q.item &&
        q.kind !== 'thermal' &&
        (p.capturedUtcMs !== null ? q.capturedUtcMs === p.capturedUtcMs : snapshots.length === 1),
    );
    const matching = new Set(possible.map((q) => q.snapshot));
    if (matching.size === 1 && possible[0]) p.snapshot = possible[0].snapshot;
  }

  // Prefer the snapshot that raised the finding. Original beats marked and thermal, then
  // use the ordinary photo ranking (largest mark, stable on ties) if capture times are absent.
  const at = issue.external?.capturedAt ? Date.parse(issue.external.capturedAt) : null;
  // Keep the capture order for observations. A confirmed finding needs its marked
  // snapshot in the default delivery selection, even when another was rated higher.
  const marked = new Set(
    issue.inspectionReview?.classification === 'confirmed' ? defectMarks(issue).map(keyOf) : [],
  );
  const priority = (p: InspectionPhoto) =>
    (p.item ? 0 : 20) +
    (marked.has(keyOf(p)) ? 0 : 8) +
    (at !== null && p.capturedUtcMs === at ? 0 : 3) +
    rank[p.kind];
  return options.sort((a, b) => priority(a) - priority(b));
}

/** The card and both reports honour an explicit order, including unavailable pictures. */
export function inspectionEvidence(
  m: ProjectManifest,
  issue: Issue,
  options: readonly InspectionPhoto[] = inspectionPhotoOptions(m, issue),
): InspectionPhoto[] {
  const refs = issue.inspectionReview?.photos;
  if (refs?.length) {
    const byKey = new Map(options.map((p) => [keyOf(p), p]));
    return refs.map((ref) => {
      const thermal = ref.photo.endsWith('-thermal');
      return (
        byKey.get(keyOf(ref)) ?? {
          ...ref,
          thermal,
          kind: kindOf(ref.photo, thermal),
          box: null,
          src: null,
          item: null,
          capturedUtcMs: null,
          snapshot: 0,
        }
      );
    });
  }
  const first = options[0];
  if (!first) return [];
  const selected = new Map<InspectionPhoto['kind'], InspectionPhoto>();
  for (const p of options) {
    if (p.layer !== first.layer || p.snapshot !== first.snapshot || selected.has(p.kind)) continue;
    if (first.item && !p.item) continue;
    selected.set(p.kind, p);
  }
  return [...selected.values()].sort((a, b) => rank[a.kind] - rank[b.kind]);
}

/** Resolve the exact saved photo against this room and report selection, never a fallback. */
export function measurementPhoto(
  m: ProjectManifest,
  issue: Issue,
  selected?: readonly InspectionPhoto[],
): InspectionPhoto | undefined {
  const review = issue.inspectionReview;
  const ref = review?.measurementPhoto;
  if (!ref || !review.measurementId) return undefined;
  return (selected ?? inspectionEvidence(m, issue)).find(
    (p) => p.item && p.layer === ref.layer && p.photo === ref.photo,
  );
}

/** Clip-relative time for a finding. Keep imported fractional seconds up to milliseconds. */
export function videoOffset(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const fraction = String(ms % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor(ms / 60000) % 60;
  const whole = Math.floor(ms / 1000) % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = hours ? String(hours) + ':' + pad(minutes) : String(minutes);
  return start + ':' + pad(whole) + (fraction ? '.' + fraction : '');
}

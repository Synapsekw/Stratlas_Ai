import type { Issue, Sighting, Vec3 } from '@aio/schema';

const isCloudPoint = (s: Sighting): boolean => s.on === 'pointcloud' && s.geom.type === 'point3';

/** The 3D point an issue sits at in a point cloud (its first cloud point sighting), if any. */
export function findingPoint(issue: Issue): { layer: string; p: Vec3 } | null {
  for (const s of issue.sightings) {
    if (s.on === 'pointcloud' && s.geom.type === 'point3') return { layer: s.layer, p: s.geom.p };
  }
  return null;
}

/**
 * Move an issue's cloud point: replace the first cloud point sighting (or add one) and stamp
 * `updatedAt`. An imported finding is marked `moved` so a re-import keeps the person's edit.
 */
export function moveFindingPoint(issue: Issue, layer: string, p: Vec3, now: string): Issue {
  const next: Sighting = { on: 'pointcloud', layer, geom: { type: 'point3', p } };
  const at = issue.sightings.findIndex(isCloudPoint);
  const sightings =
    at < 0 ? [...issue.sightings, next] : issue.sightings.map((s, i) => (i === at ? next : s));
  const moved = { ...issue, sightings, updatedAt: now };
  const ext = issue.external;
  if (!ext) return moved;
  const previous = findingPoint(issue);
  const originalLocation =
    ext.locationCheck === 'moved'
      ? ext.originalLocation
      : previous
        ? { ...previous, locationCheck: ext.locationCheck, hitDistanceM: ext.hitDistanceM }
        : null;
  return {
    ...moved,
    external: { ...ext, originalLocation, locationCheck: 'moved', hitDistanceM: null },
  };
}

/** Restore only the imported point and its check, preserving subsequent edits to the finding. */
export function restoreFindingPoint(issue: Issue, now: string): Issue | null {
  const ext = issue.external;
  if (ext?.locationCheck !== 'moved' || ext.originalLocation === undefined) return null;
  const { originalLocation: original, ...source } = ext;
  const at = issue.sightings.findIndex(isCloudPoint);
  if (at < 0 || (original === null && issue.sightings.length === 1)) return null;
  const sightings = [...issue.sightings];
  if (original) {
    sightings[at] = {
      on: 'pointcloud',
      layer: original.layer,
      geom: { type: 'point3', p: original.p },
    };
  } else {
    sightings.splice(at, 1);
  }
  return {
    ...issue,
    sightings,
    updatedAt: now,
    external: {
      ...source,
      locationCheck: original?.locationCheck ?? 'no-hit',
      hitDistanceM: original?.hitDistanceM ?? null,
    },
  };
}

import type { Issue } from './annotation';

export type FindingLocationState = 'unplaced' | 'unchecked' | 'conflict' | 'agrees' | 'moved';

/** The current placement of a confined-space finding, independent of review decisions. */
export function findingLocationState(
  issue: Pick<Issue, 'sightings' | 'external' | 'source'>,
): FindingLocationState {
  if (!issue.sightings.some((s) => s.on === 'pointcloud' && s.geom.type === 'point3')) {
    return 'unplaced';
  }
  const ext = issue.external;
  if (!ext) return issue.source === 'human' ? 'moved' : 'unchecked';
  if (ext.locationCheck === 'moved') return 'moved';
  if (ext.locationSourceChanged) return 'unchecked';
  // Older no-hit imports could carry a placeholder point in front of the camera.
  if (ext.locationCheck === 'no-hit') return 'unplaced';
  const { wallDistanceM: wall, hitDistanceM: hit } = ext;
  // A shorter sensor reading alone does not establish a conflict with a more distant pin.
  if (ext.locationCheck === 'disagrees') {
    return wall === null || hit === null || hit < wall ? 'conflict' : 'unchecked';
  }
  if (wall === null) return 'unchecked';
  if (hit === null) return 'unplaced';
  return ext.locationCheck === 'agrees' ? 'agrees' : 'unchecked';
}

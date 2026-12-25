import { describe, expect, it } from 'vitest';
import { findingLocationState, type ExternalFinding, type Sighting } from './index';

const point: Sighting = {
  on: 'pointcloud',
  layer: 'cloud',
  geom: { type: 'point3', p: [1, 2, 3] },
};
const clip: Sighting = {
  on: 'video',
  layer: 'cam',
  track: [{ t: 3, geom: { type: 'box', x: 1, y: 2, w: 3, h: 4 } }],
};
const base: ExternalFinding = {
  source: 'flyability',
  poi: 'p',
  snapshots: ['s'],
  locationCheck: 'agrees',
  wallDistanceM: 2,
  hitDistanceM: 2,
};

describe('finding location evidence', () => {
  it('distinguishes a local draft from a video finding placed by hand', () => {
    expect(findingLocationState({ source: 'human', sightings: [clip] })).toBe('unplaced');
    expect(findingLocationState({ source: 'human', sightings: [clip, point] })).toBe('moved');
    expect(findingLocationState({ source: 'agent', sightings: [clip, point] })).toBe('unchecked');
  });

  it('requires a point even if an old import says the reading agrees or was moved', () => {
    expect(findingLocationState({ source: 'import', sightings: [clip], external: base })).toBe(
      'unplaced',
    );
    expect(
      findingLocationState({
        source: 'import',
        sightings: [clip],
        external: { ...base, locationCheck: 'moved' },
      }),
    ).toBe('unplaced');
  });

  it.each<[Partial<ExternalFinding>, string]>([
    [{}, 'agrees'],
    [{ locationCheck: 'no-hit' }, 'unplaced'],
    [{ locationCheck: 'unchecked' }, 'unchecked'],
    [{ locationCheck: 'disagrees', hitDistanceM: 1 }, 'conflict'],
    [{ locationCheck: 'disagrees', wallDistanceM: null }, 'conflict'],
    [{ locationCheck: 'disagrees', hitDistanceM: 3 }, 'unchecked'],
    [{ locationCheck: 'moved' }, 'moved'],
    [{ locationSourceChanged: true }, 'unchecked'],
    [{ locationSourceChanged: true, locationCheck: 'no-hit' }, 'unchecked'],
    [{ locationSourceChanged: true, locationCheck: 'moved' }, 'moved'],
  ])('interprets a stored pin and %o as %s', (patch, state) => {
    expect(
      findingLocationState({
        source: 'import',
        sightings: [point],
        external: { ...base, ...patch },
      }),
    ).toBe(state);
  });
});

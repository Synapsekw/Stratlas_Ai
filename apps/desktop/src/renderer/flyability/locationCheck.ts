import type { ExternalFinding } from '@aio/schema';
import type { MessageKey } from '@aio/ui';

export interface LocationLine {
  text: MessageKey;
  vars: Record<string, string>;
  tone: 'warn' | 'plain';
  /** A second sentence after the distances: why they can differ, or that the place is wrong. */
  note?: MessageKey;
}

/**
 * What the location check of an imported finding says (D15). The line states the drone's wall
 * distance and the distance to the point on the cloud, in the person's length unit (`length`).
 *
 * The import (`python/src/aio_pipelines/flyability/frames.py`, `location_check`) marks a finding
 * `disagrees` only when the cloud lies NEARER than the drone's reading: its distance sensor would
 * have read that surface. A reading shorter than the cloud point proves nothing (the sensor reads
 * the nearest thing in a wide cone, reaches about 4 m and is often unsure), so such a finding is
 * `unchecked` with both distances and reads plain, with a note on why the two differ. A finding
 * imported before that rule may still say `disagrees` with the cloud farther away; it reads the
 * same plain way.
 */
export function locationLine(
  ext: Pick<
    ExternalFinding,
    'locationCheck' | 'hitDistanceM' | 'wallDistanceM' | 'locationSourceChanged'
  >,
  length: (m: number) => string,
): LocationLine {
  const wall = ext.wallDistanceM;
  const hit = ext.hitDistanceM;
  if (ext.locationSourceChanged) {
    return ext.locationCheck === 'moved'
      ? { text: 'fly.check.moved', vars: {}, tone: 'warn', note: 'fly.check.sourceChanged' }
      : { text: 'fly.check.sourceChanged', vars: {}, tone: 'warn' };
  }
  if (ext.locationCheck === 'no-hit') return { text: 'fly.check.noHit', vars: {}, tone: 'warn' };
  if (ext.locationCheck === 'moved') return { text: 'fly.check.moved', vars: {}, tone: 'plain' };
  if (wall === null || hit === null) {
    if (ext.locationCheck === 'disagrees')
      return { text: 'fly.check.disagrees', vars: {}, tone: 'warn' };
    // `fly.check.unchecked` says the drone recorded no wall distance, so it is only for that case;
    // a reading with no point on the cloud is the "no point cloud here" line
    return wall === null
      ? { text: 'fly.check.unchecked', vars: {}, tone: 'plain' }
      : { text: 'fly.check.noHit', vars: {}, tone: 'warn' };
  }
  const vars = { wall: length(wall), hit: length(hit) };
  if (ext.locationCheck === 'agrees') return { text: 'fly.check.distances', vars, tone: 'plain' };
  if (ext.locationCheck === 'disagrees' && hit < wall) {
    return { text: 'fly.check.distances', vars, tone: 'warn', note: 'fly.check.disagrees' };
  }
  return { text: 'fly.check.distances', vars, tone: 'plain', note: 'fly.check.differs' };
}

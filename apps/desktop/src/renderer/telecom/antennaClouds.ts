import type { Layer, ProjectManifest } from '@aio/schema';
import { inLocalFrame } from '../tools/localFrame';

type Cloud = Extract<Layer, { kind: 'pointcloud' }>;

/**
 * The point clouds the telecom tools can detect and measure antennas on, in manifest order. A
 * cloud in a local frame is not one: an antenna's height, azimuth and position are in the
 * project's frame, and the job would only refuse it. A georeferenced project lists every cloud.
 */
export function antennaClouds(manifest: ProjectManifest | null | undefined): Cloud[] {
  return (manifest?.layers ?? []).filter(
    (l): l is Cloud => l.kind === 'pointcloud' && !inLocalFrame(manifest, l),
  );
}

/** The clouds left out of `antennaClouds`, for a list that shows them greyed with the reason. */
export function localAntennaClouds(manifest: ProjectManifest | null | undefined): Cloud[] {
  return (manifest?.layers ?? []).filter(
    (l): l is Cloud => l.kind === 'pointcloud' && inLocalFrame(manifest, l),
  );
}

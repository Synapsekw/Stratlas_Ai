import type { ProjectManifest } from '@aio/schema';
import { inLocalFrame } from '../tools/localFrame';

/**
 * The point cloud layers `fit_primitives` may fit a model to. A cloud in a local frame is left
 * out: the model is placed in the project's frame, and that cloud's metres are not in it.
 */
export function fitClouds(
  manifest: ProjectManifest | null | undefined,
): { id: string; name: string }[] {
  return (manifest?.layers ?? [])
    .filter((l) => l.kind === 'pointcloud' && !inLocalFrame(manifest, l))
    .map((l) => ({ id: l.id, name: l.name }));
}

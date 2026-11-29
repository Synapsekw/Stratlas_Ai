/**
 * A layer or a space with a frame of its own, as the tool lists ask it (29 Nov 2026). The test is
 * the schema's alone (`isLocalFrame`, `isLocalSpace`): it reads the layer's own frame and never
 * compares it with the project's, so a project made by a drop and one made in the wizard answer
 * the same. A tool that needs map coordinates lists such a cloud greyed with the reason, and
 * never starts a job on it.
 */
import { isLocalFrame, isLocalSpace, type Layer, type ProjectManifest } from '@aio/schema';
import { t } from '@aio/ui';

/** A manifest as the lists hold it: its layers, and its frame where the caller has it. */
export type FrameManifest = Pick<ProjectManifest, 'layers'> &
  Partial<Pick<ProjectManifest, 'crs' | 'origin' | 'spaces' | 'name'>>;

/** The manifest carries its frame (a `crs` object): only then can the schema's test be asked. */
function framed(manifest: FrameManifest | null | undefined): manifest is ProjectManifest {
  const crs: unknown = manifest?.crs;
  return typeof crs === 'object' && crs !== null;
}

/**
 * Whether the layer's files are in a local frame. A manifest given without its `crs` (a list
 * built from the layers alone) cannot say, and answers no: nothing changes for it.
 */
export function inLocalFrame(
  manifest: FrameManifest | null | undefined,
  layer: Pick<Layer, 'space'>,
): boolean {
  if (!framed(manifest)) return false;
  return isLocalFrame(manifest, layer);
}

/** Whether a space of the project has a local frame (no map, no latitude and longitude). */
export function spaceIsLocal(manifest: FrameManifest | null | undefined, spaceId: string): boolean {
  if (!framed(manifest)) return false;
  return isLocalSpace(manifest, spaceId);
}

/** Why a cloud of a local space is greyed in a list. */
export const localReason = (): string => t('fly.local.reason');

/** Why a tool that works in map coordinates cannot run on a local space. */
export const noMapToolsReason = (): string => t('fly.local.noMapTools');

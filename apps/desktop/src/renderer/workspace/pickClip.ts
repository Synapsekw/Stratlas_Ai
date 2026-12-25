import { spaceOfLayer } from '@aio/schema';
import { clipStartMs, nowOf, workspace } from '@aio/workspace';
import { getMedia } from '../media';
import { activeSpaceNow } from '../spaces/activeSpace';
import { pairedCamera } from './video/pairedCamera';

function isPairedCamera(layerId: string): boolean {
  const { project, activeClip } = workspace.getState();
  return !!project && !!activeClip && pairedCamera(project.manifest, activeClip)?.id === layerId;
}

function durationOf(layerId: string): number | undefined {
  const media = getMedia();
  return media.projectId === workspace.getState().project?.id
    ? media.durations[layerId]
    : undefined;
}

/** Change the view of a flight, keeping its finding, clock and playback state. */
export function switchCameraClip(layerId: string): void {
  const ws = workspace.getState();
  const project = ws.project;
  if (!project) return;
  const layer = project.manifest.layers.find((l) => l.id === layerId);
  if (layer?.kind !== 'video' || spaceOfLayer(layer, project.manifest) !== activeSpaceNow()) return;
  const now = nowOf(workspace);
  const start = clipStartMs(layer);
  const duration = durationOf(layerId);
  // Camera recordings can end a fraction of a second apart. Stay inside the last frame
  // even when metadata rounded the duration up to the next millisecond.
  const last = duration === undefined ? Infinity : start + Math.max(0, duration - 1);
  const at = Math.min(last, Math.max(start, now));
  // An already mounted player checks for the end synchronously when it becomes active.
  if (at !== now) ws.setTime(at);
  if (ws.hidden[layerId]) ws.setLayerVisible(layerId, true);
  if (ws.selection?.kind === 'clip') ws.select({ kind: 'clip', id: layerId, layer: layerId });
  ws.setActiveClip(layerId);
}

/** Previous/next clip starts a new segment, but a second camera stays on the same moment. */
export function stepToClip(clip: { layerId: string; startMs: number }): void {
  if (isPairedCamera(clip.layerId)) switchCameraClip(clip.layerId);
  else pickClip(clip.layerId, clip.startMs, undefined);
}

/** Select a layer from the sidebar or palette, keeping the shared clock inside the clip. */
export function selectClip(layerId: string): void {
  pickClip(layerId, undefined, undefined);
}

/**
 * A clip bar was clicked: select the clip and seek, never play (Space or Play plays). From a
 * pointer the clock goes to the clicked time; from the keyboard it stays when it is inside the
 * clip, else it goes to the clip start.
 */
export function pickClip(
  layerId: string,
  atMs: number | undefined,
  clip: { startMs: number; endMs: number; estimated?: boolean } | undefined,
): void {
  if (atMs === undefined && isPairedCamera(layerId)) {
    switchCameraClip(layerId);
    return;
  }
  const ws = workspace.getState();
  const layer = ws.project?.manifest.layers.find((l) => l.id === layerId);
  ws.select({ kind: 'clip', id: layerId, layer: layerId });
  ws.setActiveClip(layerId);
  if (atMs !== undefined) ws.setTime(atMs);
  else if (layer?.kind === 'video') {
    const start = clip?.startMs ?? clipStartMs(layer);
    const duration = clip ? clip.endMs - start : durationOf(layerId);
    const now = nowOf(workspace);
    if (now < start || (!clip?.estimated && duration !== undefined && now >= start + duration))
      ws.setTime(start);
  }
}

import { correctPos, photoCorrection } from '@aio/geo';
import {
  isLocalSpace,
  layersOfSpace,
  shiftLocal,
  spaceOfIssue,
  type Issue,
  type OrientationFile,
  type ProjectManifest,
  type Vec3,
} from '@aio/schema';
import type { CameraRequest } from '@aio/workspace';
import { bestAnchorWithSource } from '../tools/mesh';
import { shiftOfManifest } from './dateFrame';

export interface IssueCameraContext {
  spaceId: string;
  /** If an evidence photo is open, only that photo can supply its viewpoint. */
  photo?: { layer: string; photo: string } | undefined;
}

type PointTarget = Extract<CameraRequest['target'], { kind: 'point' }>;

/** Resolve both ends of a flight in the frame in which the pin and photos are drawn. */
export function issueCameraTarget(
  m: ProjectManifest,
  issue: Issue,
  orientation: OrientationFile | null,
  { spaceId, photo }: IssueCameraContext,
): PointTarget | null {
  if (spaceId !== spaceOfIssue(m, issue)) return null;
  const local = isLocalSpace(m, spaceId);
  const layers = new Map(layersOfSpace(m, spaceId).map((l) => [l.id, l]));
  const scoped =
    local || m.spaces?.length
      ? { ...issue, sightings: issue.sightings.filter((s) => layers.has(s.layer)) }
      : issue;
  const shift = shiftOfManifest(m);
  const anchor = bestAnchorWithSource(scoped, shift);
  if (!anchor?.p.every(Number.isFinite)) return null;
  const { p, from } = anchor;
  const fallback: PointTarget = { kind: 'point', p, distance: 4 };
  if (!local) return fallback;

  // A projected pin's source index refers to the original, unfiltered sightings. Otherwise
  // prefer the recorded finding moment and break ties in the importer's order (original first).
  const source = from === undefined ? null : issue.sightings[from];
  const captured = Date.parse(issue.external?.capturedAt ?? '');
  let best = fallback;
  let rank = -1;
  for (const s of scoped.sightings) {
    if (s.on !== 'image' || (photo && (s.layer !== photo.layer || s.photo !== photo.photo)))
      continue;
    const layer = layers.get(s.layer);
    if (layer?.kind !== 'photos') continue;
    const item = layer.items.find((x) => x.id === s.photo);
    // A hand-placed media pin is not a recorded camera. A lens and orientation are unnecessary
    // here: the anchor, not the optical axis of the original photograph, is the look-at target.
    if (!item?.pos || item.pin) continue;
    const priority = s === source ? 2 : captured === Date.parse(item.takenAt ?? '') ? 1 : 0;
    if (priority <= rank) continue;
    const eye = shiftLocal(
      correctPos(item.pos, photoCorrection(orientation, layer.id, item.id)),
      shift(layer.id),
    );
    const dir: Vec3 = [eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]];
    const distance = Math.hypot(...dir);
    // The stage cannot place the eye closer than five centimetres.
    if (!Number.isFinite(distance) || distance < 0.05) continue;
    const flight = issue.external?.flight;
    best = {
      kind: 'point',
      p,
      dir,
      distance,
      inspection: { issueId: issue.id, layer: layer.id, photo: item.id, ...(flight && { flight }) },
    };
    rank = priority;
  }
  return best;
}

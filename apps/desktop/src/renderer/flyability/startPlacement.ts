import { findingPoint } from '@aio/annotate';
import { getActiveStage } from '@aio/engine';
import { correctedPhoto, photoCorrection } from '@aio/geo';
import {
  isLocalSpace,
  shiftLocal,
  spaceOfIssue,
  spaceOfLayer,
  type Issue,
  type ProjectManifest,
  type Vec3,
} from '@aio/schema';
import { t, toast } from '@aio/ui';
import { setCameraMode } from '@aio/video';
import { dateShiftOf, workspace } from '@aio/workspace';
import { Quaternion, Vector3 } from 'three';
import { shell } from '../shell';
import { activeSpaceNow } from '../spaces/activeSpace';
import { spaceBusy, switchSpace } from '../spaces/switchGuard';
import { startMovePoint } from './movePoint';

export function localFinding(m: ProjectManifest, issue: Issue): boolean {
  return (
    isLocalSpace(m, spaceOfIssue(m, issue)) &&
    (issue.external !== undefined ||
      issue.sightings.some((s) => s.on === 'video' || s.on === 'image') ||
      !!findingPoint(issue))
  );
}

/** Recover the capture's viewing direction even when there is no known defect position. */
export function sourceView(m: ProjectManifest, issue: Issue) {
  const ext = issue.external;
  if (!ext || ext.locationSourceChanged) return null;
  const room = spaceOfIssue(m, issue);
  for (const id of ext.snapshots) {
    const sighting = issue.sightings.find((s) => s.on === 'image' && s.photo === id);
    if (!sighting) continue;
    const layer = m.layers.find((l) => l.id === sighting.layer);
    if (layer?.kind !== 'photos' || spaceOfLayer(layer, m) !== room) continue;
    const item = layer.items.find((p) => p.id === id);
    if (!item || item.pin || !item.pos || !item.q) continue;
    const corrected = correctedPhoto(
      item,
      photoCorrection(workspace.getState().orientation, layer.id, id),
    );
    if (!corrected.pos || !corrected.q) continue;
    const eye = shiftLocal(corrected.pos, dateShiftOf(m, layer.id));
    const rotation = new Quaternion(...corrected.q);
    if (rotation.lengthSq() < 1e-8) continue;
    const forward = new Vector3(0, 0, -1).applyQuaternion(rotation.normalize());
    // A look-at target one metre along the optical axis. This is never saved as a finding.
    const p: Vec3 = [eye[0] + forward.x, eye[1] + forward.y, eye[2] + forward.z];
    const dir: Vec3 = [-forward.x, -forward.y, -forward.z];
    return {
      kind: 'point' as const,
      p,
      dir,
      distance: 1,
      inspection: {
        issueId: issue.id,
        layer: layer.id,
        photo: id,
        ...(ext.flight ? { flight: ext.flight } : {}),
      },
    };
  }
  return null;
}

/** One path for the register menu and card, including an unplaced photo or video finding. */
export function openFindingScan(id: string, cameraOnly = false): void {
  const ws = workspace.getState();
  const issue = ws.issues.find((i) => i.id === id);
  const project = ws.project;
  if (!issue || !project) return;
  const m = project.manifest;
  const space = spaceOfIssue(m, issue);
  const busy = spaceBusy();
  if (
    (space !== activeSpaceNow() && !switchSpace(project.id, space)) ||
    (isLocalSpace(m, space) && busy && busy !== 'move-point')
  ) {
    toast(t('fly.space.busy'), { tone: 'warn', id: 'fly-space-busy', testId: 'fly-space-busy' });
    return;
  }
  const fromList = shell.getState().screen !== 'scene';
  const pose = cameraOnly || (fromList && !findingPoint(issue)) ? sourceView(m, issue) : null;
  if (cameraOnly && !pose) return;
  if (ws.playing) ws.pause();
  const stage = getActiveStage();
  if (stage) setCameraMode(stage, 'free');
  ws.select({ kind: 'issue', id });
  shell.getState().go('scene');
  const sh = shell.getState();
  if (sh.stageMode === 'map') sh.setStageMode('3d');
  if (pose) ws.flyTo(pose);
  if (cameraOnly) return;
  if (
    isLocalSpace(m, space) &&
    !m.layers.some(
      (l) => l.kind === 'pointcloud' && spaceOfLayer(l, m) === space && !ws.hidden[l.id],
    )
  ) {
    toast(t('fly.move.noScan'), { tone: 'warn', id: 'fly-move-hit' });
    return;
  }
  startMovePoint(id);
}

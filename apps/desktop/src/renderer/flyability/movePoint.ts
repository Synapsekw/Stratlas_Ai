import { issueEditor, moveFindingPoint, restoreFindingPoint } from '@aio/annotate';
import { spaceOfIssue, spaceOfLayer, unshiftLocal, type Issue, type Vec3 } from '@aio/schema';
import { dismissToast, t, toast } from '@aio/ui';
import { dateShiftOf, workspace } from '@aio/workspace';
import { createStore } from 'zustand';

/**
 * Move point: the person picks a finding's new place on the point cloud. One session at a time;
 * `MovePointMount` arms the 3D pick while it is open. The move is one undo step of the issue
 * editor, offered back on a toast for as long as it is still the latest step.
 */
export const moveSession = createStore<{ issueId: string | null; openSeq: number }>()(() => ({
  issueId: null,
  openSeq: -1,
}));

export function startMovePoint(issueId: string): void {
  dismissToast('fly-move-hit');
  const ws = workspace.getState();
  if (ws.selection?.kind !== 'issue' || ws.selection.id !== issueId)
    ws.select({ kind: 'issue', id: issueId });
  moveSession.setState({ issueId, openSeq: ws.openSeq });
}

export function cancelMovePoint(): void {
  moveSession.setState({ issueId: null });
  dismissToast('fly-move-hit');
}

export type MoveResult = 'moved' | 'no-hit' | 'not-cloud' | 'no-issue';

/** Undo the move only while it is still the editor's latest step (a later edit stays). */
function undoIfLatest(label: string): void {
  if (issueEditor.state.undoLabel === label) issueEditor.undo();
}

/**
 * The person clicked `hit` (a scene hit: its layer and the point in the scene's local frame).
 * Only a point cloud layer of the finding's own space counts; any other click keeps the point and
 * the session open, and says so.
 */
export function applyMovePoint(
  hit: { layerId: string; point: Vec3 } | null,
  now: string,
): MoveResult {
  const id = moveSession.getState().issueId;
  const ws = workspace.getState();
  const manifest = ws.project?.manifest;
  const issue = id === null ? undefined : ws.issues.find((i) => i.id === id);
  if (
    !manifest ||
    !issue ||
    moveSession.getState().openSeq !== ws.openSeq ||
    ws.selection?.kind !== 'issue' ||
    ws.selection.id !== id
  ) {
    cancelMovePoint();
    return 'no-issue';
  }
  const miss = (result: MoveResult): MoveResult => {
    toast(t('fly.move.noHit'), { tone: 'warn', id: 'fly-move-hit', testId: 'fly-move-hit' });
    return result;
  };
  if (!hit?.point.every(Number.isFinite)) return miss('no-hit');
  const layer = manifest.layers.find((l) => l.id === hit.layerId);
  if (
    layer?.kind !== 'pointcloud' ||
    ws.hidden[layer.id] ||
    spaceOfLayer(layer, manifest) !== spaceOfIssue(manifest, issue)
  ) {
    return miss('not-cloud');
  }
  const stored = unshiftLocal(hit.point, dateShiftOf(manifest, layer.id));
  const label = t('fly.move.undoLabel', { code: issue.code });
  return commitPoint(moveFindingPoint(issue, layer.id, stored, now), label, t('fly.move.done'));
}

/** Only an existing scan in this room can supply the restored pin. */
export function restoreImportedPoint(issueId: string, now: string): void {
  const { project, issues } = workspace.getState();
  const issue = issues.find((i) => i.id === issueId);
  if (!project || !issue) return;
  const original = issue.external?.originalLocation;
  if (original) {
    const layer = project.manifest.layers.find((l) => l.id === original.layer);
    if (
      layer?.kind !== 'pointcloud' ||
      spaceOfLayer(layer, project.manifest) !== spaceOfIssue(project.manifest, issue)
    ) {
      toast(t('fly.move.scanMissing'), { tone: 'warn', id: 'fly-move-hit' });
      return;
    }
  }
  const restored = restoreFindingPoint(issue, now);
  if (restored)
    commitPoint(restored, t('fly.move.restoreLabel', { code: issue.code }), t('fly.move.restored'));
}

function commitPoint(next: Issue, label: string, done: string): MoveResult {
  const r = issueEditor.commitIssues([next], label);
  if (!r.ok) {
    toast(r.error, { tone: 'error', id: 'fly-move-hit' });
    return 'no-hit';
  }
  cancelMovePoint();
  toast(done, {
    tone: 'ok',
    id: 'fly-move',
    action: {
      label: t('fly.move.undo'),
      run: () => {
        undoIfLatest(label);
      },
      testId: 'fly-move-undo',
    },
  });
  return 'moved';
}

import { findingPoint, focusIssue } from '@aio/annotate';
import type { EngineStage } from '@aio/engine';
import {
  isLocalSpace,
  spaceOfIssue,
  spaceOfLayer,
  type Issue,
  type MeasurementsFile,
  type SurveyMeasurement,
} from '@aio/schema';
import { t, toast } from '@aio/ui';
import { setCameraMode } from '@aio/video';
import { useWorkspace, workspace } from '@aio/workspace';
import { useEffect } from 'react';
import { createStore, useStore } from 'zustand';
import { sourceView } from '../flyability/startPlacement';
import { measurementBelongs } from '../inspectionReview/measurement';
import { shell, useShell } from '../shell';
import { flyToMeasurement } from '../shell/actions/measureActions';
import { activeSpaceNow } from '../spaces/activeSpace';
import { spaceBusy } from '../spaces/switchGuard';
import { taskHint, taskName, type InspectionTask } from '../survey/InspectionTasks';
import {
  isDirty,
  measureStore,
  saveMeasurements,
  select,
  setMeasurementHidden,
  startTool,
  useMeasure,
  writesSettled,
} from '../survey/measureStore';
import { revealTab } from '../workspace/workbench/measureFollow';
import { changeReview } from './changeReview';

interface Request {
  seq: number;
  projectId: string;
  issueId: string;
  room: string;
  previous: string | undefined;
  task: InspectionTask | null;
}

const pending = createStore<{ request: Request | null }>(() => ({ request: null }));
const warn = (message: string) =>
  toast(message, { tone: 'warn', id: 'inspection-measure-warning' });

function current(req: Request): Issue | undefined {
  const ws = workspace.getState();
  const m = ws.project?.manifest;
  if (!m || ws.openSeq !== req.seq || ws.project?.id !== req.projectId) return;
  const issue = ws.issues.find((i) => i.id === req.issueId);
  if (
    issue &&
    spaceOfIssue(m, issue) === req.room &&
    issue.inspectionReview?.measurementId === req.previous
  )
    return issue;
  return;
}

export function requestFindingMeasure(id: string, task: InspectionTask | null): void {
  const ws = workspace.getState(),
    m = ws.project?.manifest;
  const issue = ws.issues.find((i) => i.id === id);
  if (!issue || !m || !ws.project) return;
  const room = spaceOfIssue(m, issue);
  if (!isLocalSpace(m, room) || room !== activeSpaceNow() || spaceBusy()) {
    warn(t('fly.space.busy'));
    return;
  }
  if (ws.playing) ws.pause();
  ws.select({ kind: 'issue', id });
  const sh = shell.getState();
  if (sh.stageMode === 'map') sh.setStageMode('3d');
  sh.go('scene');
  pending.setState({
    request: {
      seq: ws.openSeq,
      projectId: ws.project.id,
      issueId: id,
      room,
      task,
      previous: issue.inspectionReview?.measurementId,
    },
  });
}

export const showLinkedMeasurement = (id: string) => {
  requestFindingMeasure(id, null);
};

/** An issue may refer only to a measurement that has reached the project's saved file. */
export async function saveAndLink(req: Request, m: SurveyMeasurement): Promise<void> {
  if (measureStore.getState().saving) await writesSettled(req.projectId);
  const before = measureStore.getState();
  if (
    !current(req) ||
    before.projectId !== req.projectId ||
    !before.file.measurements.some((x) => x.id === m.id)
  )
    return;
  if (!before.autosave && !(await saveMeasurements())) {
    if (current(req)) warn(t('measureBench.notLinked'));
    return;
  }
  const issue = current(req);
  const state = measureStore.getState();
  const manifest = workspace.getState().project?.manifest;
  if (!issue || !manifest || state.projectId !== req.projectId) return;
  const saved = (JSON.parse(state.savedText) as MeasurementsFile).measurements.find(
    (x) => x.id === m.id,
  );
  if (
    !saved ||
    !measurementBelongs(saved, issue, manifest) ||
    !state.file.measurements.some((x) => x.id === m.id)
  ) {
    warn(t('measureBench.notLinked'));
    return;
  }
  if (!changeReview(req.projectId, issue.id, { measurementId: m.id })) return;
  toast(t('measureBench.linked', { code: issue.code }), {
    tone: 'ok',
    id: 'inspection-measure-linked',
  });
  if (
    state.focus === m.id &&
    !state.tool &&
    activeSpaceNow() === req.room &&
    shell.getState().screen === 'scene'
  ) {
    select([], null);
    workspace.getState().select({ kind: 'issue', id: issue.id });
    revealTab('selection');
  }
}

/** The Scene may only mount after the user starts in the register. Wait for its measuring frame. */
export function useFindingMeasureRequest(stage: EngineStage | null): void {
  const req = useStore(pending, (s) => s.request);
  const screen = useShell((s) => s.screen);
  const seq = useWorkspace((s) => s.openSeq);
  const room = useMeasure((s) => s.space);
  useEffect(() => {
    if (!req) return;
    const issue = current(req);
    if (!issue || screen !== 'scene' || activeSpaceNow() !== req.room) {
      pending.setState({ request: null });
      return;
    }
    if (!stage || room !== req.room) return;
    pending.setState({ request: null });
    const ws = workspace.getState(),
      manifest = ws.project?.manifest,
      state = measureStore.getState();
    if (
      !manifest ||
      state.projectId !== req.projectId ||
      state.status !== 'ready' ||
      state.tool ||
      state.editing
    ) {
      warn(t('fly.space.busy'));
      return;
    }
    // While Issues is open, hidden still reflects the last room mounted in Scene.
    // SpacesMount restores this room's visibility before setting the measurement space.
    if (
      req.task &&
      !manifest.layers.some(
        (l) =>
          (l.kind === 'pointcloud' || l.kind === 'mesh') &&
          !ws.hidden[l.id] &&
          spaceOfLayer(l, manifest) === req.room,
      )
    ) {
      warn(t('fly.move.noScan'));
      return;
    }
    setCameraMode(stage, 'free');
    if (!req.task) {
      const m = state.file.measurements.find((x) => x.id === req.previous);
      if (!m || !measurementBelongs(m, issue, manifest)) return;
      setMeasurementHidden(m.id, false);
      select([m.id], m.id);
      flyToMeasurement(m.id);
      revealTab('selection');
      return;
    }
    if (state.readOnly || isDirty(state) || state.saving || shell.getState().pkg) {
      warn(t('measureBench.saveFirst'));
      return;
    }
    if (stage.tool !== 'select') stage.setTool('select');
    if (findingPoint(issue)) focusIssue(issue);
    else {
      const pose = sourceView(manifest, issue);
      if (pose) ws.flyTo(pose);
    }
    startTool(req.task, {
      inspectionLabel: issue.code + ' · ' + taskName(req.task),
      forOther: {
        prompt: taskHint(req.task),
        then: (m) => {
          void saveAndLink(req, m);
        },
      },
    });
  }, [req, stage, room, screen, seq]);
}

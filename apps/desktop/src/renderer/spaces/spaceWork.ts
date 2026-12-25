import { annotateUi, cancelSighting } from '@aio/annotate';
import { alignCamera, photoAlign, positionEdit } from '../builder/alignSession';
import { cancelMovePoint, moveSession } from '../flyability/movePoint';
import { lineUpApp } from '../lineup/lineUpStore';
import { cleanup } from '../pointcloud/cleanupStore';
import { roadStore } from '../road/store';
import { shell } from '../shell';
import { measureStore, stopEditing, stopTool } from '../survey/measureStore';
import { workspace } from '@aio/workspace';
import { activeSpace } from './activeSpace';
import { activeSpaceOf } from './spaceModel';
import {
  setSpaceBusyProbe,
  setSpaceUnsavedProbe,
  setSpaceWorkEnder,
  type SpaceBusy,
} from './switchGuard';

/*
 * What counts as "a tool is open" for a change of the space on screen (confined-space plan, D1):
 * a measuring or annotating tool, Move point, a position edit, a line-up or a clean-up. Each is
 * read from the store its own panel reads, so nothing has to report here when it opens or closes.
 *
 * This file knows most of the app's stores; `switchGuard.ts` knows none, so the crumb and the
 * follow after an import can ask the guard without loading them. `connectSpaceWork` joins the two.
 */

// The photo pane can start a sighting independently of the stage annotation toolbar.
const annotationOpen = () => shell.getState().annotating || annotateUi.getState().pending !== null;

/** Whether each kind of work is open now, in the order the guard names them. */
const OPEN: readonly [SpaceBusy, () => boolean][] = [
  [
    'measure',
    () => {
      // a tool that draws, a drawing under way, a measurement whose points are being edited, and
      // the road's measure on the map
      const m = measureStore.getState();
      return (
        m.tool !== null ||
        m.draw !== null ||
        m.editing !== null ||
        roadStore.getState().measure.mode !== null
      );
    },
  ],
  // the annotation tools are out under the stage toolbar
  ['annotate', annotationOpen],
  ['move-point', () => moveSession.getState().issueId !== null],
  [
    'position-edit',
    // Edit position's panel, and a photo or a clip being aligned to the map (not saved yet)
    () =>
      positionEdit.getState().panel !== null ||
      photoAlign.getState().session !== null ||
      alignCamera.getState().session !== null,
  ],
  // the line-up step is open for two dates
  ['line-up', () => (lineUpApp.getState().store?.getState().dialog ?? null) !== null],
  [
    'clean-up',
    () => {
      // the panel, a selection that waits for its answer, or a noise or save run under way
      const c = cleanup.store.getState();
      return c.panelOpen || c.pending !== null || c.busy !== null;
    },
  ],
];

/** The work in progress that a change of space would end, or null when no tool is open. */
export function readSpaceBusy(): SpaceBusy | null {
  return OPEN.find(([, open]) => open())?.[0] ?? null;
}

/**
 * Whether the open work holds something a person has not saved yet, so a switch they asked for
 * ("Show it" on the notice after an import) must wait instead of giving it up (decision F2 as
 * changed after the review). Held: a drawing under way or a measurement whose points are being
 * edited, a road measure with a point set, the annotation tools (a drawing begun there lives in
 * the view and cannot be read from here, so the open tools count), Edit position and an
 * alignment, the line-up step, and a clean-up selection or run. Not held: a measuring tool before
 * its first point, Move point before its click, the clean-up panel with nothing selected.
 */
export function readSpaceUnsaved(): boolean {
  const m = measureStore.getState();
  if (m.draw !== null || m.editing !== null) return true;
  const road = roadStore.getState().measure;
  if (road.mode !== null && road.vertices.length > 0) return true;
  if (annotationOpen()) return true;
  if (
    positionEdit.getState().panel !== null ||
    photoAlign.getState().session !== null ||
    alignCamera.getState().session !== null
  )
    return true;
  if ((lineUpApp.getState().store?.getState().dialog ?? null) !== null) return true;
  const c = cleanup.store.getState();
  return c.pending !== null || c.busy !== null;
}

/**
 * Close every tool that counts as open. Run before a switch the person asked for ("Show it", a
 * choice in the crumb): a drawing or an edit begun in one space must not go on over another,
 * whose frame is its own. Nothing saved is touched; what was not saved yet is given up.
 */
export function endSpaceWork(): void {
  const m = measureStore.getState();
  if (m.tool !== null || m.draw !== null) stopTool();
  if (m.editing !== null) stopEditing();
  if (roadStore.getState().measure.mode !== null) {
    roadStore.setState({ measure: { mode: null, vertices: [] } });
  }
  if (annotateUi.getState().pending !== null) cancelSighting();
  if (shell.getState().annotating) shell.getState().setAnnotating(false);
  if (moveSession.getState().issueId !== null) cancelMovePoint();
  if (positionEdit.getState().panel !== null) positionEdit.getState().cancel();
  if (photoAlign.getState().session !== null) photoAlign.getState().cancel();
  if (alignCamera.getState().session !== null) alignCamera.getState().cancel();
  const lineUp = lineUpApp.getState().store;
  if (lineUp && lineUp.getState().dialog !== null) lineUp.getState().close();
  const c = cleanup.store.getState();
  if (c.panelOpen || c.pending !== null) cleanup.closePanel();
}

/** The space of the open project that is on screen, and the project it is in. */
function onScreen(): { projectId: string; space: string } | null {
  const project = workspace.getState().project;
  if (!project) return null;
  const pref = activeSpace().getState().byProject[project.id];
  return { projectId: project.id, space: activeSpaceOf(project.manifest, pref) };
}

/**
 * Let the guard read the app's open tools, and end them on a forced switch; returns the stop.
 *
 * It also ends the open work when the space on screen leaves the project without a switch: main
 * tidies an empty space whose import never ran, and the window then shows another space, whose
 * frame is its own. No guard can hold that back, and a tool must not go on over the other space.
 */
export function connectSpaceWork(): () => void {
  setSpaceBusyProbe(readSpaceBusy);
  setSpaceWorkEnder(endSpaceWork);
  setSpaceUnsavedProbe(readSpaceUnsaved);
  let last = onScreen();
  const offProject = workspace.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    const before = last;
    last = onScreen();
    if (before === null || before.projectId !== last?.projectId) return;
    if (before.space === last.space) return;
    const listed = (s.project?.manifest.spaces ?? []).some((x) => x.id === before.space);
    // the space left the project (the implicit `main` is never listed: it leaves when emptied)
    if (!listed && readSpaceBusy() !== null) endSpaceWork();
  });
  const offSpace = activeSpace().subscribe(() => {
    last = onScreen();
  });
  return () => {
    offProject();
    offSpace();
    setSpaceBusyProbe(null);
    setSpaceWorkEnder(null);
    setSpaceUnsavedProbe(null);
  };
}

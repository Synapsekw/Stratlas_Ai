import { buildTimelineModel, type TimelineModel } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useMemo } from 'react';
import { jumpToKeyframe, moveKeyframe, timelineKeys } from '../builder/alignSession';
import { useMedia } from '../media';
import { useActiveSpace } from '../spaces/activeSpace';
import { issuesInSpace, scopedManifest } from '../spaces/spaceModel';
import { toggleTimeline } from './timelinePref';

/**
 * What both bottom timelines (the single track and the date lanes) read from the workspace: the
 * playback state, the selection and the timeline model of the open project (null without one).
 * Not the clock: the timelines' playhead follows it on its own (`clock`), so a playback frame does
 * not render them.
 *
 * The model is of the space on screen (29 Nov 2026): with several spaces the strip lists the
 * videos, photos and issue marks of that space only, as the Layers column does. `project` stays
 * the whole project.
 */
export function useTimelineBinding() {
  const project = useWorkspace((s) => s.project);
  const issues = useWorkspace((s) => s.issues);
  const playing = useWorkspace((s) => s.playing);
  const rate = useWorkspace((s) => s.rate);
  const activeClip = useWorkspace((s) => s.activeClip);
  const selectedIssue = useWorkspace((s) =>
    s.selection?.kind === 'issue' ? s.selection.id : null,
  );
  const directionDraft = useWorkspace((s) => s.directionDraft);
  const orientation = useWorkspace((s) => s.orientation);
  const { durations } = useMedia(project);
  const { spaceId, spaces } = useActiveSpace();
  const scoped = spaces.length > 1;
  const model = useMemo<TimelineModel | null>(
    () =>
      project
        ? buildTimelineModel(
            scoped ? scopedManifest(project.manifest, spaceId, true) : project.manifest,
            scoped ? issuesInSpace(project.manifest, issues, spaceId) : issues,
            durations,
            timelineKeys(orientation, directionDraft),
          )
        : null,
    [project, issues, durations, orientation, directionDraft, spaceId, scoped],
  );
  return { project, playing, rate, activeClip, selectedIssue, model };
}

/** The workspace actions both bottom timelines share. */
export const timelineActions = {
  onHide: () => {
    toggleTimeline(workspace.getState().project);
  },
  onSeek: (t: number) => {
    workspace.getState().setTime(t);
  },
  onIssue: (id: string) => {
    workspace.getState().select({ kind: 'issue', id });
  },
  onKeyframe: (layerId: string, index: number) => {
    jumpToKeyframe(layerId, index);
  },
  onKeyframeMove: (layerId: string, index: number, tMs: number, phase: 'move' | 'end') => {
    moveKeyframe(layerId, index, tMs, phase);
  },
  onTogglePlay: () => {
    const ws = workspace.getState();
    if (ws.playing) ws.pause();
    else ws.play();
  },
  onRate: (r: number) => {
    workspace.getState().setRate(r);
  },
};

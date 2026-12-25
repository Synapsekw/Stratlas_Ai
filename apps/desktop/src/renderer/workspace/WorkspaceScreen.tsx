import { formatDate, neighbourClip, Timeline, type TimelineModel, useT } from '@aio/ui';
import { clock, useWorkspace, workspace } from '@aio/workspace';
import { useCallback } from 'react';
import { useMeasure } from '../survey/measureStore';
import { PANEL_ID, PanelHandle } from '../shell/PanelHandle';
import { CaptionBacking } from '../shell/RightHeader';
import { shell, useShell } from '../shell';
import { ChainageRuler } from '../road/ChainageRuler';
import { useIsRoad } from '../road/useRoadMap';
import { NoProject } from '../screens/NoProject';
import { useApplyPreset, useStrip } from '../layout/useApplyPreset';
import { useActiveSpace } from '../spaces/activeSpace';
import { usesLanes } from './lanes';
import { LayerPlaceholder } from './LayerPlaceholder';
import { pickClip, stepToClip } from './pickClip';
import { Stage } from './Stage';
import { useTimeline } from './timeline';
import { timelineActions, useTimelineBinding } from './timelineBinding';
import { DatesStrip } from './dates/DatesStrip';
import { BottomSwitch } from './BottomSwitch';
import {
  bottomSlot,
  datedCount,
  offersSwitch,
  useTimelineShown,
  type BottomPref,
  type BottomSlot,
} from './timelinePref';
import { LaneFocusFollow, WorkspaceLanes } from './WorkspaceLanes';
import { VideoStripStart } from './video/VideoTile';
import { useVideoDockBridge, useVideoInPane } from './video/videoDockBridge';
import { useVideoDock } from './video/videoDockStore';
import { videoOnStrip } from './video/videoScope';
import { Drawer } from './workbench/Drawer';
import { RightSidebar, useSidebarSplit } from './workbench/RightSidebar';

const EMPTY_MODEL: TimelineModel = {
  clips: [],
  groups: [],
  issues: [],
  photos: [],
  captures: [],
  range: null,
};

function WorkspaceTimeline() {
  const { project, playing, rate, activeClip, selectedIssue, model: built } = useTimelineBinding();
  const model = built ?? EMPTY_MODEL;
  const capture = project?.manifest.captures.at(-1);
  // stable while the model is: the memoized timeline then renders only when something it shows changes
  const onClip = useCallback(
    (id: string, atMs?: number) => {
      // A clip bar selects its clip and seeks; Space or Play plays.
      pickClip(
        id,
        atMs,
        model.clips.find((c) => c.layerId === id),
      );
    },
    [model],
  );
  const onStep = useCallback(
    (dir: 1 | -1) => {
      const c = neighbourClip(model, workspace.getState().activeClip, dir);
      if (!c) return;
      stepToClip(c);
    },
    [model],
  );

  return (
    <Timeline
      {...timelineActions}
      className="ws-tl"
      model={model}
      clock={clock}
      playing={playing}
      rate={rate}
      activeClip={activeClip}
      selectedIssue={selectedIssue}
      context={`${capture ? `${formatDate(capture.date)} · ` : ''}UTC`}
      onClip={onClip}
      onStep={onStep}
    />
  );
}

/** A volume measurement drawn as a polygon: the project has stockpiles for the dates strip. */
const hasPiles = (ms: readonly { tool: string; family: string }[]) =>
  ms.some((m) => m.tool === 'volume' && m.family === 'polygon');

/**
 * What the bottom slot shows for the open project (spec section 5): the dates strip, the footage
 * timeline or nothing, and whether the "Dates | Footage" switch is offered. With both to show, the
 * project's layout picks (its preset, else the person's choice: layout/applyPreset.ts).
 */
function useBottomSlot(): { slot: BottomSlot; switchable: boolean } {
  const project = useWorkspace((s) => s.project);
  const shown = useTimelineShown(project);
  const hasVolumes = useMeasure((s) => hasPiles(s.file.measurements));
  // from the open on, before the layout settles too: the strip never jumps sides under the person
  const strip = useStrip();
  const { spaceId, spaces } = useActiveSpace();
  const pref: BottomPref | null = strip === null ? null : strip === 'footage' ? 'footage' : 'dates';
  if (!project) return { slot: 'none', switchable: false };
  const x = {
    // the videos of the space on screen, as the footage strip itself lists them
    hasVideo: videoOnStrip(project.manifest, spaceId, spaces.length > 1),
    datedCaptures: datedCount(project.manifest.captures),
    hasVolumes,
    pref,
    shown,
  };
  const switchable = shown && offersSwitch(x);
  // the strip not decided yet (its purpose waits on the piles): the switch with no side pressed,
  // nothing under it, until the layout settles; never a side it might leave
  if (switchable && strip === null) return { slot: 'none', switchable };
  return { slot: bottomSlot(x), switchable };
}

export function WorkspaceScreen() {
  const t = useT();
  // the project type's layout on open (D7): defaults only, every tool stays reachable
  useApplyPreset();
  const hasProject = useWorkspace((s) => s.project !== null);
  const rightCollapsed = useShell((s) => s.rightCollapsed);
  const scanFocus = useShell((s) => s.scanFocus);
  const road = useIsRoad();
  const right = useSidebarSplit(rightCollapsed, hasProject);
  const { containerRef: rightSplitRef, separatorProps: rightResize } = right;
  const project = useWorkspace((s) => s.project);
  const { slot, switchable } = useBottomSlot();
  const dateIndex = useTimeline((s) => s.index);
  const lanes = !road && project !== null && usesLanes(project.manifest, dateIndex);
  // the video's tile at the start of the bottom strip, in step with the shell's video flags (D4)
  useVideoDockBridge();
  const videoMode = useVideoDock().mode;
  const videoHidden = useShell((s) => s.videoHidden);
  const inPane = useVideoInPane();
  const tiled = videoMode === 'docked' && !videoHidden && !inPane;
  // closed, its Show button waits only where the strip has a bar to stand beside; a Split pane
  // showing the clip takes the tile's place
  const stripStart = videoMode === 'closed' ? road || slot !== 'none' : !videoHidden && !inPane;
  if (!hasProject) return <NoProject view="Scene" />;

  return (
    <section
      ref={rightSplitRef}
      className={`screen ws${rightCollapsed ? ' right-off' : ''}${road ? ' road' : ''}`}
      aria-label="Scene"
      data-focus-scan={scanFocus ? '' : undefined}
      data-fold={right.phase ?? undefined}
      onTransitionEnd={right.onTransitionEnd}
      onAnimationEnd={right.onAnimationEnd}
    >
      <h1 className="sr-only">{t('nav.scene')}</h1>
      {lanes && <LaneFocusFollow />}
      <Stage />
      <LayerPlaceholder />
      <div className="ws-strip" data-video={tiled ? '' : undefined} data-testid="bottom-strip">
        <div className="ws-strip-in">
          <VideoStripStart hidden={!stripStart} />
          <div
            className="tl-wrap"
            data-bottom={road ? 'road' : slot}
            data-switch={!road && switchable ? '' : undefined}
          >
            {!road && switchable && <BottomSwitch slot={slot} />}
            {/* folded away, the timeline comes back from the island's View tile */}
            {road ? (
              <ChainageRuler />
            ) : slot === 'none' ? null : slot === 'dates' ? (
              <DatesStrip />
            ) : lanes ? (
              <WorkspaceLanes />
            ) : (
              <WorkspaceTimeline />
            )}
          </div>
        </div>
      </div>
      <div
        {...rightResize}
        className="split-handle rp-resize"
        aria-label={t('panel.resizeRight')}
        aria-controls={PANEL_ID.right}
      >
        <span className="kbd split-readout" aria-hidden="true" />
      </div>
      <PanelHandle
        side="right"
        collapsed={rightCollapsed}
        shortcut="global.rightPanel"
        onToggle={shell.getState().toggleRight}
      />
      <RightSidebar />
      <CaptionBacking />
      <Drawer />
    </section>
  );
}

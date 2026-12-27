import { layoutPrefs } from './layout/layoutStore';
import { mapAvailableNow } from './spaces/activeSpace';
import { issuesFromDisk } from './spaces/issuesFromDisk';
import {
  AnnotateStyles,
  issueSaver,
  registerClassCreator,
  registerSeverityCreator,
  setAnnotationPeople,
  setPhotoRotator,
} from '@aio/annotate';
import { changeStore, samePair } from '@aio/change';
import {
  announce,
  buildTimelineModel,
  keepFocusAlive,
  LiveAnnouncer,
  matchShortcut,
  t,
  useResizableSplit,
} from '@aio/ui';
import { getPlayer } from '@aio/video';
import { volumetric, VolumetricStyles } from '@aio/volumetric';
import { workspace } from '@aio/workspace';
import { lazy, Suspense, useEffect, type CSSProperties, type TransitionEvent } from 'react';
import { getMedia } from './media';
import { nextClipInFlight, startPlaybackLoop } from './playback';
import { IssuesScreen } from './screens/Issues';
import { jobTitleFor } from './processing/pipelines';
import { PipelineDialog } from './processing/PipelineDialog';
import { ProcessingDrawer } from './processing/ProcessingDrawer';
import { startFarWatch } from './builder/farSession';
import { startLineUpSession } from './lineup/lineUpStart';
import { makeKitSurfaces, refreshSurfaces } from './survey/compareStore';
import { preparedSurfaces } from './survey/surfaceStates';
import { connectSurfacesWatch } from './survey/surfacesWatch';
import { connectFactIndex } from './facts/factStore';
import { connectNewDatesWatch } from './survey/newDatesWatch';
import { qaStore, refreshQa } from './survey/qaStore';
import { connectKitReady } from './survey/kitAccept';
import { kitSurfaceDates } from './survey/kitSurface';
import { InspectScreen } from './screens/Inspect';
import { ProjectsScreen } from './screens/Projects';
import { ReportsScreen } from './screens/Reports';
import { SettingsScreen } from './screens/Settings';
import { WelcomeScreen } from './screens/Welcome';
import { initAuthor } from './author';
import { ClassNotice } from './classes/ClassNotice';
import { createClass, createSeverityModel } from './classes/store';
import { detections, loadDetections } from './detections/store';
import { roadStore, startRoadSync } from './road/store';
import { Toasts } from './exports/Toasts';
import { LineUpDialog } from './lineup/LineUpDialog';
import { isTypingTarget, spaceIsPlayPause } from './keys';
import { onSaveKey } from './survey/saveKey';
import {
  finishedChangeJob,
  finishedIssuesJob,
  finishedPassJob,
  finishedManifestJob,
  finishedProjectJob,
  watchJobEnds,
  mergeDiskIssues,
  sameFolder,
} from './jobs';
import { copyEnded } from './flyability/videoAt';
import { connectFollowImport, followImport, importFinished } from './flyability/followImport';
import { connectRestartNotice } from './flyability/restartNotice';
import { connectVideoLane } from './flyability/videoLane';
import { followFindingVideo } from './flyability/videoOpen';
import { compareStore, engineClient, isStale, seriesStale } from './survey/compareStore';
import { convertAfterJob, knownTemplates, measureStore } from './survey/measureStore';
import { bridge, jobs, shell, useShell } from './shell';
import { installLastView } from './library/lastView';
import { PanoImportDialog } from './panos/PanoImportDialog';
import { PackageExportDialog } from './shell/PackageExport';
import { Palette } from './shell/Palette';
import { UnlockDialog } from './shell/UnlockDialog';
import { LayersColumn } from './shell/LayersColumn';
import { LayersHandle, Rail } from './shell/Rail';
import { TitleBar } from './shell/TitleBar';
import { websiteUpdates } from './updates/session';
import { useFold } from './shell/useFold';
import { isLayersOverlay, isSidebarFolded } from './store';
import { bandOf } from './shell/layoutBands';
import { openAgent } from './shell/RightHeader';
import { captionVars, rendererPlatform } from './shell/caption';
import { SyncHost } from './team/SyncStatus';
import { applyAppearance, OS_QUERIES } from './theme';
import { HelpPanel } from './help/HelpPanel';
import { help } from './help/store';
import { timeline, useTimelineSync } from './workspace/timeline';
import { connectVolumeDates } from './workspace/volumeDates';
import { connectPileFigures } from './workspace/pileFigures';
import { connectKitPilePick } from './survey/pile/kitPileLink';
import { compareDates } from './workspace/dates/compareDates';
import { connectVolumeChange, connectVolumePair } from './workspace/VolumeTools';
import { WorkspaceScreen } from './workspace/WorkspaceScreen';
import { BuilderLayer } from './builder/BuilderLayer';
import { DrawingsLayer } from './drawings/DrawingsLayer';
import { ModellerLayer } from './modeller/ModellerLayer';
import { EngineerLayer } from './engineer/EngineerLayer';
// RF coverage (rf-coverage T10): the Coverage layer on the map and in the 3D view
import { RfLayer } from './rf/RfLayer';
import { Lightbox } from './issueCard/Lightbox';
import { LayerProperties } from './shell/LayerProperties';
import { RemoveHost } from './shell/RemoveHost';
import { AreaCompareHost } from './change/area/AreaCompareDialog';
import { LiftHost } from './pointcloud/LiftDialog';
import { SpotViewer } from './workspace/spot/SpotViewer';
import { CrashNotice } from './diagnostics/CrashNotice';
import { ReportProblemDialog } from './diagnostics/ReportProblem';
import { saveDiagnostics } from './diagnostics/state';
import { collabStore, loadCollab } from '@aio/collab/ui';
import { followJournalChanges } from './team/reload';
import { teamUi } from './team/store';
import { toasts } from './exports/exports';
import { evidence, openEvidence, startEvidenceSplit } from './issueCard/evidence';
import { registerAppChangeProducers } from './change/producers/register';
import { startCardFocus } from './issueCard/state';
import { AgentDock, useAgentDockOpen } from './agent/AgentDock';
import { isDockScreen } from './agent/dockScreens';
import { startMcpBridge } from './agent/mcpBridge';
import { startAgentSession } from './agent/session';
import { startAgentPaneFollow } from './agent/agentPaneStore';
import { startActivityFollow } from './workspace/workbench/activityFollow';
import { startWorkbenchReset } from './workspace/workbench/workbenchStore';

/** The Globe (M10 G6) is its own chunk: CesiumJS loads only when the Globe opens. */
const GlobeScreen = lazy(() => import('./globe/GlobeScreen'));

function onKeyDown(e: KeyboardEvent) {
  const s = shell.getState();
  const id = matchShortcut('global', e);
  if (id === 'global.help') {
    e.preventDefault();
    const h = help.getState();
    if (h.open) h.closeHelp();
    else h.openHelp();
  } else if (id === 'global.palette') {
    e.preventDefault();
    s.setPalette(!s.paletteOpen);
  } else if (id === 'global.rightPanel') {
    e.preventDefault();
    // where the agent is in its own column, the shortcut folds that column
    if (isDockScreen(s.screen) && workspace.getState().project) s.toggleAgentDock();
    else s.toggleRight();
  } else if (id === 'global.sidebar') {
    // Ctrl+B and Ctrl+L fold the Layers column, on the Scene only (it shows nowhere else)
    if (s.screen !== 'scene' || isTypingTarget(e.target)) return;
    e.preventDefault();
    void s.toggleSidebar();
  } else if (id === 'global.save') {
    onSaveKey(e);
  } else if (id === 'global.agent') {
    // D25: open the agent where the screen has one and put the cursor in it
    e.preventDefault();
    openAgent();
  } else if (
    (id === 'global.prevSurvey' || id === 'global.nextSurvey') &&
    !e.defaultPrevented &&
    s.screen === 'scene' &&
    !isTypingTarget(e.target)
  ) {
    e.preventDefault();
    timeline.getState().step(id === 'global.prevSurvey' ? -1 : 1);
  } else if (
    id === 'global.playPause' &&
    !e.defaultPrevented &&
    s.screen === 'scene' &&
    spaceIsPlayPause(e.target)
  ) {
    const ws = workspace.getState();
    if (!ws.project) return;
    e.preventDefault();
    if (ws.playing) ws.pause();
    else ws.play();
  }
}

/** End of the active clip, so playback stops there. */
function activeClipEnd(): number | undefined {
  const ws = workspace.getState();
  const layer = ws.project?.manifest.layers.find((l) => l.id === ws.activeClip);
  const d = layer ? getMedia().durations[layer.id] : undefined;
  if (layer?.kind !== 'video' || d === undefined) return undefined;
  return layer.flight.startUtcMs + layer.offsetMs + d;
}

/** The active clip's video writes the clock while it has footage at the playhead (see playback.ts). */
function videoDrivesClock(): boolean {
  const id = workspace.getState().activeClip;
  const player = id ? getPlayer(id) : undefined;
  return player !== undefined && player.status !== 'error' && player.status !== 'no-footage';
}

/**
 * When the active clip plays to its end and the next clip of the same flight follows on, carry
 * on with it (a flight is delivered as many short clips). Returns an unsubscribe function.
 */
function continueAcrossClips(): () => void {
  return workspace.subscribe((s, prev) => {
    if (!prev.playing || s.playing || !s.project || !s.activeClip) return;
    if (s.activeClip !== prev.activeClip) return;
    const clips = buildTimelineModel(s.project.manifest, [], getMedia().durations).clips;
    const next = nextClipInFlight(clips, s.activeClip, s.nowMs);
    if (!next) return;
    const ended = s.activeClip;
    // The player pauses and then sets the end time; continue after that settles.
    queueMicrotask(() => {
      const ws = workspace.getState();
      if (ws.playing || ws.activeClip !== ended) return;
      if (ws.selection?.kind === 'clip' && ws.selection.id === ended)
        ws.select({ kind: 'clip', id: next.layerId, layer: next.layerId });
      ws.setActiveClip(next.layerId);
      ws.setTime(next.startMs);
      ws.play();
    });
  });
}

/**
 * A `.aio` the app was started with (double-click), and any handed over later by a second
 * launch, opens in this window. A `.aiosync` exchange file opens the import dialog with its path
 * (over the open project). Returns an unsubscribe function.
 */
function openPackagesHandedOver(): () => void {
  const open = (path: string) => {
    if (path.toLowerCase().endsWith('.aiosync')) teamUi.getState().open('import', path);
    else void shell.getState().openProject(path);
  };
  void bridge.call('app:takeOpenPath', {}).then((r) => {
    if (r.ok && r.value.path) open(r.value.path);
  });
  return window.aio.on('app:openPath', ({ path }) => {
    open(path);
  });
}

/** Application menu items (macOS Settings…, Help, Search Commands…). Returns unsubscribe. */
function followMenu(): () => void {
  return window.aio.on('app:menu', ({ action }) => {
    const s = shell.getState();
    if (action === 'settings') s.go('settings');
    else if (action === 'guide') help.getState().openHelp();
    else if (action === 'exportDiagnostics') void exportDiagnosticsFromMenu();
    else s.setPalette(true);
  });
}

/** Help, Export diagnostics…: save the bundle and say where it went in a toast. */
async function exportDiagnosticsFromMenu(): Promise<void> {
  const r = await saveDiagnostics(bridge);
  if (r.ok && !r.value) return; // save dialog cancelled
  const id = `diagnostics-${String(Date.now())}`;
  toasts.getState().start(id, t('diag.export'));
  if (r.ok) toasts.getState().finish(id, 'done', r.value ?? '');
  else toasts.getState().finish(id, 'error', r.error);
}

function Screen() {
  const screen = useShell((s) => s.screen);
  switch (screen) {
    case 'projects':
      return <ProjectsScreen />;
    case 'welcome':
      return <WelcomeScreen />;
    case 'scene':
      return <WorkspaceScreen />;
    case 'issues':
      return <IssuesScreen />;
    case 'inspect':
      return <InspectScreen />;
    case 'reports':
      return <ReportsScreen />;
    case 'globe':
      return (
        <Suspense fallback={null}>
          <GlobeScreen />
        </Suspense>
      );
    case 'settings':
      return <SettingsScreen />;
  }
}

/**
 * The title bar (shell/TitleBar.tsx) runs over the Layers column and the main area; the window's
 * own buttons sit over its end (main/index.ts), and it keeps clear of them through these
 * (shell/caption.ts, styles.css).
 */
const PLATFORM = rendererPlatform();
const CAPTION_VARS = captionVars(PLATFORM) as CSSProperties;

/**
 * The Layers column on the `shell.sidebar` split (UI revision W11): its width is the `.app`
 * grid's second column, beside the rail, dragged on its inner edge and remembered; folded, the
 * column is gone and the rail stays. The fold is the person's (`sidebarCollapsed`, Ctrl+B,
 * Ctrl+L, the title bar's toggle) or the window's band (shell/layoutBands.ts). The column slides
 * out with a transform and the grid snaps once at the end; opening, the grid snaps first
 * (useFold.ts). Below 1280 px the column lies over the stage instead: the grid keeps no room for
 * it and the split keeps its width for the overlay.
 */
function useSidebarSplit() {
  const folded = useShell(isSidebarFolded);
  const overlay = useShell(isLayersOverlay);
  const band = useShell((s) => bandOf(s.windowWidth));
  const fold = useFold(folded);
  const { snap } = fold;
  const split = useResizableSplit({
    id: 'shell.sidebar',
    orientation: 'horizontal',
    sized: 'start',
    unit: 'px',
    defaultSize: 252,
    min: 220,
    max: 320,
    otherMin: 600,
    collapsedSize: 0,
    // the overlay takes no grid column (styles.css), so the split keeps the width it opens at
    collapsed: overlay ? false : fold.layoutFolded,
    // dragged shut or out of it: the column is there already, so it does not slide
    onCollapsedChange: (next) => {
      snap(next);
      const s = shell.getState();
      if (next !== isSidebarFolded(s)) void s.toggleSidebar();
    },
  });
  // the window's band places the column (shell/layoutBands.ts)
  useEffect(() => {
    const follow = () => {
      shell.getState().setWindowWidth(window.innerWidth);
    };
    follow();
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('resize', follow);
    };
  }, []);
  const { settle, phase } = fold;
  const { containerRef } = split;
  const onTransitionEnd = (e: TransitionEvent<HTMLDivElement>) => {
    const el = e.target as Element;
    if (e.propertyName === 'transform' && el.classList.contains('layers-col')) settle();
  };
  return {
    folded,
    overlay,
    band,
    phase,
    containerRef,
    separatorProps: split.separatorProps,
    onTransitionEnd,
  };
}

export function App() {
  useEffect(() => websiteUpdates.getState().start(), []);
  const sidebar = useSidebarSplit();
  const { containerRef: sidebarSplitRef, separatorProps: sidebarResize } = sidebar;
  const theme = useShell((s) => s.settings.theme);
  const direction = useShell((s) => s.settings.direction);
  const contrast = useShell((s) => s.settings.contrast);
  const motion = useShell((s) => s.settings.motion);
  const screen = useShell((s) => s.screen);
  const agentDockOpen = useAgentDockOpen();
  // the date bar follows the open project whichever screen shows
  useTimelineSync();
  // a picture of the 3D view as a project's scene is left, for Change thumbnail
  useEffect(() => installLastView(), []);
  // stockpile projects: the volumes own the survey layers, the date bar mirrors them
  useEffect(
    () =>
      connectVolumeDates(volumetric, timeline, workspace, {
        isOpen: () => shell.getState().stageMode === 'split',
        onChange: (listener) =>
          shell.subscribe((s, p) => {
            if (s.stageMode !== p.stageMode) listener();
          }),
      }),
    [],
  );
  // the kit's Cut & fill colours compare the app's one compare pair (Cut & fill pane, dates strip)
  useEffect(() => connectVolumePair(volumetric, compareDates), []);
  // and the survey engine compares those two surveys
  useEffect(
    () =>
      connectVolumeChange(volumetric, {
        site: (req, key) => engineClient().site(req, key),
        surfaces: () => compareStore.getState().surfaces,
        onSurfaces: (listener) =>
          compareStore.subscribe((s, p) => {
            if (s.surfaces !== p.surfaces) listener();
          }),
      }),
    [],
  );
  // a kit pile picked in the volumetric view opens its converted measurement in the Volumes tab
  useEffect(() => connectKitPilePick(), []);
  // the kit piles' 3D callouts read their volume measurements
  useEffect(
    () =>
      connectPileFigures(volumetric, {
        measurements: () => measureStore.getState().file.measurements,
        settings: () => measureStore.getState().settings,
        templates: () => knownTemplates(measureStore.getState()),
        // the card's stale rule: the stored result by the fingerprints, a dated row by the series
        isStale: (m, r, stored) =>
          stored ? isStale(compareStore.getState(), m, r) : seriesStale(m, r),
        subscribe: (listener) => {
          const offMeasures = measureStore.subscribe((s, p) => {
            if (s.file !== p.file || s.settings !== p.settings || s.templates !== p.templates)
              listener();
          });
          const offCompare = compareStore.subscribe((s, p) => {
            if (
              s.current !== p.current ||
              s.seriesCurrent !== p.seriesCurrent ||
              s.seriesInputs !== p.seriesInputs
            )
              listener();
          });
          return () => {
            offMeasures();
            offCompare();
          };
        },
      }),
    [],
  );

  useEffect(() => {
    // Settings and library are in: tell main the first screen is up (ends the first-start
    // watch after an update, ADR 0003).
    void shell
      .getState()
      .init()
      .finally(() => void bridge.call('app:rendererReady', {}));
    void jobs.getState().init();
    // the change producers of the Changes panel (C2 to C4), once
    registerAppChangeProducers();
    // a finished conversion (point cloud to COPC) adds a layer: reload the open manifest
    setPhotoRotator(async (layerId, photoId) => {
      const projectId = workspace.getState().project?.id;
      if (!projectId) return { ok: false, error: 'No project is open.' };
      const r = await bridge.call('builder:rotatePhoto', { projectId, layerId, photoId });
      if (!r.ok) return { ok: false, error: r.error };
      return r.value;
    });
    const stopFarWatch = startFarWatch();
    // line up dates: the step, its notice and the background check
    const stopLineUp = startLineUpSession();
    // survey surfaces prepared in the background when a project opens: a quiet job in Jobs
    const stopSurfaces = connectSurfacesWatch({
      workspace,
      jobs,
      prepared: preparedSurfaces,
      setting: () => shell.getState().settings.autoPrepareSurfaces !== false,
      writable: () => shell.getState().pkg === null,
      hasPython: () => jobs.getState().runtime?.found === true,
      onReady: (cb) =>
        jobs.subscribe((s, prev) => {
          if (s.runtime?.found === true && prev.runtime?.found !== true) cb();
        }),
      readSurfaces: async (projectId) => {
        const r = await bridge.call('survey:surfaces', { projectId });
        return r.ok && r.value.ok ? r.value.surfaces : null;
      },
      start: (req) => jobs.getState().startQuiet(req),
      refresh: refreshSurfaces,
      // a kit project without a DSM or cloud layer: its dates' surfaces from the kit DSM grids
      kitDates: async (projectId) => {
        const manifest = workspace.getState().project?.manifest;
        const r = await bridge.call('project:readVolumes', { projectId });
        if (!manifest || !r.ok || !r.value.ok) return [];
        return kitSurfaceDates(manifest, r.value.volumes);
      },
      prepareKit: async (projectId, surfaces, dates) => {
        const manifest = workspace.getState().project?.manifest;
        if (manifest) await makeKitSurfaces(projectId, manifest, surfaces, dates);
      },
    });
    // the open project's fact index status (M1): the Project tab search and the agent's fact tools
    const stopFacts = connectFactIndex(
      window.aio,
      () => workspace.getState().project?.id ?? null,
      (cb) => workspace.subscribe(cb),
    );
    // a new survey date's surface is ready: its survey QA and the change compute against the date
    // before, quietly and one at a time (Settings.autoCheckNewDates, absent means on)
    /** The change compute the checks after a new date are running, by job id. */
    let chainChange: { jobId: string; pair: { from: string; to: string } } | null = null;
    const stopNewDates = connectNewDatesWatch({
      workspace,
      jobs,
      setting: () =>
        shell.getState().settings.autoCheckNewDates !== false &&
        window.aio.flags?.newDateChecks !== false,
      writable: () => shell.getState().pkg === null && !measureStore.getState().readOnly,
      hasPython: () => jobs.getState().runtime?.found === true,
      busy: () => qaStore.getState().busy !== null || changeStore.getState().run !== null,
      readSurfaces: async (projectId) => {
        const r = await bridge.call('survey:surfaces', { projectId });
        return r.ok && r.value.ok ? r.value.surfaces : null;
      },
      readChecked: async (projectId) => {
        const r = await bridge.call('survey:readQa', { projectId });
        return r.ok && r.value.ok
          ? r.value.files.map((f) => ({ capture: f.capture, checkedAt: f.checkedAt }))
          : null;
      },
      readPairs: async (projectId) => {
        const r = await bridge.call('change:list', { projectId });
        return r.ok && r.value.ok
          ? r.value.sets.map((s) => ({ from: s.from, to: s.to, createdAt: s.createdAt }))
          : null;
      },
      qaLevel: async (projectId) => {
        const r = await bridge.call('survey:readSettings', { projectId });
        return r.ok && r.value.ok ? r.value.settings.qa.level : 'off';
      },
      startQa: (req) => jobs.getState().startQuiet(req),
      computeChange: async (projectId, pair) => {
        const cs = changeStore.getState();
        if (cs.projectId !== projectId) await cs.load(projectId);
        if (changeStore.getState().projectId !== projectId) return 'failed';
        const running = changeStore.getState().compute(undefined, pair);
        // the run starts at once: its job id, for a cancel after a project switch
        const run = changeStore.getState().run;
        chainChange = run && samePair(run.pair, pair) ? { jobId: run.jobId, pair } : null;
        try {
          return await running;
        } finally {
          chainChange = null;
        }
      },
      cancelChange: (pair) => {
        if (chainChange && samePair(chainChange.pair, pair))
          void changeStore.getState().cancel(chainChange.jobId);
      },
      refresh: async (projectId) => {
        if (qaStore.getState().projectId === projectId) await refreshQa();
        if (changeStore.getState().projectId === projectId)
          await changeStore.getState().load(projectId);
      },
    });
    // converted kit piles take the standard-base figure once their dates' surfaces are ready
    // (ADR 0013 point 4): heights repaired, then accepted once per pile, in writable projects
    const stopKitReady = connectKitReady({
      onProjectOpen: (cb) => {
        let fired: string | null = null;
        const look = () => {
          const ms = measureStore.getState();
          const cs = compareStore.getState();
          if (ms.status !== 'ready' || !ms.projectId) {
            fired = null;
            return;
          }
          if (cs.status !== 'ready' || cs.projectId !== ms.projectId || fired === ms.projectId)
            return;
          fired = ms.projectId;
          cb(ms.projectId);
        };
        const offMeasures = measureStore.subscribe(look);
        const offCompare = compareStore.subscribe(look);
        return () => {
          offMeasures();
          offCompare();
        };
      },
      // the surfaces are read again after each prepare job ends (refreshSurfaces)
      onJobEnded: (cb) =>
        compareStore.subscribe((s, prev) => {
          if (s.projectId && s.status === 'ready' && s.surfaces !== prev.surfaces) cb(s.projectId);
        }),
      writable: () => shell.getState().pkg === null && !measureStore.getState().readOnly,
    });
    const stopJobReload = jobs.subscribe((s, prev) => {
      const project = workspace.getState().project;
      // also when one copy of a flight video ends inside its job: that video plays from then on
      if (
        !project ||
        !(
          finishedManifestJob(prev.jobs, s.jobs, project.root) ||
          copyEnded(prev.jobs, s.jobs, project.root)
        )
      )
        return;
      // the road builder also rewrites issues.json and road.json: reopen the project whole
      const whole = finishedProjectJob(prev.jobs, s.jobs, project.root);
      const imported = importFinished(prev.jobs, s.jobs, project.root);
      void bridge.call('project:open', { path: project.root }).then((r) => {
        const ws = workspace.getState();
        if (!r.ok || !r.value.ok || ws.project?.id !== project.id) return;
        if (whole) ws.openProject({ ...project, manifest: r.value.manifest }, r.value.issues);
        else ws.replaceManifest(r.value.manifest);
        // an Inspector import filled a space: that space is the one to look at now. Only for
        // such a job: a reload for another pipeline never switches the space
        if (imported) followImport();
      });
    });
    // an Inspector import that ends, or a project that changes, is watched for that follow
    const stopFollowImport = connectFollowImport(jobs);
    // after a restart: what the closing stopped in the open project's Inspector imports, once
    const stopRestartNotice = connectRestartNotice();
    // which spaces wait for their flight video copies in main's line (review C1)
    const stopVideoLane = connectVideoLane();
    // a change run wrote its change set: the Changes panel reads the project's sets again
    const stopChangeReload = jobs.subscribe((s, prev) => {
      const project = workspace.getState().project;
      if (!project || !finishedChangeJob(prev.jobs, s.jobs, project.root)) return;
      void changeStore.getState().load(project.id);
    });
    // a volumetric build wrote volumes.json: piles it added become volume measurements, with no
    // carried kit figure (the engine computes theirs)
    const stopKitConvert = jobs.subscribe((s, prev) => {
      const project = workspace.getState().project;
      if (!project) return;
      const built = s.jobs.some(
        (j) =>
          j.status === 'done' &&
          j.pipeline === 'volumetric.build' &&
          sameFolder(j.project, project.root) &&
          prev.jobs.find((p) => p.id === j.id)?.status !== 'done',
      );
      if (built) void convertAfterJob(project.id);
    });
    // the inspection pipeline merged issues.json on disk: take its issues, keep unsaved edits
    const stopIssueReload = jobs.subscribe((s, prev) => {
      const project = workspace.getState().project;
      if (!project || !finishedIssuesJob(prev.jobs, s.jobs, project.root)) return;
      void bridge.call('project:open', { path: project.root }).then((r) => {
        const ws = workspace.getState();
        if (!r.ok || !r.value.ok || ws.project?.id !== project.id) return;
        const merged = mergeDiskIssues(ws.issues, r.value.issues);
        // written by the pipeline, not made here: none is given a space and saved back
        issuesFromDisk(r.value.issues);
        workspace.setState({ issues: merged.issues });
        if (merged.unsaved) issueSaver.schedule(project.id, merged.issues);
        // the review keeps its own copy of the passes (the pipeline wrote the issue of each
        // accepted detection into them): read them again if it has this project loaded, so a
        // person who started the run from Detections sees the result and never saves over it.
        // (A review edit saved while the run was in progress is not repaired by this reload.)
        if (detections.getState().projectId === project.id) void loadDetections(project.id, true);
      });
    });
    // a local detector run wrote a pass: an open review reads the passes again, so a person who
    // started it from Detections sees its drafts without leaving the screen
    const stopPassReload = jobs.subscribe((s, prev) => {
      const project = workspace.getState().project;
      if (!project || !finishedPassJob(prev.jobs, s.jobs, project.root)) return;
      if (detections.getState().projectId === project.id) void loadDetections(project.id, true);
    });
    // a job that ends is said aloud wherever the person is
    const stopJobAnnounce = watchJobEnds(jobs, ({ job, ok }) => {
      announce(
        t(ok ? 'announce.jobDone' : 'announce.jobFailed', { job: jobTitleFor(job) }),
        ok ? 'polite' : 'assertive',
      );
    });
    // another project: quiet ids of jobs that are over go with it
    const stopQuietPrune = workspace.subscribe((s, prev) => {
      if (s.project?.id !== prev.project?.id) jobs.getState().pruneQuiet();
    });
    void initAuthor(bridge);
    // the agent's one conversation: it listens for as long as the app runs, whatever screen shows
    const stopAgent = startAgentSession();
    // X1: outside agents' read tool calls, run by the agent's executors (off unless switched on)
    const stopMcp = startMcpBridge();
    window.addEventListener('keydown', onKeyDown);
    // a control that disappears hands focus to its neighbours, else to the screen heading
    const stopFocus = keepFocusAlive(
      document,
      () =>
        document.querySelector<HTMLElement>('main h1') ??
        document.querySelector<HTMLElement>('main'),
    );
    const stopPlayback = startPlaybackLoop(
      workspace,
      activeClipEnd,
      requestAnimationFrame,
      cancelAnimationFrame,
      videoDrivesClock,
    );
    const stopContinue = continueAcrossClips();
    // a picked issue opens its card: the right panel unfolds if it was folded away
    const stopCard = startCardFocus(workspace, ({ id, fromScene }) => {
      const sh = shell.getState();
      sh.setRight(false);
      // a finding of an Inspector import brings its flight's video to its moment, in place
      followFindingVideo(id);
      // picked in 3D: its photo (or video frame) opens beside the 3D view; an open evidence
      // pane follows the card to the next issue
      const ev = evidence.getState();
      if (sh.screen === 'scene' && ((fromScene && ev.enabled) || ev.open)) openEvidence(id);
    });
    const stopEvidence = startEvidenceSplit();
    // the workbench tabs start again with each project (pins stay)
    const stopWorkbench = startWorkbenchReset();
    // the Scene's agent drops to its line while a tool is live, unless the person sized it (D23)
    const stopAgentPane = startAgentPaneFollow();
    // a playing clip and running jobs are live tabs ("Video ●", "Jobs ●", D11, I-R62)
    const stopActivities = startActivityFollow();
    const stopOpenPath = openPackagesHandedOver();
    const stopMenu = followMenu();
    // M9: merges, imports and outside edits reload the records, keeping selection and camera
    const stopJournal = followJournalChanges();
    // My work's Conflicts and Quarantined lines open the Team dialog (the Conflicts inbox)
    collabStore.setState({
      openConflicts: () => {
        teamUi.getState().open('team');
      },
    });
    // issue chips and the register show the team's initials (T2); a team policy hides Approve
    const people = () => {
      const s = collabStore.getState();
      const initials: Record<string, string> = {};
      for (const p of [...s.members, ...(s.me ? [s.me] : [])]) initials[p.name] = p.initials;
      setAnnotationPeople({ initials, teamPolicy: s.state.policy !== null });
    };
    people();
    const stopCollab = collabStore.subscribe(people);
    const stopProject = workspace.subscribe((s, prev) => {
      if (s.project && s.project.id !== prev.project?.id) void loadCollab(s.project.id);
    });
    const stopPeople = () => {
      stopCollab();
      stopProject();
    };
    const stopRoad = startRoadSync();
    // A road survey opens map first (a road added mid-session too), where the space has a map and
    // the person has not chosen 3D or Map for the project (layout/layoutStore.ts)
    const stopRoadMode = roadStore.subscribe((s, prev) => {
      if (s.status !== 'ready' || prev.status === 'ready') return;
      const id = workspace.getState().project?.id;
      const saved = id ? layoutPrefs.getState().peek(id).stage : undefined;
      if (saved === undefined && mapAvailableNow()) shell.getState().setStageMode('map');
    });
    // a volumetric project opens its volumes (volumes.json beside the manifest): the kit piles'
    // outlines and 3D bodies only; their figures are their volume measurements' (survey engine)
    const stopVolumes = workspace.subscribe((s, prev) => {
      if (s.project !== prev.project) void volumetric.getState().load();
    });
    return () => {
      setPhotoRotator(null);
      stopOpenPath();
      stopWorkbench();
      stopAgentPane();
      stopActivities();
      stopMenu();
      stopJournal();
      stopPeople();
      stopJobReload();
      stopFollowImport();
      stopRestartNotice();
      stopVideoLane();
      stopFarWatch();
      stopLineUp();
      stopSurfaces();
      stopFacts();
      stopNewDates();
      stopKitReady();
      stopChangeReload();
      stopIssueReload();
      stopPassReload();
      stopKitConvert();
      stopRoad();
      stopRoadMode();
      stopAgent();
      stopMcp();
      window.removeEventListener('keydown', onKeyDown);
      stopFocus();
      stopJobAnnounce();
      stopQuietPrune();
      stopPlayback();
      stopContinue();
      stopCard();
      stopEvidence();
      stopVolumes();
    };
  }, []);

  // "+ New class..." in every picker creates through the class store (ANN-7)
  useEffect(() => registerClassCreator((label, extra) => createClass(label, extra)), []);
  useEffect(() => registerSeverityCreator((model) => createSeverityModel(model)), []);

  useEffect(() => {
    const dark = window.matchMedia(OS_QUERIES.dark);
    const more = window.matchMedia(OS_QUERIES.moreContrast);
    const still = window.matchMedia(OS_QUERIES.reducedMotion);
    const apply = () => {
      applyAppearance(
        document.documentElement,
        { theme, direction, contrast, motion },
        dark.matches,
        { moreContrast: more.matches, reducedMotion: still.matches },
      );
    };
    apply();
    for (const m of [dark, more, still]) m.addEventListener('change', apply);
    return () => {
      for (const m of [dark, more, still]) m.removeEventListener('change', apply);
    };
  }, [theme, direction, contrast, motion]);

  return (
    <div
      ref={sidebarSplitRef}
      className="app"
      // the Layers column (Scene only): folded or shown
      data-sb={sidebar.folded ? 'collapsed' : 'expanded'}
      // below 1280 px the column lies over the stage (shell/layoutBands.ts)
      data-sb-overlay={sidebar.overlay ? '' : undefined}
      data-band={sidebar.band}
      data-fold={sidebar.phase ?? undefined}
      onTransitionEnd={sidebar.onTransitionEnd}
      data-screen={screen}
      data-agent-dock={agentDockOpen ? 'open' : undefined}
      data-platform={PLATFORM}
      style={CAPTION_VARS}
    >
      <AnnotateStyles />
      <VolumetricStyles />
      <Rail />
      <TitleBar />
      <LayersColumn resize={sidebarResize} />
      <main className="main">
        <LayersHandle />
        <Screen />
        <AgentDock />
      </main>
      <Palette />
      <ProcessingDrawer />
      <PipelineDialog />
      <UnlockDialog />
      <PackageExportDialog />
      <PanoImportDialog />
      <Toasts />
      <LineUpDialog />
      <ClassNotice />
      <LiveAnnouncer />
      <BuilderLayer />
      <DrawingsLayer />
      <ModellerLayer />
      <EngineerLayer />
      <RfLayer />
      <Lightbox />
      <RemoveHost />
      <AreaCompareHost />
      <LiftHost />
      <LayerProperties />
      <SpotViewer />
      <ReportProblemDialog />
      <CrashNotice />
      <HelpPanel />
      <SyncHost />
    </div>
  );
}

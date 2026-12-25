/**
 * The stage's single-key shortcuts. Each tool's action lives with its group (`tools/*.tsx`), so a
 * tool can change without editing this handler. T (the island's tools) is the island's own key.
 */
import { chooseStage } from '../layout/useApplyPreset';
import { annotateUi, pinDisplay } from '@aio/annotate';
import type { EngineStage } from '@aio/engine';
import { matchShortcut } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { useEffect } from 'react';
import { isTyping } from '../keys';
import { flyToSceneSelection } from '../issueCard/evidence';
import { shell } from '../shell';
import { mapAvailableNow } from '../spaces/activeSpace';
import { splitShowsMapNow } from '../spaces/splitMap';
import { togglePaths } from './flightPaths';
import { flightPathModel, updateFlightPaths } from './pathModel';
import { toggleScanFocus } from './ScanFocus';
import { toggleTelemetry } from './telemetryPref';
import { nextLabelMode } from './tools/display';
import { toggleMeasure, toggleSection } from './tools/measure';
import { insideView } from './useCutaway';
import { dockClipNow } from './video/videoDockStore';

/** Answer the stage keys while mounted (the video annotator's own keys win inside its window). */
export function useStageKeys(engine: EngineStage | null): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(e.target) || annotateUi.getState().pending) return;
      const sh = shell.getState();
      const ws = workspace.getState();
      const k = matchShortcut('scene', e);
      if (k === 'scene.focusScan') {
        if (e.repeat || e.isComposing || sh.paletteOpen) return;
        if (document.querySelector('[aria-modal="true"], dialog[open], [role="menu"]')) return;
        if (toggleScanFocus()) e.preventDefault();
        return;
      }
      if (e.target instanceof HTMLElement && e.target.closest('.vwin')) return;
      const three = sh.stageMode !== 'map' ? engine : null;
      if (k === 'scene.mode3d') {
        sh.setStageMode('3d');
        chooseStage('3d');
      } else if (k === 'scene.modeMap' || k === 'scene.modeSplit') {
        // greyed out in a space without a map (the island says why)
        if (!mapAvailableNow() && (k === 'scene.modeMap' || splitShowsMapNow())) return;
        sh.setStageMode(k === 'scene.modeMap' ? 'map' : 'split');
        chooseStage(k === 'scene.modeMap' ? 'map' : 'split');
      } else if (k === 'scene.home') ws.flyTo({ kind: 'home' });
      else if (k === 'scene.site') ws.flyTo({ kind: 'site' });
      else if (k === 'scene.flySelection' && ws.selection) flyToSceneSelection();
      else if (k === 'scene.measure' && three) toggleMeasure(three);
      else if (k === 'scene.section' && three) toggleSection(three);
      else if (k === 'scene.labels' && three) sh.setLabelMode(nextLabelMode(sh.labelMode));
      else if (k === 'scene.annotate') sh.setAnnotating(!sh.annotating);
      else if (k === 'scene.video' && dockClipNow() !== null)
        sh.setVideoHidden(!sh.scanFocus && !sh.videoHidden);
      else if (k === 'scene.flightPaths' && three && flightPathModel())
        updateFlightPaths(togglePaths);
      else if (k === 'scene.telemetry' && three && flightPathModel()) toggleTelemetry();
      else if (k === 'scene.pins') pinDisplay.getState().togglePins();
      else if (k === 'scene.inside' && three && ws.activeClip) insideView(three);
      else if (k === 'scene.escape' && three && three.tool !== 'select') three.setTool('select');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [engine]);
}

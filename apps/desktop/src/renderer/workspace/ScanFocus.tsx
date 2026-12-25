import { isLocalSpace, spaceOfLayer, type ProjectManifest } from '@aio/schema';
import { Button, t, toast, useT } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useLayoutEffect, useRef } from 'react';
import { isIssueEditing } from '../issueCard/state';
import { shell, useShell } from '../shell';
import { activeSpaceNow, useActiveSpace } from '../spaces/activeSpace';
import { spaceBusy } from '../spaces/switchGuard';
import type { StageMode } from '../store';
import { DEFAULT_SPLIT } from './splitModel';
import { stagePrefs, useStagePrefs } from './stagePrefs';

/** Enlarge an existing scan, never switch the person away from two evidence panes. */
function hasScan(
  m: ProjectManifest,
  space: string,
  mode: StageMode,
  split = DEFAULT_SPLIT,
): boolean {
  if (!isLocalSpace(m, space) || mode === 'map') return false;
  if (mode === 'split' && split.left !== '3d' && split.right !== '3d') return false;
  return m.layers.some((l) => l.kind === 'pointcloud' && spaceOfLayer(l, m) === space);
}

/** The title bar and the scene shortcut share the same guard. No edit is ended by a layout change. */
export function toggleScanFocus(): boolean {
  const sh = shell.getState();
  if (sh.screen !== 'scene') return false;
  if (sh.scanFocus) {
    sh.setScanFocus(false);
    return true;
  }
  const project = workspace.getState().project;
  const space = activeSpaceNow();
  if (!project || !space) return false;
  const split = stagePrefs.getState().byProject[project.id]?.split;
  if (!hasScan(project.manifest, space, sh.stageMode, split)) return false;
  if (spaceBusy() || isIssueEditing())
    toast(t('titlebar.focusBusy'), { tone: 'warn', id: 'scan-focus-busy' });
  else sh.setScanFocus(true);
  return true;
}

export function ScanFocusButton() {
  const t = useT();
  const project = useWorkspace((s) => s.project);
  const opened = useWorkspace((s) => s.openSeq);
  const { spaceId } = useActiveSpace();
  const mode = useShell((s) => s.stageMode);
  const split = useStagePrefs((s) => (project ? s.byProject[project.id]?.split : undefined));
  const available = project && hasScan(project.manifest, spaceId, mode, split);
  const focused = useShell((s) => Boolean(s.scanFocus));
  const button = useRef<HTMLButtonElement>(null);
  // Never carry a temporary fold across projects, screens or rooms. Reloading the same
  // room (for example when a video finishes preparing) keeps the inspector's view.
  useLayoutEffect(() => {
    return () => {
      shell.getState().setScanFocus(false);
    };
  }, [opened, spaceId, available, mode]);
  useLayoutEffect(() => {
    if (focused) button.current?.focus({ preventScroll: true });
  }, [focused]);
  if (!available) return null;
  return (
    <Button
      ref={button}
      icon={focused ? 'split' : 'maximize'}
      shortcut="scene.focusScan"
      pressed={focused}
      tip={t(focused ? 'titlebar.restoreLayout' : 'titlebar.focusScanTip')}
      data-testid="focus-scan"
      onClick={toggleScanFocus}
    >
      {t(focused ? 'titlebar.restoreLayout' : 'titlebar.focusScan')}
    </Button>
  );
}

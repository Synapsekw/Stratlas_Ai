import { t, toast } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { chooseStrip } from '../layout/useApplyPreset';
import { shell } from '../shell';
import { activeSpace } from '../spaces/activeSpace';
import { activeSpaceOf } from '../spaces/spaceModel';
import { switchSpace } from '../spaces/switchGuard';
import { isSidebarFolded } from '../store';
import type { ArrivedKind } from './summaryModel';

/**
 * Lead to where a line of "What arrived" says its things are, in the space they arrived in: the
 * Layers column for point clouds and flight lines, Issues for findings and their pictures, the
 * footage strip for videos. The space changes through the one guard: while a tool is open it
 * stays, a notice says why, and nothing else moves. Says whether it led there.
 */
export function showArrived(kind: ArrivedKind, spaceId: string): boolean {
  const project = workspace.getState().project;
  if (!project) return false;
  const shown = activeSpaceOf(project.manifest, activeSpace().getState().byProject[project.id]);
  if (shown !== spaceId && !switchSpace(project.id, spaceId)) {
    toast(t('fly.space.busy'), {
      tone: 'warn',
      id: 'fly-summary-busy',
      testId: 'fly-summary-busy',
    });
    return false;
  }
  if (kind === 'findings' || kind === 'pictures') {
    shell.getState().go('issues');
    return true;
  }
  shell.getState().go('scene');
  if (kind === 'videos') chooseStrip('footage');
  else if (isSidebarFolded(shell.getState())) void shell.getState().toggleSidebar();
  return true;
}

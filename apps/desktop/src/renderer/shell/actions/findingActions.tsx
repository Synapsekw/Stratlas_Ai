import { findingPoint } from '@aio/annotate';
import { defineAction, registerActions, t, type Action } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { localFinding, openFindingScan } from '../../flyability/startPlacement';
import { isInspectorUiOn } from '../../flyability/flag';
import { offerPlacement } from '../../placement';
import { editBlocked } from './reasons';

/*
 * The right-click actions of the finding rows in the issue register: Place on model (the offer the
 * register's own menu made before, now a registry action) and Move point (pick the finding's new
 * place on the point cloud). Both act on the issues the menu opened on.
 */

const clickedIssue = (id: string) => workspace.getState().issues.find((i) => i.id === id);

const actions: readonly Action[] = [
  defineAction<'issues'>({
    id: 'issue.placeOnModel',
    label: (tg) => t('place.menu', { count: tg.ids.length }),
    section: 'edit',
    targets: ['issues'],
    multi: true,
    testId: 'issue-place-on-model',
    disabled: (_tg, ctx) => editBlocked(ctx),
    run: (tg) => {
      offerPlacement(tg.ids, 'menu');
    },
  }),
  defineAction<'issues'>({
    id: 'finding.movePoint',
    label: 'fly.move.action',
    icon: 'target',
    section: 'edit',
    targets: ['issues'],
    testId: 'finding-move-point',
    appliesTo: (tg) => {
      const issue = clickedIssue(tg.clicked);
      if (issue === undefined) return false;
      // Local inspection findings also include drafts drawn on a photo or video.
      const m = workspace.getState().project?.manifest;
      if (issue.external != null || (m && localFinding(m, issue))) return true;
      return isInspectorUiOn() && findingPoint(issue) !== null;
    },
    disabled: (_tg, ctx) => editBlocked(ctx),
    run: (tg) => {
      openFindingScan(tg.clicked);
    },
  }),
];

/** Register the finding row actions. */
export function registerFindingActions(): () => void {
  return registerActions(actions);
}

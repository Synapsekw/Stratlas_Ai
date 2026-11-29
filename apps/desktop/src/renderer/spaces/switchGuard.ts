import { setActiveSpace } from './activeSpace';

/*
 * One guard for every change of the space on screen (confined-space plan, D1): the follow after
 * an import, Move point and the crumb all go through `switchSpace`. While a person has work in
 * progress the space stays, and the caller offers the switch instead (a notice with "Show it").
 *
 * What counts as work in progress is read from the app's stores in `spaceWork.ts`, which hooks
 * itself in here when the app starts (`connectSpaceWork`). This file knows no store, so a caller
 * and its tests load none of them. Until the hook is set nothing counts, and every switch happens.
 */

/** The work in progress that a change of space would end. */
export type SpaceBusy =
  'measure' | 'annotate' | 'move-point' | 'position-edit' | 'line-up' | 'clean-up';

let probe: (() => SpaceBusy | null) | null = null;
let ender: ((busy: SpaceBusy) => void) | null = null;

/** Test seam, and the place the real check is hooked in: what reads the work in progress. */
export function setSpaceBusyProbe(fn: (() => SpaceBusy | null) | null): void {
  probe = fn;
}

/** Test seam, and the place the real one is hooked in: what closes the work in progress. */
export function setSpaceWorkEnder(fn: ((busy: SpaceBusy) => void) | null): void {
  ender = fn;
}

/** The work in progress that a change of space would end, or null when there is none. */
export function spaceBusy(): SpaceBusy | null {
  return probe?.() ?? null;
}

/**
 * Show another space of the project, unless work is in progress. `force`: the person asked for
 * this switch knowing it ends the work ("Show it", a choice in the crumb the caller confirmed);
 * the work is closed first, so nothing begun in one space goes on over another. Says whether the
 * space changed.
 */
export function switchSpace(
  projectId: string,
  spaceId: string,
  opts: { force?: boolean } = {},
): boolean {
  const busy = spaceBusy();
  if (busy !== null) {
    if (opts.force !== true) return false;
    ender?.(busy);
  }
  setActiveSpace(projectId, spaceId);
  return true;
}

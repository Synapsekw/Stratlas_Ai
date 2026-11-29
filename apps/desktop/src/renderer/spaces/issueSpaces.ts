import { isAnnotateReadOnly, issueSaver } from '@aio/annotate';
import { workspace, type Workspace } from '@aio/workspace';
import type { StoreApi } from 'zustand/vanilla';
import { diskIssueIds, forgetDiskIssues } from './issuesFromDisk';
import { withSpaceRecorded } from './spaceModel';

/*
 * A new issue records the space it was made in (`Issue.space`, confined-space plan, items 6 and
 * 12), so it stays in that space when the layer it was seen on is deleted. The space is that of
 * the layer the issue was drawn on, which is the space on screen. Issues the project already held
 * when it opened are left as they were written; a package is never written.
 *
 * It follows the workspace itself, not a screen: an issue made on a photo outside the 3D view, or
 * in a project of one space (which has no crumb), is recorded as well.
 */

type Save = (projectId: string, issues: Workspace['issues']) => void;

/** Follow `store`; `save` writes the issues that got their space. Answers the function to stop. */
export function followIssueSpaces(
  store: StoreApi<Workspace>,
  save: Save,
  readOnly: () => boolean = () => false,
): () => void {
  /** The issues seen so far in this open of the project (an undone one is new again on redo). */
  let seen: { key: string; ids: Set<string> } | null = null;
  const look = (s: Workspace): void => {
    const project = s.project;
    if (!project) {
      seen = null;
      forgetDiskIssues();
      return;
    }
    const key = `${project.id}:${String(s.openSeq)}`;
    const known = seen?.key === key ? seen.ids : null;
    // another project, or this one opened again: what was read for the last open says nothing
    if (known === null) forgetDiskIssues();
    seen = { key, ids: new Set(s.issues.map((i) => i.id)) };
    // the first look at an opened project: everything in it is older than this window
    if (known === null || readOnly()) return;
    // issues a reload read from disk since are as old as the file (`issuesFromDisk.ts`)
    const disk = diskIssueIds();
    const older = disk.size === 0 ? known : new Set([...known, ...disk]);
    const next = withSpaceRecorded(project.manifest, s.issues, older);
    if (next === s.issues) return;
    const recorded = [...next];
    store.setState({ issues: recorded });
    save(project.id, recorded);
  };
  look(store.getState());
  return store.subscribe((s, prev) => {
    if (
      s.issues !== prev.issues ||
      s.project?.id !== prev.project?.id ||
      s.openSeq !== prev.openSeq
    )
      look(s);
  });
}

// the window's own workspace is followed from the start (the title bar loads this with the crumb)
followIssueSpaces(
  workspace,
  (projectId, issues) => {
    issueSaver.schedule(projectId, issues);
  },
  isAnnotateReadOnly,
);

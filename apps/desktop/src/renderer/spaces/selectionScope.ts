import { spaceOfIssue, spaceOfLayer } from '@aio/schema';
import { workspace, type Workspace } from '@aio/workspace';
import type { StoreApi } from 'zustand/vanilla';
import { activeSpace, type ActiveSpaceState } from './activeSpace';
import { activeSpaceOf, switcherShown } from './spaceModel';

/*
 * One space on screen means one space everywhere, the picked issue too: when another space comes
 * on screen, an issue selection that is not in it is let go, so the Issues screen and the right
 * panel never show the card of a finding of the space just left. An issue picked before the
 * switch that IS in the space entered stays (Move point picks, then switches).
 *
 * It follows the stores, not a screen, so it holds on the Issues screen as on the Scene.
 */

/** Follow the workspace and the space on screen. Answers the function to stop. */
export function followSelectionScope(
  store: StoreApi<Workspace>,
  spaces: StoreApi<ActiveSpaceState>,
): () => void {
  let last: { projectId: string; space: string } | null = null;
  const look = (): void => {
    const s = store.getState();
    const project = s.project;
    if (!project) {
      last = null;
      return;
    }
    const m = project.manifest;
    const space = activeSpaceOf(m, spaces.getState().byProject[project.id]);
    const prev = last;
    last = { projectId: project.id, space };
    // the first look at a project decides nothing: only a change of space does
    if (prev?.projectId !== project.id || prev.space === space) return;
    const sel = s.selection;
    if (sel?.kind === 'photo') {
      const layer = m.layers.find((l) => l.id === sel.layer);
      if (!layer || spaceOfLayer(layer, m) !== space) s.select(null);
      return;
    }
    if (sel?.kind !== 'issue' || !switcherShown(m)) return;
    const issue = s.issues.find((i) => i.id === sel.id);
    if (issue && spaceOfIssue(m, issue) !== space) s.select(null);
  };
  look();
  const offStore = store.subscribe((s, prev) => {
    if (s.project !== prev.project) look();
  });
  const offSpaces = spaces.subscribe(look);
  return () => {
    offStore();
    offSpaces();
  };
}

// the window's own stores are followed from the start (the title bar loads this with the crumb)
followSelectionScope(workspace, activeSpace());

import type { Space } from '@aio/schema';
import { useWorkspace, workspace } from '@aio/workspace';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { outsideHeld } from './outsideHeld';
import { activeSpaceOf, mapAvailable, projectSpaces } from './spaceModel';

const KEY = 'stratlas.activeSpace';

function parse(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
    const out: Record<string, string> = {};
    for (const [id, s] of Object.entries(v)) if (typeof s === 'string' && s) out[id] = s;
    return out;
  } catch {
    return {};
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export interface ActiveSpaceState {
  /** The space each project was last left in, on this machine. */
  byProject: Record<string, string>;
  set(projectId: string, spaceId: string): void;
}

/** The active space, remembered per project. Never writes the project's files. */
export function createActiveSpaceStore(
  storage: Storage | null = browserStorage(),
): StoreApi<ActiveSpaceState> {
  let initial: Record<string, string> = {};
  try {
    initial = parse(storage?.getItem(KEY));
  } catch {
    // blocked storage: start with none
  }
  const store = createStore<ActiveSpaceState>()((set, get) => ({
    byProject: initial,
    set: (projectId, spaceId) => {
      set({ byProject: { ...get().byProject, [projectId]: spaceId } });
    },
  }));
  store.subscribe((s) => {
    try {
      storage?.setItem(KEY, JSON.stringify(s.byProject));
    } catch {
      // private window or blocked storage: the choice is just not remembered
    }
  });
  return store;
}

let shared: StoreApi<ActiveSpaceState> | null = null;

/** The app's store, created on first use so importing this module reads no storage. */
export function activeSpace(): StoreApi<ActiveSpaceState> {
  shared ??= createActiveSpaceStore();
  return shared;
}

export function setActiveSpace(projectId: string, spaceId: string): void {
  activeSpace().getState().set(projectId, spaceId);
}

/** The space of the open project that is on screen, read now; null with no project open. */
export function activeSpaceNow(): string | null {
  const project = workspace.getState().project;
  if (!project) return null;
  return activeSpaceOf(project.manifest, activeSpace().getState().byProject[project.id]);
}

/** Whether the open project's active space has a map, read now (for a key handler). */
export function mapAvailableNow(): boolean {
  const project = workspace.getState().project;
  if (!project) return true;
  const pref = activeSpace().getState().byProject[project.id];
  return mapAvailable(project.manifest, activeSpaceOf(project.manifest, pref));
}

/** Local cloud heights are relative to the active space, which can have a different datum. */
export function useSpaceElevationOrigin(): number {
  const { spaceId, spaces } = useActiveSpace();
  const fallback = useWorkspace((s) => s.project?.manifest.origin[2] ?? 0);
  return spaces.find((s) => s.id === spaceId)?.origin[2] ?? fallback;
}

/** The open project's active space, whether the map can show it, and all its spaces. */
export function useActiveSpace(): { spaceId: string; mapAvailable: boolean; spaces: Space[] } {
  const project = useWorkspace((s) => s.project);
  const pref = useStore(activeSpace(), (s) => (project ? s.byProject[project.id] : undefined));
  const manifest = project?.manifest;
  // something held outside the spaces lists "Outside the spaces" too: followed, so the crumb and
  // the scope change when the last such finding or measurement goes, or the first one comes
  const outside = useStore(
    outsideHeld,
    (s) => manifest !== undefined && s.outside && s.manifestId === manifest.id,
  );
  return useMemo(() => {
    if (!manifest) return { spaceId: 'main', mapAvailable: true, spaces: [] };
    const spaceId = activeSpaceOf(manifest, pref, outside);
    return {
      spaceId,
      mapAvailable: mapAvailable(manifest, spaceId),
      spaces: projectSpaces(manifest, outside),
    };
  }, [manifest, pref, outside]);
}

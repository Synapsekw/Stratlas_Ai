import { createStore } from 'zustand/vanilla';

/*
 * Whether the open project holds a finding or a saved measurement outside its listed spaces (an
 * older one that names no space). "Outside the spaces" is then listed in the crumb, last, so it
 * stays reachable in a project whose layers all name a space. The space model reads it for every
 * caller that passes only the manifest; `outsideFeed.ts` keeps it true to the window's findings
 * and measurements. Nothing here is saved.
 */

export interface OutsideHeld {
  /** The manifest id of the project this is said of; null with no project open. */
  manifestId: string | null;
  outside: boolean;
}

export const outsideHeld = createStore<OutsideHeld>()(() => ({ manifestId: null, outside: false }));

/** Whether the project with this manifest id is known to hold something outside its spaces. */
export function outsideHeldFor(manifestId: string): boolean {
  const s = outsideHeld.getState();
  return s.outside && s.manifestId === manifestId;
}

/** Say it of a project (`outsideFeed.ts`, tests); null: no project is open. */
export function setOutsideHeld(manifestId: string | null, outside = false): void {
  const s = outsideHeld.getState();
  const next = manifestId !== null && outside;
  if (s.manifestId === manifestId && s.outside === next) return;
  outsideHeld.setState({ manifestId, outside: next });
}

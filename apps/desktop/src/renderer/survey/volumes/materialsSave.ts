/**
 * Where each project's Materials Save stands, for the outputs (`exports/savedMeasurements.ts`).
 * Save writes two files, so it can end with the new densities on disk and the pile assignments
 * refused; the error then lives in the Materials draft, which the outputs do not read. A leaf
 * module, so an output does not load the draft, its pane or the timeline. A draft that was never
 * submitted is not recorded: it waits for the person's Save or Cancel and blocks nothing.
 */
interface Entry {
  /** Counts every start and end, so an output that waited can tell a Save happened meanwhile. */
  generation: number;
  /** Saves whose writes are still out. */
  running: number;
  /** The Save whose ending decides `failed`; null once the person cancelled. */
  latest: number | null;
  failed: string | null;
}

const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/** Called when a Save starts, ends or is cancelled: a refused preview is then worth asking again. */
export function subscribeMaterialsSave(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const entries = new Map<string, Entry>();
const entryOf = (projectId: string): Entry => {
  const have = entries.get(projectId);
  if (have) return have;
  const made: Entry = { generation: 0, running: 0, latest: null, failed: null };
  entries.set(projectId, made);
  return made;
};

/** A Save starts; hand the answer to `endMaterialsSave`. */
export function beginMaterialsSave(projectId: string): number {
  const e = entryOf(projectId);
  e.generation++;
  e.running++;
  e.latest = e.generation;
  e.failed = null;
  changed();
  return e.generation;
}

/** That Save ended (`error` null: all of it is on disk). A replaced or cancelled one says nothing. */
export function endMaterialsSave(projectId: string, save: number, error: string | null): void {
  const e = entryOf(projectId);
  e.generation++;
  e.running--;
  if (e.latest === save) e.failed = error;
  changed();
}

/** The person cancelled the draft: what reached the disk stands. A write still out is waited for. */
export function cancelMaterialsSave(projectId: string): void {
  const e = entries.get(projectId);
  if (!e || (e.failed === null && e.latest === null)) return;
  e.generation++;
  e.latest = null;
  e.failed = null;
  changed();
}

export const materialsSaveGeneration = (projectId: string): number =>
  entries.get(projectId)?.generation ?? 0;

/** Why the project cannot be output now, or null. */
export function materialsSaveProblem(projectId: string): string | null {
  const e = entries.get(projectId);
  if (!e) return null;
  if (e.running > 0) return 'Site materials are still being saved. Wait for Save and export again.';
  if (e.failed !== null)
    return `The last Materials Save did not finish. Save or cancel the changes in Materials and export again. ${e.failed}`;
  return null;
}

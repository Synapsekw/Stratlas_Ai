import type { ReportTextSave } from './textSave';

// A writer can outlive its editor. Keep only pending writers here, independently of the hook's
// recovery metadata, so delivery routes can flush the edited project without loading the editor.
const writers = new Map<string, ReportTextSave>();
// Goes up with every edit, write and reload of a project's text, and outlives its writers, so an
// output can tell that the text it was prepared for is no longer the newest.
const generations = new Map<string, number>();
const generationOf = (projectId: string) => generations.get(projectId) ?? 0;

export function registerVolumetricSave(projectId: string, save: ReportTextSave): void {
  save.subscribe(({ pending }) => {
    generations.set(projectId, generationOf(projectId) + 1);
    if (pending) writers.set(projectId, save);
    else if (writers.get(projectId) === save) writers.delete(projectId);
  });
}

/**
 * The person took the version on disk (Reload): give up the project's unsaved text, whether or
 * not its editor is open. A write already issued is waited for, and no other is started.
 */
export async function retireVolumetricText(projectId: string, reason: string): Promise<void> {
  const save = writers.get(projectId);
  if (!save) return;
  save.discard(reason);
  await save.settled();
}

const committers = new Map<string, Set<() => void>>();

/** Include the editor's short-lived field drafts when an output starts outside its toolbar. */
export function registerVolumetricCommit(projectId: string, commit: () => void): () => void {
  const entries = committers.get(projectId) ?? new Set<() => void>();
  entries.add(commit);
  committers.set(projectId, entries);
  return () => {
    entries.delete(commit);
    if (!entries.size) committers.delete(projectId);
  };
}

const commitDrafts = (projectId: string) => {
  for (const commit of committers.get(projectId) ?? []) commit();
};

/** Shared by editor, menu and package output routes, including after the editor closes. */
export async function flushVolumetricText(projectId: string): Promise<void> {
  commitDrafts(projectId);
  const save = writers.get(projectId);
  if (!save) return;
  const error = await save.flush();
  if (error !== null) throw new Error(error);
}

/** The text an output is prepared for: take it right after `flushVolumetricText`. */
export function captureVolumetricText(projectId: string) {
  return { projectId, generation: generationOf(projectId) };
}
export type VolumetricTextToken = ReturnType<typeof captureVolumetricText>;

/** Why the prepared output no longer has the project's newest text, or null when it does. */
export function verifyVolumetricText(token: VolumetricTextToken): string | null {
  // a field still being typed in is an edit too
  commitDrafts(token.projectId);
  return writers.has(token.projectId) || generationOf(token.projectId) !== token.generation
    ? 'The report text changed while the export was being prepared. Export again.'
    : null;
}

import type { JobRecord, ProjectManifest, Space } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { isActive, sameFolder } from '../jobs';
import { arrivalState, spacesOfImport } from './summaryModel';

/*
 * Which summaries of "what arrived" are on screen (confined-space plan, item 50): the imports of
 * the open project that have just ended, which the import card lists with their counts, and the
 * spaces whose full summary is open. The counts themselves are read from the space every time
 * (`Space.source.summary`); nothing is copied here.
 */

const PIPELINE = 'flyability.import';

type ImportJob = Pick<JobRecord, 'id' | 'pipeline' | 'project' | 'status' | 'params' | 'startedAt'>;

/** An Inspector import of the open project that ended while the app was looking. */
export interface Arrival {
  jobId: string;
  projectId: string;
  startedAt: string | undefined;
  params: Record<string, unknown>;
  /** The project as it was read when the job ended: a newer one has the import's counts. */
  manifestThen: ProjectManifest;
}

export interface ImportSummaryState {
  arrivals: Arrival[];
  /** The spaces whose full summary is open, or null. */
  open: { projectId: string; spaceIds: string[] } | null;
}

export const importSummary = createStore<ImportSummaryState>()(() => ({
  arrivals: [],
  open: null,
}));

export function useImportSummary<T>(selector: (s: ImportSummaryState) => T): T {
  return useStore(importSummary, selector);
}

/**
 * Open "What arrived" for one space of the open project, or for several. This is the way in from
 * anywhere: the import card after an import, and the space itself at any later time.
 */
export function openImportSummary(spaceIds: string | readonly string[]): void {
  const project = workspace.getState().project;
  const ids = typeof spaceIds === 'string' ? [spaceIds] : [...spaceIds];
  if (!project || ids.length === 0) return;
  importSummary.setState({ open: { projectId: project.id, spaceIds: ids } });
}

export function closeImportSummary(): void {
  if (importSummary.getState().open) importSummary.setState({ open: null });
}

/**
 * The person closed the card that lists what has just arrived: all of it, or only the imports of
 * `jobIds` (the rows of the import card that was closed; an import it did not list is still news).
 */
export function dismissArrivals(jobIds?: readonly string[]): void {
  const { arrivals } = importSummary.getState();
  const kept = jobIds ? arrivals.filter((a) => !jobIds.includes(a.jobId)) : [];
  if (kept.length !== arrivals.length) importSummary.setState({ arrivals: kept });
}

/**
 * Watch the job list: an Inspector import of the open project that has just ended well is kept
 * to be listed (a job already done when the list was first read is history, not news). Another
 * project, or none, forgets them and closes the open summary.
 */
export function connectImportSummary(jobs: StoreApi<{ jobs: ImportJob[] }>): () => void {
  const offJobs = jobs.subscribe((s, prev) => {
    const project = workspace.getState().project;
    if (!project || s.jobs === prev.jobs) return;
    const ended = s.jobs.filter(
      (j) =>
        j.pipeline === PIPELINE &&
        j.status === 'done' &&
        sameFolder(j.project, project.root) &&
        prev.jobs.some((p) => p.id === j.id && isActive(p)),
    );
    if (ended.length === 0) return;
    const fresh: Arrival[] = ended.map((j) => ({
      jobId: j.id,
      projectId: project.id,
      startedAt: j.startedAt,
      params: j.params,
      manifestThen: project.manifest,
    }));
    const ids = new Set(fresh.map((a) => a.jobId));
    const kept = importSummary.getState().arrivals.filter((a) => !ids.has(a.jobId));
    importSummary.setState({ arrivals: [...kept, ...fresh] });
  });
  const offProject = workspace.subscribe((s, prev) => {
    if (s.project?.id === prev.project?.id) return;
    const { arrivals, open } = importSummary.getState();
    if (arrivals.length > 0 || open) importSummary.setState({ arrivals: [], open: null });
  });
  return () => {
    offJobs();
    offProject();
  };
}

/** A space an import has just filled, and what can be said of it now. */
export interface ArrivedSpace {
  jobId: string;
  space: Space;
  /** `fresh`: its counts are those of this import. `unknown`: the import recorded none. */
  state: 'fresh' | 'unknown';
}

/**
 * The spaces the kept imports filled, as the project stands now. A space whose counts are not
 * read yet is left out until they are; a space named by two imports is listed for the later one.
 */
export function arrivedSpaces(
  arrivals: readonly Arrival[],
  projectId: string,
  m: ProjectManifest,
): ArrivedSpace[] {
  const out = new Map<string, ArrivedSpace>();
  for (const a of arrivals) {
    if (a.projectId !== projectId) continue;
    for (const id of spacesOfImport(m, a.params)) {
      const space = (m.spaces ?? []).find((s) => s.id === id);
      if (!space) continue;
      const state = arrivalState(space, a.startedAt, m !== a.manifestThen);
      out.delete(id);
      if (state !== 'waiting') out.set(id, { jobId: a.jobId, space, state });
    }
  }
  return [...out.values()];
}

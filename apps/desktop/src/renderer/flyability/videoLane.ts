import type { AioBridge, IpcEvent, JobRecord } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { VIDEO_JOB } from './videoAt';

/*
 * Main's flight video lane as the window knows it (review C1, 30 Nov 2026): which inspections of
 * the open project wait for their copies, and which are being copied now. A copy job that waits
 * has no job record yet, so the job list alone cannot tell "waiting" from "stopped". Main says it
 * on every change (`builder:videoLane`), and is asked once when a project opens.
 */

export interface ProjectLane {
  waiting: readonly string[];
  running: readonly string[];
}

/** Where the copies of one space stand in the line: copied now, waiting their turn, or neither. */
export type CopyState = 'running' | 'queued' | null;

const folderKey = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const EMPTY: ProjectLane = { waiting: [], running: [] };

export const videoLane = createStore<{ byRoot: Readonly<Record<string, ProjectLane>> }>(() => ({
  byRoot: {},
}));

/** Main said how the line of the project at `root` stands. */
export function noteVideoLane(root: string, lane: ProjectLane): void {
  const key = folderKey(root);
  const others = Object.entries(videoLane.getState().byRoot).filter(([k]) => k !== key);
  const empty = lane.waiting.length === 0 && lane.running.length === 0;
  videoLane.setState({
    byRoot: Object.fromEntries(
      empty
        ? others
        : [...others, [key, { waiting: [...lane.waiting], running: [...lane.running] }]],
    ),
  });
}

export const laneAt = (root: string): ProjectLane =>
  videoLane.getState().byRoot[folderKey(root)] ?? EMPTY;

/** A copy job's inspections, as ids or `{ id }`. */
function jobInspections(j: Pick<JobRecord, 'params'>): string[] {
  const list = j.params.inspections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((i: unknown) => {
    const id = typeof i === 'string' ? i : (i as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? [id] : [];
  });
}

const AT_WORK: ReadonlySet<string> = new Set(['starting', 'running']);

/** The copy job at work on the inspection's space in the project at `root`, if any. */
export function copyJobOf(
  jobs: readonly JobRecord[],
  root: string,
  inspection: string,
): JobRecord | null {
  return (
    jobs.find(
      (j) =>
        j.pipeline === VIDEO_JOB &&
        folderKey(j.project) === folderKey(root) &&
        AT_WORK.has(j.status) &&
        jobInspections(j).includes(inspection),
    ) ?? null
  );
}

/**
 * Where the copies of the inspection's space stand: a copy job of THAT space at work (or main's
 * lane says it is being started), waiting in main's lane, or neither. Another space's job is not
 * this one's (review C5).
 */
export function copyStateOf(
  jobs: readonly JobRecord[],
  lane: ProjectLane,
  root: string,
  inspection: string | undefined,
): CopyState {
  if (inspection === undefined) return null;
  if (copyJobOf(jobs, root, inspection) || lane.running.includes(inspection)) return 'running';
  return lane.waiting.includes(inspection) ? 'queued' : null;
}

/** The open project's line, kept up to date. */
export function useVideoLane(root: string | null): ProjectLane {
  return useStore(videoLane, (s) => (root === null ? EMPTY : (s.byRoot[folderKey(root)] ?? EMPTY)));
}

/** Listen to main's video lane, and ask for it whenever a project opens. */
export function connectVideoLane(): () => void {
  const aio = (window as { aio?: AioBridge }).aio;
  if (!aio) return () => undefined;
  const off = aio.on('builder:videoLane', (e: IpcEvent<'builder:videoLane'>) => {
    noteVideoLane(e.project, e);
  });
  const ask = (project: { id: string; root: string } | null | undefined) => {
    if (!project) return;
    void aio
      .invoke('builder:videoLane', { projectId: project.id })
      .then((r) => {
        noteVideoLane(project.root, r);
      })
      .catch(() => undefined);
  };
  ask(workspace.getState().project);
  const offProject = workspace.subscribe((s, prev) => {
    if (s.project?.id !== prev.project?.id) ask(s.project);
  });
  return () => {
    off();
    offProject();
  };
}

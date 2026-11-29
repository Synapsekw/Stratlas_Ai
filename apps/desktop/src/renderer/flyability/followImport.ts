import type { ImportItem, JobRecord, ProjectManifest, Space } from '@aio/schema';
import { t, toast } from '@aio/ui';
import { workspace } from '@aio/workspace';
import type { StoreApi } from 'zustand/vanilla';
import { builder } from '../builder/state';
import { isActive, sameFolder } from '../jobs';
import { activeSpaceNow } from '../spaces/activeSpace';
import { switcherShown } from '../spaces/spaceModel';
import { spaceHoldsUnsaved, switchSpace } from '../spaces/switchGuard';

/*
 * Each Inspector import fills a space of its own, and the app shows one space at a time. Without
 * this the space on screen stayed the first one, so a second import looked as if it did nothing.
 * When an import of the open project finishes, the space it filled becomes the one on screen and a
 * notice names it. Imports queued one after the other switch once, when none is left.
 *
 * While a tool is open the space on screen stays (`switchGuard.ts`, decision D1): the notice then
 * names the space that was imported and offers the switch ("Show it"). "Show it" never throws
 * away unsaved work: while the open tool holds some, the space stays, the notice says to finish
 * or close the tool first, and it stays up so the person can press it again.
 *
 * The follow runs only because an Inspector import ended or its line changed: after the manifest
 * reload of a finished import (`App.tsx`), when an import job stops another way, and when main
 * says a waiting chamber left the line, its empty space was tidied or the line has ended
 * (`queueWatch.ts`). A reload for another pipeline's job never calls it.
 */

const PIPELINE = 'flyability.import';

type ImportJob = Pick<JobRecord, 'id' | 'pipeline' | 'project' | 'status' | 'params'>;

/** The inspections a job imports, in the order of its parameters. */
function inspectionsOf(job: Pick<JobRecord, 'params'>): string[] {
  const list = job.params.inspections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((i) => {
    const id = (i as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? [id] : [];
  });
}

/**
 * The space an import job filled: the one its last inspection was sent to (`params.spaces`), else
 * the one that came from that inspection (a job of several inspections shows the last, as a line
 * of chambers does). Null when the manifest has no such space.
 */
export function importedSpace(m: ProjectManifest, job: Pick<JobRecord, 'params'>): Space | null {
  const inspection = inspectionsOf(job).at(-1);
  if (inspection === undefined) return null;
  const spaces = m.spaces ?? [];
  const sent = (job.params.spaces as Record<string, unknown> | undefined)?.[inspection];
  return (
    spaces.find((s) => s.id === sent) ??
    spaces.find((s) => s.source?.inspectionId === inspection) ??
    null
  );
}

const folderKey = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * How many Inspector imports main still has in its line, waiting or running, by project folder
 * (the `line` state of `builder:inspectorQueue`). No entry: main has said nothing, or the line
 * has ended.
 */
const lines = new Map<string, number>();

/** Main said how many Inspector imports of the project at `root` its line still holds. */
export function noteLine(root: string, left: number): void {
  if (left > 0) lines.set(folderKey(root), left);
  else lines.delete(folderKey(root));
}

/** The imports main's line still holds for the project at `root`, as last said (0: none known). */
export function lineLeft(root: string): number {
  return lines.get(folderKey(root)) ?? 0;
}

/**
 * Whether an Inspector import of the project at `root` is still to come. The waiting imports have
 * no job at work yet, so the job list alone cannot tell; four signs are read:
 * - main's line still holds an import of the project (`line`, from `lineLeft`). Only main knows
 *   of a resume from Processing that waits behind another import, and of the imports that wait
 *   once the import card was closed: the three signs below miss both;
 * - an import job of the project is at work;
 * - a row of the import card still waits: no job yet, or its job is at work (`rows`);
 * - a chamber space made ahead of its job is still empty and no job of its inspection has ended.
 */
export function importsLeft(
  m: ProjectManifest,
  jobs: readonly ImportJob[],
  root: string,
  rows: readonly ImportItem[] = [],
  line = 0,
): boolean {
  if (line > 0) return true;
  const mine = jobs.filter((j) => j.pipeline === PIPELINE && sameFolder(j.project, root));
  if (mine.some(isActive)) return true;
  const waits = (i: ImportItem) =>
    i.kind === 'flyability' &&
    i.status === 'queued' &&
    (i.jobId === undefined || jobs.some((j) => j.id === i.jobId && isActive(j)));
  if (rows.some(waits)) return true;
  const ended = new Set(mine.flatMap(inspectionsOf));
  const used = new Set(m.layers.map((l) => l.space));
  return (m.spaces ?? []).some(
    (s) => s.source?.pending === true && !used.has(s.id) && !ended.has(s.source.inspectionId),
  );
}

/** True when an Inspector import of the project at `root` has just finished (it was at work). */
export function importFinished(
  prev: readonly ImportJob[],
  next: readonly ImportJob[],
  root: string,
): boolean {
  return next.some(
    (j) =>
      j.pipeline === PIPELINE &&
      j.status === 'done' &&
      sameFolder(j.project, root) &&
      prev.some((p) => p.id === j.id && isActive(p)),
  );
}

/**
 * The last import that finished and is not on screen yet, and the project it is in. `read`: the
 * manifest was read again since it finished, so its layers are there to show.
 */
let finished: { projectId: string; job: ImportJob; read: boolean } | null = null;
/** The job list as last seen (`connectFollowImport`). */
let seen: readonly ImportJob[] = [];

/** Test seam: forget the import to show, the jobs seen and what main said of its line. */
export function resetFollow(): void {
  finished = null;
  seen = [];
  lines.clear();
}

/**
 * A change of the job list: remember the Inspector import of the open project that has just
 * finished (a job already done when the list was first read is history, not news). Says when one
 * has just ended another way: no manifest is read again for it, so the follow runs at once.
 * `cancelled` also takes the project's waiting chambers out of the line (main, `inspectorLane`).
 */
function noteImports(
  prev: readonly ImportJob[],
  next: readonly ImportJob[],
  project: { id: string; root: string },
): 'stopped' | 'cancelled' | null {
  let stopped: 'stopped' | 'cancelled' | null = null;
  for (const j of next) {
    if (j.pipeline !== PIPELINE || isActive(j) || !sameFolder(j.project, project.root)) continue;
    const before = prev.find((p) => p.id === j.id);
    if (before === undefined || !isActive(before)) continue;
    if (j.status === 'done') finished = { projectId: project.id, job: j, read: false };
    else if (stopped !== 'cancelled') stopped = j.status === 'cancelled' ? 'cancelled' : 'stopped';
  }
  return stopped;
}

/**
 * Watch the job list for Inspector imports of the open project, and forget the import to show
 * when another project opens or this one closes, so nothing fires late after a reopen.
 */
export function connectFollowImport(jobs: StoreApi<{ jobs: ImportJob[] }>): () => void {
  seen = jobs.getState().jobs;
  const offJobs = jobs.subscribe((s, prev) => {
    seen = s.jobs;
    const project = workspace.getState().project;
    if (!project || s.jobs === prev.jobs) return;
    const ended = noteImports(prev.jobs, s.jobs, project);
    if (ended) follow(ended === 'cancelled');
  });
  const offProject = workspace.subscribe((s, prev) => {
    if (s.project?.id !== prev.project?.id) finished = null;
  });
  // what counts as an open tool is read from the app's stores from here on. Loaded apart: those
  // stores are most of the app, and nothing here needs them before the first import ends
  let offWork: (() => void) | null = null;
  let stopped = false;
  void import('../spaces/spaceWork')
    .then((m) => {
      if (!stopped) offWork = m.connectSpaceWork();
    })
    .catch((e: unknown) => {
      console.warn('The open tools are not watched for a space switch', e);
    });
  return () => {
    stopped = true;
    offJobs();
    offProject();
    offWork?.();
  };
}

/**
 * Show the space of the last finished import of the open project, once no import of it is left
 * and its manifest has been read again. Called after that reload (`App.tsx`), after the spaces
 * were read again for a tidy, and when a waiting import left the line. `lineDropped`: an import
 * was cancelled, so the imports that waited behind it will not run, though their empty spaces are
 * in the manifest until main tidies them.
 */
export function followImport(lineDropped = false): void {
  const project = workspace.getState().project;
  if (finished !== null && finished.projectId === project?.id) finished.read = true;
  follow(lineDropped);
}

/**
 * Main's line of the open project has ended (`line` with none left): the last import shows now,
 * unless its manifest is still being read again. That reload follows by itself, and by then the
 * line is known to be empty.
 */
export function lineEnded(): void {
  if (finished?.read === true) follow(false);
}

/**
 * The follow itself. While a tool is open the space on screen stays and the notice offers the
 * switch; otherwise the space switches and the notice says so. The notice is left out while the
 * project has one space: there is nothing to switch.
 */
function follow(lineDropped: boolean): void {
  const project = workspace.getState().project;
  if (!project || finished?.projectId !== project.id) return;
  const rows = builder.getState().importResult?.items ?? [];
  if (
    !lineDropped &&
    importsLeft(project.manifest, seen, project.root, rows, lineLeft(project.root))
  ) {
    return;
  }
  // not in the manifest yet: it is being read again, and that reload follows
  const space = importedSpace(project.manifest, finished.job);
  if (!space) return;
  finished = null;
  const projectId = project.id;
  // an import into the space on screen switches nothing, whatever is open
  const shown = activeSpaceNow() === space.id || switchSpace(projectId, space.id);
  if (!switcherShown(project.manifest)) return;
  if (shown) {
    toast(t('fly.space.followed', { name: space.name }), {
      tone: 'ok',
      // an import takes minutes and ends while the person looks elsewhere: stay a little longer
      ttlMs: 8000,
      id: 'fly-import-space',
      testId: 'fly-import-space',
    });
    return;
  }
  offerSpace(projectId, space, false);
}

/**
 * The notice that names an imported space and offers the switch. `waiting`: "Show it" was pressed
 * while the open tool held unsaved work, so the notice also says what to do first.
 */
function offerSpace(projectId: string, space: Pick<Space, 'id' | 'name'>, waiting: boolean): void {
  toast(t('fly.space.imported', { name: space.name }), {
    tone: 'ok',
    // the person is at work in a tool: the offer waits until it is taken or closed
    ttlMs: 0,
    id: 'fly-import-space',
    testId: 'fly-import-space',
    ...(waiting ? { detail: t('fly.space.busy') } : {}),
    action: {
      label: t('fly.space.show'),
      testId: 'fly-import-show',
      run: () => {
        // the project may have been closed, or the space deleted, since the notice came up
        const now = workspace.getState().project;
        if (now?.id !== projectId || !(now.manifest.spaces ?? []).some((x) => x.id === space.id)) {
          return;
        }
        // unsaved work is never given up for this: the notice comes back (pressing its button
        // closed it) with what to do first, and can be pressed again
        if (spaceHoldsUnsaved()) {
          offerSpace(projectId, space, true);
          return;
        }
        // a tool that holds nothing yet is closed by the switch
        switchSpace(projectId, space.id, { force: true });
      },
    },
  });
}

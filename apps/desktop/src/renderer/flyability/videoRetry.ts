import type { JobRecord, Space } from '@aio/schema';
import { t, toast } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { sameFolder } from '../jobs';
import { bridge, jobs, useJobs } from '../shell';
import { namesInspection, VIDEO_JOB } from './videoAt';
import { copyStateOf, laneAt, useVideoLane, type CopyState } from './videoLane';

const IMPORT_JOB = 'flyability.import';
const AT_WORK: ReadonlySet<string> = new Set(['starting', 'running']);

/**
 * The copy job of a project that is at work, if any (the newest one); with `inspection`, one of
 * that inspection's space only (review C5: another space's job is not this one's).
 */
export function copyJob(
  list: readonly JobRecord[],
  root: string,
  inspection?: string,
): JobRecord | null {
  return (
    list.find(
      (j) =>
        j.pipeline === VIDEO_JOB &&
        sameFolder(j.project, root) &&
        AT_WORK.has(j.status) &&
        (inspection === undefined || namesInspection(j, inspection)),
    ) ?? null
  );
}

/**
 * Where the copies of each space of the open project stand: a copy job of that space at work
 * (with how far it is), waiting their turn in the app's line, or neither.
 */
export function useVideoCopying(): (inspection: string | undefined) => {
  copying: boolean;
  queued: boolean;
  percent: number;
} {
  const root = useWorkspace((s) => s.project?.root ?? null);
  const list = useJobs((s) => s.jobs);
  const lane = useVideoLane(root);
  return (inspection) => {
    if (root === null || inspection === undefined)
      return { copying: false, queued: false, percent: 0 };
    const state = copyStateOf(list, lane, root, inspection);
    return {
      copying: state === 'running',
      queued: state === 'queued',
      percent: copyJob(list, root, inspection)?.progress ?? 0,
    };
  };
}

/**
 * The export folder an inspection was imported from as the project's jobs name it: the newest
 * import or copy job of the project that names it, or null (the job was removed from Processing,
 * or the project was moved or copied: the jobs name its old folder). Only the fallback for an
 * import made before the project kept its own record of the export (2 Dec 2026); main reads that.
 */
export function sourceOf(
  list: readonly JobRecord[],
  root: string,
  inspectionId: string,
): string | null {
  const found = [...list]
    .filter(
      (j) =>
        (j.pipeline === IMPORT_JOB || j.pipeline === VIDEO_JOB) &&
        sameFolder(j.project, root) &&
        typeof j.params.src === 'string' &&
        namesInspection(j, inspectionId),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return typeof found?.params.src === 'string' ? found.params.src : null;
}

/** Where a space's copies stand now, as the window knows it. */
export function copyStateNow(root: string, inspection: string): CopyState {
  return copyStateOf(jobs.getState().jobs, laneAt(root), root, inspection);
}

const already = (
  key: 'fly.summary.videosRunning' | 'fly.summary.videosWaiting' | 'fly.summary.videosQueuedNow',
) => {
  toast(t(key), { id: 'fly-videos-retry', testId: 'fly-videos-retry' });
};

/**
 * **Prepare the videos**: start the copy job for a space's inspection again. It goes through
 * main's video lane (review C1): one copy job at a time, and never a second one on a space whose
 * copies are being made or already wait; then it says so where the person clicked. The job makes
 * only the copies that are not there. Main finds the export folder in the project (a moved or
 * copied project still finds it), or asks the person to pick it when it is no longer there.
 */
export async function retryVideos(space: Pick<Space, 'source'>): Promise<boolean> {
  const project = workspace.getState().project;
  const inspection = space.source?.inspectionId;
  if (!project || inspection === undefined) return false;
  const now = copyStateNow(project.root, inspection);
  if (now !== null) {
    already(now === 'running' ? 'fly.summary.videosRunning' : 'fly.summary.videosWaiting');
    return true;
  }
  const src = sourceOf(jobs.getState().jobs, project.root, inspection);
  const r = await bridge.call('builder:prepareVideos', {
    projectId: project.id,
    ...(src !== null ? { src } : {}),
    inspectionId: inspection,
  });
  const error = !r.ok ? r.error : r.value.ok ? null : r.value.error;
  if (error !== null || !r.ok || !r.value.ok) {
    toast(t('fly.summary.videosRetryFailed', { error: error ?? '' }), {
      tone: 'warn',
      id: 'fly-videos-retry',
      testId: 'fly-videos-retry',
    });
    return false;
  }
  const state = r.value.state;
  // the person closed the folder picker: nothing was started, and nothing more is said
  if (state === 'cancelled') return false;
  if (state === 'queued') already('fly.summary.videosQueuedNow');
  else if (state === 'running') already('fly.summary.videosRunning');
  else if (state === 'waiting') already('fly.summary.videosWaiting');
  return true;
}

import type { JobRecord, Space } from '@aio/schema';
import { t, toast } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { sameFolder } from '../jobs';
import { jobs, useJobs } from '../shell';
import { VIDEO_JOB } from './videoAt';

const IMPORT_JOB = 'flyability.import';
const AT_WORK: ReadonlySet<string> = new Set(['starting', 'running']);

/** The copy job of a project that is at work, if any (the newest one). */
export function copyJob(list: readonly JobRecord[], root: string): JobRecord | null {
  return (
    list.find(
      (j) => j.pipeline === VIDEO_JOB && sameFolder(j.project, root) && AT_WORK.has(j.status),
    ) ?? null
  );
}

/** Whether the open project's flight videos are being copied now, and how far the job is. */
export function useVideoCopying(): { copying: boolean; percent: number } {
  const root = useWorkspace((s) => s.project?.root ?? null);
  const progress = useJobs((s) =>
    root === null ? null : (copyJob(s.jobs, root)?.progress ?? null),
  );
  return { copying: progress !== null, percent: progress ?? 0 };
}

/**
 * The export folder an inspection was imported from: the newest import or copy job of the
 * project that names it, or null (the job was removed from Processing).
 */
export function sourceOf(
  list: readonly JobRecord[],
  root: string,
  inspectionId: string,
): string | null {
  const named = (j: JobRecord): boolean => {
    const ins = j.params.inspections;
    return (
      Array.isArray(ins) &&
      ins.some((i: unknown) =>
        typeof i === 'string'
          ? i === inspectionId
          : (i as { id?: unknown } | null)?.id === inspectionId,
      )
    );
  };
  const found = [...list]
    .filter(
      (j) =>
        (j.pipeline === IMPORT_JOB || j.pipeline === VIDEO_JOB) &&
        sameFolder(j.project, root) &&
        typeof j.params.src === 'string' &&
        named(j),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return typeof found?.params.src === 'string' ? found.params.src : null;
}

/**
 * **Prepare the videos**: start the copy job for a space's inspection again. It makes only the
 * copies that are not there. Without a job that names the export folder it says to import the
 * export again (which also starts the copies).
 */
export async function retryVideos(space: Pick<Space, 'source'>): Promise<boolean> {
  const project = workspace.getState().project;
  const inspection = space.source?.inspectionId;
  if (!project || inspection === undefined) return false;
  const list = jobs.getState().jobs;
  if (copyJob(list, project.root)) return true;
  const src = sourceOf(list, project.root, inspection);
  if (src === null) {
    toast(t('fly.summary.videosNoSource'), { id: 'fly-videos-retry', testId: 'fly-videos-retry' });
    return false;
  }
  const error = await jobs.getState().start({
    pipeline: VIDEO_JOB,
    project: project.root,
    params: { src, inspections: [inspection] },
  });
  if (error !== null) {
    toast(t('fly.summary.videosRetryFailed', { error }), {
      tone: 'warn',
      id: 'fly-videos-retry',
      testId: 'fly-videos-retry',
    });
    return false;
  }
  return true;
}

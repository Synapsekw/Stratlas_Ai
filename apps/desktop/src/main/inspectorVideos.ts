import type { IpcRequest, IpcResponse, JobEvent, JobRecord } from '@aio/schema';
import { resolve } from 'node:path';

type StartRequest = IpcRequest<'jobs:start'>;

const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'cancelled', 'interrupted']);
const IMPORT = 'flyability.import';
export const VIDEOS = 'flyability.videos';

interface Waiting {
  project: string;
  src: string;
  inspections: string[];
}
/** A copy job the app's closing interrupted, to go on. */
interface Resumed {
  project: string;
  resume: string;
}

const folderKey = (p: string) => {
  const r = resolve(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/** The inspections of an import whose flight videos were not left out. */
export function filmedInspections(params: Record<string, unknown>): string[] {
  const list = params.inspections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((i) => {
    const one = i as { id?: unknown; videos?: unknown } | null;
    return typeof one?.id === 'string' && one.videos !== false ? [one.id] : [];
  });
}

/** The inspections the listed spaces of a project were made for. */
export function listedInspections(m: {
  spaces?: readonly { source?: { kind: string; inspectionId: string } | undefined }[] | undefined;
}): Set<string> {
  return new Set(
    (m.spaces ?? []).flatMap((s) =>
      s.source?.kind === 'flyability' ? [s.source.inspectionId] : [],
    ),
  );
}

/**
 * What `builder:remove` does once a removal has ended: when it took a space, the flight videos of
 * that space that still wait for their copy job are not prepared (`spacesLeft`). `done` is the
 * removal's answer and `root` the project's folder. A removal that failed or took no space, and a
 * project without a folder, drop nothing. Answers how many copies were left out.
 */
export function dropCopiesOfRemovedSpaces(
  done:
    | { ok: false; error?: string }
    | {
        ok: true;
        plan: { spaces?: readonly unknown[] | undefined };
        manifest: Parameters<typeof listedInspections>[0];
      },
  root: string | undefined,
  queue: { spacesLeft(project: string, listed: ReadonlySet<string>): number },
): number {
  if (!done.ok || (done.plan.spaces?.length ?? 0) === 0 || root === undefined) return 0;
  return queue.spacesLeft(root, listedInspections(done.manifest));
}

export interface VideoLaneDeps {
  start: (req: StartRequest) => Promise<IpcResponse<'jobs:start'>>;
  log: (line: string) => void;
}

/**
 * The smaller copies of an Inspector import's flight videos (decision F4, 29 Nov 2026): when
 * `flyability.import` ends well, `flyability.videos` starts for its inspections, so the import
 * itself never waits for a copy. One such job runs at a time on this computer (an encode takes
 * the whole processor or the graphics card); the others wait here, first in first out, and two
 * imports of one export into one project wait as one job.
 *
 * A copy job the app's closing interrupted is resumed on the next start (`startUp`): the person
 * did not cancel it. One a person cancelled, or that failed, stays as it is; **Processing** resumes
 * it, and so does importing the export again. A copy that is finished is never made again.
 */
export function inspectorVideoLane(deps: VideoLaneDeps) {
  const waiting: (Waiting | Resumed)[] = [];
  let running: string | null = null;
  let starting = false;

  async function next(): Promise<void> {
    if (running !== null || starting) return;
    const w = waiting.shift();
    if (!w) return;
    starting = true;
    try {
      const r = await deps.start(
        'resume' in w
          ? { resume: w.resume }
          : {
              pipeline: VIDEOS,
              project: w.project,
              params: { src: w.src, inspections: w.inspections },
            },
      );
      if (r.ok) running = r.job.id;
      else deps.log(`The flight videos of ${w.project} were not started: ${r.error}`);
    } catch (e) {
      deps.log(`The flight videos of ${w.project} were not started: ${String(e)}`);
    } finally {
      starting = false;
    }
    if (running === null) await next();
  }

  function add(w: Waiting): void {
    const same = waiting.find(
      (o): o is Waiting =>
        !('resume' in o) &&
        folderKey(o.project) === folderKey(w.project) &&
        folderKey(o.src) === folderKey(w.src),
    );
    if (same) same.inspections = [...new Set([...same.inspections, ...w.inspections])];
    else waiting.push(w);
  }

  return {
    /** A job event: an import ended well (its videos wait their turn), or a copy job ended. */
    async settled(e: JobEvent): Promise<void> {
      if (e.type !== 'update' || !ENDED.has(e.job.status)) return;
      if (e.job.pipeline === VIDEOS) {
        if (e.job.id === running) running = null;
        await next();
        return;
      }
      if (e.job.pipeline !== IMPORT || e.job.status !== 'done') return;
      const src = e.job.params.src;
      const inspections = filmedInspections(e.job.params);
      if (typeof src !== 'string' || inspections.length === 0) return;
      add({ project: e.job.project, src, inspections });
      await next();
    },
    /**
     * On app start no job runs: the newest copy job of each project that the app's closing
     * interrupted goes on. It makes only the copies that are not there yet.
     */
    async startUp(
      records: readonly Pick<JobRecord, 'id' | 'pipeline' | 'project' | 'status' | 'createdAt'>[],
    ): Promise<void> {
      const newest = new Map<string, (typeof records)[number]>();
      for (const r of records) {
        if (r.pipeline !== VIDEOS) continue;
        const key = folderKey(r.project);
        const had = newest.get(key);
        if (!had || r.createdAt > had.createdAt) newest.set(key, r);
      }
      for (const r of newest.values())
        if (r.status === 'interrupted') waiting.push({ project: r.project, resume: r.id });
      await next();
    },
    /**
     * A space of `project` was deleted and `listed` are the inspections its spaces are still made
     * for: the videos of any other inspection that wait here are not prepared (a copy job that
     * runs refuses the removal instead, in the removal plan). Answers how many were left out. A
     * job that waits to go on after the app closed is not narrowed: it reads the project's spaces
     * when it starts, and makes nothing for a space that is gone.
     */
    spacesLeft(project: string, listed: ReadonlySet<string>): number {
      let dropped = 0;
      for (let i = waiting.length - 1; i >= 0; i--) {
        const w = waiting[i];
        if (!w || 'resume' in w || folderKey(w.project) !== folderKey(project)) continue;
        const kept = w.inspections.filter((id) => listed.has(id));
        dropped += w.inspections.length - kept.length;
        if (kept.length === 0) waiting.splice(i, 1);
        else w.inspections = kept;
      }
      return dropped;
    },
    /** For tests: what waits and what runs. */
    state: () => ({ waiting: waiting.map((w) => ({ ...w })), running }),
  };
}

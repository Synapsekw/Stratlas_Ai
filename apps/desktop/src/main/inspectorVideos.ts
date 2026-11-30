import type { IpcRequest, IpcResponse, JobEvent, JobRecord } from '@aio/schema';
import { resolve } from 'node:path';

type StartRequest = IpcRequest<'jobs:start'>;

const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'cancelled', 'interrupted']);
const IMPORT = 'flyability.import';
export const VIDEOS = 'flyability.videos';

/**
 * A copy job in the line: new (`src`, `inspections`) or a resume of an earlier one (`resume`, with
 * the export and the inspections that job names). Kept on disk as it is.
 */
export interface Entry {
  project: string;
  src: string;
  inspections: string[];
  resume?: string;
}

/** The video lane's record on disk: the line as it stands (the running job as a resume). */
export interface VideoLaneMemo {
  line: Entry[];
}

/** Where the video lane keeps its record. */
export interface VideoLaneStore {
  load(): Promise<VideoLaneMemo>;
  save(m: VideoLaneMemo): Promise<void>;
}

const folderKey = (p: string) => {
  const r = resolve(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

const requestOf = (w: Entry): StartRequest => ({
  pipeline: VIDEOS,
  project: w.project,
  params: { src: w.src, inspections: w.inspections },
});

/** The inspections of an import whose flight videos were not left out. */
export function filmedInspections(params: Record<string, unknown>): string[] {
  const list = params.inspections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((i) => {
    const one = i as { id?: unknown; videos?: unknown } | null;
    return typeof one?.id === 'string' && one.videos !== false ? [one.id] : [];
  });
}

/** A copy job's inspections as its params name them (ids, or `{ id }` as an import names them). */
function idsOf(params: Record<string, unknown> | undefined): string[] {
  const list = params?.inspections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((i: unknown) => {
    const id = typeof i === 'string' ? i : (i as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? [id] : [];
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

/** The inspections of a project whose copies wait in the lane, and those being copied now. */
export interface ProjectLane {
  waiting: string[];
  running: string[];
}

/** A copy job's start from Processing (or any `jobs:start`) that waits its turn. */
export const VIDEOS_QUEUED =
  'These flight videos wait for the copies before them and are prepared when those end.';
/** A start for a space whose copies are being made now: nothing more was started. */
export const VIDEOS_RUNNING = 'The videos of this space are being prepared now.';
/** A start for a space whose copies already wait their turn: nothing more was started. */
export const VIDEOS_WAITING = 'The videos of this space already wait their turn.';

/** What a start answers: started, waits its turn, or was already running or waiting (a no-op). */
export type VideoStart =
  | { ok: true; job: JobRecord }
  | { ok: true; queued: true }
  | { ok: true; already: 'running' | 'queued' }
  | { ok: false; error: string };

/** The lane's answer as `jobs:start` gives it: a job, or one sentence why there is none. */
export function videoStartAnswer(r: VideoStart): IpcResponse<'jobs:start'> {
  if (!r.ok || 'job' in r) return r;
  if ('queued' in r) return { ok: false, error: VIDEOS_QUEUED };
  return { ok: false, error: r.already === 'running' ? VIDEOS_RUNNING : VIDEOS_WAITING };
}

export interface VideoLaneDeps {
  start: (req: StartRequest) => Promise<IpcResponse<'jobs:start'>>;
  log: (line: string) => void;
  /** Whether a copy job is at work that the lane did not start. */
  busy?: () => Promise<boolean>;
  /** The job a resume names (its project and params). */
  record?: (id: string) => Pick<JobRecord, 'project' | 'params'> | undefined;
  /** Where the line is kept between runs of the app. */
  memo?: VideoLaneStore;
  /** Whether a folder (a project) is there. Default: yes. */
  exists?: (path: string) => Promise<boolean>;
  /** The spaces of a project that wait for their copies and those being copied, when it changes. */
  notify?: (project: string, lane: ProjectLane) => void;
}

/**
 * The smaller copies of an Inspector import's flight videos (decision F4, 29 Nov 2026): when
 * `flyability.import` ends well, `flyability.videos` starts for its inspections, so the import
 * itself never waits for a copy. One such job runs at a time on this computer (an encode takes
 * the whole processor or the graphics card); the others wait here, first in first out, and two
 * imports of one export into one project wait as one job.
 *
 * Every start of a copy job goes through here (30 Nov 2026, review C1): the import's end,
 * **Prepare the videos** and a resume from **Processing**. A start for a space whose copies are
 * being made, or already wait, is a no-op that says so (`already`), so no two jobs ever work on
 * one space. The window hears which spaces wait and which are copied (`notify`, `lane`).
 *
 * The line is kept on disk (`memo`, review C2): after a close of the app the copy job that ran
 * goes on (the closing interrupted it, the person did not cancel it), then the ones that waited,
 * in their order; so does any other copy job the closing interrupted, oldest first, unless a newer
 * copy job of the project covers its spaces. One a person cancelled, or that failed, stays as it
 * is; **Processing** resumes it, and so does importing the export again. A copy that is finished
 * is never made again.
 */
export function inspectorVideoLane(deps: VideoLaneDeps) {
  const waiting: Entry[] = [];
  let running: (Entry & { jobId: string }) | null = null;
  /** The entry whose start is under way. */
  let launching: Entry | null = null;
  let starting = false;
  /** Copy jobs heard to have ended while a start was under way. */
  const endedEarly = new Set<string>();
  let loaded: Promise<void> = Promise.resolve();
  let memoRead = deps.memo === undefined;
  let lastSaved = '';
  let saving: Promise<void> = Promise.resolve();
  /** What the window was last told of each project, by project folder. */
  const told = new Map<string, { project: string; text: string }>();
  const busy = () => deps.busy?.() ?? Promise.resolve(false);

  const entryOf = (req: StartRequest): Entry | null => {
    if ('resume' in req) {
      const r = deps.record?.(req.resume);
      if (!r) return null;
      const src = r.params.src;
      return {
        project: r.project,
        src: typeof src === 'string' ? src : '',
        inspections: idsOf(r.params),
        resume: req.resume,
      };
    }
    const src = req.params.src;
    return {
      project: req.project,
      src: typeof src === 'string' ? src : '',
      inspections: idsOf(req.params),
    };
  };

  /** Everything in the line: running (or being started) first, then what waits. */
  const inLine = (): { e: Entry; at: boolean }[] => [
    ...(running ? [{ e: running as Entry, at: true }] : []),
    ...(launching ? [{ e: launching, at: true }] : []),
    ...waiting.map((e) => ({ e, at: false })),
  ];

  function laneOf(project: string): ProjectLane {
    const key = folderKey(project);
    const out: ProjectLane = { waiting: [], running: [] };
    for (const { e, at } of inLine()) {
      if (folderKey(e.project) !== key) continue;
      const into = at ? out.running : out.waiting;
      for (const i of e.inspections) if (!into.includes(i)) into.push(i);
    }
    return out;
  }

  function memoNow(): VideoLaneMemo | null {
    if (!memoRead) return null;
    const plain = (e: Entry, resume = e.resume): Entry => ({
      project: e.project,
      src: e.src,
      inspections: [...e.inspections],
      ...(resume !== undefined ? { resume } : {}),
    });
    return {
      line: [
        ...(running ? [plain(running, running.jobId)] : []),
        ...(launching ? [plain(launching)] : []),
        ...waiting.map((e) => plain(e)),
      ],
    };
  }

  function persist(): Promise<void> {
    const memo = deps.memo;
    if (!memo) return Promise.resolve();
    saving = saving
      .then(() => loaded)
      .then(async () => {
        const now = memoNow();
        if (now === null) return;
        const text = JSON.stringify(now);
        if (text === lastSaved) return;
        await memo.save(now);
        lastSaved = text;
      })
      .catch((e: unknown) => {
        deps.log(`The flight video line was not saved: ${String(e)}`);
      });
    return saving;
  }

  /** Tell the window what changed in each project's line, and write the line. */
  function changed(): void {
    const projects = new Map<string, string>();
    for (const { e } of inLine()) projects.set(folderKey(e.project), e.project);
    for (const [key, t] of told) if (!projects.has(key)) projects.set(key, t.project);
    for (const [key, project] of projects) {
      const now = laneOf(project);
      const text = JSON.stringify(now);
      if ((told.get(key)?.text ?? JSON.stringify({ waiting: [], running: [] })) === text) continue;
      if (now.waiting.length === 0 && now.running.length === 0) told.delete(key);
      else told.set(key, { project, text });
      deps.notify?.(project, now);
    }
    void persist();
  }

  async function launch(w: Entry): Promise<IpcResponse<'jobs:start'>> {
    launching = w;
    try {
      const r = await deps.start(w.resume !== undefined ? { resume: w.resume } : requestOf(w));
      if (r.ok) {
        const over = ENDED.has(r.job.status) || endedEarly.has(r.job.id);
        running = over ? null : { ...w, jobId: r.job.id };
      } else deps.log(`The flight videos of ${w.project} were not started: ${r.error}`);
      return r;
    } catch (e) {
      deps.log(`The flight videos of ${w.project} were not started: ${String(e)}`);
      return { ok: false, error: String(e) };
    } finally {
      launching = null;
      endedEarly.clear();
    }
  }

  async function next(): Promise<void> {
    if (starting) return;
    starting = true;
    try {
      while (running === null && waiting.length > 0) {
        if (await busy()) return;
        const w = waiting.shift();
        if (!w) return;
        await launch(w);
      }
    } finally {
      starting = false;
      changed();
    }
  }

  /**
   * Put an entry in the line, or say why not: its spaces are being copied now (`running`) or
   * already wait (`queued`). Only the spaces not in the line yet are added; a new entry of an
   * export that waits in the same project joins it.
   */
  function add(w: Entry): 'added' | 'running' | 'queued' {
    const key = folderKey(w.project);
    const mine = inLine().filter(({ e }) => folderKey(e.project) === key);
    if (w.resume !== undefined) {
      const same = mine.find(
        ({ e }) => e.resume === w.resume || (e === running && running.jobId === w.resume),
      );
      if (same) return same.at ? 'running' : 'queued';
    }
    const at = new Map<string, boolean>();
    for (const { e, at: now } of mine)
      for (const i of e.inspections) at.set(i, now || at.get(i) === true);
    const fresh = w.inspections.filter((i) => !at.has(i));
    if (w.inspections.length > 0 && fresh.length === 0)
      return w.inspections.some((i) => at.get(i) === true) ? 'running' : 'queued';
    if (w.resume !== undefined) {
      waiting.push(w);
      return 'added';
    }
    const same = waiting.find(
      (o) =>
        o.resume === undefined &&
        folderKey(o.project) === key &&
        folderKey(o.src) === folderKey(w.src),
    );
    if (same) same.inspections = [...same.inspections, ...fresh];
    else waiting.push({ ...w, inspections: fresh });
    return 'added';
  }

  return {
    /**
     * A start of a copy job, new or resumed, from anywhere: started now when none runs, else it
     * waits its turn; a no-op for spaces already in the line (`already`).
     */
    async start(req: StartRequest): Promise<VideoStart> {
      const w = entryOf(req);
      if (!w) return { ok: false, error: `There is no job ${'resume' in req ? req.resume : ''}.` };
      const where = add(w);
      if (where !== 'added') return { ok: true, already: where };
      if (running !== null || starting || waiting.length > 1) {
        changed();
        return { ok: true, queued: true };
      }
      starting = true;
      try {
        if (await busy()) return { ok: true, queued: true };
        const mine = waiting.shift();
        if (!mine) return { ok: true, queued: true };
        const r = await launch(mine);
        return r.ok ? { ok: true, job: r.job } : r;
      } finally {
        starting = false;
        // a copy job that ended while this one was being started leaves the line free
        if (waiting.length > 0) await next();
        changed();
      }
    },
    /** A job event: an import ended well (its videos wait their turn), or a copy job ended. */
    async settled(e: JobEvent): Promise<void> {
      if (e.type !== 'update' || !ENDED.has(e.job.status)) return;
      if (e.job.pipeline === VIDEOS) {
        if (e.job.id === running?.jobId) running = null;
        if (launching !== null) endedEarly.add(e.job.id);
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
     * On app start no job runs. The line kept on disk goes on: the copy job that ran (when the
     * closing interrupted it), then the ones that waited, in their order; a project deleted since
     * is left out. Then every other copy job the closing interrupted, oldest first, unless a
     * newer copy job of its project covers its spaces. Answers, by project, the spaces whose
     * copies go on (the restart notice names them).
     */
    async startUp(
      records: readonly (Pick<JobRecord, 'id' | 'pipeline' | 'project' | 'status' | 'createdAt'> &
        Partial<Pick<JobRecord, 'params'>>)[],
    ): Promise<{ project: string; inspections: string[] }[]> {
      const exists = (p: string) =>
        deps.exists ? deps.exists(p).catch(() => false) : Promise.resolve(true);
      const read = (async () => {
        let saved: VideoLaneMemo = { line: [] };
        if (deps.memo)
          try {
            saved = await deps.memo.load();
          } catch (e) {
            deps.log(`The flight video line was not read: ${String(e)}`);
          }
        const statusOf = (id: string) => records.find((r) => r.id === id)?.status;
        const seen = new Set<string>();
        for (const e of saved.line) {
          if (e.resume !== undefined) {
            seen.add(e.resume);
            if (statusOf(e.resume) !== 'interrupted') continue;
          }
          if (!(await exists(e.project))) continue;
          add(e);
        }
        const copies = records
          .filter((r) => r.pipeline === VIDEOS)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        for (const r of copies) {
          if (r.status !== 'interrupted' || seen.has(r.id)) continue;
          const ids = idsOf(r.params);
          const covered = copies.some(
            (o) =>
              o.createdAt > r.createdAt &&
              folderKey(o.project) === folderKey(r.project) &&
              ids.every((i) => idsOf(o.params).includes(i)),
          );
          if (covered || !(await exists(r.project))) continue;
          const src = r.params?.src;
          add({
            project: r.project,
            src: typeof src === 'string' ? src : '',
            inspections: ids,
            resume: r.id,
          });
        }
      })().finally(() => {
        memoRead = true;
      });
      loaded = read.catch(() => undefined);
      await loaded;
      const resumed = new Map<string, { project: string; inspections: string[] }>();
      for (const e of waiting) {
        const key = folderKey(e.project);
        const r = resumed.get(key) ?? { project: e.project, inspections: [] };
        for (const i of e.inspections) if (!r.inspections.includes(i)) r.inspections.push(i);
        resumed.set(key, r);
      }
      await persist();
      await next();
      return [...resumed.values()];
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
        if (!w || w.resume !== undefined || folderKey(w.project) !== folderKey(project)) continue;
        const kept = w.inspections.filter((id) => listed.has(id));
        dropped += w.inspections.length - kept.length;
        if (kept.length === 0) waiting.splice(i, 1);
        else w.inspections = kept;
      }
      if (dropped > 0) changed();
      return dropped;
    },
    /** The spaces of a project that wait for their copies and those being copied now. */
    lane: laneOf,
    /** The line as it would be written now (a last write as the app quits); null before it was read. */
    memo: memoNow,
    /** For tests: what waits and what runs. */
    state: () => ({
      waiting: waiting.map((w) =>
        w.resume !== undefined
          ? { ...w, inspections: [...w.inspections] }
          : { project: w.project, src: w.src, inspections: [...w.inspections] },
      ),
      running: running?.jobId ?? null,
    }),
  };
}

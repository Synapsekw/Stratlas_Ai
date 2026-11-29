import type { IpcRequest, IpcResponse, JobEvent, JobRecord } from '@aio/schema';
import { resolve } from 'node:path';

type StartRequest = IpcRequest<'jobs:start'>;

const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'cancelled', 'interrupted']);
const PIPELINE = 'flyability.import';

/**
 * What became of a chamber that waited in the lane (sent to the window for the import card), and
 * how many imports of a project the lane still holds (`line`, 29 Nov 2026).
 */
export type LaneNotice =
  | { project: string; state: 'line'; left: number }
  | { project: string; src: string; inspections: string[]; state: 'started'; jobId: string }
  | {
      project: string;
      src: string;
      inspections: string[];
      state: 'dropped';
      reason: 'cancelled' | 'closed';
    }
  | { project: string; src: string; inspections: string[]; state: 'failed'; error: string }
  | { project: string; state: 'tidied'; removed: string[] };

/** What a tidy did to a project's manifest. */
export interface TidyOutcome {
  removed: string[];
  changed: boolean;
}

interface Waiting {
  req: StartRequest;
  project: string;
  src: string;
  /** The inspections it imports: their pre-made spaces are kept while it waits or runs. */
  inspections: string[];
}

const folderKey = (p: string) => {
  const r = resolve(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

function inspectionsOf(params: Record<string, unknown>): string[] {
  const list = params.inspections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((i) => {
    const id = (i as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? [id] : [];
  });
}

/**
 * Flyability Inspector imports run one at a time on this computer (9 Nov 2026): a mission folder
 * of four chambers is four heavy jobs (cloud conversion, ray casts), so the chambers after the
 * first wait here, first in first out, and each starts when the Inspector import before it has
 * ended, whoever started that one (a resume from the Jobs panel waits in the same line).
 *
 * A chamber of a project whose Inspector import was cancelled, or a project that was closed or
 * deleted, leaves the line (`dropped`); one that cannot start when its turn comes says why
 * (`failed`). After each of these, and whenever an Inspector import ends, the project's
 * pre-made chamber spaces that stayed empty are removed (`tidy`), except those of chambers still
 * waiting or running. The line lives in memory only: after a quit the app tidies the empty spaces
 * on start, and the chambers are imported again from Add data.
 *
 * The window is told how long each project's line is (`line`: its imports waiting, being started
 * or running), whenever that number changes; 0 is sent once, when the last one has ended. So the
 * window knows that an import which just ended was not the last, whoever started the others (a
 * resume from Processing waits here too) and whether or not its import card is still open.
 */
export function inspectorLane(deps: {
  /** The job runner's start (behind the `jobs:start` gates). */
  start(req: StartRequest): Promise<IpcResponse<'jobs:start'>>;
  /** Whether an Inspector import runs now (one the lane did not start counts too). */
  busy(): Promise<boolean>;
  log?(line: string): void;
  /** A waiting chamber started, left the line or could not start. */
  notify?(n: LaneNotice): void;
  /** Remove the project's pending empty chamber spaces, except those of the inspections in `keep`. */
  tidy?(project: string, keep: ReadonlySet<string>): Promise<TidyOutcome>;
  /** Inspections of the project whose import can be resumed (a failed, cancelled or interrupted job). */
  resumable?(project: string): Iterable<string>;
  /** The job a resume names (its project and params). */
  record?(id: string): Pick<JobRecord, 'project' | 'params'> | undefined;
}) {
  const waiting: Waiting[] = [];
  let running: (Waiting & { jobId: string }) | null = null;
  let starting = false;
  /** The import whose start is under way: out of `waiting`, not `running` yet. */
  let launching: Waiting | null = null;
  /**
   * Jobs heard to have ended while a start was under way. The start's answer can be older than
   * that end; taken for running, such a job would hold the line for good.
   */
  const endedEarly = new Set<string>();
  /** What the window was last told is left of each project's line, by project folder. */
  const told = new Map<string, { project: string; left: number }>();
  /** Inspections a drop holds while it makes their spaces ahead (`hold`), per project folder. */
  const held = new Map<string, Map<number, readonly string[]>>();
  let holdSeq = 0;
  /** The start-up tidy: a drop waits for it before it makes spaces. */
  let startup: Promise<void> = Promise.resolve();

  const entryOf = (req: StartRequest): Waiting => {
    const from =
      'resume' in req
        ? (deps.record?.(req.resume) ?? { project: '', params: {} })
        : { project: req.project, params: req.params };
    const src = from.params.src;
    return {
      req,
      project: from.project,
      src: typeof src === 'string' ? src : '',
      inspections: inspectionsOf(from.params),
    };
  };

  async function launch(w: Waiting): Promise<IpcResponse<'jobs:start'>> {
    launching = w;
    try {
      const r = await deps.start(w.req);
      if (r.ok) {
        const over = ENDED.has(r.job.status) || endedEarly.has(r.job.id);
        running = over ? null : { ...w, jobId: r.job.id };
      }
      return r;
    } finally {
      launching = null;
      endedEarly.clear();
    }
  }

  /** Everything in the line: waiting, being started, running. */
  const inLine = (): Waiting[] => [
    ...waiting,
    ...(launching ? [launching] : []),
    ...(running ? [running] : []),
  ];

  /** Tell the window each project's line length when it changed; 0 once, when its line ended. */
  function announce(): void {
    const now = new Map<string, { project: string; left: number }>();
    for (const w of inLine()) {
      if (w.project === '') continue;
      const key = folderKey(w.project);
      const entry = now.get(key) ?? { project: w.project, left: 0 };
      entry.left += 1;
      now.set(key, entry);
    }
    for (const [key, entry] of now) {
      if (told.get(key)?.left === entry.left) continue;
      told.set(key, entry);
      deps.notify?.({ project: entry.project, state: 'line', left: entry.left });
    }
    for (const [key, entry] of [...told]) {
      if (now.has(key)) continue;
      told.delete(key);
      deps.notify?.({ project: entry.project, state: 'line', left: 0 });
    }
  }

  async function tidy(project: string): Promise<void> {
    if (!deps.tidy || project === '') return;
    const key = folderKey(project);
    const keep = new Set<string>();
    for (const w of inLine())
      if (folderKey(w.project) === key) for (const i of w.inspections) keep.add(i);
    for (const ids of held.get(key)?.values() ?? []) for (const i of ids) keep.add(i);
    // a chamber whose job can be resumed keeps its space and its name
    for (const i of deps.resumable?.(project) ?? []) keep.add(i);
    try {
      const r = await deps.tidy(project, keep);
      // the window reads the project's spaces again
      if (r.changed) deps.notify?.({ project, state: 'tidied', removed: r.removed });
    } catch (e) {
      deps.log?.(`Empty spaces were not tidied: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function drop(project: string, reason: 'cancelled' | 'closed'): number {
    const key = folderKey(project);
    const gone = waiting.filter((w) => folderKey(w.project) === key);
    if (gone.length === 0) return 0;
    waiting.splice(0, waiting.length, ...waiting.filter((w) => folderKey(w.project) !== key));
    for (const w of gone)
      deps.notify?.({
        project: w.project,
        src: w.src,
        inspections: w.inspections,
        state: 'dropped',
        reason,
      });
    return gone.length;
  }

  async function next(): Promise<void> {
    if (starting) return;
    starting = true;
    try {
      while (running === null && waiting.length > 0) {
        if (await deps.busy()) return;
        const w = waiting.shift();
        if (!w) return;
        let r: IpcResponse<'jobs:start'>;
        try {
          r = await launch(w);
        } catch (e) {
          r = { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
        if (r.ok) {
          deps.notify?.({
            project: w.project,
            src: w.src,
            inspections: w.inspections,
            state: 'started',
            jobId: r.job.id,
          });
        } else {
          deps.log?.(`A waiting Flyability Inspector import did not start: ${r.error}`);
          deps.notify?.({
            project: w.project,
            src: w.src,
            inspections: w.inspections,
            state: 'failed',
            error: r.error,
          });
          await tidy(w.project);
        }
      }
    } finally {
      starting = false;
    }
  }

  return {
    /** Start now when no Inspector import runs, else wait in line. */
    async start(
      req: StartRequest,
    ): Promise<
      { ok: true; job: JobRecord } | { ok: true; queued: true } | { ok: false; error: string }
    > {
      const w = entryOf(req);
      if (running !== null || starting || waiting.length > 0) {
        waiting.push(w);
        announce();
        return { ok: true, queued: true };
      }
      starting = true;
      try {
        if (await deps.busy()) {
          waiting.push(w);
          return { ok: true, queued: true };
        }
        return await launch(w);
      } finally {
        starting = false;
        // the import ended while it was being started, and others came to wait meanwhile
        // (`next` starts one only while none runs)
        if (waiting.length > 0) await next();
        announce();
      }
    },
    /**
     * A job event: an Inspector import ended. A cancelled one takes its project's waiting
     * chambers out of the line; the empty spaces are tidied; the next waiting one starts.
     */
    async settled(e: JobEvent): Promise<void> {
      if (e.type !== 'update' || e.job.pipeline !== PIPELINE || !ENDED.has(e.job.status)) return;
      if (e.job.id === running?.jobId) running = null;
      if (launching !== null) endedEarly.add(e.job.id);
      if (e.job.status === 'cancelled') drop(e.job.project, 'cancelled');
      await tidy(e.job.project);
      await next();
      // after the next one started: the line never reads shorter than it is
      announce();
    },
    /**
     * A drop is about to make spaces ahead for these inspections: no tidy removes them until the
     * answer releases them (once their jobs are in the line). Waits for the start-up tidy first.
     */
    async hold(project: string, inspections: readonly string[]): Promise<() => void> {
      await startup;
      const key = folderKey(project);
      const token = ++holdSeq;
      const mine = held.get(key) ?? new Map<number, readonly string[]>();
      mine.set(token, [...inspections]);
      held.set(key, mine);
      return () => {
        mine.delete(token);
        if (mine.size === 0 && held.get(key) === mine) held.delete(key);
      };
    },
    /**
     * On app start no job runs: the pending empty spaces of every project an Inspector import ran
     * in go, except those whose job can be resumed. Each project once; drops wait for it.
     */
    startUp(records: readonly Pick<JobRecord, 'pipeline' | 'project'>[]): Promise<void> {
      const seen = new Set<string>();
      const projects: string[] = [];
      for (const r of records) {
        if (r.pipeline !== PIPELINE || seen.has(folderKey(r.project))) continue;
        seen.add(folderKey(r.project));
        projects.push(r.project);
      }
      startup = (async () => {
        for (const p of projects) await tidy(p);
      })();
      return startup;
    },
    /**
     * Inspector imports were removed from Processing: they can no longer be resumed, so the
     * spaces made ahead for them that stayed empty go (each project once).
     */
    async forgotten(records: readonly Pick<JobRecord, 'pipeline' | 'project'>[]): Promise<void> {
      const seen = new Set<string>();
      for (const r of records) {
        if (r.pipeline !== PIPELINE || seen.has(folderKey(r.project))) continue;
        seen.add(folderKey(r.project));
        await tidy(r.project);
      }
    },
    /**
     * The inspections of a project the lane holds: waiting, being started, running, or held by a
     * drop that is making their spaces. Their spaces cannot be deleted meanwhile.
     */
    inspections(project: string): ReadonlySet<string> {
      const key = folderKey(project);
      const out = new Set<string>();
      for (const w of inLine())
        if (folderKey(w.project) === key) for (const i of w.inspections) out.add(i);
      for (const ids of held.get(key)?.values() ?? []) for (const i of ids) out.add(i);
      return out;
    },
    /** The project was closed or deleted: its waiting chambers leave the line. */
    async cancelProject(project: string): Promise<number> {
      const n = drop(project, 'closed');
      await tidy(project);
      announce();
      return n;
    },
    /** Waiting imports, oldest first (tests, the update gate). */
    waiting(): readonly StartRequest[] {
      return waiting.map((w) => w.req);
    },
    running(): string | null {
      return running?.jobId ?? null;
    },
  };
}

export type InspectorLane = ReturnType<typeof inspectorLane>;

/** A Jobs-panel start or resume of an Inspector import while another one runs. */
export const INSPECTOR_QUEUED =
  'This Inspector import waits for the one running and starts when that one ends.';

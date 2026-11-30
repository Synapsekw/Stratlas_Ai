import type {
  InspectorRestartNotice,
  InspectorSelection,
  IpcRequest,
  IpcResponse,
  JobEvent,
  JobRecord,
} from '@aio/schema';
import { basename, resolve } from 'node:path';

type StartRequest = IpcRequest<'jobs:start'>;

const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'cancelled', 'interrupted']);
const RESUMABLE: ReadonlySet<string> = new Set(['failed', 'cancelled', 'interrupted']);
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

/** An inspection as an import chose it: its flights, its videos, the name of its space. */
type InspectionPick = InspectorSelection['inspections'][number];

/**
 * One import of the line as kept on disk (30 Nov 2026): the one running (`jobId`), a resume
 * (`resume`, the job it resumes) or a new import waiting its turn, with its choices.
 */
export interface LineEntry {
  project: string;
  src: string;
  inspections: InspectionPick[];
  jobId?: string;
  resume?: string;
}

/**
 * The lane's record on disk: the line as it stands, and the restart notices of projects not
 * opened since the restart that made them.
 */
export interface LaneMemo {
  line: LineEntry[];
  notices: InspectorRestartNotice[];
}

/** Where the lane keeps its record (`inspectorLaneMemo.ts`: a JSON file in the app data). */
export interface LaneMemoStore {
  load(): Promise<LaneMemo>;
  save(m: LaneMemo): Promise<void>;
}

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
  /** The same with the choices made for each (kept on disk, to import them again). */
  picks: InspectionPick[];
  /** A resume: the job it resumes. */
  resume?: string;
}

const folderKey = (p: string) => {
  const r = resolve(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/** Each inspection's id with its flights and whether its videos were left out. */
function picksOf(params: Record<string, unknown>): InspectionPick[] {
  const list = params.inspections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((i) => {
    const o = (i ?? {}) as { id?: unknown; flights?: unknown; videos?: unknown };
    if (typeof o.id !== 'string') return [];
    const flights = Array.isArray(o.flights)
      ? o.flights.filter((f): f is string => typeof f === 'string')
      : undefined;
    return [
      {
        id: o.id,
        ...(flights ? { flights } : {}),
        ...(o.videos === false ? { videos: false } : {}),
      },
    ];
  });
}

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
 * waiting or running.
 *
 * The line is also kept on disk (`memo`, 30 Nov 2026), so a close of the app loses nothing in
 * silence: on the next start (`startUp`) the import that was running (now interrupted, resumed in
 * Processing) and the ones that waited become one restart notice per project, written before the
 * empty spaces of the waiting ones are tidied, and handed to the window once, when the project
 * opens (`takeNotice`). It carries the choices to import the waiting ones again.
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
  /** Where the line and the restart notices are kept between runs of the app. */
  memo?: LaneMemoStore;
  /** Whether a folder (a project, an export) is there. Default: yes. */
  exists?(path: string): Promise<boolean>;
  /** The names of the project's Inspector spaces, by inspection id (before a tidy removes them). */
  spaceNames?(project: string): Promise<ReadonlyMap<string, string>>;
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
  /** The record on disk has been read (or there is none to read): saves may replace it. */
  let loaded: Promise<void> = Promise.resolve();
  let memoRead = deps.memo === undefined;
  /** The restart notices not taken yet, by project folder. */
  const notices = new Map<string, InspectorRestartNotice>();
  /** What was last written, so an unchanged line is not written again. */
  let lastSaved = '';
  let saving: Promise<void> = Promise.resolve();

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
      picks: picksOf(from.params),
      ...('resume' in req ? { resume: req.resume } : {}),
    };
  };

  /** The line and the notices as they are kept on disk; null before the old record was read. */
  function memoNow(): LaneMemo | null {
    if (!memoRead) return null;
    const entry = (w: Waiting, jobId?: string): LineEntry => ({
      project: w.project,
      src: w.src,
      inspections: w.picks,
      ...(jobId !== undefined ? { jobId } : {}),
      ...(w.resume !== undefined ? { resume: w.resume } : {}),
    });
    const line = [
      ...(running ? [entry(running, running.jobId)] : []),
      ...(launching ? [entry(launching)] : []),
      ...waiting.map((w) => entry(w)),
    ].filter((e) => e.project !== '');
    return { line, notices: [...notices.values()] };
  }

  /** Write the line and the notices when they changed, one write after the other. */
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
        deps.log?.(
          `The Inspector import line was not saved: ${e instanceof Error ? e.message : String(e)}`,
        );
      });
    return saving;
  }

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
    // the line on disk follows every change, so a close of the app loses none of it
    void persist();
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
     * On app start no job runs. The line kept on disk becomes one restart notice per project
     * (`takeNotice`): the import that was running and is now interrupted (or a resume that waited)
     * is named to resume in Processing, the imports that waited are named with their choices, an
     * export folder no longer there is marked, and a project deleted since has none. That record
     * is written first; then the pending empty spaces of every project an Inspector import ran or
     * waited in go, except those whose job can be resumed. Each project once; drops wait for it.
     */
    startUp(
      records: readonly (Pick<JobRecord, 'pipeline' | 'project'> &
        Partial<Pick<JobRecord, 'id' | 'status'>>)[],
      opts: {
        /** The spaces whose flight video copies go on after the restart (the video lane's). */
        videos?: Promise<readonly { project: string; inspections: readonly string[] }[]>;
      } = {},
    ): Promise<void> {
      const seen = new Set<string>();
      const projects: string[] = [];
      const add = (project: string) => {
        if (project === '' || seen.has(folderKey(project))) return;
        seen.add(folderKey(project));
        projects.push(project);
      };
      for (const r of records) if (r.pipeline === PIPELINE) add(r.project);
      const exists = (p: string) =>
        deps.exists ? deps.exists(p).catch(() => false) : Promise.resolve(true);
      const read = (async () => {
        if (!deps.memo) return;
        let saved: LaneMemo = { line: [], notices: [] };
        try {
          saved = await deps.memo.load();
        } catch (e) {
          deps.log?.(
            `The Inspector import line was not read: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
        // notices of projects not opened since an earlier restart wait on, unless deleted since
        for (const n of saved.notices)
          if (await exists(n.project)) notices.set(folderKey(n.project), n);
        const names = new Map<string, ReadonlyMap<string, string>>();
        const namesOf = async (project: string) => {
          const key = folderKey(project);
          let m = names.get(key);
          if (!m) {
            m = (await deps.spaceNames?.(project).catch(() => undefined)) ?? new Map();
            names.set(key, m);
          }
          return m;
        };
        const fresh = new Map<string, InspectorRestartNotice>();
        for (const e of saved.line) {
          if (e.project === '' || !(await exists(e.project))) continue;
          // a project whose import only waited has no job record: its spaces are tidied too
          add(e.project);
          const spaces = await namesOf(e.project);
          const last = e.inspections.at(-1)?.id;
          const name =
            (last !== undefined ? spaces.get(last) : undefined) ??
            (e.src !== '' ? basename(e.src) : (e.jobId ?? e.resume ?? ''));
          const key = folderKey(e.project);
          const n = fresh.get(key) ?? { project: e.project, interrupted: [], waiting: [] };
          const jobId = e.jobId ?? e.resume;
          if (jobId !== undefined) {
            // one that ended before the close, or was removed from Processing since, is not news
            const status = records.find((r) => r.id === jobId)?.status;
            if (status === undefined || !RESUMABLE.has(status)) continue;
            n.interrupted.push({ jobId, name });
          } else {
            n.waiting.push({
              src: e.src,
              name,
              inspections: e.inspections.map((i) => {
                const space = spaces.get(i.id);
                return space !== undefined ? { ...i, space } : i;
              }),
              missing: e.src === '' || !(await exists(e.src)),
            });
          }
          fresh.set(key, n);
        }
        // the flight videos that go on by themselves are named in the same notice
        const going = await (opts.videos ?? Promise.resolve([])).catch(() => []);
        for (const v of going) {
          if (!(await exists(v.project))) continue;
          const spaces = await namesOf(v.project);
          const named = v.inspections.flatMap((i) => {
            const name = spaces.get(i);
            return name === undefined ? [] : [name];
          });
          if (named.length === 0) continue;
          const key = folderKey(v.project);
          const n = fresh.get(key) ?? { project: v.project, interrupted: [], waiting: [] };
          n.videos = [...new Set([...(n.videos ?? []), ...named])];
          fresh.set(key, n);
        }
        for (const [key, n] of fresh) notices.set(key, n);
      })().finally(() => {
        memoRead = true;
      });
      loaded = read.catch(() => undefined);
      startup = (async () => {
        await loaded;
        // the record that names the waiting imports is on disk before their spaces go
        await persist();
        for (const p of projects) await tidy(p);
      })();
      return startup;
    },
    /**
     * The restart notice of the project (what the app's closing stopped), once: it is gone from
     * disk after this, and the next call answers null.
     */
    async takeNotice(project: string): Promise<InspectorRestartNotice | null> {
      await loaded;
      const key = folderKey(project);
      const n = notices.get(key) ?? null;
      if (n === null) return null;
      notices.delete(key);
      await persist();
      return n;
    },
    /** The project was deleted: its restart notice goes too. */
    async forgetProject(project: string): Promise<void> {
      await loaded;
      if (notices.delete(folderKey(project))) await persist();
    },
    /** The record as it would be written now (a last write as the app quits); null before it was read. */
    memo(): LaneMemo | null {
      return memoNow();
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

import type { IpcRequest, JobRecord } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { inspectorLane, type LaneNotice } from './inspectorLane';

/*
 * The window's follow waits for main's line to end (`line` with none left, `followImport.ts`), so
 * the lane must say so exactly once after the last import of a project, however that import ends.
 * The lane is driven here as the main process drives it (`index.ts`): `jobs:start` goes through
 * `start`, every job event through `settled`, `jobs:remove` through `forgotten`, an app start
 * through `startUp`; `busy` reads the job list, as there.
 */
type Req = IpcRequest<'jobs:start'>;
type Status = JobRecord['status'];
const PROJECT = 'E:/p';
const ACTIVE: ReadonlySet<string> = new Set(['starting', 'running', 'cancelling']);

/** A stand-in for the job runner and its store, with a lane wired to it. */
function app(records: Record<string, { status: Status; inspection: string }> = {}) {
  const jobs = new Map<string, { status: Status; project: string; params: JobRecord['params'] }>();
  for (const [id, r] of Object.entries(records))
    jobs.set(id, {
      status: r.status,
      project: PROJECT,
      params: { src: r.inspection, inspections: [{ id: r.inspection }] },
    });
  const notices: LaneNotice[] = [];
  let seq = 0;
  /** The next start ends this way before the runner has answered. */
  let endsAtOnce: Status | null = null;
  const record = (id: string): JobRecord => {
    const j = jobs.get(id);
    if (!j) throw new Error(`no job ${id}`);
    return { id, pipeline: 'flyability.import', ...j } as unknown as JobRecord;
  };
  const lane = inspectorLane({
    start: async (r) => {
      let id: string;
      if ('resume' in r) {
        if (!jobs.has(r.resume)) return { ok: false, error: `There is no job ${r.resume}.` };
        id = r.resume;
        const old = jobs.get(id);
        if (old) jobs.set(id, { ...old, status: 'starting' });
      } else {
        id = `job-${String(++seq)}`;
        jobs.set(id, { status: 'starting', project: r.project, params: r.params });
      }
      const answer = record(id);
      if (endsAtOnce !== null) {
        const how = endsAtOnce;
        endsAtOnce = null;
        await end(id, how);
      }
      return { ok: true, job: answer };
    },
    busy: () => Promise.resolve([...jobs.values()].some((j) => ACTIVE.has(j.status))),
    notify: (n) => notices.push(n),
    tidy: () => Promise.resolve({ removed: [], changed: false }),
    resumable: () => [],
    record: (id) => jobs.get(id),
  });
  async function end(id: string, status: Status): Promise<void> {
    const j = jobs.get(id);
    if (!j) throw new Error(`no job ${id}`);
    jobs.set(id, { ...j, status });
    await lane.settled({ type: 'update', job: record(id) });
  }
  return {
    lane,
    end,
    /** `jobs:remove`: the records go, then the lane hears which. */
    async remove(ids: string[]): Promise<void> {
      const before = ids.map(record);
      for (const id of ids) jobs.delete(id);
      await lane.forgotten(before);
    },
    endNextStartAtOnce(status: Status): void {
      endsAtOnce = status;
    },
    lines: () => notices.flatMap((n) => (n.state === 'line' ? [n.left] : [])),
  };
}

const fresh = (inspection: string): Req => ({
  pipeline: 'flyability.import',
  project: PROJECT,
  params: { src: inspection, inspections: [{ id: inspection }] },
});

/** The line was told, ended with one zero, and the lane holds nothing more. */
function expectEndedOnce(t: ReturnType<typeof app>): void {
  const lines = t.lines();
  expect(lines.length).toBeGreaterThan(1);
  expect(lines.at(-1)).toBe(0);
  expect(lines.filter((n) => n === 0)).toHaveLength(1);
  expect(t.lane.running()).toBeNull();
  expect(t.lane.waiting()).toHaveLength(0);
}

describe('the line of Inspector imports ends once, in every ending', () => {
  it('every import finished', async () => {
    const t = app();
    await t.lane.start(fresh('A'));
    await t.lane.start(fresh('B'));
    await t.end('job-1', 'done');
    expect(t.lines()).not.toContain(0);
    await t.end('job-2', 'done');
    expectEndedOnce(t);
    expect(t.lines()).toEqual([1, 2, 1, 0]);
  });

  it('the last import failed', async () => {
    const t = app();
    await t.lane.start(fresh('A'));
    await t.lane.start(fresh('B'));
    await t.end('job-1', 'done');
    await t.end('job-2', 'failed');
    expectEndedOnce(t);
  });

  it('an import was cancelled while others waited: they leave with it', async () => {
    const t = app();
    await t.lane.start(fresh('A'));
    await t.lane.start(fresh('B'));
    await t.lane.start(fresh('C'));
    await t.end('job-1', 'cancelled');
    expectEndedOnce(t);
    expect(t.lines()).toEqual([1, 2, 3, 0]);
  });

  it('the app quit under the import (interrupted)', async () => {
    const t = app();
    await t.lane.start(fresh('A'));
    await t.end('job-1', 'interrupted');
    expectEndedOnce(t);
  });

  it('a stopped import is removed from Processing: nothing more is said', async () => {
    const t = app();
    await t.lane.start(fresh('A'));
    await t.end('job-1', 'failed');
    await t.remove(['job-1']);
    expectEndedOnce(t);
    expect(t.lines()).toEqual([1, 0]);
  });

  it('a resume that waits is removed from Processing: the line still ends, once', async () => {
    const t = app({ old: { status: 'failed', inspection: 'R' } });
    await t.lane.start(fresh('A'));
    expect(await t.lane.start({ resume: 'old' })).toEqual({ ok: true, queued: true });
    await t.remove(['old']);
    // its turn comes: it cannot start any more, and the line ends
    await t.end('job-1', 'done');
    expectEndedOnce(t);
  });

  it('after an app start a resume from Processing is a line of its own', async () => {
    // nothing of the lane outlives a quit: the records are all it has
    const t = app({
      one: { status: 'interrupted', inspection: 'A' },
      two: { status: 'interrupted', inspection: 'B' },
    });
    await t.lane.startUp([{ pipeline: 'flyability.import', project: PROJECT }]);
    expect(t.lines()).toEqual([]);
    expect(await t.lane.start({ resume: 'one' })).toMatchObject({ ok: true, job: { id: 'one' } });
    // a second resume waits behind the first
    expect(await t.lane.start({ resume: 'two' })).toEqual({ ok: true, queued: true });
    await t.end('one', 'done');
    expect(t.lines()).toEqual([1, 2, 1]);
    await t.end('two', 'done');
    expectEndedOnce(t);
  });

  it('an import that ends before the runner has answered does not hold the line', async () => {
    const t = app();
    await t.lane.start(fresh('A'));
    await t.lane.start(fresh('B'));
    await t.lane.start(fresh('C'));
    // B fails the moment it is started: its end is heard before its start has answered
    t.endNextStartAtOnce('failed');
    await t.end('job-1', 'done');
    // C started in its place
    expect(t.lane.running()).toBe('job-3');
    await t.end('job-3', 'done');
    expectEndedOnce(t);
  });

  it('the only import ends before the runner has answered: the next start is not kept waiting', async () => {
    const t = app();
    t.endNextStartAtOnce('failed');
    await t.lane.start(fresh('A'));
    expect(t.lane.running()).toBeNull();
    // a line of its own, said and ended
    expect(t.lines()).toEqual([1, 0]);
    expect(await t.lane.start(fresh('B'))).toMatchObject({ ok: true, job: { id: 'job-2' } });
    await t.end('job-2', 'done');
    expect(t.lines()).toEqual([1, 0, 1, 0]);
    expect(t.lane.running()).toBeNull();
  });

  it('an import that came to wait while such a start was under way is started', async () => {
    const t = app();
    t.endNextStartAtOnce('failed');
    const first = t.lane.start(fresh('A'));
    const second = t.lane.start(fresh('B'));
    await first;
    expect(await second).toEqual({ ok: true, queued: true });
    expect(t.lane.running()).toBe('job-2');
    await t.end('job-2', 'done');
    expectEndedOnce(t);
  });
});

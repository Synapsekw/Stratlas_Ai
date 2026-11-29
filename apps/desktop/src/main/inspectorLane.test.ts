import type { IpcRequest, JobEvent, JobRecord } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { inspectorLane, type LaneNotice } from './inspectorLane';

type Req = IpcRequest<'jobs:start'>;
const req = (src: string, project = 'E:/p'): Req => ({
  pipeline: 'flyability.import',
  project,
  params: { src, inspections: [{ id: src }] },
});
const job = (id: string, status: JobRecord['status'], project = 'E:/p') =>
  ({ id, pipeline: 'flyability.import', status, project, params: {} }) as unknown as JobRecord;
const ended = (id: string, status: JobRecord['status'] = 'done', project = 'E:/p'): JobEvent => ({
  type: 'update',
  job: job(id, status, project),
});

function setup(busyOutside = false) {
  const started: Req[] = [];
  let outside = busyOutside;
  const lane = inspectorLane({
    start: (r) => {
      started.push(r);
      return Promise.resolve({ ok: true, job: job(`job-${String(started.length)}`, 'starting') });
    },
    busy: () => Promise.resolve(outside),
  });
  return {
    lane,
    started,
    free: () => {
      outside = false;
    },
  };
}

describe('inspectorLane', () => {
  it('runs one Inspector import at a time, first in first out', async () => {
    const t = setup();
    expect(await t.lane.start(req('A'))).toMatchObject({ ok: true, job: { id: 'job-1' } });
    expect(await t.lane.start(req('B'))).toEqual({ ok: true, queued: true });
    expect(await t.lane.start(req('C'))).toEqual({ ok: true, queued: true });
    expect(t.started).toHaveLength(1);
    expect(t.lane.waiting()).toHaveLength(2);
    // another pipeline's job ending moves nothing
    await t.lane.settled({ type: 'update', job: { ...job('x', 'done'), pipeline: 'pano.stitch' } });
    expect(t.started).toHaveLength(1);
    await t.lane.settled(ended('job-1', 'failed'));
    expect(t.started.map((r) => ('params' in r ? r.params.src : null))).toEqual(['A', 'B']);
    await t.lane.settled(ended('job-2', 'failed'));
    expect(t.started).toHaveLength(3);
    await t.lane.settled(ended('job-3'));
    expect(t.lane.waiting()).toHaveLength(0);
    expect(t.lane.running()).toBeNull();
  });

  it('waits for an Inspector import started elsewhere (the Processing drawer)', async () => {
    const t = setup(true);
    expect(await t.lane.start(req('A'))).toEqual({ ok: true, queued: true });
    t.free();
    await t.lane.settled(ended('manual'));
    expect(t.started).toHaveLength(1);
  });

  it('a waiting import that cannot start is logged and the next one goes', async () => {
    const lines: string[] = [];
    let n = 0;
    const lane = inspectorLane({
      start: () => {
        n++;
        return Promise.resolve(
          n === 2
            ? { ok: false as const, error: 'no pack' }
            : { ok: true as const, job: job(`job-${String(n)}`, 'starting') },
        );
      },
      busy: () => Promise.resolve(false),
      log: (l) => lines.push(l),
    });
    await lane.start(req('A'));
    await lane.start(req('B'));
    await lane.start(req('C'));
    await lane.settled(ended('job-1'));
    expect(n).toBe(3);
    expect(lines.join('\n')).toContain('no pack');
    expect(lane.running()).toBe('job-3');
  });

  function full(resumable: Record<string, string[]> = {}, removes: string[] = []) {
    const started: Req[] = [];
    const notices: LaneNotice[] = [];
    const tidied: [string, string[]][] = [];
    let fail: string | null = null;
    const lane = inspectorLane({
      start: (r) => {
        started.push(r);
        if (fail !== null) return Promise.resolve({ ok: false as const, error: fail });
        const project = 'project' in r ? r.project : 'E:/p';
        return Promise.resolve({
          ok: true as const,
          job: job(`job-${String(started.length)}`, 'starting', project),
        });
      },
      busy: () => Promise.resolve(false),
      notify: (n) => notices.push(n),
      tidy: (project, keep) => {
        tidied.push([project, [...keep].sort()]);
        return Promise.resolve({ removed: removes, changed: removes.length > 0 });
      },
      resumable: (project) => resumable[project] ?? [],
      record: (id) =>
        id === 'old'
          ? { project: 'E:/p', params: { src: 'R', inspections: [{ id: 'R' }] } }
          : undefined,
    });
    return {
      lane,
      started,
      notices,
      tidied,
      failNext: (e: string | null) => {
        fail = e;
      },
    };
  }

  it('a cancelled chamber drops the waiting chambers of its project, and tidies their spaces', async () => {
    const t = full();
    await t.lane.start(req('A'));
    await t.lane.start(req('B'));
    await t.lane.start(req('C'));
    await t.lane.start(req('D', 'E:/q'));
    await t.lane.settled(ended('job-1', 'cancelled'));
    expect(t.notices.filter((n) => n.state !== 'line')).toEqual([
      { project: 'E:/p', src: 'B', inspections: ['B'], state: 'dropped', reason: 'cancelled' },
      { project: 'E:/p', src: 'C', inspections: ['C'], state: 'dropped', reason: 'cancelled' },
      { project: 'E:/q', src: 'D', inspections: ['D'], state: 'started', jobId: 'job-2' },
    ]);
    // the other project's chamber goes on
    expect(t.started.map((r) => ('params' in r ? r.params.src : ''))).toEqual(['A', 'D']);
    expect(t.tidied).toContainEqual(['E:/p', []]);
  });

  it('a project closed or deleted drops its waiting chambers; the running one keeps its space', async () => {
    const t = full();
    await t.lane.start(req('A'));
    await t.lane.start(req('B'));
    // the same folder written another way still matches (Windows paths)
    const other = process.platform === 'win32' ? 'e:\\p' : 'E:/p';
    await t.lane.cancelProject(other);
    expect(t.notices.filter((n) => n.state !== 'line')).toEqual([
      { project: 'E:/p', src: 'B', inspections: ['B'], state: 'dropped', reason: 'closed' },
    ]);
    expect(t.lane.waiting()).toHaveLength(0);
    expect(t.tidied).toEqual([[other, ['A']]]);
  });

  it('a chamber that cannot start says why, and the next one goes', async () => {
    const t = full();
    await t.lane.start(req('A'));
    await t.lane.start(req('B'));
    await t.lane.start(req('C'));
    t.failNext('no pack');
    await t.lane.settled(ended('job-1'));
    expect(t.notices).toContainEqual({
      project: 'E:/p',
      src: 'B',
      inspections: ['B'],
      state: 'failed',
      error: 'no pack',
    });
    expect(t.notices).toContainEqual({
      project: 'E:/p',
      src: 'C',
      inspections: ['C'],
      state: 'failed',
      error: 'no pack',
    });
  });

  it('a resume waits in the same line', async () => {
    const t = full();
    await t.lane.start(req('A'));
    expect(await t.lane.start({ resume: 'old' })).toEqual({ ok: true, queued: true });
    await t.lane.settled(ended('job-1'));
    expect(t.started[1]).toEqual({ resume: 'old' });
    expect(t.notices).toContainEqual({
      project: 'E:/p',
      src: 'R',
      inspections: ['R'],
      state: 'started',
      jobId: 'job-2',
    });
  });

  const lines = (notices: readonly LaneNotice[]) =>
    notices.flatMap((n) => (n.state === 'line' ? [[n.project, n.left]] : []));

  it('a resume that waits sends a line state', async () => {
    const t = full();
    await t.lane.start(req('A'));
    expect(lines(t.notices)).toEqual([['E:/p', 1]]);
    // a resume from Processing behind the running import: the window hears that two are left
    expect(await t.lane.start({ resume: 'old' })).toEqual({ ok: true, queued: true });
    expect(lines(t.notices)).toEqual([
      ['E:/p', 1],
      ['E:/p', 2],
    ]);
    // the first ends and the resume starts: one left, told after the resume started
    await t.lane.settled(ended('job-1'));
    expect(t.notices.slice(-2)).toEqual([
      { project: 'E:/p', src: 'R', inspections: ['R'], state: 'started', jobId: 'job-2' },
      { project: 'E:/p', state: 'line', left: 1 },
    ]);
  });

  it('the line state reaches zero once', async () => {
    const t = full();
    await t.lane.start(req('A'));
    await t.lane.start(req('B'));
    await t.lane.start(req('C'));
    await t.lane.settled(ended('job-1'));
    await t.lane.settled(ended('job-2'));
    await t.lane.settled(ended('job-3'));
    // the same event again, and other jobs ending, say nothing more
    await t.lane.settled(ended('job-3'));
    await t.lane.settled(ended('elsewhere', 'failed'));
    await t.lane.cancelProject('E:/p');
    expect(lines(t.notices)).toEqual([
      ['E:/p', 1],
      ['E:/p', 2],
      ['E:/p', 3],
      ['E:/p', 2],
      ['E:/p', 1],
      ['E:/p', 0],
    ]);
    // a later import starts a new line
    await t.lane.start(req('D'));
    expect(lines(t.notices).slice(-1)).toEqual([['E:/p', 1]]);
  });

  it('each project has its own line', async () => {
    const t = full();
    await t.lane.start(req('A'));
    await t.lane.start(req('B', 'E:/q'));
    await t.lane.start(req('C', 'E:/q'));
    // one project is closed: its waiting imports leave, the other project's line stays
    await t.lane.cancelProject('E:/q');
    expect(lines(t.notices)).toEqual([
      ['E:/p', 1],
      ['E:/q', 1],
      ['E:/q', 2],
      ['E:/q', 0],
    ]);
    t.failNext('no pack');
    await t.lane.start(req('D', 'E:/r'));
    await t.lane.settled(ended('job-1'));
    // an import that waited and then could not start leaves the line like any other
    expect(lines(t.notices).slice(4)).toEqual([
      ['E:/r', 1],
      ['E:/p', 0],
      ['E:/r', 0],
    ]);
  });

  it('a waiting import is never told as gone while it is being started', async () => {
    const notices: LaneNotice[] = [];
    const gate: { open?: () => void } = {};
    let n = 0;
    const lane = inspectorLane({
      start: async () => {
        n++;
        // the second start hangs until the test lets it go
        if (n === 2)
          await new Promise<void>((r) => {
            gate.open = r;
          });
        return { ok: true as const, job: job(`job-${String(n)}`, 'starting') };
      },
      busy: () => Promise.resolve(false),
      notify: (x) => notices.push(x),
    });
    await lane.start(req('A'));
    await lane.start(req('B'));
    const moving = lane.settled(ended('job-1'));
    await new Promise((r) => setTimeout(r, 0));
    // B is neither waiting nor running at this moment; a closed project asks for the line now
    await lane.cancelProject('E:/elsewhere');
    expect(lines(notices).some(([, left]) => left === 0)).toBe(false);
    gate.open?.();
    await moving;
    expect(lines(notices)).toEqual([
      ['E:/p', 1],
      ['E:/p', 2],
      ['E:/p', 1],
    ]);
  });

  it('says which inspections of a project are in the line', async () => {
    const t = full();
    await t.lane.start(req('A'));
    await t.lane.start(req('B'));
    await t.lane.start(req('C', 'E:/q'));
    const release = await t.lane.hold('E:/p', ['H']);
    expect([...t.lane.inspections('E:/p')].sort()).toEqual(['A', 'B', 'H']);
    release();
    expect([...t.lane.inspections('E:/q')]).toEqual(['C']);
    expect([...t.lane.inspections('E:/none')]).toEqual([]);
  });
});

describe('inspectorLane tidy', () => {
  function lane(resumable: string[] = []) {
    const tidied: [string, string[]][] = [];
    const notices: LaneNotice[] = [];
    let removes: string[] = [];
    let gate: (() => void) | null = null;
    const l = inspectorLane({
      start: () => Promise.resolve({ ok: true as const, job: job('job-1', 'starting') }),
      busy: () => Promise.resolve(false),
      notify: (n) => notices.push(n),
      tidy: async (project, keep) => {
        if (gate === null) {
          await new Promise<void>((r) => {
            gate = r;
          });
        }
        tidied.push([project, [...keep].sort()]);
        return { removed: removes, changed: removes.length > 0 };
      },
      resumable: () => resumable,
    });
    return {
      l,
      tidied,
      notices,
      open: () => {
        gate?.();
        gate = () => undefined;
      },
      removing: (ids: string[]) => {
        removes = ids;
      },
    };
  }

  it('keeps the spaces of chambers whose job can be resumed, and of a drop that holds them', async () => {
    const t = lane(['R']);
    t.open();
    const release = await t.l.hold('E:/p', ['H1', 'H2']);
    await t.l.cancelProject('E:/p');
    release();
    await t.l.cancelProject('E:/p');
    expect(t.tidied).toEqual([
      ['E:/p', ['H1', 'H2', 'R']],
      ['E:/p', ['R']],
    ]);
  });

  it('a drop waits for the start-up tidy; each project once', async () => {
    const t = lane();
    const up = t.l.startUp([
      { pipeline: 'flyability.import', project: 'E:/p' },
      { pipeline: 'pano.stitch', project: 'E:/q' },
      { pipeline: 'flyability.import', project: 'E:/p' },
    ] as JobRecord[]);
    let held = false;
    const hold = t.l.hold('E:/p', ['A']).then(() => {
      held = true;
    });
    await Promise.resolve();
    expect(held).toBe(false);
    t.open();
    await up;
    await hold;
    expect(held).toBe(true);
    expect(t.tidied).toEqual([['E:/p', []]]);
  });

  it('a job removed from Processing lets its empty space go', async () => {
    // while the failed job is listed it can be resumed, so its space is kept
    let listed = ['R'];
    const tidied: [string, string[]][] = [];
    const notices: LaneNotice[] = [];
    const l = inspectorLane({
      start: () => Promise.resolve({ ok: true as const, job: job('job-1', 'starting') }),
      busy: () => Promise.resolve(false),
      notify: (n) => notices.push(n),
      tidy: (project, keep) => {
        tidied.push([project, [...keep].sort()]);
        const gone = keep.has('R') ? [] : ['fly-r'];
        return Promise.resolve({ removed: gone, changed: gone.length > 0 });
      },
      resumable: () => listed,
    });
    await l.cancelProject('E:/p');
    expect(tidied).toEqual([['E:/p', ['R']]]);
    expect(notices).toEqual([]);
    // removed from Processing: it cannot be resumed any more
    listed = [];
    await l.forgotten([
      { pipeline: 'flyability.import', project: 'E:/p' },
      { pipeline: 'flyability.import', project: 'E:/p' },
      { pipeline: 'pano.stitch', project: 'E:/q' },
    ] as JobRecord[]);
    expect(tidied).toEqual([
      ['E:/p', ['R']],
      ['E:/p', []],
    ]);
    expect(notices).toEqual([{ project: 'E:/p', state: 'tidied', removed: ['fly-r'] }]);
  });

  it('a tidy that changed the manifest tells the window', async () => {
    const t = lane();
    t.open();
    t.removing(['fly-b']);
    await t.l.cancelProject('E:/p');
    expect(t.notices).toEqual([{ project: 'E:/p', state: 'tidied', removed: ['fly-b'] }]);
  });
});

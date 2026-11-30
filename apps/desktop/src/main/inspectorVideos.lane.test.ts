import type { IpcRequest, JobEvent, JobRecord } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import {
  inspectorVideoLane,
  videoStartAnswer,
  VIDEOS_QUEUED,
  VIDEOS_RUNNING,
  VIDEOS_WAITING,
  type VideoLaneMemo,
  type VideoLaneStore,
} from './inspectorVideos';

/*
 * Review findings C1 and C2 (30 Nov 2026). C1: "Prepare the videos" and Processing's Resume
 * started `flyability.videos` straight on the job runner, beside the lane, so two copy jobs could
 * work on one space at once. C2: the copy jobs that waited in the lane lived in memory only and
 * were lost when the app closed; on start only the newest interrupted copy job of each project
 * went on.
 */

type Start = IpcRequest<'jobs:start'>;
const TANK = 'C:/projects/tank';

function record(over: Partial<JobRecord>): JobRecord {
  return {
    id: 'j1',
    pipeline: 'flyability.import',
    project: TANK,
    params: { src: 'D:/export', inspections: [{ id: 'i1' }] },
    status: 'done',
    progress: 1,
    steps: [],
    artifacts: [],
    createdAt: '2026-11-29T10:00:00.000Z',
    updatedAt: '2026-11-29T10:00:00.000Z',
    ...over,
  };
}
const ended = (over: Partial<JobRecord>): JobEvent => ({ type: 'update', job: record(over) });
const copy = (inspections: string[], src = 'D:/export', project = TANK): Start => ({
  pipeline: 'flyability.videos',
  project,
  params: { src, inspections },
});

function disk() {
  let saved: VideoLaneMemo | undefined;
  const store: VideoLaneStore = {
    load: () => Promise.resolve(saved ?? { line: [] }),
    save: (m) => {
      saved = JSON.parse(JSON.stringify(m)) as VideoLaneMemo;
      return Promise.resolve();
    },
  };
  return { store, now: () => saved };
}

function lane(
  opts: {
    memo?: VideoLaneStore;
    records?: Record<string, Pick<JobRecord, 'project' | 'params'>>;
    busy?: () => boolean;
    gone?: string[];
  } = {},
) {
  const started: Start[] = [];
  const told: { project: string; waiting: string[]; running: string[] }[] = [];
  let n = 0;
  const l = inspectorVideoLane({
    start: (req) => {
      started.push(req);
      n += 1;
      return Promise.resolve({
        ok: true as const,
        job: record({ id: `v${String(n)}`, pipeline: 'flyability.videos', status: 'running' }),
      });
    },
    log: () => undefined,
    busy: () => Promise.resolve(opts.busy?.() ?? false),
    record: (id) => opts.records?.[id],
    ...(opts.memo ? { memo: opts.memo } : {}),
    exists: (p) => Promise.resolve(!(opts.gone ?? []).includes(p)),
    notify: (project, s) => told.push({ project, ...s }),
  });
  return { l, started, told };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('every start of a copy job goes through the lane (C1)', () => {
  it('a start for a space whose copy job runs is a no-op that says so', async () => {
    const { l, started } = lane();
    expect(await l.start(copy(['i1']))).toMatchObject({ ok: true, job: { id: 'v1' } });
    expect(await l.start(copy(['i1']))).toEqual({ ok: true, already: 'running' });
    expect(started).toHaveLength(1);
  });

  it('a start while another space is copied waits; a second start for it says it waits', async () => {
    const { l, started } = lane();
    await l.start(copy(['i1']));
    expect(await l.start(copy(['i2']))).toEqual({ ok: true, queued: true });
    expect(await l.start(copy(['i2']))).toEqual({ ok: true, already: 'queued' });
    expect(started).toHaveLength(1);
    await l.settled(ended({ id: 'v1', pipeline: 'flyability.videos', status: 'done' }));
    expect(started[1]).toEqual(copy(['i2']));
  });

  it("the copies an import's end starts and a start by hand are one line", async () => {
    const { l, started } = lane();
    await l.settled(ended({ id: 'j1' }));
    // Prepare the videos for the same space while its copies are made: nothing more starts
    expect(await l.start(copy(['i1']))).toEqual({ ok: true, already: 'running' });
    expect(started).toHaveLength(1);
  });

  it("Processing's Resume of a copy job waits its turn too, and once", async () => {
    const records = {
      old: { project: TANK, params: { src: 'D:/other', inspections: ['i9'] } },
    };
    const { l, started } = lane({ records });
    await l.start(copy(['i1']));
    expect(await l.start({ resume: 'old' })).toEqual({ ok: true, queued: true });
    expect(await l.start({ resume: 'old' })).toEqual({ ok: true, already: 'queued' });
    await l.settled(ended({ id: 'v1', pipeline: 'flyability.videos', status: 'done' }));
    expect(started[1]).toEqual({ resume: 'old' });
    // a resume of the space whose job runs now is that job
    expect(await l.start(copy(['i9'], 'D:/other'))).toEqual({ ok: true, already: 'running' });
  });

  it('a copy job at work that the lane did not start holds the line', async () => {
    let busy = true;
    const { l, started } = lane({ busy: () => busy });
    expect(await l.start(copy(['i1']))).toEqual({ ok: true, queued: true });
    expect(started).toHaveLength(0);
    busy = false;
    await l.settled(ended({ id: 'x', pipeline: 'flyability.videos', status: 'done' }));
    expect(started).toHaveLength(1);
  });

  it('Processing hears why no job started: it waits, or its space is already in the line', () => {
    const job = record({ id: 'v1', pipeline: 'flyability.videos', status: 'running' });
    expect(videoStartAnswer({ ok: true, job })).toEqual({ ok: true, job });
    expect(videoStartAnswer({ ok: false, error: 'x' })).toEqual({ ok: false, error: 'x' });
    expect(videoStartAnswer({ ok: true, queued: true })).toEqual({
      ok: false,
      error: VIDEOS_QUEUED,
    });
    expect(videoStartAnswer({ ok: true, already: 'running' })).toEqual({
      ok: false,
      error: VIDEOS_RUNNING,
    });
    expect(videoStartAnswer({ ok: true, already: 'queued' })).toEqual({
      ok: false,
      error: VIDEOS_WAITING,
    });
  });

  it('tells the window which spaces of a project wait and which are copied', async () => {
    const { l, told } = lane();
    await l.start(copy(['i1']));
    await l.start(copy(['i2']));
    expect(l.lane(TANK)).toEqual({ running: ['i1'], waiting: ['i2'] });
    expect(l.lane('c:\\projects\\TANK')).toEqual({ running: ['i1'], waiting: ['i2'] });
    expect(told.at(-1)).toEqual({ project: TANK, running: ['i1'], waiting: ['i2'] });
    await l.settled(ended({ id: 'v1', pipeline: 'flyability.videos', status: 'done' }));
    expect(told.at(-1)).toEqual({ project: TANK, running: ['i2'], waiting: [] });
    await l.settled(ended({ id: 'v2', pipeline: 'flyability.videos', status: 'done' }));
    expect(told.at(-1)).toEqual({ project: TANK, running: [], waiting: [] });
  });
});

describe('the copy jobs that waited outlive a close of the app (C2)', () => {
  it('the line is kept on disk and goes on, in order, after a restart', async () => {
    const d = disk();
    const before = lane({ memo: d.store });
    await before.l.startUp([]);
    await before.l.start(copy(['i1']));
    await before.l.start(copy(['i2']));
    await before.l.start(copy(['i3'], 'D:/x', 'C:/projects/other'));
    await settle();
    expect(d.now()?.line).toEqual([
      { project: TANK, src: 'D:/export', inspections: ['i1'], resume: 'v1' },
      { project: TANK, src: 'D:/export', inspections: ['i2'] },
      { project: 'C:/projects/other', src: 'D:/x', inspections: ['i3'] },
    ]);
    // the app closes: v1 is interrupted
    const after = lane({ memo: d.store });
    const resumed = await after.l.startUp([
      record({ id: 'v1', pipeline: 'flyability.videos', status: 'interrupted' }),
    ]);
    expect(after.started).toEqual([{ resume: 'v1' }]);
    expect(after.l.state().waiting).toEqual([
      { project: TANK, src: 'D:/export', inspections: ['i2'] },
      { project: 'C:/projects/other', src: 'D:/x', inspections: ['i3'] },
    ]);
    // what the restart notice says goes on, by project
    expect(resumed).toEqual([
      { project: TANK, inspections: ['i1', 'i2'] },
      { project: 'C:/projects/other', inspections: ['i3'] },
    ]);
  });

  it('every interrupted copy job goes on, oldest first, unless a newer one covers it', async () => {
    const { l, started } = lane();
    await l.startUp([
      record({
        id: 'a',
        pipeline: 'flyability.videos',
        status: 'interrupted',
        params: { src: 'D:/e', inspections: ['i1'] },
        createdAt: '2026-11-29T09:00:00.000Z',
      }),
      record({
        id: 'b',
        pipeline: 'flyability.videos',
        status: 'interrupted',
        params: { src: 'D:/f', inspections: ['i2'] },
        createdAt: '2026-11-29T10:00:00.000Z',
      }),
      // covered by b, which is newer and copies the same space
      record({
        id: 'c',
        pipeline: 'flyability.videos',
        status: 'interrupted',
        params: { src: 'D:/f', inspections: ['i2'] },
        createdAt: '2026-11-29T08:00:00.000Z',
      }),
    ]);
    await l.settled(ended({ id: 'v1', pipeline: 'flyability.videos', status: 'done' }));
    expect(started).toEqual([{ resume: 'a' }, { resume: 'b' }]);
  });

  it('a waiting copy of a deleted project does not come back; a cancelled job stays', async () => {
    const d = disk();
    const before = lane({ memo: d.store });
    await before.l.startUp([]);
    await before.l.start(copy(['i1']));
    await before.l.start(copy(['i2'], 'D:/x', 'C:/projects/gone'));
    await settle();
    const after = lane({ memo: d.store, gone: ['C:/projects/gone'] });
    const resumed = await after.l.startUp([
      record({ id: 'v1', pipeline: 'flyability.videos', status: 'cancelled' }),
    ]);
    expect(after.started).toEqual([]);
    expect(resumed).toEqual([]);
  });
});

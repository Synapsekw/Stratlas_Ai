import type { IpcRequest, JobRecord } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { inspectorLane, type LaneMemo, type LaneMemoStore } from './inspectorLane';

/*
 * The app closed with an Inspector import running and others waiting in the line (30 Nov 2026).
 * Before, the running one was listed as Interrupted in Processing and the waiting ones vanished:
 * main tidied their empty spaces on start and said nothing. Now the line is kept on disk, and the
 * restart turns it into one notice per project: what was interrupted, what waited and did not
 * start (with the choices to import it again), shown once.
 */

type Req = IpcRequest<'jobs:start'>;
const req = (src: string, project = 'E:/p', extra: Record<string, unknown> = {}): Req => ({
  pipeline: 'flyability.import',
  project,
  params: { src, inspections: [{ id: `i-${src}`, ...extra }], severityModel: {}, spaces: {} },
});
type Rec = Pick<JobRecord, 'id' | 'pipeline' | 'project' | 'status'>;
const rec = (id: string, status: JobRecord['status'], project = 'E:/p'): Rec => ({
  id,
  pipeline: 'flyability.import',
  project,
  status,
});

/** The file on disk, shared by the lanes of two app runs; `log` orders saves against tidies. */
function disk() {
  let saved: LaneMemo | undefined;
  const log: string[] = [];
  const store: LaneMemoStore = {
    load: () => Promise.resolve(saved ?? { line: [], notices: [] }),
    save: (m) => {
      saved = JSON.parse(JSON.stringify(m)) as LaneMemo;
      log.push(`save ${String(m.line.length)} ${String(m.notices.length)}`);
      return Promise.resolve();
    },
  };
  return { store, log, now: () => saved };
}

function run(
  d: ReturnType<typeof disk>,
  opts: { gone?: string[]; names?: Record<string, string> } = {},
) {
  let n = 0;
  const tidied: string[] = [];
  const lane = inspectorLane({
    start: (r) => {
      n++;
      const project = 'project' in r ? r.project : 'E:/p';
      return Promise.resolve({
        ok: true as const,
        job: { id: `job-${String(n)}`, status: 'starting', project } as unknown as JobRecord,
      });
    },
    busy: () => Promise.resolve(false),
    tidy: (project) => {
      tidied.push(project);
      d.log.push(`tidy ${project}`);
      return Promise.resolve({ removed: [], changed: false });
    },
    memo: d.store,
    exists: (p) => Promise.resolve(!(opts.gone ?? []).includes(p)),
    spaceNames: () => Promise.resolve(new Map(Object.entries(opts.names ?? {}))),
  });
  return { lane, tidied };
}

/** A run of the app that started with nothing kept from before. */
async function opened(d: ReturnType<typeof disk>) {
  const r = run(d);
  await r.lane.startUp([]);
  return r;
}

/** Let the queued saves run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('inspectorLane after a restart', () => {
  it('a waiting import is not dropped in silence: the restart names it with the interrupted one', async () => {
    const d = disk();
    const before = await opened(d);
    await before.lane.start(req('A', 'E:/p', { flights: ['f1'] }));
    await before.lane.start(req('B', 'E:/p', { videos: false }));
    await before.lane.start(req('C'));
    await settle();
    // the line on disk: A running (job-1), B and C waiting
    expect(d.now()?.line.map((e) => [e.src, e.jobId])).toEqual([
      ['A', 'job-1'],
      ['B', undefined],
      ['C', undefined],
    ]);
    // the app closes; it opens again: job-1 is interrupted now
    const after = run(d, { names: { 'i-A': 'Chamber A', 'i-B': 'Chamber B' } });
    await after.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    const notice = await after.lane.takeNotice('E:/p');
    expect(notice).toEqual({
      project: 'E:/p',
      interrupted: [{ jobId: 'job-1', name: 'Chamber A' }],
      waiting: [
        {
          src: 'B',
          name: 'Chamber B',
          inspections: [{ id: 'i-B', videos: false, space: 'Chamber B' }],
          missing: false,
        },
        { src: 'C', name: 'C', inspections: [{ id: 'i-C' }], missing: false },
      ],
    });
  });

  it('the empty spaces are tidied only after the record that feeds the notice is written', async () => {
    const d = disk();
    const before = await opened(d);
    await before.lane.start(req('A'));
    await before.lane.start(req('B'));
    await settle();
    d.log.length = 0;
    const after = run(d);
    await after.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    expect(d.log).toEqual(['save 0 1', 'tidy E:/p']);
  });

  it('shows once: taken, it is gone from disk and the next restart has none', async () => {
    const d = disk();
    const before = await opened(d);
    await before.lane.start(req('A'));
    await before.lane.start(req('B'));
    await settle();
    const after = run(d);
    await after.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    expect(await after.lane.takeNotice('e:\\P')).not.toBeNull();
    expect(await after.lane.takeNotice('E:/p')).toBeNull();
    await settle();
    expect(d.now()?.notices).toEqual([]);
    const third = run(d);
    await third.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    expect(await third.lane.takeNotice('E:/p')).toBeNull();
  });

  it('a notice not taken yet (its project was not opened) waits for the next run', async () => {
    const d = disk();
    const before = await opened(d);
    await before.lane.start(req('A'));
    await before.lane.start(req('B'));
    await settle();
    await run(d).lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    const third = run(d);
    await third.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    expect((await third.lane.takeNotice('E:/p'))?.waiting.map((w) => w.src)).toEqual(['B']);
  });

  it('a restart with nothing interrupted shows nothing', async () => {
    const d = disk();
    const after = run(d);
    await after.lane.startUp([rec('job-1', 'done')] as JobRecord[]);
    expect(await after.lane.takeNotice('E:/p')).toBeNull();
    // the import that ran had ended just before the close, and nothing waited
    const before = await opened(d);
    await before.lane.start(req('A'));
    await settle();
    const again = run(d);
    await again.lane.startUp([rec('job-1', 'done')] as JobRecord[]);
    expect(await again.lane.takeNotice('E:/p')).toBeNull();
  });

  it('names an export folder that is gone; a deleted project has no notice', async () => {
    const d = disk();
    const before = await opened(d);
    await before.lane.start(req('A'));
    await before.lane.start(req('B'));
    await before.lane.start(req('D', 'E:/q'));
    await settle();
    const after = run(d, { gone: ['B', 'E:/q'] });
    await after.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    expect((await after.lane.takeNotice('E:/p'))?.waiting).toEqual([
      { src: 'B', name: 'B', inspections: [{ id: 'i-B' }], missing: true },
    ]);
    expect(await after.lane.takeNotice('E:/q')).toBeNull();
  });

  it('several projects: one notice each; a project deleted later loses its notice', async () => {
    const d = disk();
    const before = await opened(d);
    await before.lane.start(req('A'));
    await before.lane.start(req('B'));
    await before.lane.start(req('D', 'E:/q'));
    await settle();
    const after = run(d);
    await after.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[]);
    // E:/q has no interrupted import, only a waiting one
    await after.lane.forgetProject('E:/p');
    expect(await after.lane.takeNotice('E:/p')).toBeNull();
    expect(await after.lane.takeNotice('E:/q')).toEqual({
      project: 'E:/q',
      interrupted: [],
      waiting: [{ src: 'D', name: 'D', inspections: [{ id: 'i-D' }], missing: false }],
    });
    // the tidy reaches a project whose import only waited (it has no job record)
    expect(after.tidied).toContain('E:/q');
  });

  it('a resume that waited in line is named with the interrupted ones', async () => {
    const d = disk();
    let n = 0;
    const lane = inspectorLane({
      start: () =>
        Promise.resolve({
          ok: true as const,
          job: { id: `job-${String(++n)}`, status: 'starting' } as unknown as JobRecord,
        }),
      busy: () => Promise.resolve(false),
      memo: d.store,
      record: (id) =>
        id === 'old'
          ? { project: 'E:/p', params: { src: 'R', inspections: [{ id: 'R' }] } }
          : undefined,
    });
    await lane.startUp([]);
    await lane.start(req('A'));
    await lane.start({ resume: 'old' });
    await settle();
    const after = run(d);
    await after.lane.startUp([rec('job-1', 'interrupted'), rec('old', 'failed')] as JobRecord[]);
    expect(await after.lane.takeNotice('E:/p')).toEqual({
      project: 'E:/p',
      interrupted: [
        { jobId: 'job-1', name: 'A' },
        { jobId: 'old', name: 'R' },
      ],
      waiting: [],
    });
  });

  it('names the spaces whose flight videos go on after the restart, in the same notice', async () => {
    const d = disk();
    const before = await opened(d);
    await before.lane.start(req('A'));
    await before.lane.start(req('B'));
    await settle();
    const after = run(d, {
      names: { 'i-A': 'Chamber A', v1: 'Tank 1', v3: 'Tank 3', v4: 'Tank 4' },
      gone: ['E:/gone'],
    });
    await after.lane.startUp([rec('job-1', 'interrupted')] as JobRecord[], {
      videos: Promise.resolve([
        { project: 'E:/p', inspections: ['v1', 'v2'] },
        { project: 'E:/q', inspections: ['v3'] },
        // a project deleted since says nothing
        { project: 'E:/gone', inspections: ['v4'] },
      ]),
    });
    expect(await after.lane.takeNotice('E:/p')).toMatchObject({
      interrupted: [{ jobId: 'job-1', name: 'Chamber A' }],
      // a space with no name in the project (deleted meanwhile) is not named
      videos: ['Tank 1'],
    });
    // a project with only videos going on has a notice too
    expect(await after.lane.takeNotice('E:/q')).toEqual({
      project: 'E:/q',
      interrupted: [],
      waiting: [],
      videos: ['Tank 3'],
    });
    expect(await after.lane.takeNotice('E:/gone')).toBeNull();
  });
});

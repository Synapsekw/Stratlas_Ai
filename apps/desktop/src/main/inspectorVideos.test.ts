import type { IpcRequest, JobEvent, JobRecord } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import {
  dropCopiesOfRemovedSpaces,
  filmedInspections,
  inspectorVideoLane,
  listedInspections,
} from './inspectorVideos';

type Start = IpcRequest<'jobs:start'>;

function record(over: Partial<JobRecord>): JobRecord {
  return {
    id: 'j1',
    pipeline: 'flyability.import',
    project: 'C:/projects/tank',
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

function lane(refuse: (req: Start) => string | null = () => null) {
  const started: Start[] = [];
  const logged: string[] = [];
  let n = 0;
  const l = inspectorVideoLane({
    start: (req) => {
      started.push(req);
      const error = refuse(req);
      if (error !== null) return Promise.resolve({ ok: false as const, error });
      n += 1;
      return Promise.resolve({
        ok: true as const,
        job: record({ id: `v${String(n)}`, pipeline: 'flyability.videos', status: 'running' }),
      });
    },
    log: (line) => logged.push(line),
  });
  return { l, started, logged };
}

describe('the flight videos of an Inspector import', () => {
  it('start when the import ends well, for the inspections whose videos were not left out', async () => {
    const { l, started } = lane();
    await l.settled(
      ended({
        params: { src: 'D:/export', inspections: [{ id: 'i1' }, { id: 'i2', videos: false }] },
      }),
    );
    expect(started).toEqual([
      {
        pipeline: 'flyability.videos',
        project: 'C:/projects/tank',
        params: { src: 'D:/export', inspections: ['i1'] },
      },
    ]);
  });

  it('do not start after an import that failed, was cancelled or left every video out', async () => {
    const { l, started } = lane();
    await l.settled(ended({ status: 'failed' }));
    await l.settled(ended({ status: 'cancelled' }));
    await l.settled(ended({ status: 'running' }));
    await l.settled(
      ended({ params: { src: 'D:/export', inspections: [{ id: 'i1', videos: false }] } }),
    );
    await l.settled(ended({ pipeline: 'pointcloud.to_copc' }));
    expect(started).toEqual([]);
  });

  it('are copied one job at a time, and two imports of one export wait as one job', async () => {
    const { l, started } = lane();
    await l.settled(ended({ id: 'j1' }));
    await l.settled(ended({ id: 'j2', params: { src: 'D:/export', inspections: [{ id: 'i2' }] } }));
    await l.settled(ended({ id: 'j3', params: { src: 'D:/export', inspections: [{ id: 'i3' }] } }));
    await l.settled(ended({ id: 'j4', project: 'C:/projects/other' }));
    expect(started).toHaveLength(1);
    expect(l.state().waiting).toEqual([
      { project: 'C:/projects/tank', src: 'D:/export', inspections: ['i2', 'i3'] },
      { project: 'C:/projects/other', src: 'D:/export', inspections: ['i1'] },
    ]);
    // another copy job ending does not move the line; the running one does, whatever its end
    await l.settled(ended({ id: 'x9', pipeline: 'flyability.videos', status: 'done' }));
    expect(started).toHaveLength(1);
    await l.settled(ended({ id: 'v1', pipeline: 'flyability.videos', status: 'cancelled' }));
    expect(started).toHaveLength(2);
    expect(started[1]).toMatchObject({ params: { inspections: ['i2', 'i3'] } });
    await l.settled(ended({ id: 'v2', pipeline: 'flyability.videos', status: 'done' }));
    expect(started[2]).toMatchObject({ project: 'C:/projects/other' });
    expect(l.state()).toEqual({ waiting: [], running: 'v3' });
  });

  it('a start that is refused is logged and the next one has its turn', async () => {
    const { l, started, logged } = lane((req) =>
      'project' in req && req.project.endsWith('tank') ? 'no processing tools' : null,
    );
    await l.settled(ended({ id: 'j1' }));
    expect(logged).toEqual([
      'The flight videos of C:/projects/tank were not started: no processing tools',
    ]);
    await l.settled(ended({ id: 'j2', project: 'C:/projects/other' }));
    expect(started).toHaveLength(2);
    expect(l.state().running).toBe('v1');
  });

  it('on app start the newest copy job the closing interrupted goes on, and no other', async () => {
    const { l, started } = lane();
    await l.startUp([
      record({ id: 'v1', pipeline: 'flyability.videos', status: 'interrupted' }),
      record({
        id: 'v2',
        pipeline: 'flyability.videos',
        status: 'interrupted',
        createdAt: '2026-11-29T11:00:00.000Z',
      }),
      // cancelled by the person: it stays as it is
      record({
        id: 'v3',
        pipeline: 'flyability.videos',
        status: 'cancelled',
        project: 'C:/projects/other',
      }),
      record({ id: 'j9', status: 'interrupted' }),
    ]);
    expect(started).toEqual([{ resume: 'v2' }]);
  });

  it('the videos of a deleted space that still wait are not prepared', async () => {
    const { l, started } = lane();
    await l.settled(ended({ id: 'j1' }));
    await l.settled(
      ended({ id: 'j2', params: { src: 'D:/export', inspections: [{ id: 'i2' }, { id: 'i3' }] } }),
    );
    await l.settled(ended({ id: 'j3', params: { src: 'D:/other', inspections: [{ id: 'i4' }] } }));
    await l.settled(ended({ id: 'j4', project: 'C:/projects/other' }));
    // the spaces of i3 and i4 were deleted: the project still lists the spaces of i1 and i2
    // (the folder is told apart as the job index does, whatever its case and slashes)
    expect(l.spacesLeft('c:\\projects\\TANK', new Set(['i1', 'i2']))).toBe(2);
    expect(l.state().waiting).toEqual([
      { project: 'C:/projects/tank', src: 'D:/export', inspections: ['i2'] },
      // another project's line is not touched
      { project: 'C:/projects/other', src: 'D:/export', inspections: ['i1'] },
    ]);
    expect(l.spacesLeft('C:/projects/tank', new Set(['i1', 'i2']))).toBe(0);
    await l.settled(ended({ id: 'v1', pipeline: 'flyability.videos', status: 'done' }));
    expect(started[1]).toMatchObject({ params: { src: 'D:/export', inspections: ['i2'] } });
  });

  it('a removal that took a space drops the copies that wait for it, and no other removal does', async () => {
    const waitingFor = async () => {
      const { l } = lane();
      await l.settled(ended({ id: 'j1' }));
      await l.settled(
        ended({
          id: 'j2',
          params: { src: 'D:/export', inspections: [{ id: 'i2' }, { id: 'i3' }] },
        }),
      );
      return l;
    };
    const space = (inspectionId: string) => ({ source: { kind: 'flyability', inspectionId } });
    // what the project lists after the removal: the space of i3 is gone
    const manifest = { spaces: [space('i1'), space('i2')] };
    const took = { ok: true as const, plan: { spaces: ['fly-i3'] }, manifest };

    const l = await waitingFor();
    expect(dropCopiesOfRemovedSpaces(took, 'C:/projects/tank', l)).toBe(1);
    expect(l.state().waiting).toEqual([
      { project: 'C:/projects/tank', src: 'D:/export', inspections: ['i2'] },
    ]);

    // a removal that failed, one that took no space, and a project without a folder: nothing
    for (const [done, root] of [
      [{ ok: false as const, error: 'refused' }, 'C:/projects/tank'],
      [{ ok: true as const, plan: { spaces: [] }, manifest }, 'C:/projects/tank'],
      [{ ok: true as const, plan: {}, manifest }, 'C:/projects/tank'],
      [took, undefined],
    ] as const) {
      const kept = await waitingFor();
      expect(dropCopiesOfRemovedSpaces(done, root, kept)).toBe(0);
      expect(kept.state().waiting).toEqual([
        { project: 'C:/projects/tank', src: 'D:/export', inspections: ['i2', 'i3'] },
      ]);
    }
  });

  it('names the inspections the listed spaces of a project were made for', () => {
    expect(
      listedInspections({
        spaces: [
          { source: { kind: 'flyability', inspectionId: 'i1' } },
          { source: undefined },
          {},
          { source: { kind: 'flyability', inspectionId: 'i2' } },
        ],
      }),
    ).toEqual(new Set(['i1', 'i2']));
    expect(listedInspections({})).toEqual(new Set());
  });

  it('reads the inspections of an import whose videos are brought', () => {
    expect(
      filmedInspections({ inspections: [{ id: 'a' }, { id: 'b', videos: false }, 7] }),
    ).toEqual(['a']);
    expect(filmedInspections({})).toEqual([]);
  });
});

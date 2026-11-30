import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LaneMemo } from './inspectorLane';
import { inspectorLaneMemo, videoLaneMemo } from './inspectorLaneMemo';

const dirs: string[] = [];
const fileIn = () => {
  const dir = mkdtempSync(join(tmpdir(), 'lane-memo-'));
  dirs.push(dir);
  return join(dir, 'inspector-lane.json');
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const memo: LaneMemo = {
  line: [
    { project: 'E:/p', src: 'E:/x/A', inspections: [{ id: 'a', flights: ['f'] }], jobId: 'j1' },
    { project: 'E:/p', src: 'E:/x/B', inspections: [{ id: 'b', videos: false }] },
  ],
  notices: [
    {
      project: 'E:/q',
      interrupted: [{ jobId: 'j0', name: 'Tank' }],
      waiting: [{ src: 'E:/x/C', name: 'C', inspections: [{ id: 'c' }], missing: false }],
    },
  ],
};

describe('inspectorLaneMemo', () => {
  it('reads back what it wrote, async and as the app quits', async () => {
    const file = fileIn();
    const store = inspectorLaneMemo(file);
    await store.save(memo);
    expect(await store.load()).toEqual(memo);
    store.saveSync({ line: [], notices: [] });
    expect(await store.load()).toEqual({ line: [], notices: [] });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ line: [], notices: [] });
  });

  it('no file, or one that cannot be read, is an empty record', async () => {
    const file = fileIn();
    expect(await inspectorLaneMemo(file).load()).toEqual({ line: [], notices: [] });
    writeFileSync(file, '{ not json', 'utf8');
    expect(await inspectorLaneMemo(file).load()).toEqual({ line: [], notices: [] });
  });

  it('keeps the flight video line the same way', async () => {
    const file = fileIn();
    const store = videoLaneMemo(file);
    expect(await store.load()).toEqual({ line: [] });
    const line = [
      { project: 'E:/p', src: 'E:/x/A', inspections: ['a'], resume: 'v1' },
      { project: 'E:/p', src: 'E:/x/B', inspections: ['b', 'c'] },
    ];
    await store.save({ line });
    expect(await store.load()).toEqual({ line });
    writeFileSync(file, JSON.stringify({ line: [line[1], { project: 'E:/p' }] }), 'utf8');
    expect(await store.load()).toEqual({ line: [line[1]] });
    store.saveSync({ line: [] });
    expect(await store.load()).toEqual({ line: [] });
  });

  it('leaves out an entry that does not read as one, and keeps the rest', async () => {
    const file = fileIn();
    writeFileSync(
      file,
      JSON.stringify({ line: [memo.line[1], { project: 3 }], notices: [{ project: 'E:/q' }] }),
      'utf8',
    );
    expect(await inspectorLaneMemo(file).load()).toEqual({ line: [memo.line[1]], notices: [] });
  });
});

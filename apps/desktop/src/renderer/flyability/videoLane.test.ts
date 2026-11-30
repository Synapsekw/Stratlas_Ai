// @vitest-environment jsdom
import { ProjectManifest, type JobRecord } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectVideoLane, copyStateOf, laneAt, noteVideoLane } from './videoLane';

const ROOT = 'E:/projects/tank';
const job = (over: Partial<JobRecord>): JobRecord => ({
  id: 'v1',
  pipeline: 'flyability.videos',
  project: ROOT,
  params: { src: 'D:/e', inspections: ['a'] },
  status: 'running',
  progress: 0.2,
  steps: [],
  artifacts: [],
  createdAt: '2026-11-30T10:00:00Z',
  updatedAt: '2026-11-30T10:00:00Z',
  ...over,
});

afterEach(() => {
  noteVideoLane(ROOT, { waiting: [], running: [] });
  workspace.getState().closeProject();
  delete (window as { aio?: unknown }).aio;
});

describe("the window's view of main's flight video lane", () => {
  it("reads where a space's copies stand: its own job, main's line, or neither (C1, C5)", () => {
    const none = { waiting: [], running: [] };
    expect(copyStateOf([job({})], none, ROOT, 'a')).toBe('running');
    // another space's job, or another project's, is not this space's
    expect(copyStateOf([job({})], none, ROOT, 'b')).toBeNull();
    expect(copyStateOf([job({ project: 'E:/other' })], none, ROOT, 'a')).toBeNull();
    expect(copyStateOf([job({ status: 'done' })], none, ROOT, 'a')).toBeNull();
    expect(copyStateOf([], { waiting: ['b'], running: ['a'] }, ROOT, 'a')).toBe('running');
    expect(copyStateOf([], { waiting: ['b'], running: ['a'] }, ROOT, 'b')).toBe('queued');
    expect(copyStateOf([job({})], none, ROOT, undefined)).toBeNull();
  });

  it('keeps what main said, by project folder however it is written', () => {
    noteVideoLane('e:\\projects\\TANK\\', { waiting: ['b'], running: ['a'] });
    expect(laneAt(ROOT)).toEqual({ waiting: ['b'], running: ['a'] });
    noteVideoLane(ROOT, { waiting: [], running: [] });
    expect(laneAt(ROOT)).toEqual({ waiting: [], running: [] });
  });

  it('asks main when a project opens and follows its events', async () => {
    let listener: ((e: unknown) => void) | undefined;
    const invoke = vi.fn(() => Promise.resolve({ waiting: ['c'], running: [] }));
    (window as { aio?: unknown }).aio = {
      invoke,
      on: (_e: string, l: (e: unknown) => void) => {
        listener = l;
        return () => undefined;
      },
    };
    const off = connectVideoLane();
    workspace.getState().openProject({
      id: 'p1',
      root: ROOT,
      manifest: ProjectManifest.parse({
        schema: 'aio.project/1',
        id: 'p1',
        name: 'Tank',
        crs: { epsg: 32640 },
        origin: [0, 0, 0],
        captures: [],
        severityModels: [],
        classCatalogues: [],
        layers: [],
      }),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(invoke).toHaveBeenCalledWith('builder:videoLane', { projectId: 'p1' });
    expect(laneAt(ROOT)).toEqual({ waiting: ['c'], running: [] });
    listener?.({ project: ROOT, waiting: [], running: ['c'] });
    expect(laneAt(ROOT)).toEqual({ waiting: [], running: ['c'] });
    off();
  });
});

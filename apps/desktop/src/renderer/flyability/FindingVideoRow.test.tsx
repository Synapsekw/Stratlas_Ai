// @vitest-environment jsdom
import { ProjectManifest, type Issue, type JobRecord } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Answer =
  | { ok: true; state: 'started' | 'queued' | 'running' | 'waiting' | 'cancelled' }
  | { ok: false; error: string };
const h = vi.hoisted(() => {
  const state = {
    missing: new Set<string>(),
    pkg: null as { header: { excludedLayers: string[] } } | null,
    jobs: [] as unknown[],
    openVideoAt: vi.fn<(layer: unknown, t: number) => boolean>(() => true),
    start: vi.fn<(req: unknown) => Promise<string | null>>(() => Promise.resolve(null)),
    answer: { ok: true, state: 'started' } as Answer,
    call: vi.fn<(channel: string, req: unknown) => Promise<unknown>>(),
  };
  state.call.mockImplementation(() => Promise.resolve({ ok: true, value: state.answer }));
  return state;
});
vi.mock('../inspectionReview/availability', () => ({
  useInspectionAvailability: () => ({ unavailableVideos: h.missing }),
}));
vi.mock('../shell', () => ({
  useShell: (pick: (s: typeof h) => unknown) => pick(h),
  useJobs: (pick: (s: { jobs: unknown[] }) => unknown) => pick({ jobs: h.jobs }),
  jobs: { getState: () => ({ jobs: h.jobs, start: h.start }) },
  bridge: { call: h.call },
}));
vi.mock('./videoOpen', () => ({ openVideoAt: h.openVideoAt }));

import { FindingVideoRow, momentClock } from './FindingVideoRow';
import { copyEnded } from './videoAt';
import { noteVideoLane } from './videoLane';
import { copyJob, retryVideos, sourceOf } from './videoRetry';
import { clearToasts, toastQueue } from '@aio/ui';

const ROOT = 'E:/projects/tank';
const FLIGHT = 'f1f1f1f1-0000-4000-8000-000000000001';
const LAYER = 'fly-aaaaaaaa-f1f1f1f1-video';
type State = 'waiting' | 'ready' | 'failed' | 'gone' | 'space';

const manifest = (state: State, withLayer: boolean) =>
  ProjectManifest.parse({
    schema: 'aio.project/1',
    id: 'p1',
    name: 'Tank',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [],
    severityModels: [],
    classCatalogues: [],
    spaces: [
      {
        id: 'fly-aaaaaaaa',
        name: 'Tank 1',
        crs: { local: 'flyability' },
        origin: [0, 0, 0],
        source: {
          kind: 'flyability',
          inspectionId: 'insp-a',
          summary: {
            at: '2026-11-29T10:00:00Z',
            clouds: { flights: 1, merged: 1 },
            flightLines: 1,
            findings: { total: 1, unrated: 0, unplaced: 0, differ: 0 },
            pictures: { original: 1, annotated: 1, thermal: 0 },
            videos: {
              main: 1,
              thermal: 0,
              bytes: 10,
              missing: 0,
              copies: [{ flight: FLIGHT, kind: 'main', layer: LAYER, state }],
            },
            leftOut: {
              poisWithoutSnapshot: 0,
              adjustedPictures: 0,
              cameraFrames: 0,
              thumbnails: 0,
              invalidPoses: 0,
            },
          },
        },
      },
    ],
    layers: withLayer
      ? [
          {
            kind: 'video',
            id: LAYER,
            name: 'Flight #1 video',
            src: { path: 'video/flyability/fly-aaaaaaaa/f1f1f1f1.mp4' },
            flight: { src: { path: 'imports/f.flight.json' }, startUtcMs: 1000 },
            lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
            space: 'fly-aaaaaaaa',
          },
        ]
      : [],
  });

const issue = {
  id: 'fly-1',
  external: {
    source: 'flyability',
    poi: 'p1',
    snapshots: ['s1'],
    flight: FLIGHT,
    wallDistanceM: null,
    hitDistanceM: null,
    locationCheck: 'unchecked',
    video: { layer: LAYER, t: 99.4 },
  },
} as unknown as Issue;

const job = (over: Partial<JobRecord>): JobRecord => ({
  id: 'v1',
  pipeline: 'flyability.videos',
  project: ROOT,
  params: { src: 'D:/export', inspections: ['insp-a'] },
  status: 'running',
  progress: 0.25,
  steps: [],
  artifacts: [],
  createdAt: '2026-11-29T10:00:00Z',
  updatedAt: '2026-11-29T10:00:00Z',
  ...over,
});

let root: Root | undefined;
let host: HTMLElement | undefined;
const show = (state: State, withLayer: boolean, shown: Issue = issue) => {
  workspace.getState().openProject({ id: 'p1', root: ROOT, manifest: manifest(state, withLayer) });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<FindingVideoRow issue={shown} />);
  });
};
const row = () => document.querySelector<HTMLElement>('[data-testid="fly-video-row"]');

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  h.jobs = [];
  h.pkg = null;
  h.missing.clear();
  h.answer = { ok: true, state: 'started' };
  noteVideoLane(ROOT, { waiting: [], running: [] });
  clearToasts();
  vi.clearAllMocks();
  workspace.getState().closeProject();
});

describe('the flight video on a finding card', () => {
  it('does not offer to play a missing project file even when its layer is ready', () => {
    h.missing.add(issue.id);
    show('ready', true);
    expect(row()?.getAttribute('data-state')).toBe('unavailable');
    expect(row()?.textContent).not.toContain('package');
    expect(row()?.querySelector('button')).toBeNull();
  });
  it('distinguishes a layer left out of a package from one that cannot be played', () => {
    h.pkg = { header: { excludedLayers: [LAYER] } };
    show('ready', false);
    expect(row()?.getAttribute('data-state')).toBe('omitted');
    expect(row()?.textContent).toBe('This flight video was left out of the package.');
    expect(row()?.querySelector('button')).toBeNull();
  });

  it.each(['ready', 'waiting', 'failed', 'gone', 'space'] as const)(
    'does not send the recipient to prepare an unavailable %s copy',
    (state) => {
      h.pkg = { header: { excludedLayers: [] } };
      show(state, false);
      expect(row()?.getAttribute('data-state')).toBe('unavailable');
      expect(row()?.textContent).toBe('This flight video is unavailable in the package.');
      expect(row()?.querySelector('button')).toBeNull();
    },
  );

  it('keeps the moment playable in a package that includes the video', () => {
    h.pkg = { header: { excludedLayers: ['other-video'] } };
    show('ready', true);
    act(() => {
      row()?.querySelector('button')?.click();
    });
    expect(h.openVideoAt).toHaveBeenCalledWith(expect.objectContaining({ id: LAYER }), 99.4);
  });

  it('offers Open in video with the moment once the copy is made, and opens it there', () => {
    show('ready', true);
    const button = document.querySelector<HTMLElement>('[data-testid="fly-video-open"]');
    expect(button?.textContent).toBe('Open in video1:39');
    act(() => {
      button?.click();
    });
    expect(h.openVideoAt).toHaveBeenCalledTimes(1);
    expect(h.openVideoAt.mock.calls[0]?.[0]).toMatchObject({ id: LAYER });
    expect(h.openVideoAt.mock.calls[0]?.[1]).toBe(99.4);
  });

  it('says the video is still being prepared while a copy job is at work', () => {
    h.jobs = [job({})];
    show('waiting', false);
    expect(row()?.textContent).toBe('The video of this flight is still being prepared.');
    expect(row()?.getAttribute('data-state')).toBe('preparing');
    expect(row()?.getAttribute('role')).toBe('status');
    expect(document.querySelector('[data-testid="fly-video-open"]')).toBeNull();
  });

  it.each([
    ['waiting', 'stopped', 'The video of this flight is not prepared yet. See What arrived.', null],
    ['failed', 'failed', 'The copy of the video of this flight could not be made.', 'warn'],
    [
      'gone',
      'gone',
      'The video of this flight was not copied: the export folder is no longer where it was.',
      'warn',
    ],
    [
      'space',
      'space',
      'The video of this flight was not copied: the drive has too little free room.',
      'warn',
    ],
  ] as const)('a copy that is %s reads as %s', (state, shown, text, tone) => {
    show(state, false);
    expect(row()?.textContent).toBe(text);
    expect(row()?.getAttribute('data-state')).toBe(shown);
    expect(row()?.getAttribute('data-tone')).toBe(tone);
  });

  it("another space's copy job does not make this finding's video read as prepared (C5)", () => {
    h.jobs = [job({ params: { src: 'D:/other', inspections: ['insp-b'] } })];
    show('waiting', false);
    expect(row()?.getAttribute('data-state')).toBe('stopped');
  });

  it("says the video waits its turn while the space's copies wait in the app's line", () => {
    noteVideoLane(ROOT, { waiting: ['insp-a'], running: [] });
    show('waiting', false);
    expect(row()?.getAttribute('data-state')).toBe('queued');
    expect(row()?.textContent).toBe(
      'The video of this flight waits for the videos of another space, then is prepared.',
    );
    expect(row()?.getAttribute('role')).toBe('status');
  });

  it('a copy that waits again never plays, though its layer is there (C4)', () => {
    show('waiting', true);
    expect(row()?.getAttribute('data-state')).toBe('stopped');
    expect(document.querySelector('[data-testid="fly-video-open"]')).toBeNull();
  });

  it('a finding with no moment says so and opens the video at its start (C9)', () => {
    const noMoment = {
      ...issue,
      external: { ...issue.external, video: undefined },
    } as unknown as Issue;
    show('ready', true, noMoment);
    expect(row()?.getAttribute('data-state')).toBe('nomoment');
    expect(row()?.textContent).toContain('When this finding was taken in the video is not known.');
    const button = document.querySelector<HTMLElement>('[data-testid="fly-video-open"]');
    expect(button?.textContent).toBe('Open the video at its start');
    act(() => {
      button?.click();
    });
    expect(h.openVideoAt.mock.calls[0]?.[0]).toMatchObject({ id: LAYER });
    expect(h.openVideoAt.mock.calls[0]?.[1]).toBe(0);
  });

  it('shows nothing on an issue that is no imported finding', () => {
    show('ready', true, { id: 'i1' } as unknown as Issue);
    expect(row()).toBeNull();
  });

  it('writes the moment as minutes and seconds', () => {
    expect([momentClock(0), momentClock(39), momentClock(231.77), momentClock(-2)]).toEqual([
      '0:00',
      '0:39',
      '3:51',
      '0:00',
    ]);
  });
});

describe('the copies of the flight videos', () => {
  it('a copy that ends inside its job is noticed, for the open project only', () => {
    const before = [job({ live: { detail: { label: 'Flight #1 video', done: 0, total: 2 } } })];
    const next = [
      job({ live: { detail: { label: 'Flight #1 thermal video', done: 1, total: 2 } } }),
    ];
    expect(copyEnded(before, next, ROOT)).toBe(true);
    expect(copyEnded(before, before, ROOT)).toBe(false);
    expect(copyEnded(before, next, 'E:/projects/other')).toBe(false);
    // the list of finished copies grew
    const listed = [job({ artifacts: [{ path: 'video/a.mp4', kind: 'file' }] })];
    expect(copyEnded([job({})], listed, ROOT)).toBe(true);
    // progress alone, or another pipeline, is no ended copy
    expect(copyEnded([job({})], [job({ progress: 0.9 })], ROOT)).toBe(false);
    expect(copyEnded([], [job({ pipeline: 'flyability.import' })], ROOT)).toBe(false);
  });

  it('finds the job at work and the export folder an inspection came from', () => {
    const list = [
      job({ id: 'v1', status: 'done' }),
      job({
        id: 'j2',
        pipeline: 'flyability.import',
        status: 'done',
        params: { src: 'D:/newer', inspections: [{ id: 'insp-a' }] },
        createdAt: '2026-11-29T12:00:00Z',
      }),
      job({
        id: 'j3',
        project: 'E:/projects/other',
        params: { src: 'D:/x', inspections: ['insp-a'] },
      }),
    ];
    expect(copyJob(list, ROOT)).toBeNull();
    expect(copyJob([job({ status: 'starting' })], ROOT)?.id).toBe('v1');
    expect(copyJob([job({ status: 'starting' })], ROOT, 'insp-a')?.id).toBe('v1');
    expect(copyJob([job({ status: 'starting' })], ROOT, 'insp-b')).toBeNull();
    expect(sourceOf(list, ROOT, 'insp-a')).toBe('D:/newer');
    expect(sourceOf(list, ROOT, 'insp-b')).toBeNull();
  });

  it('Prepare the videos asks main to prepare the inspection, and starts no job itself (C1)', async () => {
    workspace
      .getState()
      .openProject({ id: 'p1', root: ROOT, manifest: manifest('waiting', false) });
    const space = workspace.getState().project?.manifest.spaces?.[0];
    if (!space) throw new Error('fixture');
    h.jobs = [job({ status: 'cancelled' })];
    expect(await retryVideos(space)).toBe(true);
    expect(h.call).toHaveBeenCalledWith('builder:prepareVideos', {
      projectId: 'p1',
      src: 'D:/export',
      inspectionId: 'insp-a',
    });
    expect(h.start).not.toHaveBeenCalled();
    expect(toastQueue()).toEqual([]);
    // main answers that it waits, or that it was already in the line: said where it was clicked
    for (const [state, text] of [
      [
        'queued',
        'The videos of this space wait for the videos of another space, then are prepared.',
      ],
      ['running', 'The videos of this space are being prepared now.'],
      ['waiting', 'The videos of this space already wait their turn.'],
    ] as const) {
      clearToasts();
      h.answer = { ok: true, state };
      expect(await retryVideos(space)).toBe(true);
      expect(toastQueue().map((x) => [x.testId, x.message])).toEqual([['fly-videos-retry', text]]);
    }
    clearToasts();
    h.answer = { ok: false, error: 'no processing tools' };
    expect(await retryVideos(space)).toBe(false);
    expect(toastQueue()[0]?.message).toBe('The videos could not be prepared: no processing tools');
  });

  it("Prepare the videos asks nothing while the space's own copies are made or wait", async () => {
    workspace
      .getState()
      .openProject({ id: 'p1', root: ROOT, manifest: manifest('waiting', false) });
    const space = workspace.getState().project?.manifest.spaces?.[0];
    if (!space) throw new Error('fixture');
    h.jobs = [job({ status: 'running' })];
    expect(await retryVideos(space)).toBe(true);
    expect(h.call).not.toHaveBeenCalled();
    expect(toastQueue()[0]?.message).toBe('The videos of this space are being prepared now.');
    // another space's job at work: this space's videos are asked for (C5)
    h.jobs = [
      job({ status: 'running', params: { src: 'D:/x', inspections: ['insp-b'] } }),
      job({ id: 'v0', status: 'done' }),
    ];
    expect(await retryVideos(space)).toBe(true);
    expect(h.call).toHaveBeenCalledTimes(1);
    // waiting in main's line
    h.call.mockClear();
    noteVideoLane(ROOT, { waiting: ['insp-a'], running: [] });
    expect(await retryVideos(space)).toBe(true);
    expect(h.call).not.toHaveBeenCalled();
  });

  it('Prepare the videos asks main also when no job names the export: a moved project (2 Dec 2026)', async () => {
    workspace
      .getState()
      .openProject({ id: 'p1', root: ROOT, manifest: manifest('waiting', false) });
    const space = workspace.getState().project?.manifest.spaces?.[0];
    if (!space) throw new Error('fixture');
    // the jobs name the project's old folder, or are gone: main reads the project's own record
    h.jobs = [job({ status: 'cancelled', project: 'D:/old place/tank' })];
    expect(await retryVideos(space)).toBe(true);
    expect(h.call).toHaveBeenCalledWith('builder:prepareVideos', {
      projectId: 'p1',
      inspectionId: 'insp-a',
    });
    // the person closed the folder picker: nothing started, nothing said
    clearToasts();
    h.answer = { ok: true, state: 'cancelled' };
    expect(await retryVideos(space)).toBe(false);
    expect(toastQueue()).toEqual([]);
    // another export picked: main's plain words are said where it was clicked
    h.answer = {
      ok: false,
      error: 'This folder holds another export, not the one this space was imported from.',
    };
    expect(await retryVideos(space)).toBe(false);
    expect(toastQueue()[0]?.message).toBe(
      'The videos could not be prepared: This folder holds another export, not the one this space was imported from.',
    );
  });

  it('Prepare the videos works the same after the space was renamed', async () => {
    const m = manifest('waiting', false);
    const renamed = {
      ...m,
      spaces: (m.spaces ?? []).map((sp) => ({ ...sp, name: 'North tank' })),
    };
    workspace.getState().openProject({ id: 'p1', root: ROOT, manifest: renamed });
    const space = workspace.getState().project?.manifest.spaces?.[0];
    if (space?.name !== 'North tank') throw new Error('fixture');
    // the jobs name the inspection, never the space's name
    h.jobs = [job({ status: 'cancelled' })];
    expect(await retryVideos(space)).toBe(true);
    expect(h.call).toHaveBeenCalledWith('builder:prepareVideos', {
      projectId: 'p1',
      src: 'D:/export',
      inspectionId: 'insp-a',
    });
  });
});

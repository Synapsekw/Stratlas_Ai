import {
  ProjectManifest,
  type InspectorImportSummary,
  type Issue,
  type JobRecord,
} from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { clockAt, copyingVideos, findingInspection, standingCopies, videoMoment } from './videoAt';

const FLIGHT = 'f1f1f1f1-0000-4000-8000-000000000001';
const OTHER = 'f2f2f2f2-0000-4000-8000-000000000002';
const LAYER = 'fly-aaaaaaaa-f1f1f1f1-video';

type State = NonNullable<NonNullable<InspectorImportSummary['videos']>['copies']>[number]['state'];

function manifest(state: State | null, withLayer: boolean): ProjectManifest {
  const summary: InspectorImportSummary = {
    at: '2026-11-29T10:00:00Z',
    clouds: { flights: 1, merged: 1 },
    flightLines: 1,
    findings: { total: 1, unrated: 0, unplaced: 0, differ: 0 },
    pictures: { original: 1, annotated: 1, thermal: 0 },
    leftOut: {
      poisWithoutSnapshot: 0,
      adjustedPictures: 0,
      cameraFrames: 0,
      thumbnails: 0,
      invalidPoses: 0,
    },
    ...(state === null
      ? {}
      : {
          videos: {
            main: 1,
            thermal: 0,
            bytes: 10,
            missing: 0,
            copies: [{ flight: FLIGHT, kind: 'main', layer: LAYER, state }],
          },
        }),
  };
  return ProjectManifest.parse({
    schema: 'aio.project/1',
    id: 'p',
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
        source: { kind: 'flyability', inspectionId: 'aaaaaaaa', summary },
      },
    ],
    layers: withLayer
      ? [
          {
            kind: 'video',
            id: LAYER,
            name: 'Flight #1 video',
            src: { path: 'video/flyability/fly-aaaaaaaa/f1f1f1f1.mp4' },
            flight: { src: { path: 'imports/f.flight.json' }, startUtcMs: 1_732_600_030_000 },
            lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
            offsetMs: -29_000,
            space: 'fly-aaaaaaaa',
          },
        ]
      : [],
  });
}

const finding = (
  video: { layer: string; t: number } | null,
  flight = FLIGHT,
): Pick<Issue, 'external'> => ({
  external: {
    source: 'flyability',
    poi: 'p1',
    snapshots: ['s1'],
    flight,
    wallDistanceM: null,
    hitDistanceM: null,
    locationCheck: 'unchecked',
    ...(video ? { video } : {}),
  },
});

describe('a finding in its flight video', () => {
  it('opens at its moment once the copy is made', () => {
    const m = manifest('ready', true);
    const at = videoMoment(m, finding({ layer: LAYER, t: 39 }), false);
    expect(at).toMatchObject({ state: 'ready', t: 39 });
    if (at?.state !== 'ready') throw new Error('not ready');
    // second 39 of the video on the project's clock: the flight's start, the video's offset, 39 s
    expect(clockAt(at.layer, at.t)).toBe(1_732_600_030_000 - 29_000 + 39_000);
  });

  it('a renamed space changes nothing: the layer, the copies and the moment go by id', () => {
    const rename = (m: ProjectManifest): ProjectManifest => ({
      ...m,
      spaces: (m.spaces ?? []).map((sp) => ({ ...sp, name: 'North tank' })),
    });
    for (const [state, withLayer, copying] of [
      ['ready', true, false],
      ['waiting', false, true],
      ['waiting', false, false],
      ['failed', false, false],
    ] as const) {
      const m = manifest(state, withLayer);
      expect(rename(m).spaces?.[0]?.name).not.toBe(m.spaces?.[0]?.name);
      for (const f of [finding({ layer: LAYER, t: 39 }), finding(null)])
        expect(videoMoment(rename(m), f, copying)).toEqual(videoMoment(m, f, copying));
    }
  });

  it('says the copy is being prepared while a copy job is at work, and stopped while none is', () => {
    const m = manifest('waiting', false);
    expect(videoMoment(m, finding({ layer: LAYER, t: 39 }), true)).toEqual({ state: 'preparing' });
    expect(videoMoment(m, finding({ layer: LAYER, t: 39 }), false)).toEqual({ state: 'stopped' });
  });

  it.each(['failed', 'gone', 'space'] as const)('says so when the copy ended as %s', (state) => {
    expect(videoMoment(manifest(state, false), finding({ layer: LAYER, t: 39 }), true)).toEqual({
      state,
    });
  });

  it('a copy said to be ready whose video dataset was deleted reads as not prepared', () => {
    // the person deleted the video dataset: the summary still says ready, the layer is gone
    const m = manifest('ready', false);
    expect(videoMoment(m, finding({ layer: LAYER, t: 39 }), false)).toEqual({ state: 'stopped' });
    expect(videoMoment(m, finding({ layer: LAYER, t: 39 }), true)).toEqual({ state: 'preparing' });
    expect(videoMoment(m, finding(null), false)).toEqual({ state: 'stopped' });
    expect(standingCopies(m.spaces?.[0]?.source?.summary?.videos?.copies ?? [], new Set())).toEqual(
      [{ flight: FLIGHT, kind: 'main', layer: LAYER, state: 'waiting' }],
    );
    // with its layer the copy stands as written, and so does every state but ready
    const made = manifest('ready', true);
    const copies = made.spaces?.[0]?.source?.summary?.videos?.copies ?? [];
    expect(standingCopies(copies, new Set(made.layers.map((l) => l.id)))).toEqual(copies);
    for (const state of ['waiting', 'failed', 'gone', 'space'] as const)
      expect(
        standingCopies([{ flight: FLIGHT, kind: 'main', layer: LAYER, state }], new Set())[0]
          ?.state,
      ).toBe(state);
  });

  it('a copy that is not made never plays, even with its layer there (review C4)', () => {
    // the copy job writes the state and the layer in one write: a layer beside a copy that waits
    // is one whose original changed since (a re-import), not one about to be ready
    expect(videoMoment(manifest('waiting', true), finding({ layer: LAYER, t: 2 }), false)).toEqual({
      state: 'stopped',
    });
    expect(
      videoMoment(manifest('waiting', true), finding({ layer: LAYER, t: 2 }), 'running'),
    ).toEqual({ state: 'preparing' });
    for (const state of ['failed', 'gone', 'space'] as const)
      expect(videoMoment(manifest(state, true), finding({ layer: LAYER, t: 2 }), false)).toEqual({
        state,
      });
  });

  it('a stale copy: the finding names a layer that is gone and the copy waits again (C4)', () => {
    const m = manifest('waiting', false);
    expect(videoMoment(m, finding({ layer: LAYER, t: 2 }), 'running')).toEqual({
      state: 'preparing',
    });
    expect(videoMoment(m, finding({ layer: LAYER, t: 2 }), null)).toEqual({ state: 'stopped' });
  });

  it("says it waits its turn while the space's copies wait in the app's line", () => {
    const m = manifest('waiting', false);
    expect(videoMoment(m, finding({ layer: LAYER, t: 2 }), 'queued')).toEqual({ state: 'queued' });
    expect(videoMoment(m, finding(null), 'queued')).toEqual({ state: 'queued' });
  });

  it('a finding whose moment is unknown says so and opens the video at its start (C9)', () => {
    const at = videoMoment(manifest('ready', true), finding(null), false);
    expect(at).toMatchObject({ state: 'nomoment', layer: { id: LAYER } });
    // not made yet: where the copy stands, as for any finding
    expect(videoMoment(manifest('waiting', false), finding(null), 'running')).toEqual({
      state: 'preparing',
    });
  });

  it("knows the inspection whose space holds a finding's video", () => {
    expect(findingInspection(manifest('ready', true), finding({ layer: LAYER, t: 2 }))).toBe(
      'aaaaaaaa',
    );
    expect(findingInspection(manifest('ready', true), finding(null))).toBe('aaaaaaaa');
    expect(findingInspection(manifest('ready', true), finding(null, OTHER))).toBeUndefined();
    expect(findingInspection(manifest('ready', true), {})).toBeUndefined();
  });

  it('says none when the flight has no video, the videos were left out or the moment is unknown', () => {
    expect(videoMoment(manifest('ready', true), finding(null, OTHER), false)).toEqual({
      state: 'none',
    });
    expect(videoMoment(manifest(null, false), finding(null), false)).toEqual({ state: 'none' });
    // a finding made before the videos came, whose flight's copy still waits
    expect(videoMoment(manifest('waiting', false), finding(null), true)).toEqual({
      state: 'preparing',
    });
  });

  it('says nothing for an issue that is no imported finding, or names no flight', () => {
    expect(videoMoment(manifest('ready', true), {}, false)).toBeNull();
    const noFlight = finding(null);
    delete noFlight.external?.flight;
    expect(videoMoment(manifest('ready', true), noFlight, false)).toBeNull();
  });

  it('a copy job counts while it waits to start or runs, for its own project only', () => {
    const job = (over: Partial<JobRecord>): JobRecord => ({
      id: 'v1',
      pipeline: 'flyability.videos',
      project: 'C:\\Projects\\Tank',
      params: {},
      status: 'running',
      progress: 0.2,
      steps: [],
      artifacts: [],
      createdAt: '2026-11-29T10:00:00Z',
      updatedAt: '2026-11-29T10:00:00Z',
      ...over,
    });
    expect(copyingVideos([job({})], 'c:/projects/tank/')).toBe(true);
    expect(copyingVideos([job({ status: 'starting' })], 'C:/Projects/Tank')).toBe(true);
    expect(copyingVideos([job({ status: 'done' })], 'C:/Projects/Tank')).toBe(false);
    expect(copyingVideos([job({ status: 'cancelled' })], 'C:/Projects/Tank')).toBe(false);
    expect(copyingVideos([job({})], 'C:/Projects/Other')).toBe(false);
    expect(copyingVideos([job({ pipeline: 'flyability.import' })], 'C:/Projects/Tank')).toBe(false);
    // another space's copy job is not this space's (review C5)
    const mine = job({ params: { inspections: ['aaaaaaaa'] } });
    expect(copyingVideos([mine], 'C:/Projects/Tank', 'aaaaaaaa')).toBe(true);
    expect(copyingVideos([mine], 'C:/Projects/Tank', 'bbbbbbbb')).toBe(false);
    expect(
      copyingVideos(
        [job({ params: { inspections: [{ id: 'bbbbbbbb' }] } })],
        'C:/Projects/Tank',
        'bbbbbbbb',
      ),
    ).toBe(true);
  });
});

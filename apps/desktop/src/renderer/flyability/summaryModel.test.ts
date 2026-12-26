import { ProjectManifest, type InspectorImportSummary, type Space } from '@aio/schema';
import { t } from '@aio/ui';
import { describe, expect, it } from 'vitest';
import {
  arrivalState,
  countsList,
  hasImportSummary,
  spacesOfImport,
  splitCount,
  summaryView,
  sumSummaries,
} from './summaryModel';

const INSP_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const INSP_B = 'bbbbbbbb-0000-4000-8000-000000000002';

const summary: InspectorImportSummary = {
  at: '2026-11-29T10:00:00Z',
  clouds: { flights: 6, merged: 1 },
  flightLines: 6,
  flights: [
    { id: 'f-1', name: 'Flight 1', startedAt: '2026-11-20T08:00:00Z', durationS: 512 },
    { id: 'f-2', name: 'Flight 2' },
    { id: 'f-3', name: 'Flight 3', startedAt: '2026-11-20T09:30:00Z' },
  ],
  findings: { total: 95, unrated: 95, unplaced: 4, differ: 30 },
  pictures: { original: 95, annotated: 95, thermal: 93 },
  videos: { main: 9, thermal: 6, bytes: 3 * 1024 ** 3, missing: 1 },
  leftOut: {
    poisWithoutSnapshot: 13,
    adjustedPictures: 95,
    cameraFrames: 60,
    thumbnails: 95,
    invalidPoses: 1,
  },
};

const space = (id: string, inspectionId: string, s?: InspectorImportSummary): Space => ({
  id,
  name: `Space ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability', inspectionId, ...(s ? { summary: s } : {}) },
});

const nothing = {
  poisWithoutSnapshot: 0,
  adjustedPictures: 0,
  cameraFrames: 0,
  thumbnails: 0,
  invalidPoses: 0,
};

describe('summaryView', () => {
  it('the summary of a job’s result lists clouds, flight lines, findings, pictures and videos per space', () => {
    const v = summaryView({ ...space('s-a', INSP_A, summary), description: 'North tank' }, t);
    expect(v.known).toBe(true);
    expect(v.rows.map((r) => [r.kind, r.count, r.label])).toEqual([
      ['clouds', 7, '7 point clouds'],
      ['flightLines', 6, '6 flight lines'],
      ['findings', 95, '95 observations'],
      ['pictures', 283, '283 pictures'],
      ['videos', 15, '15 videos'],
    ]);
    const by = Object.fromEntries(v.rows.map((r) => [r.kind, r]));
    expect(by.pictures?.detail).toBe('95 original, 95 annotated, 93 thermal');
    expect(by.videos?.detail).toBe('9 main camera, 6 thermal, 3.0 GB');
    expect(by.clouds?.where).toBe(t('fly.summary.where.clouds'));
    expect(by.findings?.where).toBe(t('fly.summary.where.findings'));
    expect(v.description).toBe('North tank');
  });

  it('findings without a rating, without a point and at another distance are counted with where to set each', () => {
    const v = summaryView(space('s-a', INSP_A, summary), t);
    const findings = v.rows.find((r) => r.kind === 'findings');
    expect(findings?.notes).toEqual([
      t('fly.summary.unrated', { count: 95 }),
      t('fly.summary.unplaced', { count: 4 }),
      t('fly.summary.differ', { count: 30 }),
    ]);
    const clean = summaryView(
      space('s-a', INSP_A, {
        ...summary,
        findings: { total: 3, unrated: 0, unplaced: 0, differ: 0 },
      }),
      t,
    );
    expect(clean.rows.find((r) => r.kind === 'findings')?.notes).toEqual([]);
  });

  it('the distance note says what was counted and claims nothing of the other findings', () => {
    // `differ` counts the findings whose point cloud lies nearer than the drone's reading; most
    // findings are unchecked (a shorter or missing reading proves nothing), so no line may read
    // as if the rest had been checked and agree
    const note = t('fly.summary.differ', { count: 2 });
    expect(note).toBe(
      'For 2 observations the point cloud lies nearer than the distance the drone read. Look at the place of each in 3D. The reading does not confirm the place of the other observations.',
    );
    const v = summaryView(
      space('s-a', INSP_A, {
        ...summary,
        findings: { total: 95, unrated: 0, unplaced: 0, differ: 0 },
      }),
      t,
    );
    const said = JSON.stringify(v);
    expect(said).not.toMatch(/agree|checked|confirmed|match/i);
  });

  it('what was left out is named with its count', () => {
    const v = summaryView(space('s-a', INSP_A, summary), t);
    expect(v.leftOut).toEqual([
      '13 points of interest without a snapshot, counted for the whole export',
      '95 adjusted pictures: they repeat the originals',
      '60 camera frames: they repeat the originals',
      '95 thumbnails',
      '1 snapshot without a usable position: its observation has no place',
      'No video was found for 1 flight',
    ]);
    expect(v.nothingLeftOut).toBe(false);
  });

  it('an import that brought no video says so, and has no videos line', () => {
    const v = summaryView(space('s-a', INSP_A, { ...summary, videos: undefined }), t);
    expect(v.rows.map((r) => r.kind)).not.toContain('videos');
    expect(v.leftOut).toContain(t('fly.summary.noVideos'));
  });

  it('says that nothing was left out only when every count is zero and the videos came', () => {
    const all = {
      ...summary,
      leftOut: nothing,
      videos: { main: 2, thermal: 0, bytes: 10, missing: 0 },
    };
    expect(summaryView(space('s-a', INSP_A, all), t).nothingLeftOut).toBe(true);
    expect(summaryView(space('s-a', INSP_A, all), t).leftOut).toEqual([]);
    const noVideo = { ...all, videos: undefined };
    expect(summaryView(space('s-a', INSP_A, noVideo), t).nothingLeftOut).toBe(false);
  });

  it('lists the flights with the start, as a day and a UTC clock, and how long each flew', () => {
    const v = summaryView(space('s-a', INSP_A, summary), t);
    expect(v.flights).toEqual([
      'Flight 1, 20 Nov 2026, 08:00:00 UTC, flown for 8:32',
      'Flight 2',
      'Flight 3, 20 Nov 2026, 09:30:00 UTC',
    ]);
    const none = summaryView(space('s-a', INSP_A, { ...summary, flights: undefined }), t);
    expect(none.flights).toEqual([]);
  });

  it('the place of the point clouds does not name a merged one that did not arrive', () => {
    const v = summaryView(
      space('s-a', INSP_A, { ...summary, clouds: { flights: 2, merged: 0 } }),
      t,
    );
    const clouds = v.rows.find((r) => r.kind === 'clouds');
    expect(clouds?.count).toBe(2);
    // without a merged cloud every flight's cloud is shown (python flyability/pipeline.py)
    expect(clouds?.where).toBe(
      'Under Datasets. The export has no merged one, so the point cloud of every flight is shown.',
    );
    const merged = summaryView(space('s-a', INSP_A, summary), t);
    expect(merged.rows.find((r) => r.kind === 'clouds')?.where).toBe(
      'Under Datasets. Only the merged one is shown at first.',
    );
  });

  it('videos that were left out are said so, without a signal that one is on its way', () => {
    const v = summaryView(space('s-a', INSP_A, { ...summary, videos: undefined }), t, {
      copying: true,
    });
    expect(v.leftOut).toContain('No flight video was brought: they were left out of this import.');
    expect(v.videosPreparing).toBe(false);
    expect(v.videoLines).toEqual([]);
    expect(v.videosRetry).toBe(false);
    expect(v.nothingLeftOut).toBe(false);
  });

  const copies = (...states: ('waiting' | 'ready' | 'failed' | 'gone' | 'space')[]) =>
    space('s-a', INSP_A, {
      ...summary,
      videos: {
        main: states.length,
        thermal: 0,
        bytes: 1,
        missing: 0,
        copies: states.map((state, n) => ({
          flight: `f-${String(n)}`,
          kind: 'main' as const,
          layer: `s-a-f${String(n)}-video`,
          state,
        })),
      },
    });

  it('the videos read as being prepared, with how many are ready, while a copy job is at work', () => {
    const v = summaryView(copies('ready', 'waiting', 'waiting'), t, {
      copying: true,
      percent: 0.416,
    });
    expect(v.videosPreparing).toBe(true);
    expect(v.videoLines).toEqual([
      {
        state: 'preparing',
        warn: false,
        text: '1 of 3 videos are ready, and the copies are 42 % made. Each video plays once its copy is made.',
      },
    ]);
    // a job at work is not started again
    expect(v.videosRetry).toBe(false);
  });

  it('copies that wait while nothing makes them read as stopped, and can be prepared', () => {
    const v = summaryView(copies('ready', 'waiting'), t, { copying: false });
    expect(v.videosPreparing).toBe(false);
    expect(v.videoLines).toEqual([
      {
        state: 'stopped',
        warn: true,
        text: '1 video is not prepared yet, and nothing is preparing it now.',
      },
    ]);
    expect(v.videosRetry).toBe(true);
  });

  it('a copy that failed, an original that is gone and a drive without room are each said', () => {
    const v = summaryView(copies('ready', 'failed', 'gone', 'gone', 'space'), t);
    expect(v.videoLines.map((l) => [l.state, l.warn, l.text])).toEqual([
      ['failed', true, 'The copy of 1 video could not be made. The original stays in the export.'],
      [
        'gone',
        true,
        '2 videos were not copied: the export folder is no longer where it was. Connect it again, then prepare the videos.',
      ],
      [
        'space',
        true,
        '1 video was not copied: the drive of this project has too little free room. Free some room, then prepare the videos.',
      ],
    ]);
    expect(v.videosRetry).toBe(true);
  });

  it('a ready copy whose video dataset was deleted is not said to be ready', () => {
    const sp = copies('ready', 'ready', 'waiting');
    // the project holds the layer of the first copy only: the second was deleted by hand
    const layers = new Set(['s-a-f0-video']);
    const idle = summaryView(sp, t, { copying: false, layers });
    expect(idle.videoLines).toEqual([
      {
        state: 'stopped',
        warn: true,
        text: '2 videos are not prepared yet, and nothing is preparing them now.',
      },
    ]);
    expect(idle.videosRetry).toBe(true);
    const busy = summaryView(sp, t, { copying: true, percent: 0.5, layers });
    expect(busy.videoLines[0]?.text).toBe(
      '1 of 3 videos are ready, and the copies are 50 % made. Each video plays once its copy is made.',
    );
    // every ready copy has its layer: nothing to say
    expect(
      summaryView(copies('ready', 'ready'), t, {
        layers: new Set(['s-a-f0-video', 's-a-f1-video']),
      }).videoLines,
    ).toEqual([]);
    expect(summaryView(copies('ready', 'ready'), t, { layers: new Set() }).videosRetry).toBe(true);
  });

  it('every copy made: nothing is said and nothing is offered', () => {
    const v = summaryView(copies('ready', 'ready'), t, { copying: false });
    expect(v.videoLines).toEqual([]);
    expect(v.videosRetry).toBe(false);
    // a summary of a pack that recorded no copies claims nothing
    expect(summaryView(space('s-a', INSP_A, summary), t, { copying: true }).videoLines).toEqual([]);
  });

  it('an old project with no summary says only that nothing was recorded', () => {
    const v = summaryView(space('s-a', INSP_A), t);
    expect(v.known).toBe(false);
    expect(v.rows).toEqual([]);
    expect(v.leftOut).toEqual([]);
    expect(v.flights).toEqual([]);
    expect(v.nothingLeftOut).toBe(false);
    expect(v.videosPreparing).toBe(false);
  });

  it('a summary this build cannot read counts as absent', () => {
    const m = ProjectManifest.parse({
      schema: 'aio.project/1',
      id: 'p1',
      name: 'Tank survey',
      crs: { epsg: 32640 },
      origin: [0, 0, 0],
      captures: [],
      severityModels: [],
      classCatalogues: [],
      layers: [],
      spaces: [
        {
          ...space('s-a', INSP_A),
          source: { kind: 'flyability', inspectionId: INSP_A, summary: { at: 'yesterday' } },
        },
      ],
    });
    const read = m.spaces?.[0];
    if (!read) throw new Error('fixture');
    expect(summaryView(read, t).known).toBe(false);
    expect(hasImportSummary(read)).toBe(true);
  });
});

describe('hasImportSummary', () => {
  it('only a space that came from an Inspector import can have one', () => {
    expect(hasImportSummary(space('s-a', INSP_A))).toBe(true);
    // the project's own space has no source
    expect(hasImportSummary({})).toBe(false);
  });
});

describe('countsList', () => {
  it('names what arrived in one line, leaving out what did not', () => {
    expect(countsList(summary, t)).toBe(
      '7 point clouds, 6 flight lines, 95 observations, 283 pictures, 15 videos',
    );
    const few: InspectorImportSummary = {
      ...summary,
      clouds: { flights: 0, merged: 1 },
      flightLines: 0,
      findings: { total: 1, unrated: 0, unplaced: 0, differ: 0 },
      pictures: { original: 0, annotated: 0, thermal: 0 },
      videos: undefined,
    };
    expect(countsList(few, t)).toBe('1 point cloud, 1 observation');
  });

  it('adds up the spaces of one export', () => {
    const sum = sumSummaries([summary, { ...summary, videos: undefined }]);
    expect(sum && countsList(sum, t)).toBe(
      '14 point clouds, 12 flight lines, 190 observations, 566 pictures, 15 videos',
    );
    expect(sumSummaries([])).toBeNull();
  });

  it('the points of interest without a snapshot are the export’s: taken once, never added up', () => {
    // every space of an export carries the export's number (python flyability/export.py)
    const sum = sumSummaries([summary, summary, summary]);
    expect(sum?.leftOut.poisWithoutSnapshot).toBe(13);
    // what belongs to each space is added up
    expect(sum?.leftOut.adjustedPictures).toBe(285);
    expect(sum?.leftOut.invalidPoses).toBe(3);
  });
});

describe('splitCount', () => {
  it('parts the number from its words so the numbers can sit in one column', () => {
    expect(splitCount('7 point clouds', 7)).toEqual({ number: '7', words: 'point clouds' });
    // a language that does not lead with the number keeps its sentence whole
    expect(splitCount('Nuages : 7', 7)).toEqual({ number: '', words: 'Nuages : 7' });
  });
});

describe('spacesOfImport', () => {
  const m = ProjectManifest.parse({
    schema: 'aio.project/1',
    id: 'p1',
    name: 'Tank survey',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [],
    severityModels: [],
    classCatalogues: [],
    layers: [],
    spaces: [space('s-a', INSP_A), space('s-b', INSP_B), space('s-c', INSP_A)],
  });

  it('finds each inspection’s space: the one it was sent to, else the one that came from it', () => {
    expect(spacesOfImport(m, { inspections: [{ id: INSP_A }, { id: INSP_B }] })).toEqual([
      's-a',
      's-b',
    ]);
    expect(
      spacesOfImport(m, { inspections: [{ id: INSP_A }], spaces: { [INSP_A]: 's-c' } }),
    ).toEqual(['s-c']);
    expect(spacesOfImport(m, { inspections: [{ id: 'gone' }] })).toEqual([]);
    expect(spacesOfImport(m, {})).toEqual([]);
  });
});

describe('arrivalState', () => {
  const started = '2026-11-29T09:55:00Z';
  it('the counts of an import are its own: a summary older than the job is not shown as new', () => {
    const fresh = space('s-a', INSP_A, summary);
    expect(arrivalState(fresh, started, false)).toBe('fresh');
    const old = space('s-a', INSP_A, { ...summary, at: '2026-11-01T10:00:00Z' });
    // the manifest is still the one from before the import ended: wait for it
    expect(arrivalState(old, started, false)).toBe('waiting');
    expect(arrivalState(space('s-a', INSP_A), started, false)).toBe('waiting');
    // read again and still none of this import: it ran on tools that record none
    expect(arrivalState(space('s-a', INSP_A), started, true)).toBe('unknown');
    expect(arrivalState(old, started, true)).toBe('unknown');
    // a job without a start time: the summary on the space is taken
    expect(arrivalState(fresh, undefined, false)).toBe('fresh');
  });

  it('the summary is stamped in whole seconds at the import’s end, the job’s start in milliseconds', () => {
    // a first import that ends within the second it started in: its own summary is not missed
    const quick = space('s-a', INSP_A, { ...summary, at: '2026-11-29T09:55:00Z' });
    expect(arrivalState(quick, '2026-11-29T09:55:00.700Z', false)).toBe('fresh');
    expect(arrivalState(quick, '2026-11-29T09:55:00.700Z', true)).toBe('fresh');
    // a second import: the summary of the first one (ended before this job started) is never
    // shown as this run's, before the project is read again or after
    const earlier = space('s-a', INSP_A, { ...summary, at: '2026-11-29T09:54:59Z' });
    expect(arrivalState(earlier, '2026-11-29T09:55:00.700Z', false)).toBe('waiting');
    expect(arrivalState(earlier, '2026-11-29T09:55:00.700Z', true)).toBe('unknown');
    // and its own, written when it ended, is taken
    const later = space('s-a', INSP_A, { ...summary, at: '2026-11-29T09:58:12Z' });
    expect(arrivalState(later, '2026-11-29T09:55:00.700Z', true)).toBe('fresh');
  });
});

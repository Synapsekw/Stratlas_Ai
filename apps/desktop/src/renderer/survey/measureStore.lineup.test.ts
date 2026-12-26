// @vitest-environment jsdom
import type { ProjectManifest, SurveyMeasurement } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { beforeEach, describe, expect, it } from 'vitest';
import { copyToSurvey, editEvent, measureStore, setScope, startEditing } from './measureStore';

/** The second date is lined up 2 m east and 1 m south. */
const manifest: ProjectManifest = {
  schema: 'aio.project/1',
  id: 'two-dates',
  name: 'Two dates',
  crs: { epsg: 32640 },
  origin: [0, 0, 0],
  captures: [
    { id: 'jan', label: 'January', date: '2026-01-01' },
    {
      id: 'jun',
      label: 'June',
      date: '2026-06-01',
      lineUp: { eastM: 2, northM: -1, with: 'jan', at: '2026-10-16T08:00:00Z' },
    },
  ],
  layers: [],
  severityModels: [],
  classCatalogues: [],
};

const measurement = (id: string, scope: SurveyMeasurement['scope']): SurveyMeasurement => ({
  id,
  family: 'line',
  tool: 'distance',
  label: id,
  scope,
  points: [
    [100, 200, 5],
    [103, 204, 5],
  ],
  items: [],
  results: [],
  createdAt: '2026-10-11T00:00:00Z',
});

const stored = (id: string) => measureStore.getState().file.measurements.find((m) => m.id === id);

beforeEach(() => {
  workspace.getState().openProject({ id: 'two-dates', root: 'E:/t', manifest });
  measureStore.setState({
    readOnly: false,
    autosave: false,
    tool: null,
    draw: null,
    editing: null,
    selected: ['m-jun'],
    focus: 'm-jun',
    file: {
      schema: 'aio.measurements/1',
      measurements: [
        measurement('m-site', { kind: 'site' }),
        measurement('m-jun', { kind: 'survey', capture: 'jun' }),
      ],
    },
  });
});

describe('editing a measurement of a lined-up date', () => {
  it('edits in the drawn frame and saves a survey-scoped measurement without the shift', () => {
    startEditing();
    expect(measureStore.getState().editing?.points[0]).toEqual([102, 199, 5]);
    // the person types the drawn easting of the first vertex
    editEvent({ type: 'set', vertex: 0, coords: { e: 112 } });
    expect(stored('m-jun')?.points).toEqual([
      [110, 200, 5],
      [103, 204, 5],
    ]);
  });

  it('saves a site measurement as it is drawn', () => {
    measureStore.setState({ focus: 'm-site', selected: ['m-site'] });
    startEditing();
    expect(measureStore.getState().editing?.points[0]).toEqual([100, 200, 5]);
    editEvent({ type: 'set', vertex: 0, coords: { e: 112 } });
    expect(stored('m-site')?.points[0]).toEqual([112, 200, 5]);
  });
});

describe('moving a measurement to another scope', () => {
  it('keeps it where it is drawn when it moves to a lined-up date', () => {
    setScope('m-site', { kind: 'survey', capture: 'jun' });
    expect(stored('m-site')?.points).toEqual([
      [98, 201, 5],
      [101, 205, 5],
    ]);
  });

  it('marks the results stale when it rewrites the points, and leaves equal frames alone', () => {
    const result = { item: 'a', status: 'ok' } as never;
    const file = measureStore.getState().file;
    const jan = { ...measurement('m-jan', { kind: 'survey', capture: 'jan' }), results: [result] };
    measureStore.setState({
      file: {
        ...file,
        measurements: [
          ...file.measurements.map((m) => (m.id === 'm-site' ? { ...m, results: [result] } : m)),
          jan,
        ],
      },
    });
    setScope('m-site', { kind: 'survey', capture: 'jun' });
    expect(stored('m-site')?.results[0]?.status).toBe('stale');
    // a date without a shift and the site share one frame: nothing is rewritten
    const before = stored('m-jan');
    setScope('m-jan', { kind: 'site' });
    expect(stored('m-jan')?.points).toBe(before?.points);
    expect(stored('m-jan')?.results[0]?.status).toBe('ok');
  });

  it('keeps a copy where the original is drawn', () => {
    copyToSurvey('m-jun', 'jan');
    const copy = measureStore.getState().file.measurements.at(-1);
    expect(copy?.scope).toEqual({ kind: 'survey', capture: 'jan' });
    expect(copy?.points).toEqual([
      [102, 199, 5],
      [105, 203, 5],
    ]);
  });
});

describe('a custom base when its measurement changes scope', () => {
  const vertices = [
    { e: 100, n: 200, z: 4 },
    { e: 103, n: 204, offsetM: -0.5 },
    { e: 100, n: 204, z: 4 },
  ];
  const withBase = (id: string, scope: SurveyMeasurement['scope']): SurveyMeasurement => ({
    ...measurement(id, scope),
    items: [
      {
        id: 'a',
        from: { kind: 'custom', vertices },
        to: { kind: 'current' },
        useDeadband: false,
      },
    ],
  });
  const baseOf = (m: SurveyMeasurement | undefined) => {
    const from = m?.items[0]?.from;
    return from?.kind === 'custom' ? from.vertices : null;
  };
  beforeEach(() => {
    measureStore.setState({
      file: {
        schema: 'aio.measurements/1',
        measurements: [
          withBase('m-site', { kind: 'site' }),
          withBase('m-jun', { kind: 'survey', capture: 'jun' }),
        ],
      },
    });
  });

  it('stays under its polygon: saved in the new frame, heights and offsets kept', () => {
    setScope('m-site', { kind: 'survey', capture: 'jun' });
    expect(baseOf(stored('m-site'))).toEqual([
      { e: 98, n: 201, z: 4 },
      { e: 101, n: 205, offsetM: -0.5 },
      { e: 98, n: 205, z: 4 },
    ]);
  });

  it('a copy on another date carries it along', () => {
    copyToSurvey('m-jun', 'jan');
    const copy = measureStore.getState().file.measurements.at(-1);
    expect(baseOf(copy)?.[0]).toEqual({ e: 102, n: 199, z: 4 });
    // the original is left alone
    expect(baseOf(stored('m-jun'))).toEqual(vertices);
  });

  it('is not touched by a vertex edit or by a change between equal frames', () => {
    startEditing();
    editEvent({ type: 'set', vertex: 0, coords: { e: 112 } });
    expect(baseOf(stored('m-jun'))).toEqual(vertices);
    setScope('m-site', { kind: 'survey', capture: 'jan' });
    expect(baseOf(stored('m-site'))).toBe(vertices);
  });
});

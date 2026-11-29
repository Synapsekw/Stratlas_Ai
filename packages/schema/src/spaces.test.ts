import { describe, expect, test } from 'vitest';
import {
  Crs,
  DEFAULT_SPACE_ID,
  InspectorImportSummary,
  Issue,
  Layer,
  ProjectManifest,
  SurveyMeasurement,
  defaultSpaceId,
  isLocalCrs,
  isLocalFrame,
  isLocalSpace,
  layerFrame,
  layersOfSpace,
  spaceFrame,
  spaceOfIssue,
  spaceOfMeasurement,
  spacesOf,
  uniqueSpaceName,
} from './index';

const photos = (id: string, space?: string) => ({
  kind: 'photos' as const,
  id,
  name: id,
  items: [],
  ...(space ? { space } : {}),
});

const baseManifest = {
  schema: 'aio.project/1' as const,
  id: 'p1',
  name: 'Tank survey',
  crs: { epsg: 32636 },
  origin: [10, 20, 30] as [number, number, number],
  captures: [],
  layers: [photos('l1'), photos('l2')],
  severityModels: [],
  classCatalogues: [],
};

const localSpace = (id: string) => ({
  id,
  name: `Space ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability' as const, inspectionId: 'insp-1' },
});

const withSpaces = {
  ...baseManifest,
  layers: [photos('la', 's-a'), photos('lb', 's-b')],
  spaces: [localSpace('s-a'), localSpace('s-b')],
};
const withSpacesAndOneLooseLayer = { ...withSpaces, layers: [photos('lm'), ...withSpaces.layers] };

const issueOn = (layer: string) => ({
  id: 'i1',
  code: 'F01',
  classId: 'c',
  severityModelId: 's',
  severity: 1,
  status: 'draft',
  title: 't',
  note: '',
  author: 'a',
  createdAt: '2026-10-31T10:00:00Z',
  updatedAt: '2026-10-31T10:00:00Z',
  sightings: [
    {
      on: 'image',
      layer,
      photo: 'p',
      geom: { type: 'point', x: 0.5, y: 0.5 },
    },
  ],
  source: 'import',
});

describe('spaces', () => {
  test('an older project reads as one default space', () => {
    const m = ProjectManifest.parse(baseManifest);
    expect(spacesOf(m)).toEqual([{ id: 'main', name: m.name, crs: m.crs, origin: m.origin }]);
    expect(layersOfSpace(m, 'main')).toHaveLength(m.layers.length);
  });

  test('a project with spaces lists them and keeps layer.space on a round trip', () => {
    const m = ProjectManifest.parse(withSpaces);
    expect(spacesOf(m).map((s) => s.id)).toEqual(['s-a', 's-b']);
    expect(ProjectManifest.parse(JSON.parse(JSON.stringify(m))).layers[0]?.space).toBe('s-a');
  });

  test('main is listed last and is not the default when a listed space exists', () => {
    const m = ProjectManifest.parse(withSpacesAndOneLooseLayer);
    expect(spacesOf(m).map((s) => s.id)).toEqual(['s-a', 's-b', 'main']);
    expect(layersOfSpace(m, DEFAULT_SPACE_ID).map((l) => l.id)).toEqual(['lm']);
    expect(defaultSpaceId(m)).toBe('s-a');
    // every layer in a listed space: the first listed one
    expect(defaultSpaceId(ProjectManifest.parse(withSpaces))).toBe('s-a');
    // no listed space: the project's own
    expect(defaultSpaceId(ProjectManifest.parse(baseManifest))).toBe('main');
  });

  test('an issue whose layer is gone keeps its space', () => {
    const m = ProjectManifest.parse(withSpacesAndOneLooseLayer);
    const base = issueOn('gone');
    // the space recorded on it
    expect(spaceOfIssue(m, Issue.parse({ ...base, space: 's-b' }))).toBe('s-b');
    // a later sighting's layer comes before the recorded space
    const two = {
      ...base,
      space: 's-b',
      sightings: [...base.sightings, ...issueOn('la').sightings],
    };
    expect(spaceOfIssue(m, Issue.parse(two))).toBe('s-a');
    // a layer that exists wins over what was recorded
    expect(spaceOfIssue(m, Issue.parse({ ...issueOn('lb'), space: 's-a' }))).toBe('s-b');
    // a recorded space the project no longer lists reads as main
    expect(spaceOfIssue(m, Issue.parse({ ...base, space: 's-zz' }))).toBe('main');
    expect(Issue.safeParse({ ...base, space: '' }).success).toBe(false);
  });

  test('a local frame is local in a local project too', () => {
    const at = (m: ProjectManifest, id: string): Layer => {
      const l = m.layers.find((x) => x.id === id);
      if (!l) throw new Error(`no layer ${id}`);
      return l;
    };
    // a project made in the wizard: a map frame of its own, with local spaces
    const wizard = ProjectManifest.parse(withSpacesAndOneLooseLayer);
    expect(isLocalFrame(wizard, at(wizard, 'la'))).toBe(true);
    expect(isLocalFrame(wizard, at(wizard, 'lm'))).toBe(false);
    expect(isLocalSpace(wizard, 's-a')).toBe(true);
    expect(isLocalSpace(wizard, 'main')).toBe(false);
    expect(isLocalSpace(wizard, 'nope')).toBe(false);
    // a project made by a drop: its own frame is local as well
    const dropped = ProjectManifest.parse({
      ...withSpacesAndOneLooseLayer,
      crs: { local: 'site' },
    });
    expect(isLocalFrame(dropped, at(dropped, 'la'))).toBe(true);
    expect(isLocalFrame(dropped, at(dropped, 'lm'))).toBe(true);
    expect(isLocalSpace(dropped, 'main')).toBe(true);
    // a layer of a space the project does not list is read in the project's frame
    expect(isLocalFrame(wizard, { space: 's-zz' })).toBe(false);
    expect(isLocalFrame(dropped, { space: 's-zz' })).toBe(true);
    expect(isLocalCrs({ local: 'x' })).toBe(true);
    expect(isLocalCrs({ epsg: 32636 })).toBe(false);
    expect(isLocalCrs({ wkt: 'PROJCS[]' })).toBe(false);
  });

  test('a measurement carries an optional space, and one without it is in main', () => {
    const meas = {
      id: 'm1',
      family: 'line',
      tool: 'distance',
      label: 'Wall',
      scope: { kind: 'site' },
      points: [
        [0, 0, 0],
        [1, 0, 0],
      ],
      items: [],
      results: [],
      createdAt: '2026-11-29T10:00:00Z',
    };
    const old = SurveyMeasurement.parse(meas);
    expect(old.space).toBeUndefined();
    expect(spaceOfMeasurement(old)).toBe('main');
    const placed = SurveyMeasurement.parse({ ...meas, space: 's-a' });
    expect(spaceOfMeasurement(placed)).toBe('s-a');
    expect(SurveyMeasurement.safeParse({ ...meas, space: '' }).success).toBe(false);
  });

  test('a space keeps a description and what its import brought', () => {
    const summary = {
      at: '2026-11-29T10:00:00Z',
      clouds: { flights: 6, merged: 1 },
      flightLines: 6,
      flights: [{ id: 'f-1', name: 'Flight 1', startedAt: '2026-11-20T08:00:00Z', durationS: 512 }],
      findings: { total: 95, unrated: 95, unplaced: 4, differ: 30 },
      pictures: { original: 95, annotated: 95, thermal: 95 },
      videos: { main: 9, thermal: 6, bytes: 1024, missing: 0 },
      leftOut: {
        poisWithoutSnapshot: 13,
        adjustedPictures: 95,
        cameraFrames: 60,
        thumbnails: 95,
        invalidPoses: 0,
      },
    };
    const space = {
      ...localSpace('s-a'),
      description: 'North tank, after cleaning',
      source: { kind: 'flyability' as const, inspectionId: 'insp-1', summary },
    };
    const m = ProjectManifest.parse({ ...withSpaces, spaces: [space, localSpace('s-b')] });
    expect(m.spaces?.[0]?.description).toBe('North tank, after cleaning');
    expect(m.spaces?.[0]?.source?.summary).toEqual(summary);
    expect(InspectorImportSummary.parse(summary)).toEqual(summary);
    // the videos and the flight list are optional: an import that brought none
    const plain = { ...summary, videos: undefined, flights: undefined };
    expect(InspectorImportSummary.safeParse(plain).success).toBe(true);
    // a summary this build cannot read is dropped, never the project
    const odd = { ...space, source: { ...space.source, summary: { at: 'yesterday' } } };
    const read = ProjectManifest.parse({ ...withSpaces, spaces: [odd, localSpace('s-b')] });
    expect(read.spaces?.[0]?.source?.summary).toBeUndefined();
    expect(read.spaces?.[0]?.source?.inspectionId).toBe('insp-1');
  });

  test('an imported finding carries the moment of its flight video', () => {
    const external = {
      source: 'flyability',
      poi: 'poi-1',
      snapshots: ['snap-1'],
      wallDistanceM: 1.2,
      hitDistanceM: 1.3,
      locationCheck: 'agrees',
    };
    const withVideo = {
      ...issueOn('la'),
      external: { ...external, video: { layer: 'vid-1', t: 12.5 } },
    };
    expect(Issue.parse(withVideo).external?.video).toEqual({ layer: 'vid-1', t: 12.5 });
    expect(Issue.parse({ ...issueOn('la'), external }).external?.video).toBeUndefined();
    const before = { ...external, video: { layer: 'vid-1', t: -1 } };
    expect(Issue.safeParse({ ...issueOn('la'), external: before }).success).toBe(false);
  });

  test('a space name the project already has is made distinct', () => {
    expect(uniqueSpaceName('Tank 1', [])).toBe('Tank 1');
    expect(uniqueSpaceName('Tank 1', ['Tank 2'])).toBe('Tank 1');
    // the export folder's name in brackets first
    expect(uniqueSpaceName('Tank 1', ['Tank 1'], 'export-b')).toBe('Tank 1 (export-b)');
    // then a number
    expect(uniqueSpaceName('Tank 1', ['Tank 1', 'Tank 1 (export-b)'], 'export-b')).toBe(
      'Tank 1 (2)',
    );
    expect(uniqueSpaceName('Tank 1', ['Tank 1', 'Tank 1 (2)'])).toBe('Tank 1 (3)');
    // names are compared as a person reads them: case and outer blanks do not tell two apart
    expect(uniqueSpaceName(' tank 1 ', ['Tank 1'])).toBe('tank 1 (2)');
    // a folder that says nothing new is skipped
    expect(uniqueSpaceName('Tank 1', ['Tank 1'], 'Tank 1')).toBe('Tank 1 (2)');
    expect(uniqueSpaceName('Tank 1', ['Tank 1'], '  ')).toBe('Tank 1 (2)');
    // never longer than a space name may be
    const long = 'x'.repeat(200);
    const made = uniqueSpaceName(long, [long]);
    expect(made.length).toBeLessThanOrEqual(200);
    expect(made.endsWith(' (2)')).toBe(true);
    expect(uniqueSpaceName('', ['Space'])).toBe('Space (2)');
  });

  test('a local CRS parses and duplicate space ids are refused', () => {
    expect(Crs.parse({ local: 'inspection' })).toEqual({ local: 'inspection' });
    expect(Crs.safeParse({ local: '' }).success).toBe(false);
    const dup = { ...withSpaces, spaces: [localSpace('s-a'), localSpace('s-a')] };
    expect(ProjectManifest.safeParse(dup).success).toBe(false);
  });

  test('a listed space cannot take the id main', () => {
    const bad = { ...withSpaces, spaces: [localSpace('main')] };
    expect(ProjectManifest.safeParse(bad).success).toBe(false);
  });

  test('a flightline layer parses and an issue keeps external', () => {
    const fl = {
      kind: 'flightline',
      id: 'fl1',
      name: 'Flight 1',
      src: { path: 'imports/flyability/s-a/flight-1.pose.json' },
      flight: 'f-1',
      bootStartS: 12.5,
      space: 's-a',
    };
    expect(Layer.parse(fl).kind).toBe('flightline');
    const issue = {
      ...issueOn('la'),
      external: {
        source: 'flyability',
        poi: 'poi-1',
        snapshots: ['snap-1'],
        wallDistanceM: null,
        hitDistanceM: 0.4,
        locationCheck: 'no-hit',
      },
    };
    expect(Issue.parse(issue).external?.locationCheck).toBe('no-hit');
  });

  test('spaceOfIssue follows the first sighting layer, spaceFrame finds the frame', () => {
    const m = ProjectManifest.parse(withSpacesAndOneLooseLayer);
    expect(spaceOfIssue(m, Issue.parse(issueOn('lb')))).toBe('s-b');
    expect(spaceOfIssue(m, Issue.parse(issueOn('lm')))).toBe('main');
    expect(spaceOfIssue(m, Issue.parse(issueOn('gone')))).toBe('main');
    expect(spaceFrame(m, 's-a')).toEqual({ crs: { local: 'flyability' }, origin: [0, 0, 0] });
    expect(spaceFrame(m, 'main')).toEqual({ crs: m.crs, origin: m.origin });
    expect(spaceFrame(m, 'nope')).toBeNull();
    // main is not listed when every layer names a space
    expect(spaceFrame(ProjectManifest.parse(withSpaces), 'main')).toBeNull();
  });

  test("layerFrame is the frame of the layer's space, else the project's", () => {
    const m = ProjectManifest.parse(withSpacesAndOneLooseLayer);
    const layer = (id: string): Layer => {
      const l = m.layers.find((x) => x.id === id);
      if (!l) throw new Error(`no layer ${id}`);
      return l;
    };
    expect(layerFrame(m, layer('lb'))).toEqual({ crs: { local: 'flyability' }, origin: [0, 0, 0] });
    expect(layerFrame(m, layer('lm'))).toEqual({ crs: m.crs, origin: m.origin });
    // every layer in a listed space: there is no main, yet a stray layer still has a frame
    const all = ProjectManifest.parse(withSpaces);
    expect(layerFrame(all, { ...layer('lm') })).toEqual({ crs: all.crs, origin: all.origin });
  });
});

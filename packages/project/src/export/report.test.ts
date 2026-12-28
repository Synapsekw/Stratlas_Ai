import { toWgs84 } from '@aio/geo';
import { inspectionKind, type Issue } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { sampleIssues, sampleManifest } from './fixtures';
import {
  CSV_COLUMNS,
  flightName,
  geoJsonRefusal,
  isThermalPhoto,
  issueFrame,
  issueLocalPlace,
  issueLocation,
  issuesCsv,
  issuesGeoJson,
  issuesKitAssessment,
  LOCAL_CSV_COLUMNS,
  INSPECTION_CSV_COLUMNS,
  localPlaceText,
  parseCsv,
  reportModel,
  resolveReportBranding,
} from './index';
import {
  forPrint,
  SHORTENED_THERMAL,
  shortenedThermal,
  spacesIssues,
  spacesManifest,
} from './spaceFixtures';

const branding = resolveReportBranding(undefined, 'Quadrion AI');
const now = new Date('2026-11-29T12:00:00Z');
const model = (
  manifest = spacesManifest(),
  issues = spacesIssues(),
): ReturnType<typeof reportModel> =>
  reportModel(
    {
      manifest,
      issues: issues.map((i) => (inspectionKind(manifest, i) ? forPrint(i) : i)),
    },
    { branding, now },
  );

describe('inspection evidence in the two print models', () => {
  it('keeps a manually drawn room polygon on the full inspection photo path', () => {
    const issue = spacesIssues()[0];
    const image = issue?.sightings.find((s) => s.on === 'image');
    if (!issue || !image) throw new Error('Missing image fixture');
    const row = model(spacesManifest(), [
      {
        ...issue,
        source: 'human',
        external: undefined,
        inspectionReview: undefined,
        sightings: [
          {
            on: 'image',
            layer: image.layer,
            photo: 'snap-1',
            geom: {
              type: 'polygon',
              points: [
                [20, 20],
                [45, 20],
                [35, 65],
              ],
            },
          },
        ],
      },
    ]).rows[0];
    expect(row?.inspectionPhotos?.map((p) => p.photo)).toEqual(['snap-1']);
  });

  it('preserves the explicit lead, a missing selection and the order without re-including omitted photos', () => {
    const issue = spacesIssues()[0];
    if (!issue) throw new Error('fixture');
    const photos = ['snap-1-thermal', 'deleted', 'snap-1'].map((photo) => ({
      layer: 'photos-a',
      photo,
    }));
    const [row] = model(spacesManifest(), [
      { ...issue, inspectionReview: { photos, action: 'Check again in 3 days' } },
    ]).rows;
    expect(row?.photo?.photo).toBe('snap-1-thermal');
    expect(row?.photoCandidates?.map((p) => p.photo)).toEqual([
      'snap-1-thermal',
      'deleted',
      'snap-1',
    ]);
    expect(row?.inspectionPhotos?.[1]?.src).toBeNull();
    expect(row?.inspectionAction).toBe('Check again in 3 days');
    expect(row?.photoCount).toBe(3);
  });

  it('groups the original, marked and thermal photos on legacy findings only', () => {
    expect(model().rows[0]?.inspectionPhotos?.map((photo) => photo.kind)).toEqual([
      'original',
      'marked',
      'thermal',
    ]);
    expect(model(sampleManifest(), sampleIssues()).rows.every((r) => !r.inspectionPhotos)).toBe(
      true,
    );
  });
});

describe('the place of a finding in a local frame', () => {
  it('preserves location confidence and ranked alternatives for both reports', () => {
    const [first] = spacesIssues();
    if (!first?.external) throw new Error('fixture');
    const row = model().rows.find((r) => r.id === first.id);
    expect(row?.location?.locationCheck).toBe(first.external.locationCheck);
    expect(row?.photoCandidates?.[0]).toEqual(row?.photo);
    expect(row?.photoCandidates?.length).toBeGreaterThan(1);
  });
  it('prints the original hit distance of a correction without attributing it to the new pin in CSV', () => {
    const [issue] = spacesIssues();
    if (!issue?.external) throw new Error('fixture');
    issue.external.originalLocation = {
      layer: 'cloud-a',
      p: [1, 2, 3],
      locationCheck: 'unchecked',
      hitDistanceM: 1.8,
    };
    issue.external.locationCheck = 'moved';
    issue.external.hitDistanceM = null;
    const manifest = spacesManifest();
    expect(model(manifest, [issue]).rows[0]?.location).toMatchObject({
      locationCheck: 'moved',
      hitDistanceM: 1.8,
    });
    const [head, row] = parseCsv(issuesCsv({ manifest, issues: [issue] }));
    expect(row?.[head?.indexOf('hit_distance_m') ?? -1]).toBe('');
  });
  it('has no easting, northing, latitude or longitude', () => {
    const m = spacesManifest();
    for (const issue of spacesIssues()) expect(issueLocation(m, issue)).toBeNull();
  });

  it('is X, Y, Z in metres of its own space, read against that space origin', () => {
    const m = spacesManifest();
    const [f1, f2, f3] = spacesIssues();
    if (!f1 || !f2 || !f3) throw new Error('fixture');
    // x east, y up, z south in the scene: X = x, Y = -z, Z = y, from the space's origin
    expect(issueLocalPlace(m, f1)).toEqual({
      space: 'tank-a',
      name: 'Tank A',
      xyz: [1.5, 2.25, 4],
    });
    expect(issueLocalPlace(m, f2)).toEqual({ space: 'tank-b', name: 'Tank B', xyz: [11, 23, 7] });
    // no point on the cloud: no place
    expect(issueLocalPlace(m, f3)).toBeNull();
    expect(localPlaceText({ space: 'tank-b', name: 'Tank B', xyz: [11, 23, 7] })).toBe(
      'X 11.00, Y 23.00, Z 7.00 in the local frame of Tank B',
    );
  });

  it('is local in a project whose own frame is local too (made by a drop)', () => {
    const m = spacesManifest({ local: 'flyability' });
    const [f1] = spacesIssues();
    if (!f1) throw new Error('fixture');
    expect(issueLocation(m, f1)).toBeNull();
    expect(issueFrame(m, f1)).toMatchObject({ space: 'tank-a', name: 'Tank A', local: true });
    // an issue outside the spaces, in a local project: the project's own frame, by its name
    const loose = { ...f1, space: undefined, sightings: f1.sightings.slice(0, 1) };
    const bare = {
      ...m,
      spaces: undefined,
      layers: m.layers.map((l) => ({ ...l, space: undefined })),
    };
    expect(issueLocalPlace(bare, loose)?.name).toBe('Tank farm');
  });

  it('leaves a project with map coordinates as it was', () => {
    const m = sampleManifest();
    const pin = sampleIssues().find((i) => i.id === 'i-glass');
    if (!pin) throw new Error('fixture');
    expect(issueFrame(m, pin)).toMatchObject({ space: 'main', local: false });
    expect(issueLocalPlace(m, pin)).toBeNull();
    expect(issueLocation(m, pin)?.wgs84).not.toBeNull();
  });

  it('writes no grid coordinates and no latitude into the CSV or the kit file', () => {
    const ctx = { manifest: spacesManifest(), issues: spacesIssues() };
    const [head, ...rows] = parseCsv(issuesCsv(ctx));
    for (const col of ['easting', 'northing', 'height', 'lon', 'lat']) {
      const at = head?.indexOf(col) ?? -1;
      expect(at).toBeGreaterThan(-1);
      for (const r of rows) expect(r[at]).toBe('');
    }
    const kit = issuesKitAssessment(ctx);
    expect(kit.issues[0]?.position_crs).toBeNull();
    expect(kit.issues[0]?.position_local).toEqual([1.5, 4, -2.25]);
  });
});

describe('the issue register of a project with spaces', () => {
  it('two spaces give two groups, each under its name', () => {
    const r = model();
    expect(r.groups?.map((g) => [g.space, g.name, g.rows.map((x) => x.code)])).toEqual([
      ['tank-a', 'Tank A', ['F01', 'F03']],
      ['tank-b', 'Tank B', ['F02']],
    ]);
    expect(r.groups?.[0]).toMatchObject({
      local: true,
      main: false,
      description: 'Annual inspection of the roof plates.',
    });
    // the rows keep the register order (worst first), and each names its space
    expect(r.rows.map((x) => [x.code, x.space])).toEqual([
      ['F01', 'tank-a'],
      ['F02', 'tank-b'],
      ['F03', 'tank-a'],
    ]);
  });

  it('a local finding prints X, Y, Z and no latitude', () => {
    const r = model();
    const f2 = r.rows.find((x) => x.code === 'F02');
    expect(f2?.coords).toBe('X 11.00, Y 23.00, Z 7.00 in the local frame of Tank B');
    expect(f2?.local).toEqual({ space: 'tank-b', name: 'Tank B', xyz: [11, 23, 7] });
    for (const row of r.rows) {
      expect(row.wgs84).toBe('');
      expect(row.coords).not.toMatch(/\bE \d|\bN \d|EPSG|WGS84/);
    }
    // the 3D view still gets the scene position
    expect(f2?.position).toEqual([1, 2, -3]);
  });

  it('made for one space, it has that group alone', () => {
    const issues = spacesIssues().filter((i) => i.space === 'tank-b');
    const r = model(spacesManifest(), issues);
    expect(r.groups?.map((g) => g.name)).toEqual(['Tank B']);
    expect(r.total).toBe(1);
  });

  it('keeps a finding in its space when its layers are gone', () => {
    const m = spacesManifest();
    const bare = { ...m, layers: m.layers.filter((l) => l.id === 'cloud-a') };
    const r = model(bare, spacesIssues());
    expect(r.groups?.find((g) => g.space === 'tank-b')?.rows.map((x) => x.code)).toEqual(['F02']);
  });

  it('identifies confirmed imported findings with and without a point on the cloud', () => {
    const r = model();
    const by = new Map(r.rows.map((x) => [x.code, x]));
    expect(by.get('F01')).toMatchObject({ imported: true, severity: 3 });
    expect(by.get('F03')).toMatchObject({ imported: true, severity: 1, position: null });
    expect(by.get('F03')?.coords).toBe('');
  });

  it('names the flight by its flight line and gives the capture time', () => {
    const r = model();
    const by = new Map(r.rows.map((x) => [x.code, x]));
    expect(by.get('F01')?.flight).toEqual({ name: 'Flight 1', capturedAt: '2026-11-01T08:15:30Z' });
    // no flight line of that flight in the project: the id, shortened
    expect(by.get('F02')?.flight).toEqual({ name: 'flight-b', capturedAt: null });
    expect(by.get('F03')?.flight).toBeNull();
  });

  it('does not borrow a matching flight ID from a different inspection', () => {
    const m = spacesManifest();
    const other = spacesIssues()[1];
    const line = m.layers.find((l) => l.kind === 'flightline');
    if (!other?.external || line?.kind !== 'flightline') throw new Error('fixture');
    other.external.flight = line.flight;
    m.layers.push({ ...line, id: 'line-b1', space: 'tank-b', name: 'South pass' });
    expect(model(m, [other]).rows[0]?.flight?.name).toBe('South pass');
  });

  it('reads the flight name from the import summary when the flight line is gone', () => {
    const m = spacesManifest();
    const spaces = m.spaces?.map((s) =>
      s.id === 'tank-b' && s.source
        ? {
            ...s,
            source: {
              ...s.source,
              summary: {
                at: '2026-11-02T10:00:00Z',
                clouds: { flights: 1, merged: 1 },
                flightLines: 0,
                flights: [{ id: 'flight-b9', name: 'Shell course 2' }],
                findings: { total: 1, unrated: 1, unplaced: 0, differ: 0 },
                pictures: { original: 1, annotated: 1, thermal: 0 },
                leftOut: {
                  poisWithoutSnapshot: 0,
                  adjustedPictures: 0,
                  cameraFrames: 0,
                  thumbnails: 0,
                  invalidPoses: 0,
                },
              },
            },
          }
        : s,
    );
    const r = model({ ...m, spaces }, spacesIssues());
    expect(r.rows.find((x) => x.code === 'F02')?.flight?.name).toBe('Shell course 2');
  });
});

describe('the name of an Inspector flight', () => {
  // an import names the flight "Flight #1" and its flight line "Flight #1 path"
  const named = () => {
    const m = spacesManifest();
    const line = m.layers.find((l) => l.id === 'line-a1');
    if (line) line.name = 'Flight #1 path';
    const space = (m.spaces ?? []).find((s) => s.id === 'tank-a') as
      { source?: { summary?: { flights?: { id: string; name: string }[] } } } | undefined;
    if (space?.source?.summary)
      space.source.summary.flights = [{ id: 'flight-a1', name: 'Flight #1' }];
    else if (space?.source)
      space.source.summary = { flights: [{ id: 'flight-a1', name: 'Flight #1' }] };
    return m;
  };

  it('is the name the import recorded for the flight, not the name of its flight line', () => {
    expect(flightName(named(), 'flight-a1')).toBe('Flight #1');
  });

  it('is the flight line name when the import recorded none, and the id start without either', () => {
    expect(flightName(spacesManifest(), 'flight-a1')).toBe('Flight 1');
    expect(flightName(spacesManifest(), 'abcdef0123456789')).toBe('abcdef01');
  });
});

describe('the issue register of a project without spaces', () => {
  it('has one group, the project itself, and the coordinates it always printed', () => {
    const r = model(sampleManifest(), sampleIssues());
    expect(r.groups?.map((g) => [g.space, g.main, g.local, g.rows.length])).toEqual([
      ['main', true, false, r.rows.length],
    ]);
    expect(r.crs).toBe('EPSG:32639');
    const pin = r.rows.find((x) => x.code === 'D002');
    expect(pin?.coords).toMatch(/^E \d+\.\d\d, N \d+\.\d\d, H \d+\.\d\d \(EPSG:32639\)$/);
    expect(pin?.wgs84).toMatch(/\(WGS84\)$/);
    expect(pin?.local).toBeNull();
    expect(pin?.flight).toBeNull();
    expect(pin?.imported).toBe(false);
  });
});

/** The tanks project with one more cloud outside the spaces, and a finding on it (map frame). */
function mixed() {
  const m = spacesManifest();
  const [cloud] = m.layers;
  const [f1, ...rest] = spacesIssues();
  if (!f1 || !cloud) throw new Error('fixture');
  const loose = { ...cloud, id: 'loose' };
  delete loose.space;
  const outside: Issue = {
    ...f1,
    id: 'out',
    code: 'F09',
    sightings: [{ on: 'pointcloud', layer: 'loose', geom: { type: 'point3', p: [1, 2, 3] } }],
  };
  delete outside.space;
  return {
    manifest: { ...m, layers: [...m.layers, loose] },
    issues: [f1, ...rest, outside],
    outside,
  };
}

describe('the issues CSV of a project with local frames', () => {
  const cells = (ctx: Parameters<typeof issuesCsv>[0]) => {
    const [head, ...rows] = parseCsv(issuesCsv(ctx));
    if (!head) throw new Error('no header');
    return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  };

  it('exports the report classification even when class and workflow status are misleading', () => {
    const [one, two, three] = spacesIssues();
    if (!one || !two || !three) throw new Error('fixture');
    const rows = cells({
      manifest: spacesManifest(),
      issues: [
        forPrint(one),
        { ...two, status: 'approved' },
        { ...three, inspectionReview: { classification: 'reference' } },
      ],
    });
    expect(rows.map((row) => row.inspection_classification)).toEqual([
      'confirmed',
      'observation',
      'reference',
    ]);
  });

  it('exports a specific measurement photo only when included in this finding', () => {
    const [first] = spacesIssues();
    if (!first) throw new Error('fixture');
    const manifest = spacesManifest();
    const photo = { layer: 'photos-a', photo: 'snap-1-thermal' };
    const inspectionReview = { measurementId: 'ruler', measurementPhoto: photo };
    const result = (photos?: (typeof photo)[]) =>
      cells({
        manifest,
        issues: [{ ...first, inspectionReview: { ...inspectionReview, photos } }],
      })[0];
    expect(result()).toMatchObject({
      measurement_id: 'ruler',
      measurement_photo_layer: 'photos-a',
      measurement_photo_id: 'snap-1-thermal',
    });
    expect(result([{ ...photo, photo: 'snap-1' }])).toMatchObject({
      measurement_id: 'ruler',
      measurement_photo_layer: '',
      measurement_photo_id: '',
    });
  });
  it('carries the same physical reference and original distance check in print and the CSV', () => {
    const [first] = spacesIssues();
    if (!first) throw new Error('missing inspection finding');
    const locator = { component: 'Inlet pipe', landmark: '=ladder', station: 'Top, 4 m' };
    const issues = [{ ...first, inspectionReview: { locator, action: 'Recheck seal' } }];
    const manifest = spacesManifest();
    expect(model(manifest, issues).rows[0]).toMatchObject({ zone: locator.component, locator });
    expect(cells({ manifest, issues })[0]).toMatchObject({
      component: locator.component,
      zone: locator.component,
      landmark: "'=ladder",
      station: 'Top, 4 m',
      flight: 'Flight 1',
      captured_at: '2026-11-01T08:15:30Z',
      location_check: 'agrees',
      wall_distance_m: '0.800',
      hit_distance_m: '0.820',
      inspector_action: 'Recheck seal',
      photo_count: '3',
    });
  });

  it('marks a stale source in both print models and CSV without discarding the saved readings', () => {
    const [first] = spacesIssues();
    if (!first?.external) throw new Error('fixture');
    const issues = [{ ...first, external: { ...first.external, locationSourceChanged: true } }];
    const manifest = spacesManifest();
    expect(model(manifest, issues).rows[0]?.location?.locationSourceChanged).toBe(true);
    expect(cells({ manifest, issues })[0]).toMatchObject({
      location_check: 'source-changed',
      wall_distance_m: '0.800',
      hit_distance_m: '0.820',
      local_x: '1.500',
    });
  });

  it('writes X, Y, Z of a local finding under its own columns, named by its frame', () => {
    const ctx = { manifest: spacesManifest(), issues: spacesIssues() };
    const [head] = parseCsv(issuesCsv(ctx));
    // the columns every issues CSV has, then the local ones (new columns are only appended)
    expect(head).toEqual([...CSV_COLUMNS, ...LOCAL_CSV_COLUMNS, ...INSPECTION_CSV_COLUMNS]);
    expect(LOCAL_CSV_COLUMNS).toEqual(['local_x', 'local_y', 'local_z']);
    const by = new Map(cells(ctx).map((r) => [r.code, r]));
    expect(by.get('F01')).toMatchObject({
      crs: 'Local frame of Tank A',
      local_x: '1.500',
      local_y: '2.250',
      local_z: '4.000',
      easting: '',
      lat: '',
    });
    // read against tank B's own origin
    expect(by.get('F02')).toMatchObject({
      crs: 'Local frame of Tank B',
      local_x: '11.000',
      local_y: '23.000',
      local_z: '7.000',
    });
    // no point on the point cloud: the frame is named, the place stays empty
    expect(by.get('F03')).toMatchObject({ crs: 'Local frame of Tank A', local_x: '', local_z: '' });
  });

  it('keeps a negative local coordinate a number', () => {
    const [f1] = spacesIssues();
    if (!f1) throw new Error('fixture');
    const low: Issue = {
      ...f1,
      sightings: [{ on: 'pointcloud', layer: 'cloud-a', geom: { type: 'point3', p: [-1, -2, 3] } }],
    };
    expect(cells({ manifest: spacesManifest(), issues: [low] })[0]).toMatchObject({
      local_x: '-1.000',
      local_y: '-3.000',
      local_z: '-2.000',
    });
  });

  it('names the frame of a project that is local itself by the project', () => {
    const m = spacesManifest({ local: 'flyability' });
    const bare = {
      ...m,
      spaces: undefined,
      layers: m.layers.map((l) => ({ ...l, space: undefined })),
    };
    const [f1] = spacesIssues();
    if (!f1) throw new Error('fixture');
    const loose = { ...f1, space: undefined, sightings: f1.sightings.slice(0, 1) };
    expect(cells({ manifest: bare, issues: [loose] })[0]).toMatchObject({
      crs: 'Local frame of Tank farm',
      local_x: '245715.500',
    });
  });

  it('gives each row of a mixed project its own frame', () => {
    const { manifest, issues } = mixed();
    const by = new Map(cells({ manifest, issues }).map((r) => [r.code, r]));
    expect(by.get('F09')).toMatchObject({
      crs: 'EPSG:32639',
      easting: '245715.000',
      local_x: '',
      local_y: '',
      local_z: '',
    });
    expect(by.get('F09')?.lat).not.toBe('');
    expect(by.get('F01')?.crs).toBe('Local frame of Tank A');
  });

  it('leaves the file of a project with map coordinates byte for byte as it was', () => {
    const text = issuesCsv({ manifest: sampleManifest(), issues: sampleIssues() });
    const [head, ...rows] = parseCsv(text);
    expect(head).toEqual([...CSV_COLUMNS]);
    for (const r of rows) expect(r).toHaveLength(CSV_COLUMNS.length);
    expect(text).not.toContain('local');
    // a project with spaces and nothing to write yet has the plain header too
    expect(issuesCsv({ manifest: spacesManifest(), issues: [] })).toBe(
      issuesCsv({ manifest: sampleManifest(), issues: [] }),
    );
  });
});

describe('GeoJSON of a project with local frames', () => {
  it('is refused with the reason: a local frame has no latitude and longitude', () => {
    const ctx = { manifest: spacesManifest(), issues: spacesIssues() };
    expect(geoJsonRefusal(ctx)).toBe(
      'Needs map coordinates. Tank A and Tank B have their own frames.',
    );
    expect(() => issuesGeoJson(ctx)).toThrow('Needs map coordinates. Tank A and Tank B');
    const one = { ...ctx, issues: spacesIssues().filter((i) => i.space === 'tank-b') };
    expect(geoJsonRefusal(one)).toBe('Needs map coordinates. Tank B has its own frame.');
  });

  it('is refused for a mixed project too, naming the local spaces only', () => {
    const { manifest, issues, outside } = mixed();
    expect(geoJsonRefusal({ manifest, issues })).toBe(
      'Needs map coordinates. Tank A and Tank B have their own frames.',
    );
    // the finding outside the spaces alone has map coordinates
    expect(geoJsonRefusal({ manifest, issues: [outside] })).toBeNull();
    expect(issuesGeoJson({ manifest, issues: [outside] }).features).toHaveLength(1);
  });

  it('is refused before the first finding in a project that is local throughout', () => {
    // every layer lies in a local space: nothing of the project has map coordinates
    expect(geoJsonRefusal({ manifest: spacesManifest(), issues: [] })).toBe(
      'Needs map coordinates. Tank A and Tank B have their own frames.',
    );
    // a layer outside the spaces, in the project's own map frame: an empty file, as before
    expect(geoJsonRefusal({ manifest: mixed().manifest, issues: [] })).toBeNull();
    // unless the project's own frame is local as well
    const local = { ...mixed().manifest, crs: { local: 'flyability' } };
    expect(geoJsonRefusal({ manifest: local, issues: [] })).toBe(
      'Needs map coordinates. Tank A, Tank B and Tank farm have their own frames.',
    );
  });

  it('leaves a project with map coordinates as it was', () => {
    const ctx = { manifest: sampleManifest(), issues: sampleIssues() };
    expect(geoJsonRefusal(ctx)).toBeNull();
    const fc = issuesGeoJson(ctx);
    expect(fc.features.length).toBeGreaterThan(0);
    // no feature names a coordinate system of its own: the file's one is the project's
    for (const f of fc.features) expect(f.properties).not.toHaveProperty('crs');
  });

  it('is refused by the function itself for one local finding among map ones', () => {
    const { manifest, issues, outside } = mixed();
    const local = issues.find((i) => i.code === 'F02');
    if (!local) throw new Error('fixture');
    // called directly, with no window and no export job in front of it
    expect(() => issuesGeoJson({ manifest, issues: [outside, local] })).toThrow(
      'Needs map coordinates. Tank B has its own frame.',
    );
  });
});

describe('GeoJSON of a space in a map frame with its own origin', () => {
  const PROJECT_ORIGIN: [number, number, number] = [245714, 3179542, 100];
  const YARD_ORIGIN: [number, number, number] = [246714, 3180542, 40];
  /** A space on the map: `crs` its coordinate system, its files start at `YARD_ORIGIN`. */
  const yard = (crs: { epsg: number }) => {
    const base = spacesManifest();
    const manifest = {
      ...base,
      spaces: [
        ...(base.spaces ?? []).filter((s) => s.id === 'tank-a'),
        { id: 'yard', name: 'Yard', crs, origin: YARD_ORIGIN },
      ],
      layers: base.layers.map((l) => (l.id === 'cloud-b' ? { ...l, space: 'yard' } : l)),
    };
    const issue = spacesIssues().find((i) => i.code === 'F02');
    if (!issue) throw new Error('fixture');
    // F02 sits on cloud-b at [1, 2, -3]: 1 m east, 3 m north and 2 m up from the space's origin
    return { manifest, issue: { ...issue, space: 'yard' } };
  };
  const point = (fc: ReturnType<typeof issuesGeoJson>): number[] => {
    const g = fc.features[0]?.geometry;
    if (g?.type !== 'Point') throw new Error('expected a point');
    return g.coordinates;
  };

  it('reads the finding against the origin of its space, not the project', () => {
    const { manifest, issue } = yard({ epsg: 32639 });
    const fc = issuesGeoJson({ manifest, issues: [issue] });
    const [e, n, h] = [YARD_ORIGIN[0] + 1, YARD_ORIGIN[1] + 3, YARD_ORIGIN[2] + 2];
    const [lon, lat] = toWgs84([e, n, h], 32639);
    const at = point(fc);
    expect(at[0]).toBeCloseTo(lon, 8);
    expect(at[1]).toBeCloseTo(lat, 8);
    expect(at[2]).toBeCloseTo(h, 3);
    // and not where the project's origin would put it, a kilometre off
    const [wrongLon] = toWgs84([PROJECT_ORIGIN[0] + 1, PROJECT_ORIGIN[1] + 3, 0], 32639);
    expect(Math.abs((at[0] ?? 0) - wrongLon)).toBeGreaterThan(0.005);
    const props = fc.features[0]?.properties;
    expect(props?.easting).toBeCloseTo(e, 3);
    expect(props?.northing).toBeCloseTo(n, 3);
    expect(props?.height).toBeCloseTo(h, 3);
    // the same coordinate system as the project: the file's one line says it
    expect(props).not.toHaveProperty('crs');
  });

  it('reads the finding in the coordinate system of its space and names it', () => {
    const { manifest, issue } = yard({ epsg: 32640 });
    const fc = issuesGeoJson({ manifest, issues: [issue] });
    const [e, n, h] = [YARD_ORIGIN[0] + 1, YARD_ORIGIN[1] + 3, YARD_ORIGIN[2] + 2];
    const [lon, lat] = toWgs84([e, n, h], 32640);
    const at = point(fc);
    expect(at[0]).toBeCloseTo(lon, 8);
    expect(at[1]).toBeCloseTo(lat, 8);
    // the easting and northing are in the space's system, so the feature says which
    expect(fc.project.crs).toBe('EPSG:32639');
    expect(fc.features[0]?.properties.crs).toBe('EPSG:32640');
  });

  it('moves a lined-up date in the frame of the space', () => {
    const { manifest, issue } = yard({ epsg: 32639 });
    const shiftOf = (layer: string) => (layer === 'cloud-b' ? { eastM: 5, northM: 0 } : null);
    const still = point(issuesGeoJson({ manifest, issues: [issue] }));
    const moved = point(issuesGeoJson({ manifest, issues: [issue], shiftOf }));
    const [lon] = toWgs84([YARD_ORIGIN[0] + 6, YARD_ORIGIN[1] + 3, 0], 32639);
    expect(moved[0]).toBeCloseTo(lon, 8);
    expect(moved[0]).not.toBeCloseTo(still[0] ?? 0, 6);
  });
});

describe('the thermal picture of a finding', () => {
  it('is known by the mark on its photo record, whatever its id reads', () => {
    const { manifest, issues } = shortenedThermal();
    expect(SHORTENED_THERMAL.endsWith('-thermal')).toBe(false);
    expect(isThermalPhoto(manifest, 'photos-a', SHORTENED_THERMAL)).toBe(true);
    expect(isThermalPhoto(manifest, 'photos-a', 'snap-1')).toBe(false);
    expect(isThermalPhoto(manifest, 'photos-a', 'snap-1-annotated')).toBe(false);
    // the photo a report row shows says so too
    const [f1] = issues;
    if (!f1) throw new Error('fixture');
    const only = {
      ...f1,
      sightings: f1.sightings.filter((s) => s.on !== 'image' || s.photo === SHORTENED_THERMAL),
    };
    expect(model(manifest, [only]).rows[0]?.photo).toMatchObject({
      photo: SHORTENED_THERMAL,
      thermal: true,
    });
    expect(model(manifest, issues).rows[0]?.photo).toMatchObject({
      photo: 'snap-1',
      thermal: false,
    });
  });

  it('is known by its id in a project imported before the mark was written', () => {
    const m = spacesManifest();
    expect(isThermalPhoto(m, 'photos-a', 'snap-1-thermal')).toBe(true);
    expect(isThermalPhoto(m, 'photos-a', 'snap-1')).toBe(false);
    expect(isThermalPhoto(m, 'photos-a', 'snap-1-annotated')).toBe(false);
    expect(isThermalPhoto(m, 'photos-a', 'thermal-snap')).toBe(false);
    // also when its layer was removed since
    expect(isThermalPhoto(m, 'gone', 'snap-1-thermal')).toBe(true);
  });
});

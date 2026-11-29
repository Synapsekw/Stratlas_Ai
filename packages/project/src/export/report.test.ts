import { describe, expect, it } from 'vitest';
import { sampleIssues, sampleManifest } from './fixtures';
import {
  issueFrame,
  issueLocalPlace,
  issueLocation,
  issuesCsv,
  issuesKitAssessment,
  localPlaceText,
  parseCsv,
  reportModel,
  resolveReportBranding,
} from './index';
import { spacesIssues, spacesManifest } from './spaceFixtures';

const branding = resolveReportBranding(undefined, 'Quadrion AI');
const now = new Date('2026-11-29T12:00:00Z');
const model = (
  manifest = spacesManifest(),
  issues = spacesIssues(),
): ReturnType<typeof reportModel> => reportModel({ manifest, issues }, { branding, now });

describe('the place of a finding in a local frame', () => {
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

  it('says which findings were imported, not rated and without a point on the cloud', () => {
    const r = model();
    const by = new Map(r.rows.map((x) => [x.code, x]));
    expect(by.get('F01')).toMatchObject({ imported: true, severity: 3 });
    expect(by.get('F03')).toMatchObject({ imported: true, severity: 'uncertain', position: null });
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

import {
  reportModel,
  resolveReportBranding,
  type ReportModel,
  type ReportRow,
} from '@aio/project/export';
import { t } from '@aio/ui';
import { describe, expect, it } from 'vitest';
import { sampleIssues, sampleManifest } from '../../../../../packages/project/src/export/fixtures';
import {
  SHORTENED_THERMAL,
  shortenedThermal,
  spacesIssues,
  confirmedSpaceIssues,
  forPrint,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import {
  barChart,
  brandingFromQuery,
  cropRect,
  noViewLine,
  esc,
  exteriorPose,
  pageGroups,
  reportHtml,
  snapshotPose,
  spaceManifest,
  viewSpace,
  wantedIds,
} from './layout';

describe('cropRect', () => {
  it('frames the marked box with context at 4:3, inside the image', () => {
    const c = cropRect([1000, 800, 100, 50], 2560, 1920);
    expect(c.w / c.h).toBeCloseTo(4 / 3, 5);
    expect(c.x).toBeLessThanOrEqual(1000);
    expect(c.y).toBeLessThanOrEqual(800);
    expect(c.x + c.w).toBeGreaterThanOrEqual(1100);
    expect(c.y + c.h).toBeGreaterThanOrEqual(850);
    expect(c.w).toBeGreaterThanOrEqual(2560 * 0.3);
  });

  it('stays inside the image near an edge', () => {
    const c = cropRect([0, 0, 40, 40], 1280, 960);
    expect(c.x).toBe(0);
    expect(c.y).toBe(0);
  });

  it('uses the whole photo without a box', () => {
    expect(cropRect(null, 1280, 960)).toEqual({ x: 0, y: 0, w: 1280, h: 960 });
  });
});

describe('snapshotPose', () => {
  it('looks at the point along its surface normal', () => {
    const p = snapshotPose([10, 2, -20], [0, 0, 1], [0, 0, 0], 50);
    expect(p.target).toEqual([10, 2, -20]);
    expect(p.eye[0]).toBeCloseTo(10);
    expect(p.eye[2]).toBeGreaterThan(-20);
  });

  it('steps outside a hollow asset (a tank) to look in at a finding on its inner wall', () => {
    const p = exteriorPose([1, 0.1, -1], [0, 5, 0], 8);
    // frames the whole asset: aims between the finding and the asset centre
    expect(p.target[1]).toBeGreaterThan(0.1);
    expect(p.target[1]).toBeLessThan(5);
    const d = Math.hypot(p.eye[0] - 0, p.eye[2] - 0);
    expect(d).toBeGreaterThan(8);
    expect(p.eye[1]).toBeGreaterThan(5);
    expect(Math.sign(p.eye[0])).toBe(1);
    expect(Math.sign(p.eye[2])).toBe(-1);
  });

  it('without a normal, looks from outside the model towards its axis', () => {
    const p = snapshotPose([10, 5, 0], null, [0, 0, 0], 40);
    expect(p.eye[0]).toBeGreaterThan(10);
    expect(p.eye[1]).toBeGreaterThan(5);
  });
});

describe('barChart', () => {
  it('draws one bar per row with its label and count', () => {
    const svg = barChart([
      { label: 'Severe <3>', color: '#ee3f4b', count: 2 },
      { label: 'Minor', color: '#fad34b', count: 0 },
    ]);
    expect(svg).toContain('<svg');
    expect(svg).toContain('Severe &lt;3&gt;');
    expect((svg.match(/<rect/g) ?? []).length).toBe(2);
  });
});

const row = (code: string): ReportRow => ({
  id: code,
  code,
  title: `Crack ${code}`,
  classLabel: 'Glazing',
  classColor: '#ee3f4b',
  severity: 3,
  severityLabel: 'Severe',
  severityColor: '#ee3f4b',
  status: 'approved',
  zone: 'Roof',
  coords: 'E 1.00, N 2.00 (EPSG:32639)',
  wgs84: '',
  note: 'Line one\nLine two',
  author: 'Reviewer',
  updatedAt: '2026-10-04',
  sightings: 2,
  photo: null,
  position: null,
  normal: null,
  fields: [],
});

const model = (branding = resolveReportBranding(undefined, 'Quadrion AI')): ReportModel => ({
  title: 'Tower',
  customer: 'ACME',
  site: 'North yard',
  branding,
  date: '2026-10-04',
  crs: 'EPSG:32640',
  captureLabel: 'Survey, 2024-06-05',
  total: 2,
  bySeverity: [{ label: 'Severe', color: '#ee3f4b', count: 2 }],
  byClass: [{ label: 'Glazing', color: '#ee3f4b', count: 2 }],
  byZone: [{ zone: 'Roof', count: 2 }],
  byStatus: [{ status: 'approved', count: 2 }],
  rows: [row('D001'), row('D002')],
});

describe('custom fields in the register report', () => {
  const gauge = (value: number) => ({
    key: 'pressure',
    label: 'Pressure',
    type: 'number' as const,
    value,
    unit: 'bar',
  });
  it('prints a Recorded values table and the fields on the issue page', () => {
    const m = model();
    m.rows = [{ ...row('D001'), fields: [gauge(4.2)] }, row('D002')];
    const html = reportHtml(m, new Map());
    expect(html).toContain('Recorded values');
    expect(html).toContain('Pressure (bar)');
    expect(html).toContain('4.2 bar');
    expect(html).toContain('<dt>Pressure</dt><dd>4.2 bar</dd>');
  });
  it('prints nothing extra without fields', () => {
    expect(reportHtml(model(), new Map())).not.toContain('Recorded values');
  });
});

describe('report branding', () => {
  it('has no logo, company or accent by default', () => {
    const html = reportHtml(model(), new Map());
    expect(html).not.toContain('aio://branding/');
    expect(html).not.toContain('class="logo"');
    expect(html).not.toContain('brand-name');
    expect(html).not.toContain('<style>');
  });

  it("shows the person's logo, company name and accent when set", () => {
    const b = resolveReportBranding(
      { companyName: 'Synapse <Solutions>', logo: 'logo-abc123def.png', accent: '#2266aa' },
      'Quadrion AI',
    );
    const html = reportHtml(model(b), new Map());
    expect(html).toContain('<img src="aio://branding/logo-abc123def.png" alt="">');
    expect(html).toContain('<span class="brand-name">Synapse &lt;Solutions&gt;</span>');
    expect(html).toContain('--acc:#2266aa');
  });

  it('reads only valid branding from the page query', () => {
    expect(brandingFromQuery(null)).toBeUndefined();
    expect(brandingFromQuery('{not json')).toBeUndefined();
    expect(brandingFromQuery(JSON.stringify({ logo: '../../secret.png' }))).toBeUndefined();
    expect(brandingFromQuery(JSON.stringify({ accent: 'red' }))).toBeUndefined();
    expect(brandingFromQuery(JSON.stringify({ companyName: 'A', accent: '#aabbcc' }))).toEqual({
      companyName: 'A',
      accent: '#aabbcc',
    });
  });
});

describe('reportHtml', () => {
  it('lays out a cover, summary, register and one page per issue', () => {
    const m: ReportModel = {
      ...model(),
    };
    const html = reportHtml(m, new Map([['D001', { photo: 'data:image/jpeg;base64,AA' }]]));
    expect(html).toContain('class="cover"');
    expect(html).toContain('Issue register');
    expect((html.match(/class="issue-page"/g) ?? []).length).toBe(2);
    expect(html).toContain('data:image/jpeg;base64,AA');
    expect(html).toContain('Line one<br>Line two');
    expect(html).not.toMatch(/[–—]/);
  });

  it('escapes text', () => {
    expect(esc('<b>"x" & \'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
  });
});

describe('the register of a project with spaces', () => {
  const branding = resolveReportBranding(undefined, 'Quadrion AI');
  const now = new Date('2026-11-29T12:00:00Z');
  const tanks = (issues = spacesIssues(), manifest = spacesManifest()) =>
    reportModel({ manifest, issues: issues.map(forPrint) }, { branding, now });
  const html = (m: ReportModel) => reportHtml(m, new Map());
  /** The text from one marker up to another, to look inside one part of the page. */
  const part = (s: string, from: string, to?: string) => {
    const a = s.indexOf(from);
    const b = to === undefined ? -1 : s.indexOf(to, a + from.length);
    return a < 0 ? '' : s.slice(a, b < 0 ? undefined : b);
  };
  const page = (code: string) => `class="ih"><span class="code">${code}`;

  it('counts flights in the included spaces and separates available photos from review status', () => {
    const manifest = spacesManifest();
    const source = manifest.spaces?.find((s) => s.id === 'tank-a')?.source;
    if (!source) throw new Error('missing space');
    source.summary = {
      at: '2026-11-01T12:00:00Z',
      clouds: { flights: 1, merged: 0 },
      flightLines: 1,
      findings: { total: 1, unrated: 0, unplaced: 0, differ: 0 },
      pictures: { original: 1, annotated: 1, thermal: 1 },
      leftOut: {
        poisWithoutSnapshot: 0,
        adjustedPictures: 0,
        cameraFrames: 0,
        thumbnails: 0,
        invalidPoses: 0,
      },
      flights: [{ id: 'flight-a1', name: 'Flight 1', startedAt: '2026-11-01T08:15:30Z' }],
    };
    const m = tanks(spacesIssues().slice(0, 1), manifest);
    expect(m.inspection?.flights).toBe(1);
    if (m.inspection) m.inspection.availablePhotos = 2;
    const cover = part(html(m), 'class="cover"', 'class="summary"');
    expect(cover).toContain('1 inspection · 1 flight · 2 available photos');
    expect(cover).toContain('2026-11-01');
  });

  it('has one group per space, each under its name, with its own findings', () => {
    const out = html(tanks());
    const a = part(out, 'data-space="tank-a"', 'data-space="tank-b"');
    const b = part(out, 'data-space="tank-b"', 'class="issue-page"');
    expect(a).toContain(t('fly.report.group', { name: 'Tank A' }));
    expect(a).toContain('Annual inspection of the roof plates.');
    expect(a).toContain('F01');
    expect(a).toContain('F03');
    expect(a).not.toContain('F02');
    expect(b).toContain(t('fly.report.group', { name: 'Tank B' }));
    expect(b).toContain('F02');
    expect(b).not.toContain('F01');
    // the cover names the spaces the report covers
    const cover = part(out, 'class="cover"', 'class="summary"');
    expect(cover).toContain(`<dt>${t('fly.report.scope')}</dt><dd>Tank A, Tank B</dd>`);
  });

  it('prints the pages of a space together, in the order of the groups', () => {
    const out = html(tanks());
    const codes = [...out.matchAll(/class="ih"><span class="code">(\w+)</g)].map((x) => x[1]);
    expect(codes).toEqual(['F01', 'F03', 'F02']);
    expect(part(out, page('F02'))).toContain(`<dt>${t('fly.space.menu')}</dt><dd>Tank B</dd>`);
  });

  it('prints a local finding as X, Y, Z in its space, and no latitude or grid anywhere', () => {
    const m = tanks();
    const out = html(m);
    const place = t('fly.local.place', { x: '11.00', y: '23.00', z: '7.00', space: 'Tank B' });
    expect(out).toContain(`<dt>Position</dt><dd>${place}</dd>`);
    // the wording the report model carries (the project report prints it) is the catalogue's
    expect(m.rows.find((r) => r.code === 'F02')?.coords).toBe(place);
    expect(out).not.toContain('WGS84');
    expect(out).not.toContain('EPSG');
    expect(out).not.toMatch(/\bE \d/);
    const cover = part(out, 'class="cover"', 'class="summary"');
    expect(cover).toContain(t('fly.local.frameOf', { space: 'Tank A' }));
    expect(cover).toContain(t('fly.local.frameOf', { space: 'Tank B' }));
  });

  it('made for one space, names that space alone', () => {
    const out = html(tanks(spacesIssues().filter((i) => i.space === 'tank-b')));
    expect(out).toContain(`<dt>${t('fly.report.scope')}</dt><dd>Tank B</dd>`);
    expect(out).not.toContain('data-space="tank-a"');
    expect((out.match(/class="issue-page"/g) ?? []).length).toBe(1);
  });

  it('keeps the unplaced warning for confirmed records without importing unrated observations', () => {
    const out = html(tanks());
    const a = part(out, 'data-space="tank-a"', 'data-space="tank-b"');
    const b = part(out, 'data-space="tank-b"', 'class="issue-page"');
    // the catalogue's sentences, in the words the report always printed
    expect(t('fly.report.unrated', { count: 1, label: 'Not rated' })).toBe(
      '1 finding is shown as Not rated: the inspection export gave it no rating.',
    );
    expect(a).not.toContain(t('fly.report.unrated', { count: 1, label: 'Not rated' }));
    expect(a).toContain('1 finding has no 3D position, so it has no pin or close-up.');
    expect(b).not.toContain(t('fly.report.unrated', { count: 1, label: 'Not rated' }));
    expect(b).not.toContain('no pin or close-up');
    const f3 = part(out, page('F03'), page('F02'));
    expect(f3).toContain(`<dt>Position</dt><dd>${t('fly.report.noPoint')}</dd>`);
    expect(f3).toContain(`${t('fly.report.noPoint')}</div>`);
    // a finding with a point still waits for its view
    expect(part(out, page('F01'), page('F03'))).toContain('3D view not available');
  });

  it('counts several confirmed findings without a point in the plural', () => {
    const [f1, f2, f3] = spacesIssues();
    if (!f1 || !f2 || !f3) throw new Error('fixture');
    const twin = { ...f3, id: 'fly-4', code: 'F04' };
    const a = part(html(tanks([f1, f2, f3, twin])), 'data-space="tank-a"', 'data-space="tank-b"');
    expect(a).not.toContain(
      '2 findings are shown as Not rated: the inspection export gave them no rating.',
    );
    expect(a).toContain('2 findings have no 3D position, so they have no pin or close-up.');
  });

  it('captions the thermal picture of a finding Thermal, any other by its name', () => {
    const [f1] = spacesIssues();
    if (!f1) throw new Error('fixture');
    const out = html(tanks([f1]));
    expect(out).toContain('<figcaption>Photo snap-1</figcaption>');
    expect(out).not.toContain(`<figcaption>${t('fly.card.thermal')}</figcaption>`);
    // a finding whose only picture is the thermal one
    const thermal = {
      ...f1,
      sightings: [
        ...f1.sightings.filter((s) => s.on !== 'image'),
        ...f1.sightings.filter((s) => s.on === 'image' && s.photo === 'snap-1-thermal'),
      ],
    };
    const hot = html(tanks([thermal]));
    expect(hot).toContain(`<figcaption>${t('fly.card.thermal')}</figcaption>`);
    expect(hot).not.toContain('Photo snap-1-thermal');
    expect(t('fly.card.thermal')).toBe('Thermal');
  });

  it('captions a thermal picture Thermal when its id was shortened and no longer says so', () => {
    const { manifest, issues } = shortenedThermal();
    const [f1] = issues;
    if (!f1) throw new Error('fixture');
    const thermal = {
      ...f1,
      sightings: f1.sightings.filter((s) => s.on !== 'image' || s.photo === SHORTENED_THERMAL),
    };
    const hot = html(tanks([thermal], manifest));
    expect(hot).toContain(`<figcaption>${t('fly.card.thermal')}</figcaption>`);
    expect(hot).not.toContain(SHORTENED_THERMAL);
  });

  it('prints the flight and the capture time of an imported finding', () => {
    const out = html(tanks());
    expect(part(out, page('F01'), page('F03'))).toContain('Flight 1, 1 Nov 2026, 08:15:30 UTC');
    expect(part(out, page('F03'), page('F02'))).not.toContain('class="small flight"');
  });

  it('names what lies outside the spaces', () => {
    const m = spacesManifest();
    const [cloud] = m.layers;
    const [f1, ...rest] = spacesIssues();
    if (!f1 || !cloud) throw new Error('fixture');
    const loose = { ...cloud };
    delete loose.space;
    const manifest = { ...m, layers: [...m.layers, { ...loose, id: 'loose' }] };
    const found = { ...f1 };
    delete found.space;
    const outside = {
      ...found,
      id: 'out',
      code: 'F09',
      sightings: [
        {
          on: 'pointcloud' as const,
          layer: 'loose',
          geom: { type: 'point3' as const, p: [1, 2, 3] as [number, number, number] },
        },
      ],
    };
    const out = html(tanks([f1, ...rest, outside], manifest));
    const main = part(out, 'data-space="main"', 'class="issue-page"');
    expect(main).toContain(t('fly.space.main'));
    expect(main).toContain('F09');
    // the project's own frame has map coordinates: this one keeps its grid position
    expect(part(out, page('F09'))).toContain('(EPSG:32639)');
  });
});

describe('the register of a project without spaces', () => {
  it('is laid out as it always was: no group, no space row, no note', () => {
    const out = reportHtml(model(), new Map());
    expect(out).not.toContain('data-space');
    expect(out).not.toContain(t('fly.report.scope'));
    expect(out).not.toContain(`<dt>${t('fly.space.menu')}</dt>`);
    expect(out).not.toContain('Not rated');
    expect(out).toContain('<dt>Coordinates</dt><dd>EPSG:32640</dd>');
    expect(out).toContain('<dt>Position</dt><dd>E 1.00, N 2.00 (EPSG:32639)</dd>');
  });
});

describe('the 3D views of a report with spaces', () => {
  const branding = resolveReportBranding(undefined, 'Quadrion AI');
  it('are drawn space by space, each from its own layers and frame', () => {
    const manifest = spacesManifest();
    const m = reportModel({ manifest, issues: confirmedSpaceIssues() }, { branding });
    expect(pageGroups(m).map((g) => [g.space, g.rows.map((r) => r.code)])).toEqual([
      ['tank-a', ['F01', 'F03']],
      ['tank-b', ['F02']],
    ]);
    const b = spaceManifest(manifest, 'tank-b');
    expect(b.layers.map((l) => l.id)).toEqual(['cloud-b']);
    expect(b.origin).toEqual([10, 20, 5]);
    expect(b.crs).toEqual({ local: 'flyability' });
  });

  it('are drawn from every layer, in one pass, in a project without spaces', () => {
    const m = model();
    expect(pageGroups(m)).toEqual([{ space: null, rows: m.rows }]);
    const manifest = spacesManifest();
    expect(spaceManifest(manifest, null)).toBe(manifest);
  });

  it('keeps an unplaced page in its own room and skips rooms outside the project page selection', () => {
    const m = reportModel(
      { manifest: spacesManifest(), issues: confirmedSpaceIssues() },
      { branding },
    );
    const pages = m.rows.filter((r) => r.code === 'F03');
    expect(pageGroups(m, pages).map((g) => [g.space, g.rows.map((r) => r.code)])).toEqual([
      ['tank-a', ['F03']],
    ]);
    expect(pageGroups(m, [])).toEqual([]);
    expect(m.rows.map((r) => r.code)).toEqual(['F01', 'F02', 'F03']);
  });

  it('are asked for row by row by the project report, each in the space of its issue', () => {
    const m = reportModel(
      { manifest: spacesManifest(), issues: confirmedSpaceIssues() },
      { branding },
    );
    expect(m.rows.map((r) => [r.code, viewSpace(r)])).toEqual([
      ['F01', 'tank-a'],
      ['F02', 'tank-b'],
      ['F03', 'tank-a'],
    ]);
    // a project without spaces: its one space is the project, every layer in the project's frame
    const manifest = sampleManifest();
    const plain = reportModel({ manifest, issues: sampleIssues() }, { branding });
    expect(new Set(plain.rows.map(viewSpace))).toEqual(new Set(['main']));
    const whole = spaceManifest(manifest, 'main');
    expect(whole.layers).toEqual(manifest.layers);
    expect([whole.crs, whole.origin]).toEqual([manifest.crs, manifest.origin]);
    // a row that names no space (an older model): the project as it is
    for (const r of model().rows) expect(viewSpace(r)).toBeNull();
  });
});

describe('the issues a report page is asked for', () => {
  const ask = (query: string) => wantedIds(new URLSearchParams(query));

  it('prints every issue when no list is given', () => {
    expect(ask('project=p')).toBeNull();
  });

  it('prints the listed issues', () => {
    expect([...(ask('project=p&ids=a,b') ?? [])]).toEqual(['a', 'b']);
  });

  it('prints none for a list that is present but empty', () => {
    // a space with no issue: the empty list must not read as "every issue of the project"
    expect(ask('project=p&ids=')?.size).toBe(0);
    expect(ask('project=p&none=1')?.size).toBe(0);
    expect(ask('project=p&ids=&none=1')?.size).toBe(0);
  });
});

describe('the 3D view of a space with its own frame', () => {
  const branding = resolveReportBranding(undefined, 'Quadrion AI');
  const manifest = spacesManifest();
  const m = reportModel({ manifest, issues: confirmedSpaceIssues() }, { branding });
  const placed = m.rows.find((r) => r.position !== null);
  if (!placed) throw new Error('fixture');

  it('says the view is cut from the point cloud', () => {
    const view = t('fly.report.viewCloud');
    expect(reportHtml(m, new Map([[placed.id, { view: 'blob:v', cloud: true }]]))).toContain(
      `<figcaption>${view}</figcaption>`,
    );
    // a view of a model keeps its caption
    expect(reportHtml(m, new Map([[placed.id, { view: 'blob:v' }]]))).not.toContain(view);
  });

  it('says why a space has no view: no point cloud, or one that could not be read', () => {
    const unread = t('fly.report.viewUnread', { space: 'Tank B' });
    expect(noViewLine(manifest, 'tank-b')).toBe(unread);
    const bare = { ...manifest, layers: manifest.layers.filter((l) => l.space !== 'tank-b') };
    const none = t('fly.report.viewNoCloud', { space: 'Tank B' });
    expect(noViewLine(bare, 'tank-b')).toBe(none);
    expect(reportHtml(m, new Map([[placed.id, { noView: none }]]))).toContain(
      `<div class="noimg">${none}</div>`,
    );
  });

  it('keeps the usual words for a project with map coordinates', () => {
    expect(noViewLine(sampleManifest(), 'main')).toBeUndefined();
    expect(noViewLine(manifest, null)).toBeUndefined();
    expect(reportHtml(m, new Map())).toContain('3D view not available');
  });
});

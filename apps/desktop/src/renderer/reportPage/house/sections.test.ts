// @vitest-environment jsdom
import {
  houseReportModel,
  narrativeFacts,
  resolveReportBranding,
  type PlanPoint,
  type ReportRow,
} from '@aio/project/export';
import { ProjectManifest, type FieldValue } from '@aio/schema';
import { t } from '@aio/ui';
import { describe, expect, it } from 'vitest';
import {
  SHORTENED_THERMAL,
  shortenedThermal,
  confirmedSpaceIssues,
  forPrint,
  spacesIssues,
  spacesManifest,
} from '../../../../../../packages/project/src/export/spaceFixtures';
import {
  sampleIssues,
  sampleManifest,
} from '../../../../../../packages/project/src/export/fixtures';
import { templateNarrative } from '../../report/narrativeTemplate';
import { isFlat, locatorMap, niceStep } from './charts';
import {
  auditFooter,
  coverageBlocks,
  coverHtml,
  frameHtml,
  issuePageHtml,
  layoutAppendices,
  layoutIssuePage,
  layoutRegister,
  layoutScope,
  layoutSite,
  layoutSummary,
  layerAmount,
  layerKindLabel,
  metres,
  narrativeHtml,
  overlapSvg,
  residual,
  type HouseContext,
} from './sections';
import { Pager } from './pager';

const manifest = ProjectManifest.parse({
  schema: 'aio.project/1',
  id: 'tower',
  name: 'Tower',
  customer: 'Client Co',
  site: 'North yard',
  crs: { epsg: 32640 },
  origin: [0, 0, 0],
  captures: [{ id: 'c1', label: 'Survey', date: '2024-06-05' }],
  brand: 'eand',
  layers: [],
  severityModels: [
    {
      id: 'sev',
      name: 'Facade',
      levels: [{ value: 2, label: 'Moderate', color: '#ff7a2d', criteria: 'Plan repair' }],
    },
  ],
  classCatalogues: [],
});

const row: ReportRow = {
  id: 'D1',
  code: 'D1',
  title: 'Crack <b>',
  classLabel: 'Crack',
  classColor: '#ff7a2d',
  severity: 2,
  severityLabel: 'Moderate',
  severityColor: '#ff7a2d',
  status: 'reviewed',
  zone: 'Roof',
  coords: '',
  wgs84: '',
  note: '',
  author: 'Reviewer',
  updatedAt: '2026-10-04',
  sightings: 1,
  photo: null,
  position: null,
  normal: null,
  fields: [],
};

const extra = { photoName: '', captured: '', action: '', actionIsCriteria: false, disclaimer: 'D' };

function ctx(company?: string): HouseContext {
  return {
    h: houseReportModel({
      manifest,
      issues: [],
      branding: resolveReportBranding(
        company ? { companyName: company } : undefined,
        'Quadrion AI',
      ),
    }),
    text: { summary: '', method: '', findings: '' },
    images: { overview: [] },
    product: 'Quadrion AI',
  };
}

describe('local inspection report', () => {
  it('keeps short inspection decisions, grade and disclaimer on the evidence page', () => {
    const root = document.createElement('div');
    const pager = new Pager({
      root,
      frame: () => {
        const page = document.createElement('div');
        root.appendChild(page);
        return { page, body: page };
      },
      // The remaining space fits rows with labels beside their values. A stack
      // of full-width headings pushes the grade onto an otherwise empty page.
      overflows: (body) => body.querySelectorAll(':scope > .review-label').length > 3,
    });
    const images = {
      inspection: {
        photos: [{ src: 'photo.jpg', caption: 'Original' }],
        details: [
          ['Flight video', '1:45'],
          ['Location deferred', 'Verify during the next visit.'],
        ] as [string, string][],
      },
    };
    const first = layoutIssuePage(pager, { ...row, note: 'Surface wear' }, images, {
      ...extra,
      actionIsCriteria: true,
      action: 'Monitor the coating.',
      disclaimer: 'Visual only.',
    });
    expect(first).toBe(1);
    expect(pager.pages).toHaveLength(1);
    expect(root.querySelector('.review-gallery')).not.toBeNull();
    expect(root.textContent).toContain('Verify during the next visit.');
    expect(root.textContent).toContain('Monitor the coating.');
    expect(root.textContent).toContain('Visual only.');
  });

  it('tries a shorter gallery before sending a short action to a new page', () => {
    const root = document.createElement('div');
    const pager = new Pager({
      root,
      frame: () => {
        const page = document.createElement('div');
        root.appendChild(page);
        return { page, body: page };
      },
      overflows: (body) =>
        !!body.querySelector('.review-gallery:not(.compact)') &&
        body.textContent.includes('Local action'),
    });
    layoutIssuePage(
      pager,
      { ...row, note: 'Short note', inspectionAction: 'Local action' },
      { inspection: { photos: [{ src: 'photo.jpg', caption: 'Original' }], details: [] } },
      extra,
    );
    expect(pager.pages).toHaveLength(1);
    expect(root.querySelector('.review-gallery.compact')).not.toBeNull();
    expect(root.textContent).toContain('Local action');
  });

  it('falls back to paged paragraphs when the review does not fit alongside the evidence', () => {
    const root = document.createElement('div');
    const pager = new Pager({
      root,
      frame: () => {
        const page = document.createElement('div');
        root.appendChild(page);
        return { page, body: page };
      },
      overflows: (body) =>
        !!body.querySelector('.review-gallery') && body.textContent.includes('Long note'),
    });
    layoutIssuePage(
      pager,
      { ...row, note: 'Long note from an inspector' },
      {
        inspection: { photos: [{ src: 'photo.jpg', caption: 'Source' }], details: [] },
      },
      { ...extra, disclaimer: 'Visual only.' },
    );
    expect(pager.pages).toHaveLength(2);
    expect(pager.pages[1]?.querySelector('h3')?.textContent).toBe('Assessment note');
    expect(pager.pages[1]?.textContent).toContain('Visual only.');
    expect(root.textContent.match(/Long note/g)).toHaveLength(1);
  });

  const branding = resolveReportBranding(undefined, 'Quadrion AI');
  const report = (manifest = spacesManifest(), issues = confirmedSpaceIssues()) => {
    const h = houseReportModel({ manifest, issues, branding });
    const c = { ...ctx(), h, text: templateNarrative(narrativeFacts(h), { todo: false }) };
    const root = document.createElement('div');
    const p = new Pager({
      root,
      frame: () => {
        const page = document.createElement('div');
        root.appendChild(page);
        return { page, body: page };
      },
      overflows: () => false,
    });
    layoutSummary(p, c, '1');
    layoutScope(p, c, '2');
    layoutSite(p, c, '3');
    layoutRegister(p, c, '4');
    layoutAppendices(p, c, () => p.start('appendices'));
    return { root, h, text: c.text };
  };

  it('distinguishes unconfirmed observations from an empty inspection throughout the report', () => {
    const issues = spacesIssues().filter((i) => i.severity === 'uncertain');
    const { root, text } = report(spacesManifest(), issues);
    expect(root.textContent).toContain('No defects have been confirmed');
    expect(root.textContent).not.toMatch(/no issues|not counted as issues|no page of their own/i);
    expect(root.textContent).not.toContain('Coating loss');
    expect(root.querySelector('table.worst')).toBeNull();
    expect(text.method).not.toMatch(/of 2 issues/);
    expect(text.findings).not.toContain('further areas');
    const empty = report(spacesManifest(), []);
    expect(empty.root.textContent).toContain('No issues were recorded');
    expect(empty.root.textContent).not.toMatch(/Site survey report|survey dates/i);
  });

  it('pairs each plan with its own room, keeping the old view if its model is unavailable', () => {
    const { h } = report();
    const blocks = coverageBlocks(h, new Map([['tank-a', 'blob:room-a']]));
    expect(blocks.join('')).toContain('blob:room-a');
    expect(blocks.join('').split('data-space="tank-b"')[1]).not.toContain('blob:room-a');
  });
  it('omits the old automatic Survey placeholder only for inspection-only captures', () => {
    const manifest = spacesManifest();
    const capture = { id: 'capture-2026-11-01', date: '2026-11-01', label: 'Survey' };
    manifest.captures = [capture];
    manifest.layers = manifest.layers.map((l) => ({ ...l, capture: capture.id }));
    const { h } = report(manifest);
    expect(h.captures).toEqual([]);
    expect(h.base.captureLabel).toBe('');
    capture.label = 'Follow-up visit';
    expect(report(manifest).h.captures).toHaveLength(1);
  });

  it('reports inspection names and actual project data without invented surveys or geographic directions', () => {
    const { root, text } = report();
    expect(root.textContent).toMatch(/2Inspections/);
    expect(root.textContent).toContain('Flight line');
    expect(root.textContent).toContain('Flight 1');
    expect(root.textContent).toMatch(/local frame/i);
    expect(root.textContent).not.toMatch(
      /house\.|GPS|WGS84|easting|north up|from the south|surveys|photos reviewed/i,
    );
    expect(root.querySelector('g.north')).toBeNull();
    expect(text.summary).not.toMatch(/survey/i);
    expect(text.method).toMatch(/3 of 3 issues have a severity rating/);
    expect(text.method).not.toMatch(/each issue was marked|or the map/i);
  });

  it('keeps a north arrow and a map convention only for the mapped frame in a mixed project', () => {
    const local = spacesManifest();
    const mapped = sampleManifest();
    const { root } = report(
      {
        ...local,
        layers: [...local.layers, ...mapped.layers],
        severityModels: [...local.severityModels, ...mapped.severityModels],
        captures: mapped.captures,
      },
      [...confirmedSpaceIssues(), ...sampleIssues()],
    );
    expect(root.querySelectorAll('g.north')).toHaveLength(1);
    expect(root.textContent).toContain('EPSG:32639');
    expect(root.textContent).toMatch(/local frame/i);
    expect(root.textContent).toContain('Survey');
  });

  it('names the local frame on a single plan and labels a side view without a compass direction', () => {
    const [first] = confirmedSpaceIssues();
    if (!first) throw new Error('fixture');
    const other = {
      ...first,
      code: 'F04',
      external: undefined,
      id: 'other',
      sightings: [
        {
          on: 'pointcloud' as const,
          layer: 'cloud-a',
          geom: { type: 'point3' as const, p: [0, 12, 0] as [number, number, number] },
        },
      ],
    };
    const { h } = report(spacesManifest(), [first, other]);
    const plan = coverageBlocks(h).join('');
    expect(plan).toContain('Tank A');
    expect(plan).toContain('Z up');
    expect(plan).not.toMatch(/north|south/i);
  });

  it('counts distinct image sightings in both the register and the issue page', () => {
    const issues = confirmedSpaceIssues().map((i) => ({
      ...i,
      sightings: [...i.sightings, ...i.sightings],
    }));
    const { root, h } = report(spacesManifest(), issues);
    const cells = [...root.querySelectorAll('tr.reg td:nth-child(6)')];
    expect(cells.map((e) => e.textContent)).toEqual(['3', '1', '1']);
    const first = h.base.rows[0];
    if (!first) throw new Error('fixture');
    expect(first.sightings).toBe(8);
    const html = issuePageHtml(first, {}, extra);
    expect(html).toContain('seen in 3 photos');
    expect(html).not.toContain('No photo marks');
    expect(html).toMatch(/photo.*unavailable/i);
    expect(html).toContain('Flight 1');
    expect(html).toContain('08:15:30 UTC');
  });

  it('uses the local Z value for height and names the space even without a position', () => {
    const { h } = report();
    const [, placed, unplaced] = h.base.rows;
    if (!placed || !unplaced) throw new Error('fixture');
    const html = issuePageHtml(placed, {}, extra);
    expect(html).toContain('Local height');
    expect(html).toContain('7 m');
    expect(html).not.toContain('seen in 0 photos');
    expect(issuePageHtml(unplaced, {}, extra)).toContain('Tank A');
  });

  it('shows location caveats and identifies a substitute image on the detail page', () => {
    const { h } = report();
    const [first] = h.base.rows;
    if (!first) throw new Error('fixture');
    const moved = { locationCheck: 'moved' as const, hitDistanceM: null, wallDistanceM: null };
    const page = issuePageHtml(
      { ...first, location: moved, photoFallback: true },
      { photo: 'blob:p' },
      extra,
    );
    expect(page).toContain(t('fly.check.moved'));
    expect(page).toContain(t('reports.photoFallback'));
    const conflict = { locationCheck: 'disagrees' as const, hitDistanceM: 1, wallDistanceM: 2 };
    expect(issuePageHtml({ ...first, location: conflict }, {}, extra)).toContain(
      t('fly.check.disagrees'),
    );
  });
});

describe('issue page', () => {
  it('prints an issue without photo, 3D position or note', () => {
    const html = issuePageHtml(row, {}, extra);
    expect(html).toContain('No photo marks this issue.');
    expect(html).toContain('No 3D position for this issue.');
    expect(html).toContain('No note was written for this issue.');
    expect(html).toContain('Crack &lt;b&gt;');
    expect(html).not.toContain('ip-close');
    expect(html).not.toContain('class="ip-ht"');
  });

  it('shows the photo, close-up, 3D view, height and action when there are some', () => {
    const html = issuePageHtml(
      { ...row, position: [1, 74.42, 2], note: 'Rust — spots' },
      { photo: 'blob:p', closeup: 'blob:c', view: 'blob:v' },
      { ...extra, action: 'Plan repair', photoName: 'p1.jpg' },
    );
    expect(html).toContain('src="blob:p"');
    expect(html).toContain('src="blob:c"');
    expect(html).toContain('src="blob:v"');
    expect(html).toContain('74.4 m');
    expect(html).toContain('Recommended action');
    expect(html).toContain('Rust, spots');
  });

  it('shows where a map-only issue lies', () => {
    const html = issuePageHtml(row, { locator: '<svg class="map"></svg>' }, extra);
    expect(html).toContain('ip-loc');
    expect(html).toContain('Where the issue lies');
  });
});

const gauge = (value: number | null): FieldValue => ({
  key: 'pressure',
  label: 'Pressure',
  type: 'number',
  value,
  unit: 'bar',
});

describe('issue page fields', () => {
  it('adds one meta row per field', () => {
    const html = issuePageHtml({ ...row, fields: [gauge(4.2)] }, {}, extra);
    expect(html).toContain('<dt>Pressure</dt><dd>4.2 bar</dd>');
    expect(issuePageHtml(row, {}, extra)).not.toContain('Pressure');
  });
});

describe('register fields', () => {
  const lay = (rows: ReportRow[]) => {
    const c = ctx();
    c.h.base.total = rows.length;
    c.h.base.rows = rows;
    const root = document.createElement('div');
    const p = new Pager({
      root,
      frame: () => {
        const page = document.createElement('div');
        const body = document.createElement('div');
        page.appendChild(body);
        root.appendChild(page);
        return { page, body };
      },
      overflows: () => false,
    });
    p.start('register');
    layoutRegister(p, c, '1');
    return root.innerHTML;
  };
  it('prints no field table without fields', () => {
    expect(lay([row])).not.toContain('Recorded values');
  });
  it('prints a table of the values with fields', () => {
    const html = lay([{ ...row, fields: [gauge(4.2)] }]);
    expect(html).toContain('Recorded values');
    expect(html).toContain('Pressure (bar)');
    expect(html).toContain('4.2 bar');
  });
});

describe('the register of a project with spaces', () => {
  const branding = resolveReportBranding(undefined, 'Quadrion AI');
  const lay = (c: HouseContext) => {
    const root = document.createElement('div');
    const p = new Pager({
      root,
      frame: () => {
        const page = document.createElement('div');
        const body = document.createElement('div');
        page.appendChild(body);
        root.appendChild(page);
        return { page, body };
      },
      overflows: () => false,
    });
    p.start('register');
    const cells = layoutRegister(p, c, '1');
    return { root, cells };
  };
  const spaces = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLElement>('[data-space]')].map((e) => [
      e.dataset.space,
      e.textContent,
    ]);
  const codes = (table: Element | null | undefined) =>
    [...(table?.querySelectorAll('tbody tr td:first-child') ?? [])].map((td) => td.textContent);

  it('lists the issues space by space, each under the name of its space', () => {
    const h = houseReportModel({
      manifest: spacesManifest(),
      issues: confirmedSpaceIssues(),
      branding,
    });
    const { root, cells } = lay({ ...ctx(), h });
    expect(spaces(root)).toEqual([
      ['tank-a', t('fly.report.group', { name: 'Tank A' })],
      ['tank-b', t('fly.report.group', { name: 'Tank B' })],
    ]);
    const tables = [...root.querySelectorAll('table.register')];
    expect(tables).toHaveLength(2);
    expect(codes(tables[0])).toEqual(['F01', 'F03']);
    expect(codes(tables[1])).toEqual(['F02']);
    // every issue still gets its page number filled in
    expect([...cells.keys()].sort()).toEqual(h.base.rows.map((r) => r.id).sort());
  });

  it('keeps the one list of a project without spaces', () => {
    const c = ctx();
    c.h.base.total = 1;
    c.h.base.rows = [row];
    const { root } = lay(c);
    expect(spaces(root)).toEqual([]);
    expect(root.querySelectorAll('table.register')).toHaveLength(1);
  });
});

describe('walk rows', () => {
  it('shows the amount of a walk as minutes', () => {
    expect(layerAmount({ kind: 'walk', count: 3 })).toBe('3 min');
    expect(layerKindLabel('walk', null)).toBe('360 walk');
  });
});

describe('cover', () => {
  it('is neutral by default and never carries the client brand', () => {
    const html = coverHtml(ctx());
    expect(html).toContain('Made with Quadrion AI');
    expect(html).toContain('Client Co');
    expect(html).not.toMatch(/eand|e&amp;/);
    expect(html).toContain('cv-in solo');
  });

  it("carries the person's company", () => {
    const html = coverHtml(ctx('Synapse Solutions'));
    expect(html).toContain('Prepared by Synapse Solutions');
    expect(html).toContain('cv-name');
    expect(html).not.toContain('Made with');
  });
});

describe('charts and text', () => {
  const pt = (id: string, x: number, z: number, y = 0, map = true): PlanPoint => ({
    id,
    x,
    z,
    y,
    color: '#ff7a2d',
    code: id,
    map,
  });

  it('picks nice scale steps and tells flat sites from tall assets', () => {
    expect(niceStep(37)).toBe(20);
    expect(niceStep(7)).toBe(5);
    expect(niceStep(0.3)).toBe(0.2);
    expect(isFlat([pt('a', 0, 0), pt('b', 100, 0)])).toBe(true);
    expect(isFlat([pt('a', 0, 0, 0, false), pt('b', 5, 0, 70, false)])).toBe(false);
  });

  it('draws a locator with only the issues near the one it is about', () => {
    const svg = locatorMap(
      [pt('a', 0, 0), pt('b', 30, 10), pt('far', 5000, 0)],
      pt('a', 0, 0),
      new Map(),
      'D1',
    );
    // the focus (dot and ring) plus one neighbour; the far issue is left out
    expect((svg.match(/<circle/g) ?? []).length).toBe(3);
    // dark, like every map in the app
    expect(svg).toContain('class="map loc"');
  });

  it('marks template prompts and formats heights', () => {
    expect(narrativeHtml('Text [Add the purpose.] & more')).toBe(
      'Text <mark>[Add the purpose.]</mark> &amp; more',
    );
    expect(metres(0.035)).toBe('0.04 m');
    expect(metres(76.94)).toBe('76.9 m');
  });
});

describe('audit trail (M9)', () => {
  const audit = {
    root: 'ab'.repeat(32),
    count: 42,
    verified: true,
    rows: [{ code: 'F01', at: '2026-10-07 09:00', who: 'Rana Example', change: 'F01 to reviewed' }],
    more: 0,
  };
  const withAudit = (a: typeof audit | null) =>
    houseReportModel({
      manifest,
      issues: [],
      branding: resolveReportBranding(undefined, 'Quadrion AI'),
      audit: a,
    });

  it('prints the audit section only for a project with a journal', () => {
    expect(withAudit(audit).sections).toContain('audit');
    expect(withAudit(null).sections).not.toContain('audit');
  });

  it('puts the audit head, count and verified in every page footer', () => {
    const h = withAudit(audit);
    expect(auditFooter(h)).toContain('abababababababab');
    expect(auditFooter(h)).toContain('42 entries, verified');
    expect(auditFooter({ ...h, audit: { ...audit, verified: false } })).toContain('not verified');
    expect(auditFooter(withAudit(null))).toBe('');
    const frame = frameHtml({ ...ctx(), h });
    expect(frame).toContain('pg-fa');
  });
});

describe('processing section helpers', () => {
  it('prints residuals in centimetres below a metre, never as -0.0', () => {
    expect(residual(0.0123)).toBe('1.2 cm');
    expect(residual(-0.0004)).toBe('0.0 cm');
    expect(residual(-0.018)).toBe('-1.8 cm');
    expect(residual(1.234)).toBe('1.23 m');
    expect(residual(Number.NaN)).toBe('not known');
  });

  it('draws the overlap map from the footprints, north up', () => {
    expect(overlapSvg([])).toBe('');
    const svg = overlapSvg([
      { x: 0, z: 0, r: 10 },
      { x: 20, z: 0, r: 10 },
    ]);
    expect(svg).toContain('viewBox="-10 -10 40 20"');
    expect(svg.match(/<circle /g)).toHaveLength(2);
  });
});

describe('the findings map of a project with spaces', () => {
  const branding = resolveReportBranding(undefined, 'Quadrion AI');
  const dots = (html: string) => (html.match(/<circle/g) ?? []).length;

  it('draws one plan per space under its name, never two spaces in one plan', () => {
    const h = houseReportModel({
      manifest: spacesManifest(),
      issues: confirmedSpaceIssues(),
      branding,
    });
    const blocks = coverageBlocks(h);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain(t('fly.report.group', { name: 'Tank A' }));
    expect(blocks[1]).toContain(t('fly.report.group', { name: 'Tank B' }));
    // one placed finding in each space: each plan holds one dot
    expect(dots(blocks[0] ?? '')).toBe(1);
    expect(dots(blocks[1] ?? '')).toBe(1);
  });

  it('keeps the one plan of a project whose issues share a frame', () => {
    const issues = confirmedSpaceIssues().filter((i) => i.space === 'tank-a');
    const h = houseReportModel({ manifest: spacesManifest(), issues, branding });
    const blocks = coverageBlocks(h);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).not.toContain('data-space');
  });

  it('prints a local finding as X, Y, Z in its space, with no latitude row', () => {
    const h = houseReportModel({
      manifest: spacesManifest(),
      issues: confirmedSpaceIssues(),
      branding,
    });
    const f2 = h.base.rows.find((r) => r.code === 'F02');
    if (!f2) throw new Error('fixture');
    const html = issuePageHtml(f2, {}, extra);
    const place = t('fly.local.place', { x: '11.00', y: '23.00', z: '7.00', space: 'Tank B' });
    expect(html).toContain(`<dt>${t('house.issue.position')}</dt><dd>${place}</dd>`);
    expect(html).not.toContain(t('house.issue.wgs84'));
    expect(html).not.toContain('EPSG');
  });

  it('says so when the photo of a finding is its thermal picture', () => {
    const h = houseReportModel({
      manifest: spacesManifest(),
      issues: confirmedSpaceIssues(),
      branding,
    });
    const f1 = h.base.rows.find((r) => r.code === 'F01');
    if (!f1?.photo) throw new Error('fixture');
    const source = t('house.issue.source');
    // the original picture: the caption it always had
    expect(issuePageHtml(f1, { photo: 'blob:p' }, extra)).toContain(
      `<p class="caption">${source}</p>`,
    );
    // a finding whose only picture is the thermal one, in a project imported before the picture
    // was marked: its id says it
    const only = (photo: string) =>
      confirmedSpaceIssues().map((i) => ({
        ...i,
        sightings: i.sightings.filter((s) => s.on !== 'image' || s.photo === photo),
      }));
    const old = houseReportModel({
      manifest: spacesManifest(),
      issues: only('snap-1-thermal'),
      branding,
    });
    const thermal = old.base.rows.find((r) => r.code === 'F01');
    if (!thermal?.photo) throw new Error('fixture');
    expect(issuePageHtml(thermal, { photo: 'blob:p' }, extra)).toContain(
      `<p class="caption">${t('fly.card.thermal')}. ${source}</p>`,
    );
  });

  it('says so too when the id of the thermal picture was shortened', () => {
    const { manifest, issues } = shortenedThermal();
    const [f1] = issues;
    if (!f1) throw new Error('fixture');
    const only = {
      ...f1,
      sightings: f1.sightings.filter((s) => s.on !== 'image' || s.photo === SHORTENED_THERMAL),
    };
    const h = houseReportModel({ manifest, issues: [forPrint(only)], branding });
    const row = h.base.rows.find((r) => r.code === 'F01');
    if (!row?.photo) throw new Error('fixture');
    expect(row.photo.photo).toBe(SHORTENED_THERMAL);
    expect(issuePageHtml(row, { photo: 'blob:p' }, extra)).toContain(
      `<p class="caption">${t('fly.card.thermal')}. ${t('house.issue.source')}</p>`,
    );
  });
});

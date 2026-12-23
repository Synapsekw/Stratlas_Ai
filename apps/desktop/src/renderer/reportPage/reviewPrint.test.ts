// @vitest-environment jsdom
import {
  inspectionSubject,
  reportModel,
  resolveReportBranding,
  type ReportRow,
} from '@aio/project/export';
import { describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { issuePageHtml, layoutIssuePage } from './house/sections';
import { Pager } from './house/pager';
import { inspectionLoader } from './inspectionAssets';
import { reportHtml } from './layout';
import { prepareInspection, type InspectionPrint, type PrintSources } from './reviewPrint';

const branding = resolveReportBranding(undefined, 'Quadrion AI');
const extra = {
  photoName: '',
  captured: '',
  action: 'Default action',
  actionIsCriteria: true,
  disclaimer: 'Inspection only',
};
function setup() {
  const manifest = spacesManifest();
  const issue = spacesIssues()[0];
  if (!issue?.external) throw new Error('fixture');
  issue.inspectionReview = { action: 'Test <wall> & isolate' };
  issue.note = 'Note from field';
  const model = reportModel({ manifest, issues: [issue] }, { branding });
  const row = model.rows[0];
  if (!row) throw new Error('fixture');
  return { manifest, issue, model, row };
}

const inspection: InspectionPrint = {
  photos: [
    { src: 'blob:hot', caption: 'Thermal · infrared.jpg' },
    { src: null, caption: 'Original · missing.jpg' },
    { src: 'blob:marked', caption: 'Marked · west.jpg' },
  ],
  details: [
    ['Flight video', '1:04 · Unavailable'],
    ['Measurement', 'Wall clearance 2.75 m'],
    ['Location verified', 'Checked <against> seam'],
  ],
};

const sources: PrintSources = {
  photo: (pick) => Promise.resolve(pick.src),
  videoAvailable: false,
  measurement: null,
};

describe('inspection report assets', () => {
  it('reads the linked measurement with units from the project and reports unavailable files', async () => {
    const { manifest, issue } = setup();
    issue.inspectionReview = { measurementId: 'm1' };
    const row = reportModel({ manifest, issues: [issue] }, { branding }).rows[0];
    if (!row) throw new Error('fixture');
    const file = {
      schema: 'aio.measurements/1',
      measurements: [
        {
          id: 'm1',
          family: 'line',
          tool: 'distance',
          label: 'Seam',
          space: 'tank-a',
          scope: { kind: 'site' },
          points: [
            [0, 0, 0],
            [3, 4, 0],
          ],
          items: [],
          results: [],
          createdAt: issue.createdAt,
        },
      ],
    };
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        url.endsWith('/survey/measurements.json')
          ? Response.json(file)
          : new Response(null, { status: 404 }),
      ),
    );
    try {
      const load = await inspectionLoader('test', manifest, [issue]);
      const printed = await load(row);
      expect(printed?.details.find(([label]) => label === 'Measurement')?.[1]).toMatch(
        /Seam.*5(?:\.0+)? m/,
      );
      expect(printed?.photos.map((p) => p.src)).toEqual([null, null, null]);
      expect(printed?.details).toContainEqual(['Flight video', 'No linked video']);
      expect(printed?.details.flat()).not.toContain(
        'Preferred photo unavailable. Another photo is shown.',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('keeps a failed lead visible, promotes a decodable choice and prints its own capture time', async () => {
    const { manifest, issue } = setup();
    const layer = manifest.layers.find((l) => l.kind === 'photos');
    if (layer?.kind !== 'photos' || !issue.external) throw new Error('fixture');
    const hot = layer.items.find((i) => i.id === 'snap-1-thermal');
    if (!hot) throw new Error('fixture');
    hot.takenAt = '2026-11-02T13:22:11Z';
    layer.capture = 'visit';
    manifest.captures.push({ id: 'visit', label: 'Second visit', date: '2026-11-02' });
    issue.external.video = { layer: 'lost', t: 64.25 };
    issue.inspectionReview = {
      photos: ['snap-1', 'snap-1-thermal', 'gone'].map((photo) => ({ layer: 'photos-a', photo })),
      measurementId: 'deleted',
    };
    const row = reportModel({ manifest, issues: [issue] }, { branding }).rows[0];
    if (!row) throw new Error('fixture');
    const info = await prepareInspection(manifest, issue, row, {
      ...sources,
      photo: (pick) =>
        pick.photo === 'snap-1' ? Promise.reject(new Error('corrupt')) : Promise.resolve(pick.src),
    });
    expect(info.photos.map((p) => p.src)).toEqual(['photos/snap-1-thermal.jpg', null, null]);
    expect(info.photos[0]?.caption).toContain('Thermal');
    expect(info.photos[0]?.caption).toContain('Second visit');
    expect(info.photos[0]?.caption).toContain('13:22:11 UTC');
    expect(info.photos[0]?.caption).not.toContain('08:15:30 UTC');
    expect(info.photos[2]?.caption).toContain('gone');
    expect(info.details).toContainEqual([
      'Photos',
      'Preferred photo unavailable. Another photo is shown.',
    ]);
    expect(info.details).toContainEqual(['Photos', '1 linked photo left out of this report.']);
    expect(info.details).toContainEqual(['Flight video', '1:04.25 · Unavailable']);
    expect(info.details).toContainEqual(['Measurement', 'Linked measurement unavailable']);
  });

  it('keeps the first usable legacy fallback outside the unavailable snapshot but never overrides explicit exclusions', async () => {
    const { manifest, issue } = setup();
    issue.sightings = issue.sightings.filter((s) => s.on !== 'image' || s.photo === 'snap-1');
    issue.sightings.push({
      on: 'image',
      layer: 'photos-a',
      photo: 'next',
      geom: { type: 'point', x: 1, y: 1 },
    });
    const layer = manifest.layers.find((l) => l.kind === 'photos');
    if (layer?.kind !== 'photos') throw new Error('fixture');
    layer.items.push({ id: 'next', src: { path: 'next.jpg' } });
    const run = async () => {
      const row = reportModel({ manifest, issues: [issue] }, { branding }).rows[0];
      if (!row) throw new Error('fixture');
      return prepareInspection(manifest, issue, row, {
        ...sources,
        photo: (p) => Promise.resolve(p.photo === 'next' ? p.src : null),
      });
    };
    expect((await run()).photos[0]?.src).toBe('next.jpg');
    issue.inspectionReview = { photos: [{ layer: 'photos-a', photo: 'snap-1' }] };
    expect((await run()).photos.map((p) => p.src)).toEqual([null]);
  });

  it('includes only current review decisions and distinguishes a zero offset from an absent moment', async () => {
    const { manifest, issue, row } = setup();
    if (!issue.external) throw new Error('fixture');
    issue.external.video = { layer: 'camera', t: 0 };
    issue.inspectionReview = {
      measurementId: 'width',
      decisions: [
        {
          kind: 'draft',
          outcome: 'deferred',
          reason: 'Needs a second inspector',
          subject: inspectionSubject(issue, 'draft'),
          at: '2026-11-03T08:12:00Z',
        },
      ],
    };
    const load = () =>
      prepareInspection(manifest, issue, row, {
        ...sources,
        videoAvailable: true,
        measurement: 'Gap 0.34 m',
      });
    const first = await load();
    expect(first.details).toContainEqual(['Flight video', '0:00 · Available']);
    expect(first.details).toContainEqual(['Measurement', 'Gap 0.34 m']);
    expect(first.details).toContainEqual(['Draft · Deferred', 'Needs a second inspector']);
    issue.note = 'Later edit';
    expect((await load()).details.flat()).not.toContain('Needs a second inspector');
  });
});

it('points to the first house page and retains all twelve photos and the end of the assessment', () => {
  const { row } = setup();
  const root = document.createElement('div');
  const pager = new Pager({
    root,
    frame: () => {
      const page = document.createElement('section');
      page.innerHTML = '<header class="pg-t">Project</header>';
      const body = document.createElement('div');
      page.append(body);
      root.append(page);
      return { page, body };
    },
    overflows: (body) => body.childElementCount > 4 || body.textContent.length > 600,
  });
  const photos = Array.from({ length: 12 }, (_, i) => ({
    src: 'blob:' + String(i),
    caption: 'Picture ' + String(i),
  }));
  pager.fixed('cover', '');
  const first = layoutIssuePage(
    pager,
    { ...row, note: 'Word '.repeat(850) + 'Final remark' },
    { inspection: { photos, details: [] } },
    extra,
  );
  expect(first).toBe(2);
  expect(pager.pages.length).toBeGreaterThan(3);
  expect(
    pager.pages.slice(2).every((page) => page.querySelector('.pg-t')?.textContent.includes('F01')),
  ).toBe(true);
  expect([...root.querySelectorAll('img')].map((img) => img.src)).toEqual(photos.map((p) => p.src));
  expect(root.textContent).toContain('Final remark');
  expect(root.textContent).toContain('Test <wall> & isolate');
});

describe.each(['register', 'house'])('%s inspection pages', (kind) => {
  function render(row: ReportRow, model: ReturnType<typeof reportModel>) {
    const root = document.createElement('div');
    const images = { inspection, view: 'blob:cloud', cloud: true };
    root.innerHTML =
      kind === 'house'
        ? issuePageHtml(row, images, extra)
        : reportHtml(model, new Map([[row.id, images]]));
    return root;
  }
  it('shows only the chosen photos in order with the unavailable reference and 3D view', () => {
    const { row, model } = setup();
    const page = render(row, model);
    const sources = [...page.querySelectorAll('img')].map((img) => img.src);
    expect(sources.filter((src) => src !== 'blob:cloud')).toEqual(['blob:hot', 'blob:marked']);
    expect(sources).toContain('blob:cloud');
    expect(page.textContent).toContain('Thermal · infrared.jpg');
    expect(page.textContent).toContain('Original · missing.jpg');
    expect(page.textContent).toContain('Linked photo unavailable');
    expect(page.textContent).toContain('Marked · west.jpg');
  });
  it('prints the recorded action, note and evidence without interpreting the text as markup', () => {
    const { row, model } = setup();
    const page = render(row, model);
    for (const text of [
      'Note from field',
      'Test <wall> & isolate',
      '1:04 · Unavailable',
      'Wall clearance 2.75 m',
      'Checked <against> seam',
    ]) {
      expect(page.textContent).toContain(text);
    }
    expect(page.textContent).not.toContain('Default action');
    expect(page.querySelector('wall, against')).toBeNull();
  });
});

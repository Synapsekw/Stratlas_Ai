// @vitest-environment jsdom
import { houseReportModel, measurementsCsv, resolveReportBranding } from '@aio/project/export';
import { SURVEY_SETTINGS_FILE, type Issue, type SurveyMeasurement } from '@aio/schema';
import { buildSurveyData, readIssuedSurveyFiles } from './house/surveyData';
import { describe, expect, it } from 'vitest';
import {
  forPrint,
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { deliveryScope, issuedMeasurements, validateIssuedEvidence } from './delivery';
import { reportHtml } from './layout';
import {
  frameHtml,
  coverHtml,
  layoutScope,
  layoutRevision,
  type HouseContext,
} from './house/sections';
import { Pager } from './house/pager';

const revision = {
  reportId: 'CHAMBER-2026',
  revision: 2,
  issuedAt: '2026-11-12T12:14:00Z',
  preparedBy: 'Inspector <A>',
  reviewedBy: 'Reviewer B',
  approvedBy: 'Supervisor C',
  spaceIds: ['tank-a'],
  reason: 'Corrected position by <wall> & verified.',
  previous: 1,
  exceptions: ['F01 retained with local coordinates only.'],
};
function fixture() {
  const manifest = spacesManifest();
  const [a, b] = spacesIssues();
  if (!a || !b) throw new Error('fixture');
  const issue: Issue = {
    ...forPrint(a),
    status: 'approved',
    inspectionReview: {
      classification: 'confirmed',
      photos: [{ layer: 'photos-a', photo: 'snap-1-annotated' }],
      measurementId: 'measure-a',
    },
  };
  const other: Issue = { ...b, status: 'closed' };
  const params = new URLSearchParams({
    ids: issue.id,
    revision: 'verified',
    delivery: JSON.stringify(revision),
  });
  const line = manifest.layers.find((l) => l.kind === 'flightline');
  if (!line) throw new Error('fixture');
  manifest.layers.push({
    ...line,
    id: 'other-line',
    name: 'Omitted flight',
    flight: 'other-flight',
  });
  manifest.captures.push({ id: 'excluded-date', date: '2026-09-06', label: 'Private survey' });
  return { manifest, issue, other, params };
}
describe('issued inspection print scope', () => {
  it('refuses a selection that would silently drop a finding from both reports', () => {
    const { manifest, params, issue } = fixture();
    issue.sightings = issue.sightings.map((s) =>
      s.on === 'image' && s.photo !== 'snap-1' ? { ...s, evidenceOnly: true } : s,
    );
    expect(() => deliveryScope(params, manifest, [issue])).toThrow(/marked photo/i);
  });
  it('refuses a measurement bound to a photo outside the issued selection', () => {
    const { manifest, issue } = fixture();
    issue.inspectionReview = {
      ...issue.inspectionReview,
      measurementPhoto: { layer: 'photos-a', photo: 'snap-1' },
    };
    const entry = { id: 'measure-a', space: 'tank-a' } as SurveyMeasurement;
    expect(() => issuedMeasurements(manifest, [issue], [entry])).toThrow(/measurement/i);
  });
  it('requires an explicit saved selection and refuses drafts or another room', () => {
    const { manifest, params, issue, other } = fixture();
    expect(() => deliveryScope(params, manifest, [{ ...issue, status: 'draft' }])).toThrow(
      /approved/i,
    );
    expect(() => deliveryScope(params, manifest, [other])).toThrow();
    expect(() => deliveryScope(params, manifest, [])).toThrow();
    params.delete('ids');
    expect(() => deliveryScope(params, manifest, [issue])).toThrow();
  });
  it('leaves drafts untouched and includes only approved evidence, flights and local measurements in an issued subset', () => {
    const { manifest, params, issue, other } = fixture();
    const draft = deliveryScope(new URLSearchParams(), manifest, [issue, other]);
    expect(draft.manifest).toBe(manifest);
    const scoped = deliveryScope(params, manifest, [issue]);
    expect(scoped.manifest.spaces?.map((s) => s.id)).toEqual(['tank-a']);
    expect(scoped.manifest.layers.map((l) => l.id)).toEqual(['cloud-a', 'line-a1', 'photos-a']);
    expect(scoped.manifest.captures).toEqual([]);
    expect(
      scoped.manifest.layers.flatMap((l) => (l.kind === 'photos' ? l.items.map((p) => p.id) : [])),
    ).toEqual(['snap-1-annotated']);
    expect(scoped.issues[0]?.sightings.flatMap((s) => (s.on === 'image' ? [s.photo] : []))).toEqual(
      ['snap-1-annotated'],
    );
    const records = [
      { id: 'measure-a', space: 'tank-a' },
      { id: 'unrelated', space: 'tank-a' },
      { id: 'measure-b', space: 'tank-b' },
    ] as SurveyMeasurement[];
    expect(issuedMeasurements(scoped.manifest, scoped.issues, records)).toEqual([records[0]]);
    expect(() =>
      issuedMeasurements(scoped.manifest, scoped.issues, [
        { ...records[0], id: 'measure-a', space: 'tank-b' } as SurveyMeasurement,
      ]),
    ).toThrow(/measurement/i);
    expect(issue.sightings).toHaveLength(4);
  });
  it('exports just the linked measurements in their own local frame without consulting project-wide survey files', async () => {
    const { manifest, issue, params } = fixture();
    const scoped = deliveryScope(params, manifest, [issue]);
    const line: SurveyMeasurement = {
      id: 'measure-a',
      space: 'tank-a',
      family: 'line',
      tool: 'distance',
      label: 'Seam length',
      scope: { kind: 'site' },
      points: [
        [1, 2, 3],
        [4, 6, 3],
      ],
      items: [],
      results: [],
      createdAt: revision.issuedAt,
    };
    const selected = issuedMeasurements(scoped.manifest, scoped.issues, [
      line,
      { ...line, id: 'hidden', label: 'Another measurement' },
    ]);
    const paths: string[] = [];
    const files = await readIssuedSurveyFiles(
      {
        json(path) {
          paths.push(path);
          return Promise.resolve(null);
        },
      },
      scoped.manifest,
      selected,
    );
    if (!files) throw new Error('No measurements');
    const data = await buildSurveyData(files, () => Promise.resolve(null), {
      need: 'measurements-csv',
    });
    expect(paths).toEqual([SURVEY_SETTINGS_FILE]);
    expect(data.measurements.map((m) => m.id)).toEqual(['measure-a']);
    const csv = measurementsCsv(data);
    expect(csv).toContain('Seam length');
    expect(csv).toContain('Local frame of Tank A');
    expect(csv).not.toMatch(/EPSG|Another measurement|Tank B/);
  });
  it('retains the same-room source scan of a linked measurement even if it was taken on a separate flight', () => {
    const { manifest, issue, params } = fixture();
    const cloud = manifest.layers.find((l) => l.kind === 'pointcloud');
    if (!cloud) throw new Error('fixture');
    manifest.layers.push({ ...cloud, id: 'tank-a-other-fl-cloud' });
    const measure = {
      id: 'measure-a',
      space: 'tank-a',
      source: { layer: 'tank-a-other-fl-cloud' },
    } as SurveyMeasurement;
    const linked = issuedMeasurements(manifest, [issue], [measure]);
    const scoped = deliveryScope(params, manifest, [issue], linked);
    expect(scoped.manifest.layers.map((l) => l.id)).toContain('tank-a-other-fl-cloud');
    expect(issuedMeasurements(scoped.manifest, scoped.issues, linked)).toEqual([measure]);
  });
  it('uses all registered scans as a fallback without listing unrelated flights or layers', () => {
    const { manifest, params, issue } = fixture();
    const cloud = manifest.layers.find((l) => l.kind === 'pointcloud');
    if (!cloud) throw new Error('fixture');
    manifest.layers.push(
      { ...cloud, id: 'tank-a-merged' },
      { ...cloud, id: 'tank-a-flight-a-cloud' },
      { ...cloud, id: 'tank-a-other-fl-cloud', name: 'Omitted flight' },
      { ...cloud, id: 'unrelated-drawing', name: 'Confidential' },
    );
    const scoped = deliveryScope(params, manifest, [issue]);
    expect(scoped.manifest.layers.map((l) => l.id)).toEqual([
      'cloud-a',
      'line-a1',
      'photos-a',
      'tank-a-merged',
      'tank-a-flight-a-cloud',
    ]);
    expect(scoped.scene.layers.map((l) => l.id)).toContain('tank-a-other-fl-cloud');
    expect(scoped.scene.layers.map((l) => l.id)).not.toContain('unrelated-drawing');
  });
  it('fails when selected gallery photos cannot decode or the placed pin has no close-up', () => {
    const { issue } = fixture();
    const row = { code: issue.code, position: [1, 2, 3] as [number, number, number] };
    const evidence = {
      photos: [{ src: 'blob:1', caption: 'Shot' }],
      details: [],
      views: {
        overview: 'blob:room',
        detail: 'blob:detail',
        path: true,
        mode: 'inspection' as const,
      },
    };
    expect(() => {
      validateIssuedEvidence(row, { ...evidence, photos: [{ src: null, caption: 'Bad' }] });
    }).toThrow(/F01.*photo/i);
    expect(() => {
      validateIssuedEvidence(row, { ...evidence, views: { ...evidence.views, detail: null } });
    }).toThrow(/F01.*view/i);
    expect(() => {
      validateIssuedEvidence(row, evidence);
    }).not.toThrow();
    expect(() => {
      validateIssuedEvidence(
        { ...row, position: null },
        { ...evidence, views: { ...evidence.views, detail: null } },
      );
    }).not.toThrow();
  });
  it('prints one issue identity, approval history and scope in both templates without draft or superseded content', () => {
    const { manifest, params, issue } = fixture();
    const scoped = deliveryScope(params, manifest, [issue]);
    const h = houseReportModel({
      manifest: scoped.manifest,
      issues: scoped.issues,
      branding: resolveReportBranding(undefined, 'Quadrion'),
      now: new Date(revision.issuedAt),
    });
    const ctx: HouseContext = {
      h,
      delivery: revision,
      images: { overview: [] },
      product: 'Quadrion',
      text: { summary: '', method: '', findings: '' },
    };
    const root = document.createElement('div');
    const pager = new Pager({
      root,
      frame: () => {
        const page = document.createElement('div');
        root.appendChild(page);
        return { page, body: page };
      },
      overflows: () => false,
    });
    pager.start('scope');
    layoutScope(pager, ctx, '01');
    pager.start('approvals');
    layoutRevision(pager, ctx, '02', revision);
    for (const html of [
      reportHtml(h.base, new Map(), revision),
      coverHtml(ctx) + frameHtml(ctx) + root.innerHTML,
    ]) {
      const node = document.createElement('div');
      node.innerHTML = html;
      for (const s of [
        'Issued',
        'CHAMBER-2026',
        'Revision 2',
        'Inspector <A>',
        'Reviewer B',
        'Supervisor C',
        revision.reason,
        revision.exceptions[0],
        'Tank A',
        'Supersedes revision 1',
      ])
        expect(node.textContent).toContain(s);
      expect(node.textContent).not.toMatch(/Draft|Tank B|Private survey|Omitted flight/i);
      expect(node.querySelector('wall')).toBeNull();
    }
    expect(reportHtml(h.base, new Map())).toContain('Draft for review');
    expect(reportHtml(h.base, new Map(), revision)).not.toContain('</span> issues</div>');
    expect(coverHtml({ ...ctx, delivery: undefined })).toContain('Draft for review');
  });
});

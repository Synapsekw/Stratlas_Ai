import { describe, expect, it } from 'vitest';
import { Issue, inspectionKind, inspectionScope } from '@aio/schema';
import { reportModel, resolveReportBranding } from './report';
import { houseReportModel } from './house';
import { forPrint, spacesIssues, spacesManifest } from './spaceFixtures';
import { sampleIssues, sampleManifest } from './fixtures';

const manifest = spacesManifest();
const [poi, other, spare] = spacesIssues();
if (!poi || !other || !spare) throw new Error('missing inspection fixtures');
const branding = resolveReportBranding(undefined, 'Quadrion AI');
const confirmed: Issue = {
  ...forPrint(poi),
  status: 'reviewed',
  inspectionReview: { classification: 'confirmed' },
};
const reference: Issue = { ...spare, inspectionReview: { classification: 'reference' } };

describe('confined space defect scope', () => {
  it('rejects legacy frame links, blank evidence and a 3D import pin as proof of a defect', () => {
    for (const sightings of [
      confirmed.sightings.filter((s) => s.on === 'pointcloud'),
      confirmed.sightings.map((s) =>
        s.on === 'image' ? { ...s, evidenceOnly: true as const } : s,
      ),
      [
        {
          on: 'image' as const,
          layer: 'photos-a',
          photo: 'snap-1',
          geom: { type: 'box' as const, x: 0, y: 0, w: 4000, h: 3000 },
        },
      ],
    ])
      expect(inspectionKind(manifest, { ...confirmed, sightings })).toBe('observation');
  });
  it('keeps imported points as observations until explicitly confirmed, even if rated or approved', () => {
    for (const status of ['draft', 'reviewed', 'approved', 'closed'] as const)
      expect(inspectionKind(manifest, { ...poi, status })).toBe('observation');
    expect(inspectionKind(manifest, Issue.parse(confirmed))).toBe('confirmed');
    expect(inspectionKind(manifest, Issue.parse(reference))).toBe('reference');
    for (const patch of [
      { severity: 'uncertain' as const },
      { title: 'POI-36-1', note: 'POI-36-1' },
      { status: 'draft' as const },
    ])
      expect(inspectionKind(manifest, { ...confirmed, ...patch })).toBe('observation');
    expect(
      inspectionKind(manifest, {
        ...confirmed,
        inspectionReview: { classification: 'observation' },
      }),
    ).toBe('observation');
  });
  it('counts the record only once, with photo links separate from findings in both PDFs', () => {
    const issues = [confirmed, other, reference];
    const register = reportModel({ manifest, issues }, { branding });
    const house = houseReportModel({ manifest, issues, branding });
    for (const model of [register, house.base]) {
      expect(model.total).toBe(1);
      expect(model.review).toEqual({ confirmed: 1, observations: 1, references: 1, photos: 3 });
      expect(model.rows.map((r) => r.code)).toEqual(['F01']);
      for (const rows of [model.byClass, model.byStatus, model.bySeverity, model.byZone])
        expect(rows.reduce((acc, r) => acc + r.count, 0)).toBe(1);
    }
    expect(house.plan.map((p) => p.code)).toEqual(['F01']);
    expect(house.issuePages.map((r) => r.code)).toEqual(['F01']);
    expect(house.uncertain).toEqual([]);
  });
  it('keeps zero-defect inspections distinct from unrelated projects', () => {
    const register = reportModel({ manifest, issues: [poi, other, reference] }, { branding });
    expect(register.total).toBe(0);
    expect(register.review?.observations).toBe(2);
    expect(register.inspection?.inspections).toBe(2);
    expect(inspectionScope(sampleManifest(), sampleIssues()).reportable).toEqual(sampleIssues());
    expect(inspectionScope(sampleManifest(), sampleIssues()).review).toBeUndefined();
  });
});

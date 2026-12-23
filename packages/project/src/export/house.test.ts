import { ProjectManifest, type RoadModel } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { sampleIssues, sampleManifest } from './fixtures';
import {
  defaultIssuePages,
  houseKind,
  houseReportModel,
  houseVolumesOf,
  issueAction,
  narrativeFacts,
  pciRating,
  type HouseVolumes,
} from './house';
import { resolveReportBranding } from './report';
import { spacesIssues, spacesManifest } from './spaceFixtures';

const branding = resolveReportBranding(undefined, 'Quadrion AI');
const now = new Date('2026-10-04T12:00:00Z');

describe('houseReportModel', () => {
  it('prints every section and one page per graded issue by default', () => {
    const h = houseReportModel({
      manifest: sampleManifest(),
      issues: sampleIssues(),
      branding,
      now,
    });
    expect(h.kind).toBe('inspection');
    expect(h.sections).toEqual([
      'contents',
      'summary',
      'scope',
      'site',
      'statistics',
      'register',
      'issues',
      'approvals',
      'appendices',
    ]);
    // the uncertain issue is listed in an appendix, not given a page
    expect(h.issuePages.map((r) => r.code)).toEqual(['D002', 'D010']);
    expect(h.uncertain.map((r) => r.code)).toEqual(['D001']);
    expect(h.totals).toMatchObject({ photos: 3, meshes: 1, walks: 0, walkMinutes: 0 });
    expect(h.withPhoto).toBe(2);
    expect(h.plan.map((p) => [p.code, p.map]).sort()).toEqual([
      ['D001', false],
      ['D002', false],
      ['D010', true],
    ]);
    expect(h.scale[0]?.levels.map((l) => l.label)).toEqual(['Severe', 'Minor']);
  });

  it('follows the section and issue page settings', () => {
    const h = houseReportModel({
      manifest: sampleManifest(),
      issues: sampleIssues(),
      branding,
      now,
      contents: { sections: { contents: false, site: false }, issuePages: 'above-lowest' },
    });
    expect(h.sections).not.toContain('contents');
    expect(h.sections).not.toContain('site');
    expect(h.issuePages.map((r) => r.code)).toEqual(['D002']);
    const none = houseReportModel({
      manifest: sampleManifest(),
      issues: sampleIssues(),
      branding,
      now,
      contents: { issuePages: 'none' },
    });
    expect(none.issuePages).toEqual([]);
    expect(none.sections).not.toContain('issues');
    expect(none.sections).toContain('register');
  });

  it('gives a road survey pages only above the lowest level unless the person chose', () => {
    const manifest = ProjectManifest.parse({ ...sampleManifest(), type: 'road' });
    const h = houseReportModel({ manifest, issues: sampleIssues(), branding, now });
    expect(h.kind).toBe('road');
    expect(h.issuePagesRule).toBe('above-lowest');
    expect(h.issuePages.map((r) => r.code)).toEqual(['D002']);
    const all = houseReportModel({
      manifest,
      issues: sampleIssues(),
      branding,
      now,
      contents: { issuePages: 'all' },
    });
    expect(all.issuePages.map((r) => r.code)).toEqual(['D002', 'D010']);
    expect(defaultIssuePages('inspection')).toBe('all');
    expect(defaultIssuePages('volumetric')).toBe('all');
  });

  it('prints a project without issues', () => {
    const h = houseReportModel({ manifest: sampleManifest(), issues: [], branding, now });
    expect(h.kind).toBe('fusion');
    expect(h.base.total).toBe(0);
    expect(h.issuePages).toEqual([]);
    expect(h.sections).toContain('register');
    expect(h.sections).not.toContain('issues');
    const f = narrativeFacts(h);
    expect(f.issues.total).toBe(0);
    expect(f.issues.worst).toEqual([]);
  });

  it('leaves draft model previews out of the project data', () => {
    const m = sampleManifest();
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const mesh = (id: string, draft: boolean) => ({
      kind: 'mesh' as const,
      id,
      name: id,
      src: { path: `models/${id}.glb` },
      transform: I,
      derived: { kind: 'model' as const, source: ['site'], ...(draft ? { draft: true } : {}) },
    });
    const manifest = ProjectManifest.parse({
      ...m,
      layers: [...m.layers, mesh('model-draft-site', true), mesh('model-site', false)],
    });
    const h = houseReportModel({ manifest, issues: [], branding, now });
    const names = h.layers.map((l) => l.name);
    expect(names).toContain('model-site');
    expect(names).not.toContain('model-draft-site');
  });

  it('keeps issues without photos or positions', () => {
    const issues = sampleIssues().map((i) => ({ ...i, sightings: [] }));
    const h = houseReportModel({ manifest: sampleManifest(), issues, branding, now });
    expect(h.issuePages).toHaveLength(2);
    expect(h.issuePages.every((r) => r.photo === null && r.position === null)).toBe(true);
    expect(h.placed).toBe(0);
    expect(h.plan).toEqual([]);
  });

  it('counts an issue with a linked source even when the preferred image record is missing', () => {
    const manifest = sampleManifest();
    const photos = manifest.layers.find((l) => l.kind === 'photos');
    if (!photos) throw new Error('fixture');
    photos.items = photos.items.filter((p) => p.id !== 'p1');
    const h = houseReportModel({ manifest, issues: sampleIssues(), branding });
    // D002 still has p2. D001 has only the missing p1, and D010 has only a map mark.
    expect(h.withPhoto).toBe(1);
  });

  it('gives the action of the severity level as the recommendation', () => {
    const m = ProjectManifest.parse({
      ...sampleManifest(),
      severityModels: [
        {
          id: 'sev',
          name: 'Facade',
          levels: [
            { value: 1, label: 'Minor', color: '#fad34b', criteria: 'Monitor' },
            { value: 3, label: 'Severe', color: '#ee3f4b', criteria: 'Act', action: 'Repair now' },
          ],
        },
      ],
    });
    const [glass, , map] = sampleIssues();
    if (!glass || !map) throw new Error('fixtures');
    expect(issueAction(m, glass)).toBe('Repair now');
    expect(issueAction(m, map)).toBe('Monitor');
  });

  it('summarises the site inventory the caller worked out from engine results', () => {
    const volumes: HouseVolumes = {
      base: 'Triangulated toe',
      piles: 2,
      dates: [
        { label: 'Jan', date: '2026-01-01', totalM3: 150.4 },
        { label: 'Feb', date: '2026-02-01', totalM3: 160.2 },
      ],
      changeM3: 9.8,
      text: { date: '2026-02-01', total: '160.2 m³', change: '9.8 m³', since: '2026-01-01' },
    };
    const h = houseReportModel({ manifest: sampleManifest(), issues: [], branding, now, volumes });
    expect(h.kind).toBe('volumetric');
    expect(h.volumes).toBe(volumes);
    expect(narrativeFacts(h).volumes).toEqual({
      base: 'Triangulated toe',
      captures: ['2026-01-01', '2026-02-01'],
      piles: 2,
      totalsM3: [150, 160],
      changeM3: 10,
      total: '160.2 m³',
      change: '9.8 m³',
      since: '2026-01-01',
      date: '2026-02-01',
      movers: [],
      notCounted: 0,
    });
    expect(narrativeFacts(h).qa).toBeNull();
    const none = houseReportModel({ manifest: sampleManifest(), issues: [], branding, now });
    expect(none.volumes).toBeNull();
    expect(narrativeFacts(none).volumes).toBeNull();
  });

  it('names the piles that moved most and counts the ones left out', () => {
    const rows = [
      {
        date: '2026-01-01',
        label: 'Jan',
        totalM3: 300,
        parts: [
          { id: 'a', valueM3: 100 },
          { id: 'b', valueM3: 100 },
          { id: 'c', valueM3: 100 },
        ],
      },
      {
        date: '2026-02-01',
        label: 'Feb',
        totalM3: 290,
        parts: [
          { id: 'a', valueM3: 160 },
          { id: 'b', valueM3: 30 },
          { id: 'c', valueM3: 100 },
        ],
        change: { m3: -10 },
        notCounted: [{ id: 'd', reason: 'missing' }],
      },
    ];
    const names: Record<string, string> = { a: 'North pile', b: 'Sand', c: 'Gravel' };
    const v = houseVolumesOf(
      rows,
      ['Toe', 'Toe', 'Toe', 'Toe'],
      (m3) => `${String(m3)} m³`,
      (id) => names[id] ?? id,
    );
    expect(v?.movers).toEqual([
      { label: 'Sand', changeM3: -70, change: '70 m³' },
      { label: 'North pile', changeM3: 60, change: '60 m³' },
    ]);
    expect(v?.notCounted).toBe(1);
    // without names, none are worked out
    expect(houseVolumesOf(rows, ['Toe'], String)?.movers).toBeUndefined();
  });

  it('leaves out moves that round to 0 m³ and keeps the direction from before rounding', () => {
    const volumes: HouseVolumes = {
      base: 'Toe',
      piles: 3,
      dates: [],
      changeM3: null,
      text: { date: '', total: '-', change: null, since: null },
      movers: [
        { label: 'Big', changeM3: -0.6, change: '0.6 m³' },
        { label: 'Tiny', changeM3: 0.4, change: '0.4 m³' },
        { label: 'Tinier', changeM3: -0.4, change: '0.4 m³' },
      ],
    };
    const h = houseReportModel({ manifest: sampleManifest(), issues: [], branding, now, volumes });
    expect(narrativeFacts(h).volumes?.movers).toEqual([
      { label: 'Big', changeM3: -1, up: false, change: '0.6 m³' },
    ]);
  });

  it('carries the survey QA verdicts by date, holds named', () => {
    const manifest = ProjectManifest.parse({
      ...sampleManifest(),
      captures: [
        { id: 'c1', label: 'Survey Jan', date: '2026-01-02' },
        { id: 'c2', label: 'Survey Feb', date: '2026-02-02' },
        { id: 'c3', label: 'Survey Mar', date: '2026-03-02' },
      ],
    });
    const h = houseReportModel({
      manifest,
      issues: [],
      branding,
      now,
      qa: [
        { capture: 'c3', status: 'hold' },
        { capture: 'c1', status: 'pass', checkpoints: true },
        { capture: 'c2', status: 'released' },
      ],
    });
    expect(narrativeFacts(h).qa).toEqual({
      held: [{ label: 'Survey Mar', date: '2026-03-02' }],
      passed: [{ label: 'Survey Jan', date: '2026-01-02' }],
      released: [{ label: 'Survey Feb', date: '2026-02-02' }],
      unchecked: 0,
      withCheckpoints: 1,
    });
  });

  it('rates road sample units under the headline severity', () => {
    const ratings = [
      { min: 86, label: 'Good', color: '#1f9d55' },
      { min: 56, label: 'Fair', color: '#f2c94c' },
      { min: 0, label: 'Failed', color: '#6d6d6d' },
    ];
    expect(pciRating(ratings, 90).label).toBe('Good');
    expect(pciRating(ratings, 60).label).toBe('Fair');
    expect(pciRating(ratings, null).label).toBe('');
    const unit = (id: string, medium: number) => ({
      id,
      pavementM2: 100,
      km: 1,
      pci: { low: medium + 5, medium, high: medium - 5 },
      deducts: [{ distress: 'alligator_cracking', densityPct: 1, deduct: 10 }],
      cells: [[0, 0]] as [number, number][],
    });
    const road: RoadModel = {
      schema: 'aio.road/1',
      name: 'Ring road',
      centreline: { points: [], chainageKm: [], lengthKm: 7.5 },
      pci: {
        standard: 'ASTM D6433',
        severities: ['Low', 'Medium', 'High'],
        headline: 'medium',
        network: { low: 95, medium: 88, high: 77 },
        ratings,
        grid: { cellM: 5, origin: [0, 0, 0] },
        sections: [
          { fromKm: 0, toKm: 0.25, pavementM2: 100, pci: { low: 1, medium: 70, high: 1 } },
        ],
        units: [unit('a', 90), unit('b', 40), unit('c', 60)],
      },
      density: { gridOrigin: [0, 0, 0], sizes: {} },
    };
    const h = houseReportModel({ manifest: sampleManifest(), issues: [], branding, now, road });
    expect(h.kind).toBe('road');
    expect(h.road?.ratings.map((r) => r.count)).toEqual([1, 1, 1]);
    expect(h.road?.worst.map((w) => w.id)).toEqual(['b', 'c', 'a']);
    expect(h.road?.worst[0]?.distress).toBe('alligator cracking');
    expect(h.road?.sections[0]?.rating).toBe('Fair');
    expect(narrativeFacts(h).road?.rating).toBe('Good');
  });

  it('uses the builder type when the manifest has one', () => {
    const m = { ...sampleManifest(), type: 'twin' as const };
    expect(houseKind(m, sampleIssues(), {})).toBe('fusion');
    expect(houseKind(sampleManifest(), [], { volumes: {} })).toBe('volumetric');
  });

  it('counts walk layers and their total length in minutes', () => {
    const base = sampleManifest();
    const walk = (id: string, durationS: number) => ({
      kind: 'walk' as const,
      id: `walk-${id}`,
      name: `Walk ${id}`,
      record: { path: `walks/${id}/walk.json` },
      src: { path: `walks/${id}/playback.mp4` },
      durationS,
    });
    const manifest = ProjectManifest.parse({
      ...base,
      layers: [...base.layers, walk('a', 90), walk('b', 150)],
    });
    const h = houseReportModel({ manifest, issues: sampleIssues(), branding, now });
    expect(h.totals).toMatchObject({ walks: 2, walkMinutes: 4 });
    expect(h.layers.filter((r) => r.kind === 'walk')).toMatchObject([
      { name: 'Walk a', count: 2 },
      { name: 'Walk b', count: 3 },
    ]);
  });
});

describe('the findings plan of a project with spaces', () => {
  it('counts imported inspections separately from captures and skips pending imports', () => {
    const m = spacesManifest();
    const pending = m.spaces?.find((s) => s.id === 'tank-b');
    if (!pending?.source) throw new Error('fixture');
    pending.source.pending = true;
    const manifest = { ...m, layers: m.layers.filter((l) => l.space !== pending.id) };
    const h = houseReportModel({ manifest, issues: [], branding });
    expect(h.inspections).toEqual([{ name: 'Tank A', flights: ['Flight 1'] }]);
    expect(h.captures).toEqual([]);
    expect(h.kind).toBe('inspection');
  });

  it('does not describe a mapped project as a local inspection while an import is pending', () => {
    const local = spacesManifest().spaces?.[0];
    if (!local?.source) throw new Error('fixture');
    local.source.pending = true;
    const manifest = { ...sampleManifest(), spaces: [local] };
    const h = houseReportModel({ manifest, issues: sampleIssues(), branding });
    expect(h.hasLocal).toBe(false);
    expect(h.inspections).toEqual([]);
  });

  it('retains ungraded local findings without adding ungraded site issues to the issue pages', () => {
    const local = spacesManifest();
    const mapped = sampleManifest();
    const manifest = {
      ...local,
      layers: [...local.layers, ...mapped.layers],
      severityModels: [...local.severityModels, ...mapped.severityModels],
    };
    const issues = [...spacesIssues(), ...sampleIssues()];
    const input = { manifest, issues, branding };
    const h = houseReportModel(input);
    expect(h.issuePages.map((r) => r.code)).toEqual(['D002', 'F01', 'D010', 'F02', 'F03']);
    expect(h.uncertain.map((r) => r.code)).toEqual(['D001', 'F02', 'F03']);
    const graded = houseReportModel({ ...input, contents: { issuePages: 'above-lowest' } });
    expect(graded.issuePages.map((r) => r.code)).toEqual(['D002', 'F01']);
    expect(houseReportModel({ ...input, contents: { issuePages: 'none' } }).issuePages).toEqual([]);
  });

  it('keeps the detail section when all local findings are unrated, including unplaced ones', () => {
    const issues = spacesIssues().filter((i) => i.severity === 'uncertain');
    const h = houseReportModel({ manifest: spacesManifest(), issues, branding });
    expect(h.sections).toContain('issues');
    expect(h.issuePages.map((r) => r.code)).toEqual(['F02', 'F03']);
    expect(narrativeFacts(h).issues.worst).toEqual([]);
  });

  it('draws one plan per space, never the points of two spaces in one', () => {
    const h = houseReportModel({
      manifest: spacesManifest(),
      issues: spacesIssues(),
      branding,
      now,
    });
    expect(h.plans?.map((p) => [p.space, p.name, p.points.map((x) => x.code)])).toEqual([
      ['tank-a', 'Tank A', ['F01']],
      ['tank-b', 'Tank B', ['F02']],
    ]);
    // every point is still in the whole list, with its space
    expect(h.plan.map((p) => [p.code, p.space])).toEqual([
      ['F01', 'tank-a'],
      ['F02', 'tank-b'],
    ]);
  });

  it('keeps the one plan of a project without spaces', () => {
    const h = houseReportModel({
      manifest: sampleManifest(),
      issues: sampleIssues(),
      branding,
      now,
    });
    expect(h.plans).toHaveLength(1);
    expect(h.plans?.[0]?.space).toBe('main');
    expect(h.plans?.[0]?.points).toEqual(h.plan);
  });
});

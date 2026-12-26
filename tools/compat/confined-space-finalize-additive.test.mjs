// The confined-space finalization (contract-changes, five rows of 29 Nov 2026) is additive,
// pinned against the 0.21 schema (tools/compat/schema-0.21):
// - `Space.description`, `Space.source.summary`, `Issue.space` and `Issue.external.video` are
//   dropped when 0.21 saves (its objects are not strict); nothing else of the record is lost;
// - a measurement keeps its `space` through 0.21 when its record is loose there;
// - a removal plan or target that names a space is refused by 0.21 (documented).
// The project is the committed output of the Python import of the synthetic export
// (packages/project/src/builder/flyability/__fixtures__/python-output).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as current from '../../packages/schema/src/index.ts';
import * as v021 from './schema-0.21/index.mjs';

const DIR = join(
  import.meta.dirname,
  '..',
  '..',
  'packages',
  'project',
  'src',
  'builder',
  'flyability',
  '__fixtures__',
  'python-output',
);
const base = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8'));
const issues = JSON.parse(readFileSync(join(DIR, 'issues.json'), 'utf8')).issues;
const round = (v) => JSON.parse(JSON.stringify(v));

const summary = {
  at: '2026-11-29T10:00:00Z',
  clouds: { flights: 2, merged: 1 },
  flightLines: 2,
  flights: [{ id: 'f-1', name: 'Flight 1', startedAt: '2026-11-20T08:00:00Z', durationS: 512 }],
  findings: { total: 3, unrated: 3, unplaced: 0, differ: 1 },
  pictures: { original: 3, annotated: 3, thermal: 3 },
  videos: { main: 2, thermal: 2, bytes: 4096, missing: 0 },
  leftOut: {
    poisWithoutSnapshot: 1,
    adjustedPictures: 3,
    cameraFrames: 2,
    thumbnails: 3,
    invalidPoses: 0,
  },
};
const space = {
  ...base.spaces[0],
  description: 'After cleaning',
  source: { ...base.spaces[0].source, summary },
};
const manifest = { ...base, spaces: [space] };
const finding = {
  ...issues[0],
  space: space.id,
  external: { ...issues[0].external, video: { layer: 'video-f-1', t: 12.5 } },
};

describe('the confined-space finalization is additive', () => {
  it('this build reads the description, the summary, the issue space and the video moment', () => {
    const r = current.parseManifest(manifest);
    expect(r.ok).toBe(true);
    expect(round(r.value)).toEqual(manifest);
    expect(round(current.Issue.parse(finding))).toEqual(finding);
  });

  it('0.21 opens the project and drops what it does not know of a space', () => {
    const r = v021.parseManifestTolerant(manifest);
    expect(r.ok).toBe(true);
    // 0.21 drops `spaces` whole when it saves (spaces-additive.test.mjs); the layers are intact
    expect(r.value.manifest).not.toHaveProperty('spaces');
    expect(r.value.manifest.layers.length + r.value.unknownLayers.length).toBe(
      manifest.layers.length,
    );
  });

  it('0.21 drops space, external and evidenceOnly but keeps the linked photos', () => {
    const r = v021.Issue.safeParse(finding);
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty('space');
    expect(r.data).not.toHaveProperty('external');
    expect(r.data).not.toHaveProperty('inspectionReview');
    const rest = Object.fromEntries(
      Object.entries(finding).filter(
        ([k]) => k !== 'space' && k !== 'external' && k !== 'inspectionReview',
      ),
    );
    expect(r.data).toEqual({
      ...rest,
      sightings: finding.sightings.map((s) =>
        Object.fromEntries(
          Object.entries(s).filter(([k]) => k !== 'evidenceOnly' && k !== 'inspectorLabel'),
        ),
      ),
    });
  });

  it('a summary this build cannot read is dropped, and the space stays', () => {
    const odd = { ...manifest, spaces: [{ ...space, source: { ...space.source, summary: 7 } }] };
    const r = current.parseManifest(odd);
    expect(r.ok).toBe(true);
    // the committed import writes a summary of its own, so the comparison leaves the summary out
    const source = Object.fromEntries(
      Object.entries(base.spaces[0].source).filter(([k]) => k !== 'summary'),
    );
    expect(r.value.spaces?.[0]?.source).toEqual(source);
    expect(r.value.spaces?.[0]?.description).toBe('After cleaning');
  });

  it('a measurement with a space is read by both; this build keeps it', () => {
    const measurement = {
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
      space: space.id,
    };
    expect(current.SurveyMeasurement.parse(measurement).space).toBe(space.id);
    expect(v021.SurveyMeasurement.safeParse(measurement).success).toBe(true);
  });

  it('0.21 refuses a space as a removal target and a plan that names spaces (documented)', () => {
    expect(current.RemoveTarget.safeParse({ space: space.id }).success).toBe(true);
    expect(v021.RemoveTarget.safeParse({ space: space.id }).success).toBe(false);
    const plan = { ...current.emptyRemovalPlan(), spaces: [{ id: space.id, name: space.name }] };
    expect(current.RemovalPlan.safeParse(plan).success).toBe(true);
    expect(v021.RemovalPlan.safeParse(plan).success).toBe(false);
    // a plan of this build that removes no space is one 0.21 reads
    expect(v021.RemovalPlan.safeParse(current.emptyRemovalPlan()).success).toBe(true);
  });

  it('the line state is a new member of the queue event; the older states still parse', () => {
    const ev = current.ipcEvents['builder:inspectorQueue'];
    expect(ev.safeParse({ project: 'C:/p', state: 'line', left: 0 }).success).toBe(true);
    expect(ev.safeParse({ project: 'C:/p', state: 'tidied', removed: [] }).success).toBe(true);
  });
});

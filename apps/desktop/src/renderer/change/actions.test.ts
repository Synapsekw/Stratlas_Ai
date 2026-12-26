// @vitest-environment jsdom
import { shiftOfManifest, sightingAnchor } from '@aio/annotate';
import type * as AnnotateModule from '@aio/annotate';
import { buildChangeSet, changeStore, type RegisterRow } from '@aio/change';
import { issuePosition } from '@aio/project/export';
import { Issue, ProjectManifest, type ChangeItem, type Vec3 } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SITE } from '../../../../../packages/change/src/testing';
import { createChangeActions } from './actions';

const effects = vi.hoisted(() => ({ disk: '[]', readOnly: false }));
vi.mock('@aio/annotate', async (original) => {
  const actual = await original<typeof AnnotateModule>();
  return {
    ...actual,
    isAnnotateReadOnly: () => effects.readOnly,
    issueSaver: {
      schedule: (_projectId: string, issues: readonly Issue[]) => {
        effects.disk = JSON.stringify(issues);
      },
    },
  };
});
vi.mock('../author', () => ({ authorName: () => 'tester' }));
vi.mock('../placement', () => ({ offerPlacement: () => undefined }));

const NOW = '2026-12-26T00:00:00.000Z';
const ALIGNED: Vec3 = [15.01969234421591, 7, -25.035253861003312];

function lined(): ProjectManifest {
  return ProjectManifest.parse({
    ...SITE,
    origin: [500000, 3200000, 0],
    captures: SITE.captures.map((c) =>
      c.id === 'd2'
        ? {
            ...c,
            lineUp: { eastM: 3, northM: 5, with: 'd1', at: NOW },
            lineUpTurn: { rotationDeg: 1, scale: 1.01, pivotE: 500010, pivotN: 3200020 },
          }
        : c,
    ),
  });
}

function open(item: ChangeItem, manifest = lined()): RegisterRow {
  workspace.getState().openProject({ id: manifest.id, root: 'memory', manifest }, []);
  const set = buildChangeSet({
    id: 'd1-d2-model',
    from: 'd1',
    to: 'd2',
    producer: 'mesh',
    createdAt: NOW,
    items: [item],
  });
  changeStore.setState({ projectId: manifest.id, readOnly: false, sets: { [set.id]: set } });
  return { setId: set.id, producer: set.producer, item, status: 'open' };
}

const component = (over: Partial<Extract<ChangeItem, { kind: 'component' }>> = {}): ChangeItem => ({
  kind: 'component',
  id: 'component:part-1',
  part: 'part-1',
  verdict: 'added',
  layerFrom: 'model-d1',
  layerTo: 'model-d2',
  at: ALIGNED,
  ...over,
});

function reopened(): Issue {
  const issues = Issue.array().parse(JSON.parse(effects.disk));
  expect(issues).toHaveLength(1);
  const issue = issues[0];
  if (!issue) throw new Error('No saved issue');
  return issue;
}

function expectPoint(actual: Vec3 | null | undefined, expected: Vec3): void {
  expect(actual).toHaveLength(3);
  for (let i = 0; i < 3; i++) expect(actual?.[i]).toBeCloseTo(expected[i] ?? 0, 8);
}

beforeEach(async () => {
  effects.disk = '[]';
  effects.readOnly = false;
  await changeStore.getState().load(null);
  vi.stubGlobal('aio', {
    invoke: (channel: string) => {
      if (channel === 'change:write') return Promise.resolve({ ok: true });
      if (channel === 'detections:read')
        return Promise.resolve({
          ok: true,
          files: [
            {
              name: 'pass.json',
              file: {
                layer: 'photos-d2',
                detections: [
                  { id: 'box-1', photo: 'photos-d2-0', bbox: [1, 2, 4, 6], space: 'preview' },
                ],
              },
            },
          ],
        });
      throw new Error(`Unexpected channel ${channel}`);
    },
  });
});

afterEach(async () => {
  await changeStore.getState().load(null);
  vi.unstubAllGlobals();
});

describe('making issues from aligned Construction changes', () => {
  it('saves a component in its date frame and reopens at the original marker in views and reports', async () => {
    const manifest = lined();
    const item = component();
    const before = structuredClone(item);
    const row = open(item, manifest);
    expect(await createChangeActions().makeIssue(row)).toBeNull();
    const issue = reopened();
    expect(issue.capture).toBe('d2');
    const sighting = issue.sightings[0];
    if (sighting?.on !== 'mesh' || sighting.geom.type !== 'spoint') throw new Error('No mesh pin');
    // Independently: 1.01 * 2 m at 1 degree, about local [10, -20], then east 3/north 5.
    expectPoint(sighting.geom.p, [12, 7, -20]);
    expect(sighting.layer).toBe('model-d2');
    expectPoint(sightingAnchor(sighting, shiftOfManifest(manifest)), ALIGNED);
    expectPoint(issuePosition(issue, shiftOfManifest(manifest)), ALIGNED);
    expect(changeStore.getState().sets[row.setId]?.items[0]?.review?.issueId).toBe(issue.id);
    expect(item).toEqual(before);
    // Removing the date line-up carries the issue back with its model, without rewriting it.
    expectPoint(sightingAnchor(sighting, shiftOfManifest(SITE)), [12, 7, -20]);
  });

  it('uses the component layer instead of a different available model frame', async () => {
    const manifest = lined();
    // The component names the unshifted source model; the fallback is the shifted later model.
    const row = open(component({ layerTo: 'model-d1', at: [12, 7, -20] }), manifest);
    expect(await createChangeActions().makeIssue(row)).toBeNull();
    const sighting = reopened().sightings[0];
    if (sighting?.on !== 'mesh' || sighting.geom.type !== 'spoint') throw new Error('No mesh pin');
    expect(sighting.layer).toBe('model-d1');
    expectPoint(sighting.geom.p, [12, 7, -20]);
  });

  it('keeps an unaligned component at its supplied position', async () => {
    const row = open(component({ at: [12, 7, -20] }), SITE);
    expect(await createChangeActions().makeIssue(row)).toBeNull();
    expectPoint(issuePosition(reopened(), shiftOfManifest(SITE)), [12, 7, -20]);
  });

  it('refuses removed components before attaching their earlier position to a later-date issue', async () => {
    const row = open(component({ verdict: 'removed', at: [12, 7, -20] }));
    const actions = createChangeActions();
    expect(actions.canMakeIssue(row.item)).toBe(false);
    expect(await actions.makeIssue(row)).not.toBeNull();
    expect(workspace.getState().issues).toEqual([]);
    expect(JSON.parse(effects.disk)).toEqual([]);
    expect(changeStore.getState().sets[row.setId]?.items[0]?.review).toBeUndefined();
  });

  it('retains raw vector coordinates even when their date is lined up', async () => {
    const manifest = lined();
    manifest.layers.push({
      kind: 'vector',
      id: 'tracks-d2',
      name: 'Tracks',
      visible: true,
      capture: 'd2',
      src: { path: 'vectors/tracks.json' },
      format: 'geojson',
    });
    const geometry = {
      type: 'LineString',
      coordinates: [
        [57, 28.9],
        [57.001, 28.901],
      ],
    };
    vi.stubGlobal('fetch', () =>
      Promise.resolve({ json: () => Promise.resolve({ features: [{ id: 'track', geometry }] }) }),
    );
    const row = open(
      {
        kind: 'vector',
        id: 'vector:track',
        verdict: 'added',
        layerTo: 'tracks-d2',
        featureTo: 'track',
      },
      manifest,
    );
    expect(await createChangeActions().makeIssue(row)).toBeNull();
    expect(reopened().sightings).toEqual([{ on: 'map', layer: 'tracks-d2', geojson: geometry }]);
  });

  it('retains image coordinates from a detection on a lined-up date', async () => {
    const row = open({
      kind: 'detection',
      id: 'detection:1',
      classId: 'damage',
      verdict: 'new',
      toIds: ['pass.json#box-1'],
    });
    expect(await createChangeActions().makeIssue(row)).toBeNull();
    expect(reopened().sightings).toEqual([
      {
        on: 'image',
        layer: 'photos-d2',
        photo: 'photos-d2-0',
        geom: { type: 'box', x: 1, y: 2, w: 3, h: 4 },
      },
    ]);
  });

  it('refuses issue creation in a read-only project', async () => {
    const row = open(component());
    effects.readOnly = true;
    expect(await createChangeActions().makeIssue(row)).not.toBeNull();
    expect(workspace.getState().issues).toEqual([]);
    expect(JSON.parse(effects.disk)).toEqual([]);
  });
});

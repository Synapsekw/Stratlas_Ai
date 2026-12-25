import {
  defaultSurveySettings,
  SurveySettings,
  SURVEY_SETTINGS_FILE,
  Issue,
  MeasurementsFile,
  ProjectManifest,
  type Layer,
} from '@aio/schema';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spacesIssues, spacesManifest } from '../export/spaceFixtures';
import { validatePackage } from '../import/package';
import { buildInspectionPackage } from './inspection';
import { openPackage } from './package';
import { writeZip, type ZipMember } from './writer';

let root: string;
const scope = {
  spaceIds: ['tank-a'],
  photos: true,
  videos: true,
  clouds: true,
  paths: true,
  measurements: true,
};
const at = '2026-11-02T10:00:00Z';
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'scoped-inspection-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(path: string, data = 'example') {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), data);
}

const video = (id: string): Layer => ({
  kind: 'video',
  id,
  name: id,
  space: 'tank-a',
  visible: false,
  src: { path: 'video/' + id + '.mp4' },
  flight: { src: { path: 'flights/line-a1.json' }, startUtcMs: 0 },
  offsetMs: 0,
  lens: { model: 'pinhole', hfovDeg: 70, aspect: 1.33 },
});

function json(members: ZipMember[], name: string): unknown {
  const member = members.find((m) => m.name === name);
  if (!member || !('data' in member)) throw new Error('Expected filtered ' + name);
  return JSON.parse(Buffer.from(member.data).toString('utf8'));
}
function issuesFrom(members: ZipMember[]) {
  return Issue.array().parse((json(members, 'issues.json') as { issues: unknown }).issues);
}

async function sample() {
  const m = spacesManifest();
  const [issue, other, unplaced] = spacesIssues();
  const pics = m.layers.find((l) => l.kind === 'photos');
  const source = m.spaces?.[0]?.source;
  if (!pics || !source || !issue?.external || !other || !unplaced) throw new Error('fixture');
  issue.status = 'approved';
  issue.inspectionReview = {
    photos: [{ layer: 'photos-a', photo: 'snap-1-annotated' }],
    measurementId: 'ruler',
    measurementPhoto: { layer: 'photos-a', photo: 'snap-1-annotated' },
  };
  issue.external.video = { layer: 'clip', t: 1.5 };
  issue.external.snapshots.push('private-image');
  pics.items.push({ id: 'private-image', src: { path: 'photos/private-image.jpg' } });
  m.captures = [{ id: 'private-date', date: '2026-11-02', label: 'private-date' }];
  m.layers.push(video('clip'), video('heat'), video('private-video'), {
    kind: 'flightline',
    id: 'private-line',
    name: 'private-line',
    flight: 'private-flight',
    space: 'tank-a',
    src: { path: 'flights/private.json' },
    visible: true,
    bootStartS: 0,
  });
  source.summary = {
    at,
    clouds: { flights: 0, merged: 1 },
    flightLines: 2,
    flights: [
      { id: 'flight-a1', name: 'First' },
      { id: 'private-flight', name: 'private-flight' },
    ],
    findings: { total: 20, unrated: 15, unplaced: 9, differ: 3 },
    pictures: { original: 20, annotated: 20, thermal: 20 },
    videos: {
      main: 2,
      thermal: 1,
      bytes: 90000,
      missing: 0,
      copies: [
        { layer: 'clip', flight: 'flight-a1', kind: 'main', state: 'ready' },
        { layer: 'heat', flight: 'flight-a1', kind: 'thermal', state: 'ready' },
        { layer: 'private-video', flight: 'private-flight', kind: 'main', state: 'ready' },
      ],
    },
    leftOut: {
      poisWithoutSnapshot: 100,
      adjustedPictures: 0,
      cameraFrames: 0,
      thumbnails: 0,
      invalidPoses: 0,
    },
  };
  await Promise.all(
    [
      'clouds/cloud-a.copc.laz',
      'clouds/cloud-b.copc.laz',
      'photos/snap-1.jpg',
      'photos/snap-1-annotated.jpg',
      'photos/snap-1-thermal.jpg',
      'photos/private-image.jpg',
      'video/clip.mp4',
      'video/heat.mp4',
      'video/private-video.mp4',
      'flights/private.json',
      'flights/line-a1.json',
      'report/superseded.pdf',
      'thumbnail.jpg',
      'journal/private.json',
    ].map((p) => put(p)),
  );
  const ruler = {
    id: 'ruler',
    space: 'tank-a',
    family: 'line',
    tool: 'distance',
    label: 'Length',
    scope: { kind: 'site' },
    source: { layer: 'cloud-a' },
    points: [
      [0, 0, 0],
      [1, 1, 1],
    ],
    items: [],
    results: [],
    createdAt: at,
    extra: 'private-unknown',
  };
  await put(
    'survey/measurements.json',
    JSON.stringify({
      schema: 'aio.measurements/1',
      measurements: [
        ruler,
        { ...ruler, id: 'private-measurement' },
        { ...ruler, id: 'other-measurement', space: 'tank-b' },
      ],
      kitPilesConverted: ['private-id'],
    }),
  );
  return { m, issue, other, unplaced };
}

describe('inspection delivery archive', () => {
  it('keeps only measurement display preferences, and only when sending measurements', async () => {
    const { m, issue } = await sample();
    const settings = defaultSurveySettings();
    settings.units.distance = 'mm';
    settings.precision.distance = 1;
    settings.locale = 'imperial';
    const angles = { angle: 'deg', bearing: 'deg', precision: 1 };
    await put(
      SURVEY_SETTINGS_FILE,
      JSON.stringify({
        ...settings,
        angles: { ...angles, internal: 'private-angle' },
        calibration: 'private-calibration',
        internal: 'private-other',
      }),
    );
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    const kept = SurveySettings.parse(json(plan.members, SURVEY_SETTINGS_FILE));
    expect(kept).toEqual({ ...settings, angles });
    expect(JSON.stringify(kept)).not.toContain('private');
    const none = await buildInspectionPackage(root, m, [issue], { ...scope, measurements: false });
    expect(none.members.map((f) => f.name)).not.toContain(SURVEY_SETTINGS_FILE);
    await put(SURVEY_SETTINGS_FILE, 'bad settings');
    const bad = await buildInspectionPackage(root, m, [issue], scope);
    expect(bad.missing.join(' ')).toMatch(/survey settings/i);
  });
  it('includes the original location of a moved pin only when its own scan is included', async () => {
    const { m, issue } = await sample();
    if (!issue.external) throw new Error('fixture');
    issue.external.locationCheck = 'moved';
    issue.external.hitDistanceM = null;
    issue.external.originalLocation = {
      layer: 'cloud-a',
      p: [7, 8, 9],
      locationCheck: 'unchecked',
      hitDistanceM: 3.4,
    };
    const full = await buildInspectionPackage(root, m, [issue], scope);
    expect(issuesFrom(full.members)[0]?.external?.originalLocation).toEqual(
      issue.external.originalLocation,
    );
    const limited = await buildInspectionPackage(root, m, [issue], { ...scope, clouds: false });
    expect(issuesFrom(limited.members)[0]?.external?.originalLocation).toBeUndefined();
    issue.external.originalLocation.layer = 'cloud-b';
    const otherRoom = await buildInspectionPackage(root, m, [issue], scope);
    expect(issuesFrom(otherRoom.members)[0]?.external?.originalLocation).toBeUndefined();
    expect(otherRoom.members.map((m) => m.name)).not.toContain('clouds/cloud-b.copc.laz');
  });

  it('excludes stale source readings from the current conflict count', async () => {
    const { m, issue } = await sample();
    if (!issue.external) throw new Error('fixture');
    issue.external.locationCheck = 'disagrees';
    issue.external.locationSourceChanged = true;
    issue.external.hitDistanceM = 0.1;
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.manifest.spaces?.[0]?.source?.summary?.findings.differ).toBe(0);
  });

  it('rebuilds shared records and includes exactly the chosen finding, its approved pictures, linked measurement and flight', async () => {
    const { m, issue } = await sample();
    const original = JSON.stringify([m, issue]);
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.missing).toEqual([]);
    expect(plan.members.map((f) => f.name)).toEqual([
      'clouds/cloud-a.copc.laz',
      'flights/line-a1.json',
      'issues.json',
      'photos/snap-1-annotated.jpg',
      'survey/measurements.json',
      'video/clip.mp4',
      'video/heat.mp4',
    ]);
    const issues = issuesFrom(plan.members);
    expect(issues[0]?.sightings.map((s) => s.on)).toEqual(['pointcloud', 'image']);
    expect(issues[0]?.inspectionReview).toMatchObject(issue.inspectionReview ?? {});
    const ruler = MeasurementsFile.parse(
      json(plan.members, 'survey/measurements.json'),
    ).measurements;
    expect(ruler.map((row) => row.id)).toEqual(['ruler']);
    expect(plan.manifest.spaces?.[0]?.source?.summary).toMatchObject({
      findings: { total: 1 },
      pictures: { original: 0, annotated: 1, thermal: 0 },
      flightLines: 1,
    });
    expect(JSON.stringify([plan.manifest, issues, ruler, plan.excludedLayers])).not.toMatch(
      /tank-b|private-|other-measurement/,
    );
    expect(JSON.stringify([m, issue])).toBe(original);
    validatePackage(plan.manifest, issues);
    const dest = join(root, 'customer.aio');
    await writeZip(dest, [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(plan.manifest)) },
      ...plan.members,
    ]);
    const opened = await openPackage(dest);
    if (!opened.ok) throw new Error(opened.error);
    const { archive, manifest, issuesJson } = opened.value;
    expect([...archive.entries.keys()]).toEqual([
      'manifest.json',
      ...plan.members.map((f) => f.name),
    ]);
    const saved: unknown = JSON.parse(
      (await archive.read('survey/measurements.json')).toString('utf8'),
    );
    expect(MeasurementsFile.parse(saved).measurements).toEqual(ruler);
    const checked = validatePackage(manifest, (issuesJson as { issues: unknown[] }).issues);
    expect(checked.issues).toEqual(issues);
    expect(JSON.stringify([manifest, issuesJson, saved])).not.toMatch(
      /tank-b|private-|other-measurement/,
    );
  });
  it('opens a photo-only delivery without a cloud and strips every excluded media reference', async () => {
    const { m, issue } = await sample();
    issue.inspectionReview = {
      ...issue.inspectionReview,
      locator: {
        component: 'Joint',
        view: { layer: 'cloud-a', position: [0, 0, 0], eye: [1, 2, 3], target: [0, 0, 0] },
      },
    };
    const plan = await buildInspectionPackage(root, m, [issue], {
      ...scope,
      clouds: false,
      videos: false,
      paths: false,
      measurements: false,
    });
    expect(plan.missing).toEqual([]);
    expect(plan.omitted.length).toBeGreaterThan(0);
    expect(plan.excludedLayers).toEqual(
      expect.arrayContaining(['cloud-a', 'clip', 'heat', 'line-a1']),
    );
    expect(plan.excludedLayers).not.toContain('private-video');
    expect(plan.members.map((m) => m.name)).toEqual(['issues.json', 'photos/snap-1-annotated.jpg']);
    const issues = issuesFrom(plan.members);
    expect(issues[0]?.external?.video).toBeUndefined();
    expect(issues[0]?.inspectionReview?.locator).toEqual({ component: 'Joint' });
    expect(issues[0]?.inspectionReview?.measurementId).toBeUndefined();
    expect(issues[0]?.inspectionReview?.measurementPhoto).toBeUndefined();
    validatePackage(plan.manifest, issues);
    const dest = join(root, 'delivery.aio');
    await writeZip(dest, [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(plan.manifest)) },
      ...plan.members,
    ]);
    const opened = await openPackage(dest);
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(opened.value.manifest.layers).toHaveLength(1);
  });
  it('keeps required video poses once when visible flight lines are omitted', async () => {
    const { m, issue } = await sample();
    const plan = await buildInspectionPackage(root, m, [issue], {
      ...scope,
      paths: false,
      photos: false,
    });
    expect(plan.missing).toEqual([]);
    expect(plan.members.filter((f) => f.name === 'flights/line-a1.json')).toHaveLength(1);
    expect(plan.manifest.layers.map((l) => l.kind)).toEqual(['pointcloud', 'video', 'video']);
    const issues = issuesFrom(plan.members);
    expect(issues[0]?.inspectionReview?.photos).toBeUndefined();
    expect(issues[0]?.inspectionReview?.measurementPhoto).toBeUndefined();
    expect(issues[0]?.external?.video?.t).toBe(1.5);
    validatePackage(plan.manifest, issues);
  });
  it('blocks a selection that leaves a finding without any sighting, never inventing a point', async () => {
    const { m, unplaced } = await sample();
    const plan = await buildInspectionPackage(root, m, [unplaced], { ...scope, photos: false });
    expect(plan.missing.join(' ')).toMatch(/F03.*photo/i);
  });
  it('distinguishes a missing photo, video or linked measurement from media the sender turned off', async () => {
    const { m, issue } = await sample();
    await rm(join(root, 'photos/snap-1-annotated.jpg'));
    await rm(join(root, 'video/clip.mp4'));
    issue.inspectionReview = { ...issue.inspectionReview, measurementId: 'other-measurement' };
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.missing.join(' ')).toMatch(/snap-1-annotated/);
    expect(plan.missing.join(' ')).toMatch(/clip/);
    expect(plan.missing.join(' ')).toMatch(/measurement/i);
    expect(plan.members.map((m) => m.name)).not.toContain('survey/measurements.json');
    const other = await buildInspectionPackage(root, m, [issue], {
      ...scope,
      videos: false,
      photos: false,
      measurements: false,
    });
    expect(other.missing).toEqual([]);
    expect(other.omitted.length).toBeGreaterThan(0);
  });
  it('refuses other rooms, stale ids, and references into private project records', async () => {
    const { m, issue, other } = await sample();
    await expect(buildInspectionPackage(root, m, [other], scope)).rejects.toThrow(/space|room/i);
    await expect(
      buildInspectionPackage(root, m, [issue], { ...scope, spaceIds: ['tank-a', 'bad'] }),
    ).rejects.toThrow(/space|room/i);
    const clip = m.layers.find((l) => l.id === 'clip');
    if (clip?.kind !== 'video') throw new Error('fixture');
    clip.flight.src = { path: 'journal/private.json' };
    const plan = await buildInspectionPackage(root, ProjectManifest.parse(m), [issue], scope);
    expect(plan.missing.length).toBeGreaterThan(0);
    expect(plan.members.map((m) => m.name)).not.toContain('journal/private.json');
  });

  it('rejects an empty selected room or a pending import instead of adding its scan', async () => {
    const { m, issue } = await sample();
    await expect(
      buildInspectionPackage(root, m, [issue], { ...scope, spaceIds: ['tank-a', 'tank-b'] }),
    ).rejects.toThrow(/room/i);
    const source = m.spaces?.[0]?.source;
    if (!source) throw new Error('fixture');
    source.pending = true;
    await expect(buildInspectionPackage(root, m, [issue], scope)).rejects.toThrow(/room/i);
  });
  it('retains display units and validates the source room before stripping omitted measurement layers', async () => {
    const { m, issue } = await sample();
    const opts = { ...scope, clouds: false };
    const path = 'survey/measurements.json';
    const writeRuler = async (layer: string) =>
      put(
        path,
        JSON.stringify({
          schema: 'aio.measurements/1',
          measurements: [
            {
              id: 'ruler',
              space: 'tank-a',
              family: 'line',
              tool: 'distance',
              label: 'Length',
              units: { distance: 'ft' },
              scope: { kind: 'site' },
              source: { layer },
              points: [
                [0, 0, 0],
                [1, 1, 1],
              ],
              items: [],
              results: [],
              createdAt: at,
            },
          ],
        }),
      );
    await writeRuler('cloud-a');
    const plan = await buildInspectionPackage(root, m, [issue], opts);
    const row = MeasurementsFile.parse(json(plan.members, path)).measurements[0];
    expect(row?.units?.distance).toBe('ft');
    expect(row?.source).toBeUndefined();
    await writeRuler('cloud-b');
    const bad = await buildInspectionPackage(root, m, [issue], opts);
    expect(bad.missing.join(' ')).toMatch(/measurement/i);
    expect(bad.members.map((m) => m.name)).not.toContain(path);
  });
  it('includes a combined scan and only the selected flight from the same room even if the visible flight is different', async () => {
    const { m, issue } = await sample();
    const names = ['tank-a-merged', 'tank-a-flight-a-cloud', 'tank-a-private-cloud'];
    for (const id of names) {
      const path = 'clouds/flyability/tank-a/' + id + '.copc.laz';
      m.layers.push({
        id,
        name: id,
        space: 'tank-a',
        visible: id.includes('private'),
        kind: 'pointcloud',
        format: 'copc',
        src: { path },
      });
      await put(path);
    }
    m.layers.push({
      id: 'tank-b-line',
      name: 'private-line',
      space: 'tank-b',
      visible: true,
      kind: 'flightline',
      src: { path: 'flights/private.json' },
      flight: 'flight-a1',
      bootStartS: 0,
    });
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    const namesInPlan = plan.manifest.layers.map((l) => l.id);
    expect(namesInPlan).toEqual(expect.arrayContaining(['tank-a-merged', 'tank-a-flight-a-cloud']));
    expect(namesInPlan).not.toContain('tank-b-line');
    expect(namesInPlan).not.toContain('tank-a-private-cloud');
    expect(
      plan.manifest.layers.some(
        (l) => l.kind === 'pointcloud' && l.visible && l.id === 'tank-a-merged',
      ),
    ).toBe(true);
  });
  it('rejects a stale cross-flight video link and cross-room asset path, even when both files exist', async () => {
    const { m, issue } = await sample();
    if (!issue.external?.video) throw new Error('fixture');
    issue.external.video.layer = 'private-video';
    const pics = m.layers.find((l) => l.kind === 'photos');
    const pic = pics?.items.find((p) => p.id === 'snap-1-annotated');
    if (!pic) throw new Error('fixture');
    const path = 'imports/flyability/tank-b/photos/stray.jpg';
    await put(path);
    pic.src = { path };
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.missing.join(' ')).toMatch(/video/i);
    expect(plan.members.map((f) => f.name)).not.toContain('video/private-video.mp4');
    expect(plan.members.map((f) => f.name)).not.toContain(path);
  });
  it('excludes stale evidence subjects, supports default photos and handles a selected flight with no videos', async () => {
    const { m, issue } = await sample();
    issue.inspectionReview = {
      decisions: [
        {
          kind: 'missing-photo',
          reason: 'private-subject',
          subject: 'private-image',
          outcome: 'deferred',
          at,
        },
      ],
    };
    if (issue.external) delete issue.external.video;
    const summary = m.spaces?.[0]?.source?.summary;
    if (summary) delete summary.videos;
    m.layers = m.layers.filter((l) => l.kind !== 'video');
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.missing).toEqual([]);
    expect(plan.members.map((f) => f.name).filter((p) => p.startsWith('photos/'))).toEqual([
      'photos/snap-1-annotated.jpg',
      'photos/snap-1-thermal.jpg',
      'photos/snap-1.jpg',
    ]);
    expect(JSON.stringify(issuesFrom(plan.members))).not.toMatch(/private-/);
  });

  it('refuses an ambiguous selected photo ID and never adds the obsolete file', async () => {
    const { m, issue } = await sample();
    const photos = m.layers.find((l) => l.kind === 'photos');
    if (!photos) throw new Error('fixture');
    photos.items.unshift({ id: 'snap-1-annotated', src: { path: 'photos/private-image.jpg' } });
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.members.map((p) => p.name)).not.toContain('photos/private-image.jpg');
    expect(plan.missing.join(' ')).toMatch(/duplicate|ambiguous/i);
  });
  it('does not follow a photo into a prior report or keep unsupported file-backed annotations', async () => {
    const { m, issue } = await sample();
    const path = 'report/private-photo.jpg';
    const photos = m.layers.find((l) => l.kind === 'photos');
    const pic = photos?.items.find((i) => i.id === 'snap-1-annotated');
    if (!pic) throw new Error('fixture');
    await put(path);
    pic.src = { path };
    issue.sightings.push({
      on: 'pointcloud',
      layer: 'cloud-a',
      geom: { type: 'selection', count: 1, lod: 2, src: { path: 'private-selection.bin' } },
    });
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.members.map((f) => f.name)).not.toContain(path);
    expect(JSON.stringify(issuesFrom(plan.members))).not.toMatch(/private-/);
    expect(plan.missing.join(' ')).toMatch(/selection|annotation/i);
  });
  it('blocks a failed video copy even when the old layer and file still exist', async () => {
    const { m, issue } = await sample();
    const copy = m.spaces?.[0]?.source?.summary?.videos?.copies?.[0];
    if (!copy) throw new Error('fixture');
    copy.state = 'failed';
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.missing.join(' ')).toMatch(/video/i);
    expect(plan.members.map((f) => f.name)).not.toContain('video/clip.mp4');
    expect(issuesFrom(plan.members)[0]?.external?.video).toBeUndefined();
  });
  it('keeps a linked measurement’s own registered scan only when scans and measurements are selected', async () => {
    const { m, issue } = await sample();
    const layer = m.layers.find((l) => l.id === 'cloud-a');
    if (!layer) throw new Error('fixture');
    m.layers.push({ ...layer, id: 'tank-a-merged' });
    const sighting = issue.sightings[0];
    if (!sighting) throw new Error('fixture');
    sighting.layer = 'tank-a-merged';
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(plan.missing).toEqual([]);
    const row = MeasurementsFile.parse(json(plan.members, 'survey/measurements.json'))
      .measurements[0];
    expect(row?.source?.layer).toBe('cloud-a');
    expect(plan.manifest.layers.some((l) => l.id === 'cloud-a')).toBe(true);
    const noMeasurement = await buildInspectionPackage(root, m, [issue], {
      ...scope,
      measurements: false,
    });
    expect(noMeasurement.manifest.layers.some((l) => l.id === 'cloud-a')).toBe(false);
  });

  it('drops old resolution dates, cross-date alignment references and unknown capture metadata', async () => {
    const { m, issue } = await sample();
    issue.capture = 'today';
    issue.resolvedIn = 'private-date';
    m.captures.push({
      id: 'today',
      date: '2026-11-01',
      label: 'Source flight',
      lineUp: { eastM: 1, northM: 2, with: 'private-date', at },
      lineUpTurn: { rotationDeg: 1, scale: 1, pivotE: 1, pivotN: 2 },
      verticalAccuracy: { source: 'check', sigmaM: 0.1, extra: 'private-extra' },
    });
    const plan = await buildInspectionPackage(root, m, [issue], scope);
    expect(JSON.stringify([plan.manifest, issuesFrom(plan.members)])).not.toMatch(
      /private-|lineUp/,
    );
    expect(plan.manifest.captures).toHaveLength(1);
  });
  it('reopens every permitted media combination and blocks every empty one before writing issues', async () => {
    const { m, issue } = await sample();
    for (let mask = 0; mask < 32; mask++) {
      const choices = {
        ...scope,
        photos: Boolean(mask & 1),
        clouds: Boolean(mask & 2),
        paths: Boolean(mask & 4),
        videos: Boolean(mask & 8),
        measurements: Boolean(mask & 16),
      };
      const plan = await buildInspectionPackage(root, m, [issue], choices);
      if (!choices.photos && !choices.clouds) {
        expect(plan.missing.join(' ')).toMatch(/no sighting/);
        expect(plan.members.some((f) => f.name === 'issues.json')).toBe(false);
        continue;
      }
      expect(plan.missing).toEqual([]);
      const dest = join(root, String(mask) + '.aio');
      await writeZip(dest, [
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(plan.manifest)) },
        ...plan.members,
      ]);
      const opened = await openPackage(dest);
      if (!opened.ok) throw new Error(opened.error);
      const { archive, manifest, issuesJson } = opened.value;
      const checked = validatePackage(manifest, (issuesJson as { issues: unknown[] }).issues);
      expect(checked.issues).toHaveLength(1);
      expect(archive.entries.has('survey/measurements.json')).toBe(choices.measurements);
      expect(archive.entries.has('flights/line-a1.json')).toBe(choices.paths || choices.videos);
      expect(archive.entries.has('photos/snap-1-annotated.jpg')).toBe(choices.photos);
      expect(archive.entries.has('clouds/cloud-a.copc.laz')).toBe(choices.clouds);
      expect(archive.entries.has('video/clip.mp4')).toBe(choices.videos);
      expect(JSON.stringify([manifest, issuesJson])).not.toMatch(/private-|tank-b/);
    }
  });
});

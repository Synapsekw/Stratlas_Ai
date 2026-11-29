import { MEASUREMENTS_FILE, type MeasurementsFile, type SurveyMeasurement } from '@aio/schema';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHANGED_ON_DISK_PHRASE, seenFiles } from './fsutil';
import { readIssues, writeIssues } from './project';
import { removeAnswer, type RemovalDeps } from './removal';
import { readMeasurements, writeMeasurements, type SurveyProjects } from './survey';
import { sampleIssue, sampleManifest, writeProject } from './testing';

/*
 * A deleted space takes its findings out of `issues.json` and its measurements out of
 * `survey/measurements.json`. Main remembers both files as the window last read them, so the
 * removal has to renew what it remembers: the window's next save of either file is then taken,
 * and it is still refused when someone else changed the file before the removal.
 */

let base: string;
let root: string;
const projects: SurveyProjects = {
  root: (id) => (id === 'p' ? root : undefined),
  package: () => undefined,
};
const deps = (): RemovalDeps => ({
  root: (id) => (id === 'p' ? root : undefined),
  isPackage: () => false,
  jobs: () => [],
  deleteJob: () => true,
  flushJobs: () => Promise.resolve(),
  log: () => undefined,
});

const measurement = (id: string, space?: string): SurveyMeasurement => ({
  id,
  family: 'line',
  tool: 'distance',
  label: id,
  scope: { kind: 'site' },
  ...(space === undefined ? {} : { space }),
  points: [
    [1, 2, 3],
    [4, 5, 6],
  ],
  items: [],
  results: [],
  createdAt: '2026-11-29T06:00:00.000Z',
});
const cloud = (id: string, space: string) => ({
  kind: 'pointcloud' as const,
  id,
  name: id,
  visible: true,
  src: { path: `imports/flyability/${space}/${id}.copc.laz` },
  format: 'copc' as const,
  space,
});
const onCloud = (id: string, layer: string) =>
  sampleIssue({
    id,
    code: `F0${id.slice(-1)}`,
    sightings: [{ on: 'map', layer, geojson: {} }],
  });
const measurementsPath = () => join(root, ...MEASUREMENTS_FILE.split('/'));
const issueIdsOnDisk = async () =>
  (
    JSON.parse(await readFile(join(root, 'issues.json'), 'utf8')) as { issues: { id: string }[] }
  ).issues.map((i) => i.id);
const measurementIdsOnDisk = async () =>
  (JSON.parse(await readFile(measurementsPath(), 'utf8')) as MeasurementsFile).measurements.map(
    (m) => m.id,
  );

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-space-records-'));
  root = join(base, 'project');
  const m = sampleManifest();
  const space = (id: string, name: string) => ({
    id,
    name,
    crs: { local: 'flyability' },
    origin: [0, 0, 0],
  });
  const file: MeasurementsFile = {
    schema: 'aio.measurements/1',
    measurements: [measurement('m-1', 'fly-1'), measurement('m-2', 'fly-2'), measurement('m-3')],
  };
  await writeProject(
    root,
    {
      ...m,
      spaces: [space('fly-1', 'Tank 1'), space('fly-2', 'Tank 2')],
      layers: [...m.layers, cloud('cloud-1', 'fly-1'), cloud('cloud-2', 'fly-2')],
    },
    {
      'imports/flyability/fly-1/cloud-1.copc.laz': 'x',
      'imports/flyability/fly-2/cloud-2.copc.laz': 'x',
      'issues.json': JSON.stringify({
        schema: 'aio.issues/1',
        issues: [onCloud('f-1', 'cloud-1'), onCloud('f-2', 'cloud-2')],
      }),
      [MEASUREMENTS_FILE]: JSON.stringify(file),
    },
  );
});
afterEach(async () => {
  seenFiles.forget(join(root, 'issues.json'));
  seenFiles.forget(measurementsPath());
  await rm(base, { recursive: true, force: true, maxRetries: 5 });
});

/** The window opens the project: main remembers both files as it read them. */
async function openInWindow() {
  const issues = await readIssues(root, seenFiles);
  const m = await readMeasurements(projects, 'p');
  if (!issues.ok) throw new Error(issues.error);
  if (!m.ok) throw new Error(m.error);
  return { issues: issues.value, file: m.file };
}

describe('saving after a space was deleted', () => {
  it('takes the next save of the findings and of the measurements', async () => {
    const win = await openInWindow();
    const r = await removeAnswer({ projectId: 'p', targets: [{ space: 'fly-1' }] }, deps());
    expect(r.ok).toBe(true);
    expect(await issueIdsOnDisk()).toEqual(['f-2']);
    expect(await measurementIdsOnDisk()).toEqual(['m-2', 'm-3']);
    // the window dropped the space's findings and measurements, then a person edits and saves
    const left = win.issues.filter((i) => i.id !== 'f-1');
    expect(await writeIssues(root, [...left, onCloud('f-3', 'cloud-2')])).toEqual({ ok: true });
    expect(await issueIdsOnDisk()).toEqual(['f-2', 'f-3']);
    const file: MeasurementsFile = {
      ...win.file,
      measurements: [
        ...win.file.measurements.filter((x) => x.space !== 'fly-1'),
        measurement('m-4', 'fly-2'),
      ],
    };
    expect(await writeMeasurements(projects, 'p', file)).toEqual({ ok: true });
    expect(await measurementIdsOnDisk()).toEqual(['m-2', 'm-3', 'm-4']);
  });

  it('still refuses a save over a file someone else changed before the removal', async () => {
    const win = await openInWindow();
    // another computer saved a finding and a measurement into the shared folder
    await writeFile(
      join(root, 'issues.json'),
      JSON.stringify({
        schema: 'aio.issues/1',
        issues: [...win.issues, onCloud('f-9', 'cloud-2')],
      }),
    );
    await writeFile(
      measurementsPath(),
      JSON.stringify({
        ...win.file,
        measurements: [...win.file.measurements, measurement('m-9', 'fly-2')],
      }),
    );
    const r = await removeAnswer({ projectId: 'p', targets: [{ space: 'fly-1' }] }, deps());
    expect(r.ok).toBe(true);
    expect(await issueIdsOnDisk()).toEqual(['f-2', 'f-9']);
    const saved = await writeIssues(
      root,
      win.issues.filter((i) => i.id !== 'f-1'),
    );
    expect(saved.ok).toBe(false);
    expect(saved.error).toContain(CHANGED_ON_DISK_PHRASE);
    const m = await writeMeasurements(projects, 'p', {
      ...win.file,
      measurements: win.file.measurements.filter((x) => x.space !== 'fly-1'),
    });
    expect(m.ok).toBe(false);
    // what the other computer saved is still there
    expect(await issueIdsOnDisk()).toEqual(['f-2', 'f-9']);
    expect(await measurementIdsOnDisk()).toEqual(['m-2', 'm-3', 'm-9']);
  });

  it('refuses a save over a file someone else changed while the space was being moved', async () => {
    const win = await openInWindow();
    // the files of the space take a while to move; another computer saves a finding and a
    // measurement meanwhile, after the removal began and before it rewrites the two files
    let moved = false;
    const lib = async () => {
      const real = await import('@aio/project/builder');
      return {
        ...real,
        removeItems: ((r, targets, now, o) =>
          real.removeItems(r, targets, now, {
            ...o,
            rename: async (from, to) => {
              if (!moved) {
                moved = true;
                await writeFile(
                  join(root, 'issues.json'),
                  JSON.stringify({
                    schema: 'aio.issues/1',
                    issues: [...win.issues, onCloud('f-9', 'cloud-2')],
                  }),
                );
                await writeFile(
                  measurementsPath(),
                  JSON.stringify({
                    ...win.file,
                    measurements: [...win.file.measurements, measurement('m-9', 'fly-2')],
                  }),
                );
              }
              await rename(from, to);
            },
          })) as typeof real.removeItems,
      };
    };
    const r = await removeAnswer(
      { projectId: 'p', targets: [{ space: 'fly-1' }] },
      { ...deps(), lib },
    );
    expect(r.ok).toBe(true);
    expect(moved).toBe(true);
    // the removal read the files in its turn: what the other computer saved is kept
    expect(await issueIdsOnDisk()).toEqual(['f-2', 'f-9']);
    expect(await measurementIdsOnDisk()).toEqual(['m-2', 'm-3', 'm-9']);
    // and the window, which never saw it, cannot save over it
    const saved = await writeIssues(
      root,
      win.issues.filter((i) => i.id !== 'f-1'),
    );
    expect(saved.ok).toBe(false);
    expect(saved.error).toContain(CHANGED_ON_DISK_PHRASE);
    const m = await writeMeasurements(projects, 'p', {
      ...win.file,
      measurements: win.file.measurements.filter((x) => x.space !== 'fly-1'),
    });
    expect(m.ok).toBe(false);
    expect(await issueIdsOnDisk()).toEqual(['f-2', 'f-9']);
    expect(await measurementIdsOnDisk()).toEqual(['m-2', 'm-3', 'm-9']);
  });

  it('a removal that fails and puts the files back leaves the next save taken', async () => {
    const win = await openInWindow();
    // a folder where the backup goes: the manifest save refuses, and the removal is undone
    await rm(join(root, 'manifest.json.bak'), { force: true, recursive: true });
    await mkdir(join(root, 'manifest.json.bak'));
    const r = await removeAnswer({ projectId: 'p', targets: [{ space: 'fly-1' }] }, deps());
    expect(r.ok).toBe(false);
    expect(await issueIdsOnDisk()).toEqual(['f-1', 'f-2']);
    expect(await writeIssues(root, win.issues)).toEqual({ ok: true });
    expect(await writeMeasurements(projects, 'p', win.file)).toEqual({ ok: true });
  });

  it('a removal without a space leaves what main remembers alone', async () => {
    const win = await openInWindow();
    const r = await removeAnswer({ projectId: 'p', targets: [{ layer: 'cloud-1' }] }, deps());
    expect(r.ok).toBe(true);
    expect(await writeIssues(root, win.issues)).toEqual({ ok: true });
    expect(await writeMeasurements(projects, 'p', win.file)).toEqual({ ok: true });
  });
});

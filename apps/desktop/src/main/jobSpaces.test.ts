import { readManifestFile, writeManifestFile } from '@aio/project/builder';
import type { JobEvent, JobRecord, Layer, PipelineName } from '@aio/schema';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JOB_SPACE_FILE, jobSpaceFiler, noteJobSpace } from './jobSpaces';
import { sampleManifest, writeProject } from './testing';

let base: string;
let root: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-job-spaces-'));
  root = join(base, 'project');
  const m = sampleManifest();
  // `hall` is a space in the project's own map frame. No import makes one today (an Inspector
  // import makes spaces with a local frame, which take no job's layer: see the cases below); it
  // stands here for the one kind of space the filer can file into.
  await writeProject(root, {
    ...m,
    spaces: [{ id: 'hall', name: 'Hall', crs: m.crs, origin: m.origin }],
  });
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true, maxRetries: 5 });
});

const ended = (
  id: string,
  pipeline: PipelineName = 'pointcloud.to_copc',
  status: JobRecord['status'] = 'done',
): JobEvent => ({
  type: 'update',
  job: { id, pipeline, status, project: root, params: {} } as unknown as JobRecord,
});
const cloud = (id: string): Layer => ({
  kind: 'pointcloud',
  id,
  name: id,
  visible: true,
  src: { path: `clouds/${id}.copc.laz` },
  format: 'copc',
});
/** What the processing tools do when a conversion ends: one more layer, naming no space. */
/** Photos without GPS: a layer that carries no map coordinates. */
const loosePhotos = (id: string): Layer => ({
  kind: 'photos',
  id,
  name: id,
  visible: true,
  items: [{ id: `${id}-1`, src: { path: `photos/${id}-1.jpg` } }],
});
const jobAdds = async (...layers: Layer[]) => {
  const m = await readManifestFile(root);
  await writeManifestFile(root, { ...m, layers: [...m.layers, ...layers] });
};
const spaces = async () =>
  Object.fromEntries((await readManifestFile(root)).layers.map((l) => [l.id, l.space]));
const noted = (id: string) =>
  stat(join(root, 'jobs', id, JOB_SPACE_FILE)).then(
    () => true,
    () => false,
  );

describe('the space of a queued import job', () => {
  it('the layer a job adds goes into the space that was on screen, once', async () => {
    const filer = jobSpaceFiler({});
    await noteJobSpace(root, 'job-1', 'hall');
    const note = JSON.parse(
      await readFile(join(root, 'jobs', 'job-1', JOB_SPACE_FILE), 'utf8'),
    ) as { space: string; had: string[] };
    expect(note.space).toBe('hall');
    expect(note.had).toEqual(sampleManifest().layers.map((l) => l.id));
    await jobAdds(cloud('scan'));
    expect(await filer.file(ended('job-1'))).toEqual(['scan']);
    const after = await spaces();
    expect(after.scan).toBe('hall');
    // the layers the project had before stay outside the spaces
    expect(Object.entries(after).filter(([, s]) => s !== undefined)).toEqual([['scan', 'hall']]);
    // filed once: a later layer is not taken for this job's
    expect(await noted('job-1')).toBe(false);
    await jobAdds(cloud('later'));
    expect(await filer.file(ended('job-1'))).toEqual([]);
    expect((await spaces()).later).toBeUndefined();
  });

  it('a job without a note, and one that did not end well, file nothing', async () => {
    const filer = jobSpaceFiler({});
    await jobAdds(cloud('scan'));
    expect(await filer.file(ended('job-9'))).toEqual([]);
    expect((await spaces()).scan).toBeUndefined();
    expect(filer.files(ended('job-1'))).toBe(true);
    expect(filer.files(ended('job-1', 'drawing.import'))).toBe(true);
    expect(filer.files(ended('job-1', 'pointcloud.to_copc', 'failed'))).toBe(false);
    expect(filer.files(ended('job-1', 'pointcloud.to_copc', 'running'))).toBe(false);
    // an Inspector import makes its own spaces; other pipelines are not the builder's
    expect(filer.files(ended('job-1', 'flyability.import'))).toBe(false);
    expect(filer.files(ended('job-1', 'pano.stitch'))).toBe(false);
  });

  it('a space deleted while the job ran leaves the layer outside the spaces', async () => {
    const filer = jobSpaceFiler({});
    await noteJobSpace(root, 'job-1', 'hall');
    const m = await readManifestFile(root);
    await writeManifestFile(root, { ...m, spaces: [], layers: [...m.layers, cloud('scan')] });
    expect(await filer.file(ended('job-1'))).toEqual([]);
    expect((await spaces()).scan).toBeUndefined();
  });

  it('a cloud in map coordinates stays outside a space with its own frame; the note still goes', async () => {
    const m = await readManifestFile(root);
    await writeManifestFile(root, {
      ...m,
      spaces: [{ id: 'tank', name: 'Tank', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
    });
    const filer = jobSpaceFiler({});
    await noteJobSpace(root, 'job-1', 'tank');
    await jobAdds(cloud('scan'));
    expect(await filer.file(ended('job-1'))).toEqual([]);
    expect((await spaces()).scan).toBeUndefined();
    expect(await noted('job-1')).toBe(false);
  });

  it("in a space with its own frame nothing is filed: another import's layer is not taken for the job's", async () => {
    const m = await readManifestFile(root);
    await writeManifestFile(root, {
      ...m,
      spaces: [{ id: 'tank', name: 'Tank', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
    });
    const filer = jobSpaceFiler({});
    await noteJobSpace(root, 'job-1', 'tank');
    // the job's own layer is in map coordinates; while it ran, another import, made with no
    // space on screen, added photos without GPS. They name no space and are new since the note:
    // only they could ever pass into a local space, and they are not this job's
    await jobAdds(cloud('scan'), loosePhotos('theirs'));
    expect(await filer.file(ended('job-1'))).toEqual([]);
    expect(await spaces()).toMatchObject({ scan: undefined, theirs: undefined });
    expect(await noted('job-1')).toBe(false);
  });

  it('a layer that names a space already is left where it is', async () => {
    const filer = jobSpaceFiler({});
    await noteJobSpace(root, 'job-1', 'hall');
    await jobAdds(cloud('scan'), { ...cloud('other'), space: 'elsewhere' });
    expect(await filer.file(ended('job-1'))).toEqual(['scan']);
    expect(await spaces()).toMatchObject({ scan: 'hall', other: 'elsewhere' });
  });
});

import type * as Fs from 'node:fs/promises';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Every `writeFile` of the code under test, by the path it wrote. */
const written = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock('node:fs/promises', async (orig: () => Promise<typeof Fs>) => {
  const real = await orig();
  return {
    ...real,
    writeFile: (...args: Parameters<typeof real.writeFile>) => {
      // the code under test writes by path only
      if (typeof args[0] === 'string') written.paths.push(args[0]);
      return real.writeFile(...args);
    },
  };
});

import { readManifestFile, writeManifestFile } from './manifestFile';
import { removeItems } from './remove';
import { RUN_DONE, makeRemoveProject } from './removeFixture';

/*
 * The files a removal rewrites beside the manifest (`issues.json`, `survey/measurements.json`,
 * `tilesets.json`): each is replaced through a partial file and a rename, as the manifest is, so a
 * crash never leaves half a file; and each is read and replaced inside a turn the caller can hold,
 * so what the caller checks of the file is checked right before it changes.
 */

let dir: string;
let root: string;
const NOW = new Date('2026-11-29T08:15:30.000Z');
const at = (...p: string[]) => join(root, ...p);
const ids = async (key: string, ...p: string[]) =>
  (JSON.parse(await readFile(at(...p), 'utf8')) as Record<string, { id: string }[]>)[key]?.map(
    (x) => x.id,
  );
const partials = async (...p: string[]) =>
  (await readdir(at(...p))).filter((f) => f.endsWith('.partial'));

beforeEach(async () => {
  ({ dir, root } = await makeRemoveProject());
  const m = await readManifestFile(root);
  await writeManifestFile(root, {
    ...m,
    spaces: [
      { id: 'fly-1', name: 'Tank 1', crs: { local: 'flyability' }, origin: [0, 0, 0] },
      { id: 'fly-2', name: 'Tank 2', crs: { local: 'flyability' }, origin: [0, 0, 0] },
    ],
    layers: [
      ...m.layers,
      {
        kind: 'pointcloud',
        id: 'cloud-1',
        name: 'cloud-1',
        visible: true,
        src: { path: 'imports/flyability/fly-1/cloud-1.copc.laz' },
        format: 'copc',
        space: 'fly-1',
      },
    ],
  });
  await mkdir(at('imports', 'flyability', 'fly-1'), { recursive: true });
  await writeFile(at('imports', 'flyability', 'fly-1', 'cloud-1.copc.laz'), 'x');
  await writeFile(
    at('issues.json'),
    JSON.stringify({
      schema: 'aio.issues/1',
      issues: [
        { id: 'f-1', sightings: [{ on: 'scene', layer: 'cloud-1' }] },
        { id: 'i-a', sightings: [{ on: 'image', layer: 'photos-a' }] },
      ],
    }),
  );
  await mkdir(at('survey'), { recursive: true });
  await writeFile(
    at('survey', 'measurements.json'),
    JSON.stringify({
      schema: 'aio.measurements/1',
      measurements: [{ id: 'm-1', space: 'fly-1' }, { id: 'm-3' }],
    }),
  );
  written.paths.length = 0;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('the files a removal rewrites', () => {
  it('are never written in place: a partial file is renamed over each', async () => {
    await removeItems(root, [{ space: 'fly-1' }], () => NOW);
    expect(await ids('issues', 'issues.json')).toEqual(['i-a']);
    expect(await ids('measurements', 'survey', 'measurements.json')).toEqual(['m-3']);
    const inPlace = written.paths.filter((p) =>
      [at('issues.json'), at('survey', 'measurements.json'), at('manifest.json')].includes(p),
    );
    expect(inPlace).toEqual([]);
    // each went through a file of its own beside it, which is gone again
    for (const f of ['issues.json', 'measurements.json'])
      expect(
        written.paths.some((p) => basename(p).startsWith(`${f}.`) && p.endsWith('.partial')),
      ).toBe(true);
    expect(await partials()).toEqual([]);
    expect(await partials('survey')).toEqual([]);
  });

  it('tilesets.json is replaced the same way', async () => {
    await removeItems(root, [{ layer: `${RUN_DONE}-dsm` }], () => NOW);
    expect(written.paths).not.toContain(at('tilesets.json'));
    expect(
      written.paths.some((p) => basename(p).startsWith('tilesets.json.') && p.endsWith('.partial')),
    ).toBe(true);
    expect(await partials()).toEqual([]);
  });

  it('each is read and replaced inside the turn the caller holds', async () => {
    const turns: string[] = [];
    await removeItems(root, [{ space: 'fly-1' }], () => NOW, {
      rewrite: async (file, task) => {
        turns.push(basename(file));
        // someone else saved a finding while the files of the space were being moved: the turn
        // starts after it, so the rewrite reads it and keeps it
        if (basename(file) === 'issues.json')
          await writeFile(
            file,
            JSON.stringify({
              schema: 'aio.issues/1',
              issues: [
                { id: 'f-1', sightings: [{ on: 'scene', layer: 'cloud-1' }] },
                { id: 'i-a', sightings: [{ on: 'image', layer: 'photos-a' }] },
                { id: 'late', sightings: [{ on: 'image', layer: 'photos-a' }] },
              ],
            }),
          );
        await task();
      },
    });
    expect(turns).toEqual(['issues.json', 'measurements.json']);
    expect(await ids('issues', 'issues.json')).toEqual(['i-a', 'late']);
  });

  it('a file put back after a failed save goes through the turn again', async () => {
    // a folder where the backup goes: the manifest save refuses, and the removal is undone
    await rm(at('manifest.json.bak'), { force: true });
    await mkdir(at('manifest.json.bak'));
    const turns: string[] = [];
    await expect(
      removeItems(root, [{ space: 'fly-1' }], () => NOW, {
        rewrite: async (file, task) => {
          turns.push(basename(file));
          await task();
        },
      }),
    ).rejects.toThrow(/Nothing was removed\.$/);
    expect(turns).toEqual(['issues.json', 'measurements.json', 'measurements.json', 'issues.json']);
    expect(await ids('issues', 'issues.json')).toEqual(['f-1', 'i-a']);
    expect(await ids('measurements', 'survey', 'measurements.json')).toEqual(['m-1', 'm-3']);
    expect(await partials()).toEqual([]);
  });
});

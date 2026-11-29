import { TrashRecord, WALK_SCHEMA, type WalkFile } from '@aio/schema';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename as fsRename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readManifestFile, writeManifestFile } from './manifestFile';
import { MANIFEST_BEFORE, removeItems, stuckMessage } from './remove';
import {
  FIXTURE_JOBS,
  RUN_DONE,
  RUN_FAILED,
  RUN_FOLDERS,
  makeRemoveProject,
} from './removeFixture';
import { planRemoval } from './removePlan';
import { emptyTrash, HELD_NOTE, HELD_PREFIX, sweepTrash, trashSize } from './trash';
import { migrateWalks } from './walkLayers';

let dir: string;
let root: string;
beforeEach(async () => {
  ({ dir, root } = await makeRemoveProject());
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const NOW = new Date('2026-10-13T08:15:30.000Z');
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );
const at = (...p: string[]) => join(root, ...p);
const trashEntries = () => readdir(at('.trash')).catch(() => [] as string[]);
const tilesetIds = async () =>
  (
    JSON.parse(await readFile(at('tilesets.json'), 'utf8')) as { entries: { id: string }[] }
  ).entries.map((e) => e.id);
const busy = (msg: string) => Object.assign(new Error(msg), { code: 'EBUSY' });
const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** The real rename for the moves a test means to succeed: an indexer's brief lock is waited out. */
async function realRename(a: string, b: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await fsRename(a, b);
      return;
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      if (i >= 20 || typeof code !== 'string' || !LOCKED.has(code)) throw e;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}
async function addWalk(id: string): Promise<void> {
  await mkdir(at('walks', id), { recursive: true });
  await writeFile(
    at('walks', id, 'walk.json'),
    JSON.stringify({
      schema: WALK_SCHEMA,
      id,
      name: 'Walk w1',
      createdAt: '2026-10-10T08:00:00.000Z',
      source: {
        file: `${id}.insv`,
        layout: 'insv-dual-stream',
        streams: [{ width: 128, height: 128, codec: 'avc1', fps: 30 }],
      },
      video: {
        src: `walks/${id}/playback.mp4`,
        width: 256,
        height: 128,
        durationS: 12,
        fps: 30,
        audio: false,
      },
      poster: `walks/${id}/poster.jpg`,
    } satisfies WalkFile),
  );
  await writeFile(at('walks', id, 'playback.mp4'), 'x');
  await migrateWalks(root);
}
const LATER = new Date('2026-12-31T00:00:00.000Z');
const refuse = () => Promise.reject(new Error('refused'));

describe('removeItems', () => {
  it('moves the files in their project layout and writes removed.json and the manifest before', async () => {
    const r = await removeItems(root, [{ run: RUN_FAILED }], () => NOW, { jobs: FIXTURE_JOBS });
    const entry = `20261013T081530Z-run-${RUN_FAILED}`;
    expect(r.trash).toBe(entry);
    expect(await trashEntries()).toEqual([entry]);
    expect(await exists(at('.trash', entry, 'photogrammetry', RUN_FAILED, 'run.json'))).toBe(true);
    expect(await exists(at('.trash', entry, 'rasters', `${RUN_FAILED}-ortho`, 'tiles.json'))).toBe(
      true,
    );
    expect(await exists(at('.trash', entry, 'jobs', 'job-failed', 'job.log'))).toBe(true);
    expect(await exists(at('photogrammetry', RUN_FAILED))).toBe(false);
    expect(r.manifest.layers.some((l) => l.id === `${RUN_FAILED}-ortho`)).toBe(false);
    expect((await readManifestFile(root)).layers.some((l) => l.id === `${RUN_FAILED}-ortho`)).toBe(
      false,
    );
    const rec = TrashRecord.parse(
      JSON.parse(await readFile(at('.trash', entry, 'removed.json'), 'utf8')),
    );
    expect(rec).toMatchObject({
      at: NOW.toISOString(),
      targets: [{ run: RUN_FAILED }],
      manifestBefore: MANIFEST_BEFORE,
    });
    expect(rec.plan.jobs).toEqual(['job-failed']);
    expect(await exists(at('.trash', entry, HELD_NOTE))).toBe(false);
    expect(await readFile(at('.trash', entry, MANIFEST_BEFORE), 'utf8')).toContain(
      `${RUN_FAILED}-ortho`,
    );
  });

  it('rewrites tilesets.json and keeps a copy in the trash', async () => {
    const r = await removeItems(root, [{ layer: `${RUN_DONE}-dsm` }], () => NOW);
    expect((await tilesetIds()).sort()).toEqual([`${RUN_DONE}-mesh`, 'b-tiles'].sort());
    const copy = JSON.parse(
      await readFile(at('.trash', r.trash ?? '', 'tilesets.json'), 'utf8'),
    ) as {
      entries: unknown[];
    };
    expect(copy.entries).toHaveLength(3);
    expect(await exists(at('tiles', 'dsm-tiles'))).toBe(false);
  });

  it('rewrites tilesets.json into a fresh entry when no file is left to move', async () => {
    for (const p of [
      ['rasters', `${RUN_DONE}-dsm`],
      ['rasters', 'chg-1-heat'],
      ['tiles', 'dsm-tiles'],
      ['change'],
      ['survey', 'surfaces'],
    ])
      await rm(at(...p), { recursive: true, force: true });
    const r = await removeItems(root, [{ layer: `${RUN_DONE}-dsm` }], () => NOW);
    expect(r.plan.files).toEqual([]);
    expect(r.trash).not.toBeNull();
    expect(await tilesetIds()).not.toContain('dsm-tiles');
    expect(await exists(at('.trash', r.trash ?? '', 'tilesets.json'))).toBe(true);
    expect(await exists(at('.trash', r.trash ?? '', 'removed.json'))).toBe(true);
  });

  it('removes a date and everything filed under it in one save', async () => {
    const r = await removeItems(root, [{ capture: 'c1' }], () => NOW, { jobs: FIXTURE_JOBS });
    expect(r.manifest.captures.map((c) => c.id)).toEqual(['c2', 'c3']);
    expect(r.manifest.layers.some((l) => l.capture === 'c1')).toBe(false);
    expect(r.manifest.layers.some((l) => l.id === 'dsm-b')).toBe(true);
  });

  it('waits for a file held open for a moment (Windows)', async () => {
    let n = 0;
    const rename = async (a: string, b: string) => {
      n += 1;
      if (n <= 2) throw busy('held by a viewer');
      await realRename(a, b);
    };
    const r = await removeItems(root, [{ layer: 'clip-1' }], () => NOW, {
      rename,
      platform: 'win32',
      sleep: () => Promise.resolve(),
    });
    expect(r.trash).not.toBeNull();
    expect(await exists(at('video', 'clip-1.mp4'))).toBe(false);
  });

  it('rolls back when the third move fails', async () => {
    const before = (await planRemoval(root, [{ layer: 'photos-a' }], { jobs: FIXTURE_JOBS })).files;
    let n = 0;
    const rename = async (a: string, b: string) => {
      n += 1;
      if (n === 3) throw busy('photos/p1.jpg is held open');
      await realRename(a, b);
    };
    await expect(
      removeItems(root, [{ layer: 'photos-a' }], () => NOW, {
        jobs: FIXTURE_JOBS,
        rename,
        platform: 'linux',
      }),
    ).rejects.toThrow(/held open.*Nothing was removed\./);
    for (const f of before) expect(await exists(at(...f.split('/'))), f).toBe(true);
    expect((await readManifestFile(root)).layers.some((l) => l.id === 'photos-a')).toBe(true);
    expect(await trashEntries()).toEqual([]);
  });

  it('leaves the files in the trash with removed.json when the way back is refused too', async () => {
    let n = 0;
    const rename = async (a: string, b: string) => {
      n += 1;
      if (n >= 3) throw busy('held');
      await realRename(a, b);
    };
    await expect(
      removeItems(root, [{ layer: 'photos-a' }], () => NOW, {
        jobs: FIXTURE_JOBS,
        rename,
        platform: 'linux',
      }),
    ).rejects.toThrow(
      /2 file\(s\) could not be moved back.*\.trash\/held-20261013T081530Z-photos-a/,
    );
    const [entry] = await trashEntries();
    expect(entry).toBe(`${HELD_PREFIX}20261013T081530Z-photos-a`);
    expect(await exists(at('.trash', entry ?? '', 'removed.json'))).toBe(true);
    // not trash: the manifest still lists these files, so neither the sweep nor Empty takes them
    expect(await exists(at('.trash', entry ?? '', HELD_NOTE))).toBe(true);
    expect(await sweepTrash(root, () => LATER)).toEqual([]);
    expect(await emptyTrash(root)).toEqual({ freed: 0, removed: [], held: [] });
    expect(await trashSize(root)).toEqual({ bytes: 0, entries: 0 });
    // the note gone, the manifest still lists photos-a: still held
    await rm(at('.trash', entry ?? '', HELD_NOTE));
    expect(await sweepTrash(root, () => LATER)).toEqual([]);
    expect(await trashSize(root)).toEqual({ bytes: 0, entries: 0 });
    expect(await emptyTrash(root)).toEqual({ freed: 0, removed: [], held: [] });
    expect(await trashEntries()).toEqual([entry]);
  });

  it('keeps a held entry without a record out of the sweep, the size and Empty', async () => {
    const held = `${HELD_PREFIX}20261001T081530Z-x`;
    await mkdir(at('.trash', held), { recursive: true });
    await writeFile(at('.trash', held, 'p1.jpg'), 'x');
    expect(await sweepTrash(root, () => LATER)).toEqual([]);
    expect(await trashSize(root)).toEqual({ bytes: 0, entries: 0 });
    expect(await emptyTrash(root)).toEqual({ freed: 0, removed: [], held: [] });
    expect(await trashEntries()).toEqual([held]);
  });

  it('writes removed.json into the entry before anything moves', async () => {
    let seen = false;
    const rename = async (a: string, b: string) => {
      if (!seen) {
        seen = true;
        const [held] = await trashEntries();
        expect(held?.startsWith(HELD_PREFIX)).toBe(true);
        expect(await exists(at('.trash', held ?? '', 'removed.json'))).toBe(true);
      }
      await realRename(a, b);
    };
    await removeItems(root, [{ layer: 'clip-1' }], () => NOW, { rename });
    expect(seen).toBe(true);
  });

  it('says apart moved files and a side file that could not be put back', () => {
    const held = `.trash/${HELD_PREFIX}20261013T081530Z-x`;
    expect(stuckMessage('Boom.', 2, ['tilesets.json'], held)).toBe(
      `Boom. 2 file(s) could not be moved back. They are in ${held}, listed in removed.json. ` +
        `tilesets.json could not be restored; its earlier copy is in ${held}.`,
    );
    expect(stuckMessage('Boom.', 0, ['tilesets.json'], held)).toBe(
      `Boom. tilesets.json could not be restored; its earlier copy is in ${held}.`,
    );
  });

  it('a run-only removal in progress is never taken for trash, and a failed save puts it all back', async () => {
    // a failed run read from outside folders: no layer, so the manifest cannot tell
    await mkdir(at('jobs', 'job-folders'), { recursive: true });
    await writeFile(at('jobs', 'job-folders', 'job.log'), 'x');
    const jobs = [
      {
        id: 'job-folders',
        pipeline: 'photo.align',
        status: 'failed',
        params: { run: RUN_FOLDERS },
      },
    ];
    const before = (await planRemoval(root, [{ run: RUN_FOLDERS }], { jobs })).files;
    expect(before.length).toBeGreaterThanOrEqual(2);
    await rm(at('manifest.json.bak'), { force: true });
    await mkdir(at('manifest.json.bak')); // the save will fail
    let n = 0;
    const rename = async (a: string, b: string) => {
      await realRename(a, b);
      n += 1;
      if (a.includes(HELD_PREFIX)) return; // moving back after the failed save
      {
        // the project opens, or the footer asks for the size, after each move
        expect(await trashSize(root)).toEqual({ bytes: 0, entries: 0 });
        expect(await sweepTrash(root, () => LATER)).toEqual([]);
        expect(await emptyTrash(root)).toEqual({ freed: 0, removed: [], held: [] });
        const names = await trashEntries();
        expect(names).toHaveLength(1);
        expect(names[0]?.startsWith(HELD_PREFIX)).toBe(true);
      }
    };
    await expect(
      removeItems(root, [{ run: RUN_FOLDERS }], () => NOW, { jobs, rename }),
    ).rejects.toThrow(/Nothing was removed\.$/);
    expect(n).toBeGreaterThanOrEqual(2);
    for (const f of before) expect(await exists(at(...f.split('/'))), f).toBe(true);
    expect(await trashEntries()).toEqual([]);
  });

  it('a walk moved back after a failed save carries no trash files', async () => {
    const id = 'w1';
    await addWalk(id);
    const files = (await readdir(at('walks', id))).sort();
    await rm(at('manifest.json.bak'), { force: true });
    await mkdir(at('manifest.json.bak'));
    await expect(removeItems(root, [{ layer: `walk-${id}` }], () => NOW)).rejects.toThrow(
      /Nothing was removed\.$/,
    );
    expect((await readdir(at('walks', id))).sort()).toEqual(files);
    expect(await trashEntries()).toEqual([]);
  });

  it('rolls back files and tilesets.json when the save fails', async () => {
    // a folder where the backup goes: the save refuses before it writes the manifest
    await rm(at('manifest.json.bak'), { force: true });
    await mkdir(at('manifest.json.bak'));
    await expect(removeItems(root, [{ layer: `${RUN_DONE}-dsm` }], () => NOW)).rejects.toThrow(
      /Nothing was removed\.$/,
    );
    expect(await tilesetIds()).toHaveLength(3);
    expect(await exists(at('rasters', `${RUN_DONE}-dsm`, 'tiles.json'))).toBe(true);
    expect(await exists(at('change', 'chg-1.json'))).toBe(true);
    expect((await readManifestFile(root)).layers.some((l) => l.id === `${RUN_DONE}-dsm`)).toBe(
      true,
    );
    expect(await trashEntries()).toEqual([]);
  });

  it('plans again from disk: a job started since refuses and nothing moves', async () => {
    const jobs = [
      { id: 'j1', pipeline: 'photo.products', status: 'starting', params: { run: RUN_DONE } },
    ];
    await expect(removeItems(root, [{ run: RUN_DONE }], () => NOW, { jobs })).rejects.toThrow(
      /still running/,
    );
    expect(await exists(at('photogrammetry', RUN_DONE, 'run.json'))).toBe(true);
    expect(await trashEntries()).toEqual([]);
  });

  it('moves nothing when a raster folder is a junction', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'aio-outside-'));
    try {
      await writeFile(join(outside, 'precious.tif'), 'keep');
      await rm(at('rasters', 'dsm-c'), { recursive: true });
      await symlink(outside, at('rasters', 'dsm-c'), 'junction');
      await expect(removeItems(root, [{ layer: 'dsm-c' }], () => NOW)).rejects.toThrow(
        /outside the project/,
      );
      expect(await readFile(join(outside, 'precious.tif'), 'utf8')).toBe('keep');
      expect((await readManifestFile(root)).layers.some((l) => l.id === 'dsm-c')).toBe(true);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('a saved removal whose entry kept its held name becomes trash when the trash reads it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const rename = async (a: string, b: string) => {
        if (basename(a).startsWith(HELD_PREFIX)) throw new Error('held open');
        await realRename(a, b);
      };
      const r = await removeItems(root, [{ layer: 'clip-1' }], () => NOW, { rename });
      expect(r.trash).toBe(`${HELD_PREFIX}20261013T081530Z-clip-1`);
      expect((await readManifestFile(root)).layers.some((l) => l.id === 'clip-1')).toBe(false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be renamed'));
      // the rename still refused: trash under its held name, counted, swept and emptied
      expect(await trashSize(root, { rename: refuse })).toMatchObject({ entries: 1 });
      expect(await sweepTrash(root, () => NOW, undefined, { rename: refuse })).toEqual([]);
      expect(await sweepTrash(root, () => LATER, undefined, { rename: refuse })).toEqual([
        `${HELD_PREFIX}20261013T081530Z-clip-1`,
      ]);
      expect(await trashEntries()).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('a saved removal held by name gets its stamped name and is emptied', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const rename = async (a: string, b: string) => {
        if (basename(a).startsWith(HELD_PREFIX)) throw new Error('held open');
        await realRename(a, b);
      };
      await removeItems(root, [{ layer: 'clip-1' }], () => NOW, { rename });
      const size = await trashSize(root);
      expect(size.entries).toBe(1);
      expect(size.bytes).toBeGreaterThan(0);
      expect(await trashEntries()).toEqual(['20261013T081530Z-clip-1']);
      const r = await emptyTrash(root);
      expect(r.removed).toEqual(['20261013T081530Z-clip-1']);
      expect(await trashEntries()).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps the walk entry layout for a walk removed on its own', async () => {
    const id = 'w1';
    await addWalk(id);
    const r = await removeItems(root, [{ layer: `walk-${id}` }], () => NOW);
    expect(r.trash).toBe(`20261013T081530Z-${id}`);
    expect(await exists(at('.trash', r.trash ?? '', 'playback.mp4'))).toBe(true);
    expect(await exists(at('.trash', r.trash ?? '', 'removed.json'))).toBe(true);
    expect(await exists(at('walks', id))).toBe(false);
  });

  it('moves nothing when .trash is a junction', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'aio-outside-'));
    try {
      await symlink(outside, at('.trash'), 'junction');
      await expect(removeItems(root, [{ layer: 'clip-1' }], () => NOW)).rejects.toThrow(
        /\.trash.*Nothing was removed\./,
      );
      expect(await readdir(outside)).toEqual([]);
      expect(await exists(at('video', 'clip-1.mp4'))).toBe(true);
      expect((await readManifestFile(root)).layers.some((l) => l.id === 'clip-1')).toBe(true);
    } finally {
      await rm(at('.trash'), { force: true, recursive: false }).catch(() => undefined);
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe('removing a space', () => {
  const readDoc = async (...p: string[]) =>
    JSON.parse(await readFile(at(...p), 'utf8')) as Record<string, { id: string }[]>;
  /** Two Inspector spaces with a cloud each, their findings and a measurement in each. */
  async function twoSpaces(): Promise<void> {
    const m = await readManifestFile(root);
    const space = (id: string, name: string) => ({
      id,
      name,
      crs: { local: 'flyability' },
      origin: [0, 0, 0] as [number, number, number],
    });
    const cloud = (id: string, sp: string) => ({
      kind: 'pointcloud' as const,
      id,
      name: id,
      visible: true,
      src: { path: `imports/flyability/${sp}/${id}.copc.laz` },
      format: 'copc' as const,
      space: sp,
    });
    await writeManifestFile(root, {
      ...m,
      spaces: [space('fly-1', 'Tank 1'), space('fly-2', 'Tank 2')],
      layers: [...m.layers, cloud('cloud-1', 'fly-1'), cloud('cloud-2', 'fly-2')],
    });
    for (const sp of ['fly-1', 'fly-2']) {
      await mkdir(at('imports', 'flyability', sp), { recursive: true });
      await writeFile(at('imports', 'flyability', sp, `cloud-${sp.slice(4)}.copc.laz`), 'x');
    }
    await writeFile(
      at('issues.json'),
      JSON.stringify({
        schema: 'aio.issues/1',
        issues: [
          { id: 'i-a', sightings: [{ on: 'image', layer: 'photos-a' }] },
          { id: 'f-1', sightings: [{ on: 'scene', layer: 'cloud-1' }] },
          { id: 'f-2', space: 'fly-1', sightings: [{ on: 'image', layer: 'gone' }] },
          { id: 'f-3', sightings: [{ on: 'scene', layer: 'cloud-2' }] },
        ],
      }),
    );
    await mkdir(at('survey'), { recursive: true });
    await writeFile(
      at('survey', 'measurements.json'),
      JSON.stringify({
        schema: 'aio.measurements/1',
        measurements: [{ id: 'm-1', space: 'fly-1' }, { id: 'm-2', space: 'fly-2' }, { id: 'm-3' }],
      }),
    );
  }

  it('takes the space, its layers, its findings and its measurements, and leaves the others', async () => {
    await twoSpaces();
    const r = await removeItems(root, [{ space: 'fly-1' }], () => NOW);
    expect(r.manifest.spaces?.map((s) => s.id)).toEqual(['fly-2']);
    expect(r.manifest.layers.some((l) => l.space === 'fly-1')).toBe(false);
    expect(r.manifest.layers.some((l) => l.id === 'cloud-2')).toBe(true);
    expect(r.plan.spaces).toEqual([{ id: 'fly-1', name: 'Tank 1' }]);
    expect((await readDoc('issues.json')).issues?.map((i) => i.id)).toEqual(['i-a', 'f-3']);
    expect((await readDoc('survey', 'measurements.json')).measurements?.map((x) => x.id)).toEqual([
      'm-2',
      'm-3',
    ]);
    // the files moved, and both record files as they were are in the entry for a restore by hand
    const entry = r.trash ?? '';
    expect(entry).toMatch(/space-fly-1$/);
    expect(await exists(at('imports', 'flyability', 'fly-1', 'cloud-1.copc.laz'))).toBe(false);
    expect(await exists(at('imports', 'flyability', 'fly-2', 'cloud-2.copc.laz'))).toBe(true);
    expect((await readDoc('.trash', entry, 'issues.json')).issues).toHaveLength(4);
    expect(
      (await readDoc('.trash', entry, 'survey', 'measurements.json')).measurements,
    ).toHaveLength(3);
    const rec = TrashRecord.parse(
      JSON.parse(await readFile(at('.trash', entry, 'removed.json'), 'utf8')),
    );
    expect(rec.targets).toEqual([{ space: 'fly-1' }]);
  });

  it('takes the flight videos of the space: the copies, the plan file and the video layers', async () => {
    await twoSpaces();
    const m = await readManifestFile(root);
    const video = (sp: string) => ({
      kind: 'video' as const,
      id: `${sp}-aaaa-video`,
      name: 'Flight #1 video',
      visible: true,
      src: { path: `video/flyability/${sp}/aaaa.mp4` },
      flight: { src: { path: `imports/flyability/${sp}/poses/aaaa.flight.json` }, startUtcMs: 0 },
      lens: { model: 'ftheta' as const, hfovDeg: 114, aspect: 1.7778 },
      offsetMs: 0,
      space: sp,
    });
    await writeManifestFile(root, { ...m, layers: [...m.layers, video('fly-1'), video('fly-2')] });
    const files = (sp: string) => [
      ['video', 'flyability', sp, 'aaaa.mp4'],
      // a copy no layer names yet, and half a copy
      ['video', 'flyability', sp, 'aaaa-thermal.mp4'],
      ['video', 'flyability', sp, 'bbbb.mp4.part'],
      ['imports', 'flyability', sp, 'videos.json'],
      ['imports', 'flyability', sp, 'clouds.json'],
      ['imports', 'flyability', sp, 'poses', 'aaaa.flight.json'],
    ];
    for (const f of [...files('fly-1'), ...files('fly-2')]) {
      await mkdir(dirname(at(...f)), { recursive: true });
      await writeFile(at(...f), 'x');
    }
    const r = await removeItems(root, [{ space: 'fly-1' }], () => NOW);
    expect(r.manifest.layers.map((l) => l.id).filter((id) => id.endsWith('-video'))).toEqual([
      'fly-2-aaaa-video',
    ]);
    // nothing of space one is left in the project; all of it is in the trash entry
    expect(await exists(at('video', 'flyability', 'fly-1'))).toBe(false);
    expect(await exists(at('imports', 'flyability', 'fly-1'))).toBe(false);
    const entry = r.trash ?? '';
    for (const f of files('fly-1')) expect(await exists(at('.trash', entry, ...f))).toBe(true);
    for (const f of files('fly-2')) expect(await exists(at(...f))).toBe(true);
  });

  it('an empty space leaves the manifest and nothing in the trash', async () => {
    await twoSpaces();
    await removeItems(root, [{ space: 'fly-1' }], () => NOW);
    const m = await readManifestFile(root);
    await writeManifestFile(root, {
      ...m,
      spaces: [
        ...(m.spaces ?? []),
        { id: 'fly-9', name: 'Empty', crs: { local: 'flyability' }, origin: [0, 0, 0] },
      ],
    });
    const before = await trashEntries();
    const r = await removeItems(root, [{ space: 'fly-9' }], () => NOW);
    expect(r.trash).toBeNull();
    expect(r.manifest.spaces?.map((s) => s.id)).toEqual(['fly-2']);
    expect(await trashEntries()).toEqual(before);
  });

  it('puts the findings and the measurements back when the save fails', async () => {
    await twoSpaces();
    const issues = await readFile(at('issues.json'), 'utf8');
    const measurements = await readFile(at('survey', 'measurements.json'), 'utf8');
    // a folder where the backup goes: the save refuses before it writes the manifest
    await rm(at('manifest.json.bak'), { force: true });
    await mkdir(at('manifest.json.bak'));
    await expect(removeItems(root, [{ space: 'fly-1' }], () => NOW)).rejects.toThrow(
      /Nothing was removed\.$/,
    );
    expect(await readFile(at('issues.json'), 'utf8')).toBe(issues);
    expect(await readFile(at('survey', 'measurements.json'), 'utf8')).toBe(measurements);
    expect(await exists(at('imports', 'flyability', 'fly-1', 'cloud-1.copc.laz'))).toBe(true);
    expect((await readManifestFile(root)).spaces?.map((s) => s.id)).toEqual(['fly-1', 'fly-2']);
  });
});

describe("an area's comparison", () => {
  // what change.raster and change.surface leave for one area compared with volumes: one row,
  // the imagery heat map, that both change sets list (python change/derived.py place_area_layer)
  const AREA = 'c1-c2-change-area-pad-a';
  const SETS = ['c1-c2-raster-area-pad-a', 'c1-c2-surface-area-pad-a'];
  const put = async (rel: string, text = 'x') => {
    const f = at(...rel.split('/'));
    await mkdir(join(f, '..'), { recursive: true });
    await writeFile(f, text);
  };

  it('is one row, and removing it removes both sets and leaves every other layer as it was', async () => {
    const before = await readManifestFile(root);
    await writeManifestFile(root, {
      ...before,
      layers: [
        ...before.layers,
        {
          kind: 'raster',
          id: AREA,
          name: 'Pad A: change, 2026-10-12 to 2026-10-26',
          visible: true,
          capture: 'c2',
          role: 'plan',
          format: 'kit-pyramid',
          src: { path: `change/${SETS[0]}/heat/tiles.json` },
          derived: {
            kind: 'change',
            from: 'c1',
            to: 'c2',
            changeId: SETS[0],
            source: [`${RUN_DONE}-ortho`, 'dsm-b'],
          },
        },
      ],
    });
    for (const id of SETS) {
      await put(
        `change/${id}.json`,
        JSON.stringify({
          schema: 'aio.change/1',
          id,
          from: 'c1',
          to: 'c2',
          producer: id.includes('raster') ? 'change.raster' : 'change.surface',
          createdAt: '2026-10-25T00:00:00Z',
          scope: { id: 'pad-a', name: 'Pad A' },
          items: [{ kind: 'region', id: 'region:0001', verdict: 'changed', layer: AREA }],
          layers: [AREA],
          stats: {},
        }),
      );
      await put(`change/${id}/heat/tiles.json`, '{}');
      await put(`change/${id}/regions.geojson`, '{}');
    }

    const plan = await planRemoval(root, [{ layer: AREA }]);
    expect(plan.refused).toBeUndefined();
    expect(plan.layers.map((l) => l.id)).toEqual([AREA]);
    expect(plan.changes.map((c) => c.id).sort()).toEqual(SETS);

    await removeItems(root, [{ layer: AREA }], () => NOW);
    expect(await readManifestFile(root)).toEqual(before);
    for (const id of SETS) {
      expect(await exists(at('change', `${id}.json`))).toBe(false);
      expect(await exists(at('change', id))).toBe(false);
    }
    // what the project had before the comparison is still there
    expect(await exists(at('change', 'chg-1', 'stats.json'))).toBe(true);
    expect(await exists(at('rasters', `${RUN_DONE}-ortho`, 'tiles.json'))).toBe(true);
  });
});

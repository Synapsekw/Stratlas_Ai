// The Demo chamber (chamber-demo.mjs, confined-space finalize item 39): built from the generated
// export by the real import, it opens as a Confined space inspection of two spaces with their own
// frames, each with clouds, flight lines and findings with pictures, the north room with its
// flight videos; it stays in its budget, carries no client data and no trace of the build, and a
// second build is the same but for the bytes of the point clouds.
// The build needs the pipeline Python, ffmpeg and PDAL; skipped where one is missing.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../../packages/schema/src/index.ts';
import {
  CHAMBER_BUDGET_MB,
  CHAMBER_ID,
  CHAMBER_NAME,
  CHAMBER_ROOMS,
  CHAMBER_STAMP,
  buildChamberDemo,
  chamberPicture,
  findPdal,
  pathsLeftIn,
  roomGeneratorArgs,
  writeChamberExport,
} from './chamber-demo.mjs';
import { checkFolder } from './check-no-client-data.mjs';
import { pipelinePython } from './photo-demo.mjs';

// The unit-only runner has no pipeline venv. Resolve it once without throwing during
// collection, so the picture, argument and privacy tests still run on that runner.
const hasPython = (() => {
  try {
    return existsSync(pipelinePython());
  } catch {
    return false;
  }
})();
const hasTools = hasPython && findPdal() !== null && spawnSync('ffmpeg', ['-version']).status === 0;

async function tree(dir) {
  const out = {};
  const walk = async (d) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else
        out[relative(dir, p).replace(/\\/g, '/')] = createHash('sha256')
          .update(await readFile(p))
          .digest('hex');
    }
  };
  await walk(dir);
  return out;
}

describe('the pictures of the Demo chamber', () => {
  it('are drawn from a seed alone: the same seed the same picture, the kinds differ', () => {
    const a = chamberPicture(7, 'plain');
    expect(Buffer.from(a).equals(Buffer.from(chamberPicture(7, 'plain')))).toBe(true);
    expect(Buffer.from(a).equals(Buffer.from(chamberPicture(8, 'plain')))).toBe(false);
    expect(Buffer.from(a).equals(Buffer.from(chamberPicture(7, 'annotated')))).toBe(false);
    expect(Buffer.from(a).equals(Buffer.from(chamberPicture(7, 'thermal')))).toBe(false);
    expect(a).toHaveLength(480 * 360 * 3);
  });
});

describe('one generated export with the generator options (--room)', () => {
  it('passes the options of the test hub data V through, in order, and refuses any other', () => {
    expect(
      roomGeneratorArgs([
        '--videos',
        '--video-size',
        '1920x1080',
        '--video-rate',
        '30',
        '--seed',
        '5106',
        '--name',
        'No moment',
        '--video-offset-us',
        '0',
      ]),
    ).toEqual([
      '--videos',
      '--video-size',
      '1920x1080',
      '--video-rate',
      '30',
      '--seed',
      '5106',
      '--name',
      'No moment',
      '--video-offset-us',
      '0',
    ]);
    expect(roomGeneratorArgs(['--short-reading', '--description', 'A room'])).toEqual([
      '--short-reading',
      '--description',
      'A room',
    ]);
    expect(() => roomGeneratorArgs(['--video-offset'])).toThrow(/not an option of --room/);
    expect(() => roomGeneratorArgs(['extra'])).toThrow(/not an option of --room/);
    expect(() => roomGeneratorArgs(['--seed'])).toThrow(/needs a value/);
    expect(() => roomGeneratorArgs(['--seed', '--videos'])).toThrow(/needs a value/);
  });

  it.skipIf(!hasPython)(
    'pnpm demo:chamber --room writes the export with the video start it was given',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'chamber-room-test-'));
      try {
        const root = join(dir, 'no-moment');
        const r = spawnSync(
          process.execPath,
          [
            join(import.meta.dirname, 'chamber-demo.mjs'),
            '--room',
            root,
            '--seed',
            '5106',
            '--name',
            'No moment',
            '--video-offset-us',
            '0',
          ],
          { encoding: 'utf8' },
        );
        expect(r.status, r.stderr).toBe(0);
        const offsets = [];
        for (const f of await readdir(join(root, 'flights'), { recursive: true }))
          if (String(f).endsWith('.json')) {
            const text = await readFile(join(root, 'flights', String(f)), 'utf8');
            for (const m of text.matchAll(/"video_offset":\s*(-?\d+)/g)) offsets.push(Number(m[1]));
          }
        expect(offsets.length).toBeGreaterThan(0);
        expect(offsets.every((o) => o === 0)).toBe(true);
        const name = await readdir(join(root, 'inspections'), { recursive: true });
        const inspection = name.find((f) => String(f).endsWith('inspection.json'));
        expect(await readFile(join(root, 'inspections', String(inspection)), 'utf8')).toContain(
          'No moment',
        );
        // a folder that is there already is never written over
        const again = spawnSync(
          process.execPath,
          [join(import.meta.dirname, 'chamber-demo.mjs'), '--room', root],
          { encoding: 'utf8' },
        );
        expect(again.status).not.toBe(0);
        expect(again.stderr).toMatch(/there already/);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});

describe('the trace check of the Demo chamber', () => {
  let root;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'chamber-trace-test-'));
  });
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it('finds a path of the build in any JSON file of the project, not only manifest and issues', async () => {
    const work = join(tmpdir(), 'quadrion-chamber-demo-abc123');
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ id: CHAMBER_ID }));
    await writeFile(join(root, 'issues.json'), JSON.stringify({ issues: [] }));
    expect(await pathsLeftIn(root, work)).toEqual([]);
    await mkdir(join(root, 'spaces', 'north'), { recursive: true });
    await writeFile(
      join(root, 'spaces', 'north', 'summary.json'),
      JSON.stringify({ src: join(work, 'export', 'north-room') }),
    );
    await writeFile(
      join(root, 'journal.jsonl'),
      `${JSON.stringify({ op: 'x', src: `${work.replace(/\\/g, '/')}/data` })}\n`,
    );
    expect(await pathsLeftIn(root, work)).toEqual(['journal.jsonl', 'spaces/north/summary.json']);
  });
});

describe.skipIf(!hasTools)('Demo chamber', () => {
  let out;
  let built;
  let again;
  beforeAll(async () => {
    out = await mkdtemp(join(tmpdir(), 'chamber-demo-test-'));
    built = await buildChamberDemo({ out: join(out, 'one'), quick: true });
    again = await buildChamberDemo({ out: join(out, 'two'), quick: true });
  }, 480_000);
  afterAll(async () => {
    if (out) await rm(out, { recursive: true, force: true });
  });

  const manifestOf = async (root) => {
    const m = schema.parseManifest(JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')));
    if (!m.ok) throw new Error(m.error);
    return m.value;
  };

  it('opens as a Confined space inspection of two spaces, each with its own frame', async () => {
    expect(built.root).toBe(join(out, 'one', CHAMBER_ID));
    const m = await manifestOf(built.root);
    expect(m).toMatchObject({ id: CHAMBER_ID, name: CHAMBER_NAME, purpose: 'confined-space' });
    // made in the wizard's way: the project itself is on the map, its spaces are not
    expect(schema.isLocalCrs(m.crs)).toBe(false);
    expect((m.spaces ?? []).map((s) => s.name)).toEqual(CHAMBER_ROOMS.map((r) => r.name));
    for (const s of m.spaces ?? []) {
      expect(schema.isLocalSpace(m, s.id)).toBe(true);
      expect(s.source?.kind).toBe('flyability');
      expect(s.description).toContain('demo data');
    }
    // every layer is filed in one of the two spaces
    const ids = new Set((m.spaces ?? []).map((s) => s.id));
    for (const l of m.layers) expect(ids.has(l.space ?? ''), l.id).toBe(true);
  });

  it('holds per space the clouds, the flight lines and three findings with their pictures', async () => {
    const m = await manifestOf(built.root);
    const issues = JSON.parse(await readFile(join(built.root, 'issues.json'), 'utf8')).issues;
    expect(issues).toHaveLength(6);
    for (const s of m.spaces ?? []) {
      const layers = m.layers.filter((l) => l.space === s.id);
      const clouds = layers.filter((l) => l.kind === 'pointcloud');
      expect(clouds).toHaveLength(3);
      for (const c of clouds) {
        expect(c.format).toBe('copc');
        expect((await stat(join(built.root, c.src.path))).size).toBeGreaterThan(10_000);
      }
      expect(layers.filter((l) => l.kind === 'flightline')).toHaveLength(2);
      const photos = layers.find((l) => l.kind === 'photos');
      // four snapshots, each with the original, the annotated and the thermal picture
      expect(photos?.items).toHaveLength(12);
      expect(photos?.items.filter((p) => p.thermal === true)).toHaveLength(4);
      for (const p of photos?.items ?? []) {
        const file = join(built.root, p.src.path);
        // a drawn picture, not the generator's 8 x 6 px stand-in
        expect((await stat(file)).size, p.id).toBeGreaterThan(3000);
      }
      const found = issues.filter((i) => schema.spaceOfIssue(m, i) === s.id);
      expect(found).toHaveLength(3);
      expect(s.source?.summary?.findings).toMatchObject({ total: 3, unplaced: 1, differ: 1 });
      // one finding is placed where the cloud disagrees with the drone's distance reading
      expect(found.filter((i) => i.external?.locationCheck === 'disagrees')).toHaveLength(1);
    }
  });

  it('gives the north room its flight videos, copied and ready, and the south room none', async () => {
    const m = await manifestOf(built.root);
    const [north, south] = m.spaces ?? [];
    const videos = m.layers.filter((l) => l.kind === 'video');
    expect(videos.map((l) => l.space)).toEqual([north?.id, north?.id]);
    for (const v of videos) expect(existsSync(join(built.root, v.src.path))).toBe(true);
    expect(north?.source?.summary?.videos).toMatchObject({ main: 1, thermal: 1 });
    expect(north?.source?.summary?.videos?.copies?.map((c) => c.state)).toEqual(['ready', 'ready']);
    // the import looked for them: none of the two flights of the south room has a video
    expect(south?.source?.summary?.videos).toMatchObject({ main: 0, thermal: 0, missing: 2 });
    expect(south?.source?.summary?.videos?.copies ?? []).toEqual([]);
    // a finding of the filmed flight knows its moment in the video
    const issues = JSON.parse(await readFile(join(built.root, 'issues.json'), 'utf8')).issues;
    expect(issues).toHaveLength(6);
    expect(
      issues.every(
        (i) => i.status === 'draft' && i.inspectionReview?.classification !== 'confirmed',
      ),
    ).toBe(true);
    expect(issues.some((i) => i.sightings.some((s) => s.inspectorLabel))).toBe(true);
    const timed = issues.filter((i) => i.external?.video);
    expect(timed.length).toBeGreaterThan(0);
    for (const i of timed) expect(videos.map((v) => v.id)).toContain(i.external.video.layer);
    expect(built).toMatchObject({
      findings: 6,
      videos: 2,
      spaces: CHAMBER_ROOMS.map((r) => r.name),
    });
  });

  it('carries no trace of the build: no job record, no backup, no path, one fixed day', async () => {
    expect(existsSync(join(built.root, 'jobs'))).toBe(false);
    const files = Object.keys(await tree(built.root));
    expect(files.filter((f) => /\.(bak|part)$/.test(f))).toEqual([]);
    const today = new Date().toISOString().slice(0, 10);
    for (const f of files.filter((x) => x.endsWith('.json'))) {
      const text = await readFile(join(built.root, f), 'utf8');
      expect(text.includes(tmpdir()), f).toBe(false);
      expect(text.includes(tmpdir().replace(/\\/g, '/')), f).toBe(false);
      expect(text.includes(`"${today}T`), f).toBe(false);
    }
    const m = await manifestOf(built.root);
    for (const s of m.spaces ?? []) expect(s.source?.summary?.at).toBe(CHAMBER_STAMP);
  });

  it('a second build is the same, but for the bytes of the point clouds', async () => {
    const one = await tree(built.root);
    const two = await tree(again.root);
    expect(Object.keys(two)).toEqual(Object.keys(one));
    const differ = Object.keys(one).filter((f) => one[f] !== two[f]);
    // PDAL writes a COPC file with several threads: the same points in another byte order
    expect(differ.filter((f) => !f.endsWith('.copc.laz'))).toEqual([]);
    const points = async (root) =>
      (await manifestOf(root)).layers.flatMap((l) =>
        l.kind === 'pointcloud' ? [l.pointCount] : [],
      );
    expect(await points(again.root)).toEqual(await points(built.root));
  });

  it('stays in its budget and carries no client data', () => {
    const r = checkFolder(built.root, { maxMb: CHAMBER_BUDGET_MB });
    expect(r.findings).toEqual([]);
  });

  it('writes the folder of two exports by itself, each room an export the scan takes', async () => {
    const folder = join(out, 'export');
    const rooms = await writeChamberExport(folder);
    expect(rooms.map((r) => r.name)).toEqual(CHAMBER_ROOMS.map((r) => r.name));
    for (const r of rooms) {
      for (const part of ['flights', 'inspections', 'maps', 'pois', 'snapshots'])
        expect(existsSync(join(r.root, part)), `${r.folder}/${part}`).toBe(true);
      expect(existsSync(join(r.root, 'inspections', r.inspectionId, 'inspection.json'))).toBe(true);
    }
    // the north room has two main camera files and a thermal one, the south room no video
    const videoFiles = async (root) => {
      const out2 = [];
      for (const f of await readdir(join(root, 'flights'), { recursive: true }))
        if (/\.(mov|mp4)$/i.test(String(f))) out2.push(String(f));
      return out2;
    };
    expect(await videoFiles(rooms[0].root)).toHaveLength(3);
    expect(await videoFiles(rooms[1].root)).toEqual([]);
    // a room's folder that is there already is never written over
    await expect(writeChamberExport(folder)).rejects.toThrow(/there already/);
  }, 120_000);
});

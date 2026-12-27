import type { Sighting } from '@aio/schema';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  openProject,
  ProjectRegistry,
  readIssues,
  readManifest,
  slugify,
  withWalkLayers,
  writeIssues,
} from './project';
import { sampleIssue, sampleManifest, writeProject } from './testing';

let base: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-project-'));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('slugify', () => {
  it('makes a URL-safe id from a folder name', () => {
    expect(slugify('Al-Zour LNG (2023)')).toBe('al-zour-lng-2023');
    expect(slugify('HCl')).toBe('hcl');
    expect(slugify('???')).toBe('project');
  });
});

describe('old automatic video pins', () => {
  const frame: Sighting = {
    on: 'video',
    layer: 'dji0789',
    track: [{ t: 101, geom: { type: 'box', x: 500, y: 452, w: 502, h: 301 } }],
  };
  const ground: Sighting = {
    on: 'mesh',
    layer: 'ground',
    geom: { type: 'spoint', p: [-1063, 0, 376], n: [0, 1, 0] },
    from: { sighting: 0 },
  };
  const layers = sampleManifest().layers.map((l) =>
    l.id === frame.layer ? { ...l, space: 'room' } : l,
  );
  const room = sampleManifest({
    layers,
    spaces: [{ id: 'room', name: 'Room', crs: { local: 'site' }, origin: [0, 0, 0] }],
  });

  it('omits only the synthetic local pin on open and export reads, leaving disk alone', async () => {
    const manual: Sighting = { on: 'mesh', layer: 'ground', geom: ground.geom };
    const cloud: Sighting = {
      on: 'pointcloud',
      layer: 'scan',
      geom: { type: 'point3', p: [1, 0, 2] },
    };
    const real = { ...ground, layer: 'plant', from: { sighting: 2 } };
    const issue = sampleIssue({ sightings: [frame, ground, frame, real, manual, cloud] });
    const saved = JSON.stringify({ schema: 'aio.issues/1', issues: [issue] });
    const dir = await writeProject(join(base, 'old'), room, { 'issues.json': saved });
    const result = await openProject(dir, new ProjectRegistry());
    if (!result.ok) throw new Error(result.error);
    expect(result.issues[0]?.sightings).toEqual([
      frame,
      frame,
      { ...real, from: { sighting: 1 } },
      manual,
      cloud,
    ]);
    expect(await readIssues(dir)).toEqual({ ok: true, value: result.issues });
    expect(await readFile(join(dir, 'issues.json'), 'utf8')).toBe(saved);
  });

  it('keeps map-frame projections and real layers called ground', async () => {
    const issue = sampleIssue({ sightings: [frame, ground] });
    const saved = JSON.stringify({ schema: 'aio.issues/1', issues: [issue] });
    const named = {
      ...room,
      layers: layers.map((l) => (l.id === 'plant' ? { ...l, id: 'ground' } : l)),
    };
    for (const m of [sampleManifest(), named]) {
      const dir = await writeProject(join(base, 'real'), m, { 'issues.json': saved });
      expect(await readIssues(dir)).toEqual({ ok: true, value: [issue] });
    }
  });
});

describe('ProjectRegistry', () => {
  it('gives each root a stable id and resolves it back', () => {
    const reg = new ProjectRegistry();
    const a = reg.register(join(base, 'alzour'));
    expect(a).toBe('alzour');
    expect(reg.register(join(base, 'alzour'))).toBe('alzour');
    expect(reg.root('alzour')).toBe(join(base, 'alzour'));
    expect(reg.root('nope')).toBeUndefined();
  });

  it('keeps ids unique when two folders share a name', () => {
    const reg = new ProjectRegistry();
    expect(reg.register(join(base, 'a', 'hcl'))).toBe('hcl');
    expect(reg.register(join(base, 'b', 'hcl'))).toBe('hcl-2');
  });
});

describe('withWalkLayers, trash', () => {
  it('clears the old trash on open, and a failure only logs', async () => {
    const dir = await writeProject(join(base, 'trash'), sampleManifest());
    const first = await readManifest(dir);
    let swept = '';
    const lines: string[] = [];
    const tools = (sweepTrash: (root: string) => Promise<string[]>) => () =>
      Promise.resolve({
        migrateWalks: () => Promise.resolve({ added: [], saved: false }),
        refreshWalkPaths: () => Promise.resolve([]),
        sweepTrash,
      });
    await withWalkLayers(
      dir,
      first,
      (l) => lines.push(l),
      tools((r) => {
        swept = r;
        return Promise.resolve([]);
      }),
    );
    expect(swept).toBe(dir);
    const r = await withWalkLayers(
      dir,
      first,
      (l) => lines.push(l),
      tools(() => Promise.reject(new Error('busy'))),
    );
    expect(r.ok).toBe(true);
    expect(lines).toEqual(['The removed walks were not cleared: busy']);
  });
});

describe('openProject, walks', () => {
  const walkJson = (id: string) =>
    JSON.stringify({
      schema: 'aio.walk/1',
      id,
      name: `Walk ${id}`,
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
        durationS: 5,
        fps: 30,
        audio: false,
      },
    });

  it('turns side-folder walks into layers, saves them once and logs it', async () => {
    const dir = await writeProject(join(base, 'with-walks'), sampleManifest());
    for (const id of ['a', 'b']) {
      await mkdir(join(dir, 'walks', id), { recursive: true });
      await writeFile(join(dir, 'walks', id, 'walk.json'), walkJson(id));
    }
    const lines: string[] = [];
    const r = await openProject(dir, new ProjectRegistry(), undefined, (l) => lines.push(l));
    if (!r.ok) throw new Error(r.error);
    expect(r.manifest.layers.filter((l) => l.kind === 'walk').map((l) => l.id)).toEqual([
      'walk-a',
      'walk-b',
    ]);
    expect(lines).toEqual(['2 walks became layers']);
    const saved = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as {
      layers: { kind: string }[];
    };
    expect(saved.layers.filter((l) => l.kind === 'walk')).toHaveLength(2);
    // a second open adds nothing and says nothing
    const again: string[] = [];
    const r2 = await openProject(dir, new ProjectRegistry(), undefined, (l) => again.push(l));
    if (!r2.ok) throw new Error(r2.error);
    expect(r2.manifest.layers.filter((l) => l.kind === 'walk')).toHaveLength(2);
    expect(again).toEqual([]);
  });
});

describe('withWalkLayers', () => {
  it('keeps the migrated layers when linking the walk files fails', async () => {
    const dir = await writeProject(join(base, 'refresh-fails'), sampleManifest());
    await mkdir(join(dir, 'walks', 'a'), { recursive: true });
    await writeFile(
      join(dir, 'walks', 'a', 'walk.json'),
      JSON.stringify({
        schema: 'aio.walk/1',
        id: 'a',
        name: 'Walk a',
        createdAt: '2026-10-10T08:00:00.000Z',
        source: {
          file: 'a.insv',
          layout: 'insv-dual-stream',
          streams: [{ width: 128, height: 128, codec: 'avc1', fps: 30 }],
        },
        video: {
          src: 'walks/a/playback.mp4',
          width: 256,
          height: 128,
          durationS: 5,
          fps: 30,
          audio: false,
        },
      }),
    );
    const real = await import('@aio/project/builder');
    const lines: string[] = [];
    const first = await readManifest(dir);
    const r = await withWalkLayers(
      dir,
      first,
      (l) => lines.push(l),
      () =>
        Promise.resolve({
          migrateWalks: real.migrateWalks,
          refreshWalkPaths: () => Promise.reject(new Error('locked')),
        }),
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.value.layers.some((l) => l.id === 'walk-a')).toBe(true);
    expect(lines).toEqual([
      '1 walk became a layer',
      'The files of the walks were not linked: locked',
    ]);
  });

  it('answers the migrated layers in memory when they cannot be saved', async () => {
    const dir = await writeProject(join(base, 'unsaved'), sampleManifest());
    const first = await readManifest(dir);
    const layer = {
      kind: 'walk' as const,
      id: 'walk-z',
      name: 'Z',
      visible: true,
      record: { path: 'walks/z/walk.json' },
      src: { path: 'walks/z/playback.mp4' },
      durationS: 3,
    };
    const lines: string[] = [];
    const r = await withWalkLayers(
      dir,
      first,
      (l) => lines.push(l),
      () =>
        Promise.resolve({
          migrateWalks: () => Promise.resolve({ added: [layer], saved: false, error: 'disk full' }),
          refreshWalkPaths: () => Promise.resolve([]),
        }),
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.value.layers.map((l) => l.id)).toContain('walk-z');
    expect(lines[0]).toBe('The walk layers could not be saved: disk full');
  });
});

describe('openProject', () => {
  it('opens a native project with its issues and registers it', async () => {
    const issues = [sampleIssue()];
    const dir = await writeProject(join(base, 'alzour'), sampleManifest(), {
      'issues.json': JSON.stringify({ schema: 'aio.issues/1', issues }),
    });
    const reg = new ProjectRegistry();
    const r = await openProject(dir, reg);
    if (!r.ok) throw new Error(r.error);
    expect(r.id).toBe('alzour');
    expect(r.root).toBe(dir);
    expect(r.manifest.name).toBe('Al-Zour LNG Terminal');
    expect(r.issues).toEqual(issues);
    expect(reg.root('alzour')).toBe(dir);
  });

  it('answers the package origin of an extracted project, and none for others', async () => {
    const origin = {
      schema: 'aio.origin/1',
      package: 'HCl customer.aio',
      projectId: 'hcl',
      exportedAt: '2026-10-04T08:00:00Z',
      extractedAt: '2026-10-05T09:00:00Z',
      encrypted: false,
    };
    const dir = await writeProject(join(base, 'hcl-edit'), sampleManifest(), {
      'package-origin.json': JSON.stringify(origin),
    });
    const r = await openProject(dir, new ProjectRegistry());
    if (!r.ok) throw new Error(r.error);
    expect(r.origin).toMatchObject({ package: 'HCl customer.aio', projectId: 'hcl' });
    const plain = await openProject(await writeProject(join(base, 'plain')), new ProjectRegistry());
    if (!plain.ok) throw new Error(plain.error);
    expect(plain.origin).toBeUndefined();
    const bad = await writeProject(join(base, 'bad'), sampleManifest(), {
      'package-origin.json': '{"schema":"aio.origin/1"}',
    });
    const b = await openProject(bad, new ProjectRegistry());
    expect(b.ok && b.origin).toBe(undefined);
  });

  it('treats a missing issues.json as no issues', async () => {
    const dir = await writeProject(join(base, 'p'));
    const r = await openProject(dir, new ProjectRegistry());
    expect(r.ok && r.issues).toEqual([]);
  });

  it('names the folder when manifest.json is missing', async () => {
    const r = await openProject(base, new ProjectRegistry());
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/manifest\.json/);
    expect(!r.ok && r.error).toContain(base);
  });

  it('explains a manifest that is not JSON', async () => {
    await writeFile(join(base, 'manifest.json'), '{ nope');
    const r = await openProject(base, new ProjectRegistry());
    expect(!r.ok && r.error).toMatch(/manifest\.json is not valid JSON/);
  });

  it('passes on the schema error for an invalid manifest', async () => {
    const dir = await writeProject(join(base, 'p'), { ...sampleManifest(), name: '' });
    const r = await openProject(dir, new ProjectRegistry());
    expect(!r.ok && r.error).toMatch(/manifest\.json.*invalid at name/);
  });

  it('explains an invalid issues.json', async () => {
    const dir = await writeProject(join(base, 'p'), sampleManifest(), {
      'issues.json': JSON.stringify({ schema: 'aio.issues/1', issues: [{ id: 'x' }] }),
    });
    const r = await openProject(dir, new ProjectRegistry());
    expect(!r.ok && r.error).toMatch(/issues\.json/);
  });

  it('refuses a path that is not a folder', async () => {
    const r = await openProject(join(base, 'missing'), new ProjectRegistry());
    expect(!r.ok && r.error).toMatch(/not found|does not exist/i);
  });
});

describe('writeIssues', () => {
  it('writes issues.json atomically and keeps a backup of the previous version', async () => {
    const first = [sampleIssue()];
    const dir = await writeProject(join(base, 'p'), sampleManifest(), {
      'issues.json': JSON.stringify({ schema: 'aio.issues/1', issues: first }),
    });
    const second = [sampleIssue(), sampleIssue({ id: 'i2', code: 'F02', severity: 5 })];
    const r = await writeIssues(dir, second);
    expect(r).toEqual({ ok: true });
    const written = JSON.parse(await readFile(join(dir, 'issues.json'), 'utf8')) as unknown;
    expect(written).toEqual({ schema: 'aio.issues/1', issues: second });
    const bak = JSON.parse(await readFile(join(dir, 'issues.json.bak'), 'utf8')) as unknown;
    expect(bak).toEqual({ schema: 'aio.issues/1', issues: first });
  });

  it('refuses a severity that is not in the named severity model', async () => {
    const dir = await writeProject(join(base, 'p'));
    const r = await writeIssues(dir, [sampleIssue({ severity: 4 })]);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/severity 4/);
  });

  it('refuses an unknown severity model', async () => {
    const dir = await writeProject(join(base, 'p'));
    const r = await writeIssues(dir, [sampleIssue({ severityModelId: 'other' })]);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/other/);
  });

  it('refuses to replace issues.json someone else saved since the project was opened', async () => {
    const dir = await writeProject(join(base, 'shared'), sampleManifest(), {
      'issues.json': JSON.stringify({ schema: 'aio.issues/1', issues: [sampleIssue()] }),
    });
    const opened = await openProject(dir, new ProjectRegistry());
    if (!opened.ok) throw new Error(opened.error);
    // our own saves follow each other
    expect(await writeIssues(dir, [sampleIssue({ title: 'Mine 1' })])).toEqual({ ok: true });
    expect(await writeIssues(dir, [sampleIssue({ title: 'Mine 2' })])).toEqual({ ok: true });
    // another app on the shared folder saves
    const theirs = JSON.stringify({
      schema: 'aio.issues/1',
      issues: [sampleIssue({ title: 'Theirs' })],
    });
    await writeFile(join(dir, 'issues.json'), theirs);
    const r = await writeIssues(dir, [sampleIssue({ title: 'Mine 3' })]);
    expect(r).toEqual({
      ok: false,
      error:
        'issues.json was changed by someone else since you opened it. Reload to see their changes; your edit was not saved.',
    });
    expect(await readFile(join(dir, 'issues.json'), 'utf8')).toBe(theirs);
    // reloading (opening again) takes their version as the one seen
    const again = await openProject(dir, new ProjectRegistry());
    if (!again.ok) throw new Error(again.error);
    expect(again.issues[0]?.title).toBe('Theirs');
    expect(await writeIssues(dir, [sampleIssue({ title: 'Mine 4' })])).toEqual({ ok: true });
  });
});

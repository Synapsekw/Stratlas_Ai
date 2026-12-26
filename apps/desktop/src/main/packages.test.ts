import { exportPackage, openZip } from '@aio/project/package';
import { Conversation, PackageHeader, ProjectManifest } from '@aio/schema';
import { existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile as writeFileFs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageryPack } from '../../e2e/m10Fixtures';
import { saveConversation } from './conversations';
import { listLibrary } from './library';
import {
  checkExport,
  cloudAllowedFor,
  createPackageJobs,
  createPlanCache,
  exportFormatRefusal,
  packagePathFromArgv,
  packageReports,
  ProjectPolicy,
  stagePackageExport,
} from './packages';
import { listRasterPacks } from './packs/raster';
import { openProject, ProjectRegistry, writeProjectIssues } from './project';
import { createAioHandler } from './protocol/handler';
import { sampleIssue, sampleManifest, writeProject } from './testing';
import { readChangeSet } from './change';

let base: string;
let root: string;
const VIDEO = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-pkgmain-'));
  root = await writeProject(join(base, 'alzour'), sampleManifest(), {
    'issues.json': JSON.stringify({ schema: 'aio.issues/1', issues: [sampleIssue()] }),
    'models/plant.glb': 'glTF',
    'flights/DJI_0789.json': '{"samples":[]}',
    'flights/DJI_0790.json': '{"samples":[]}',
    'video/DJI_0790.mp4': 'mp4',
    'thumbnail.jpg': 'jpg',
  });
  await mkdir(join(root, 'video'), { recursive: true });
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(root, 'video', 'DJI_0789.mp4'), VIDEO);
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function makePackage(
  file: string,
  o: { passphrase?: string; header?: Partial<PackageHeader> } = {},
): Promise<string> {
  await exportPackage({
    root,
    out: file,
    manifest: ProjectManifest.parse(sampleManifest()),
    exclude: [],
    header: { readOnly: true, aiPolicy: 'forbid', exports: ['issues-csv'], ...o.header },
    ...(o.passphrase ? { passphrase: o.passphrase } : {}),
  });
  return file;
}

describe('opening a .aio package', () => {
  it('opens in place, registers it as a package and returns its policy', async () => {
    const file = await makePackage(join(base, 'alzour.aio'));
    const reg = new ProjectRegistry();
    const r = await openProject(file, reg);
    if (!r.ok) throw new Error(r.error);
    expect(r.manifest.name).toBe('Al-Zour LNG Terminal');
    expect(r.issues).toHaveLength(1);
    expect(r.package).toMatchObject({
      file,
      encrypted: false,
      header: { readOnly: true, aiPolicy: 'forbid', exports: ['issues-csv'] },
    });
    expect(reg.root(r.id)).toBeUndefined();
    expect(reg.package(r.id)?.file).toBe(file);
  });

  it('asks for the passphrase of an encrypted package, then opens it', async () => {
    const file = await makePackage(join(base, 'locked.aio'), { passphrase: 'correct horse' });
    const reg = new ProjectRegistry();
    const locked = await openProject(file, reg);
    expect(!locked.ok && locked.needsPassphrase).toBe(true);
    const open = await openProject(file, reg, 'correct horse');
    expect(open.ok && open.package?.encrypted).toBe(true);
  });

  it('still refuses a plain file that is not a package', async () => {
    const r = await openProject(join(root, 'thumbnail.jpg'), new ProjectRegistry());
    expect(!r.ok && r.error).toMatch(/project folder|\.aio/);
  });
});

describe('aio:// inside a package', () => {
  async function opened() {
    const file = await makePackage(join(base, 'alzour.aio'));
    const reg = new ProjectRegistry();
    const r = await openProject(file, reg);
    if (!r.ok) throw new Error(r.error);
    const handler = createAioHandler({
      projectRoot: (id) => reg.root(id),
      projectPackage: (id) => reg.package(id)?.archive,
      packsDir: () => join(base, 'packs'),
    });
    return { id: r.id, handler };
  }

  it('streams a byte range of a member with 206', async () => {
    const { id, handler } = await opened();
    const res = await handler(
      new Request(`aio://project/${id}/video/DJI_0789.mp4`, {
        headers: { Range: 'bytes=1000-1099' },
      }),
    );
    expect(res.status).toBe(206);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('content-range')).toBe(`bytes 1000-1099/${String(VIDEO.length)}`);
    expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO.subarray(1000, 1100))).toBe(true);
  });

  it('serves a whole member, and 404 for anything else', async () => {
    const { id, handler } = await opened();
    const whole = await handler(new Request(`aio://project/${id}/models/plant.glb`));
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe('glTF');
    expect((await handler(new Request(`aio://project/${id}/nope.bin`))).status).toBe(404);
    expect((await handler(new Request(`aio://project/${id}/../alzour/x`))).status).toBe(404);
  });
});

describe('player policy', () => {
  it('never writes issues into a package', async () => {
    const file = await makePackage(join(base, 'alzour.aio'));
    const reg = new ProjectRegistry();
    const r = await openProject(file, reg);
    if (!r.ok) throw new Error(r.error);
    const w = await writeProjectIssues(reg, r.id, [sampleIssue()]);
    expect(w.ok).toBe(false);
    expect(w.error).toMatch(/read-only/i);
  });

  it('allows cloud AI only when the setting is on and the package allows it', () => {
    const header = (aiPolicy: 'forbid' | 'allow') =>
      PackageHeader.parse({
        schema: 'aio.package/1',
        projectId: 'p',
        createdAt: '2026-10-04T00:00:00Z',
        aiPolicy,
      });
    expect(cloudAllowedFor(true, undefined)).toBe(true);
    expect(cloudAllowedFor(false, undefined)).toBe(false);
    expect(cloudAllowedFor(true, header('forbid'))).toBe(false);
    expect(cloudAllowedFor(true, header('allow'))).toBe(true);
    expect(cloudAllowedFor(false, header('allow'))).toBe(false);
  });

  it('limits saved files to the export kinds the package lists', () => {
    const header = PackageHeader.parse({
      schema: 'aio.package/1',
      projectId: 'p',
      createdAt: '2026-10-04T00:00:00Z',
      exports: ['issues-csv'],
    });
    expect(checkExport(undefined, 'model.glb')).toBeNull();
    expect(checkExport(header, 'issues.csv')).toBeNull();
    expect(checkExport(header, 'report.pdf')).toMatch(/does not allow/);
  });

  it('limits issue exports to the package list and keeps photo exports to folders', () => {
    const header = PackageHeader.parse({
      schema: 'aio.package/1',
      projectId: 'p',
      createdAt: '2026-10-04T00:00:00Z',
      exports: ['issues-csv', 'kit-json', 'masks'],
    });
    expect(exportFormatRefusal(undefined, 'masks-zip')).toBeNull();
    expect(exportFormatRefusal(header, 'csv')).toBeNull();
    expect(exportFormatRefusal(header, 'kit-json')).toBeNull();
    expect(exportFormatRefusal(header, 'report-pdf')).toMatch(/does not allow saving PDF/);
    expect(exportFormatRefusal(header, 'geojson')).toMatch(/does not allow/);
    expect(exportFormatRefusal(header, 'masks-zip')).toMatch(/project folder/);
  });

  it('lists the reports a package carries and stages its issues for an export', async () => {
    const file = await makePackage(join(base, 'staged.aio'));
    const reg = new ProjectRegistry();
    const opened = await openProject(file, reg);
    if (!opened.ok) throw new Error(opened.error);
    const pkg = reg.package(opened.id);
    if (!pkg) throw new Error('no package');
    expect(packageReports(pkg.archive).every((r) => r.path.startsWith('report/'))).toBe(true);
    const staged = await stagePackageExport(pkg, base);
    const issues = JSON.parse(await readFile(join(staged.root, 'issues.json'), 'utf8')) as {
      issues: unknown[];
    };
    expect(issues.issues).toHaveLength(opened.issues.length);
    expect(existsSync(join(staged.root, 'manifest.json'))).toBe(true);
    await staged.dispose();
    expect(existsSync(staged.root)).toBe(false);
  });

  it('follows the project that was opened last', async () => {
    const file = await makePackage(join(base, 'alzour.aio'), { header: { aiPolicy: 'forbid' } });
    const reg = new ProjectRegistry();
    const policy = new ProjectPolicy(reg);
    const pkg = await openProject(file, reg);
    if (!pkg.ok) throw new Error(pkg.error);
    policy.opened(pkg.id);
    expect(policy.cloudAllowed(true)).toBe(false);
    const folder = await openProject(root, reg);
    if (!folder.ok) throw new Error(folder.error);
    policy.opened(folder.id);
    expect(policy.cloudAllowed(true)).toBe(true);
  });
});

describe('library entries for packages', () => {
  it('lists .aio files in the projects folder and added paths, encrypted ones by file name', async () => {
    const dataRoot = join(base, 'data');
    await mkdir(join(dataRoot, 'projects'), { recursive: true });
    await makePackage(join(dataRoot, 'projects', 'alzour.aio'));
    const locked = await makePackage(join(base, 'Customer copy.aio'), {
      passphrase: 'correct horse',
    });
    const entries = await listLibrary({
      dataRoot,
      extraPaths: [locked],
      registry: new ProjectRegistry(),
    });
    const plain = entries.find((e) => e.path.endsWith('alzour.aio'));
    expect(plain).toMatchObject({
      name: 'Al-Zour LNG Terminal',
      customer: 'KIPIC',
      kind: 'native',
      package: { encrypted: false, readOnly: true },
    });
    expect(plain?.thumbnail).toMatch(/^aio:\/\/project\/.+\/thumbnail\.jpg\?v=\d+$/);
    const enc = entries.find((e) => e.path === locked);
    expect(enc).toMatchObject({ name: 'Customer copy', package: { encrypted: true } });
    expect(enc?.sizeBytes).toBeGreaterThan(0);
  });

  it('shows an encrypted package by its project once it was unlocked in this session', async () => {
    const dataRoot = join(base, 'data');
    const locked = await makePackage(join(base, 'Customer copy.aio'), {
      passphrase: 'correct horse',
    });
    const registry = new ProjectRegistry();
    const opened = await openProject(locked, registry, 'correct horse');
    expect(opened.ok).toBe(true);
    const [entry] = await listLibrary({ dataRoot, extraPaths: [locked], registry });
    expect(entry).toMatchObject({
      name: 'Al-Zour LNG Terminal',
      customer: 'KIPIC',
      package: { encrypted: true, readOnly: true },
    });
    expect(entry?.thumbnail).toMatch(/thumbnail\.jpg\?v=\d+$/);
  });
});

describe('package plan cache', () => {
  it('reports per-layer and total bytes for the requested exclusions', async () => {
    const cache = createPlanCache();
    const manifest = ProjectManifest.parse(sampleManifest());
    const all = await cache.plan(root, manifest, []);
    const without = await cache.plan(root, manifest, ['dji0789']);
    expect(all.totalBytes - without.totalBytes).toBe(VIDEO.length + 14);
    expect(all.layers.find((l) => l.id === 'dji0789')?.bytes).toBe(VIDEO.length + 14);
  });
});

describe('packagePathFromArgv', () => {
  it('finds the double-clicked package among Electron arguments', () => {
    expect(packagePathFromArgv(['C:/app/QuadrionAI.exe', 'D:/jobs/HCl.aio'])).toBe(
      'D:/jobs/HCl.aio',
    );
    expect(packagePathFromArgv(['electron', '.', '--flag', 'x.AIO'])).toBe('x.AIO');
    expect(packagePathFromArgv(['electron', 'out/main/index.js'])).toBeNull();
    expect(packagePathFromArgv(['app', '--open=x.aio'])).toBeNull();
    expect(packagePathFromArgv(['app', 'quadrion://open?path=C%3A%5Cx.aio'])).toBeNull();
  });
});

describe('package export jobs', () => {
  it('pins an unchanged legacy area record by its loaded raw revision, not its derived display scope', async () => {
    const set = {
      schema: 'aio.change/1',
      id: 'd1-d2-raster-area-pad-a',
      from: 'd1',
      to: 'd2',
      producer: 'change.raster',
      createdAt: '2026-10-19T08:00:00Z',
      items: [],
    };
    const name = `change/${set.id}.json`;
    const path = join(root, 'change', `${set.id}.json`);
    await mkdir(join(root, 'change'));
    await mkdir(join(root, 'survey'));
    const original = JSON.stringify(set, null, 2) + '\n';
    await writeFileFs(path, original);
    await writeFileFs(
      join(root, 'survey', 'measurements.json'),
      JSON.stringify({
        schema: 'aio.measurements/1',
        measurements: [{ id: 'pad-a', label: 'Pad A' }],
      }),
    );
    const loaded = await readChangeSet({ root }, set.id);
    if (!loaded.ok || !loaded.revision) throw new Error('Legacy record did not load');
    expect(loaded.set.scope).toEqual({ id: 'pad-a', name: 'Pad A' });
    const target = join(base, 'legacy-area.aio');
    let changed = false;
    const { jobs, id } = await setup(target, () => {
      if (!changed) {
        changed = true;
        writeFileSync(path, JSON.stringify({ ...set, scope: { id: 'pad-a', name: 'Later' } }));
      }
    });
    expect(
      await jobs.export({
        jobId: 'legacy-area',
        options: options(id),
        changeRevisions: [{ path: name, revision: loaded.revision }],
      }),
    ).toMatchObject({ ok: true });
    expect(changed).toBe(true);
    const zip = await openZip(target);
    expect((await zip.read(name)).toString('utf8')).toBe(original);
  });

  it('refuses a changed measurement revision instead of archiving a later saved edit', async () => {
    const path = join(root, 'survey', 'measurements.json');
    await mkdir(join(root, 'survey'), { recursive: true });
    const before = JSON.stringify({ schema: 'aio.measurements/1', measurements: [] });
    await writeFileFs(path, before);
    const revision = createHash('sha256').update(before).digest('hex');
    const target = join(base, 'changed-measurements.aio');
    const { jobs, id } = await setup(target);
    await writeFileFs(path, `${before}\n`);
    const result = await jobs.export({
      jobId: 'changed-measurements',
      options: options(id),
      measurementRevision: revision,
    });
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/measurement.*changed/i) as unknown,
    });
    expect(existsSync(target)).toBe(false);
  });

  const options = (projectId: string) => ({
    projectId,
    exclude: [],
    readOnly: true,
    aiPolicy: 'forbid' as const,
    exports: ['issues-csv' as const],
  });

  async function setup(target: string | null, onProgress?: () => void) {
    const registry = new ProjectRegistry();
    const opened = await openProject(root, registry);
    if (!opened.ok) throw new Error(opened.error);
    const events: number[] = [];
    let jobs: ReturnType<typeof createPackageJobs> | null = null;
    jobs = createPackageJobs({
      registry,
      cache: createPlanCache(),
      createdBy: 'test',
      chooseTarget: () => Promise.resolve(target),
      progress: (e) => {
        onProgress?.();
        events.push(e.bytesDone);
        // Cancel as soon as the first progress arrives when asked to.
        if (target?.endsWith('cancel')) jobs?.cancel({ jobId: e.jobId });
      },
    });
    return { jobs, id: opened.id };
  }

  it('refuses a package when the report text changed after it was checked', async () => {
    const path = join(root, 'report', 'volumetric.json');
    await mkdir(join(root, 'report'), { recursive: true });
    const before = JSON.stringify({ schema: 'aio.report-text/1', report: 'volumetric', parts: {} });
    await writeFileFs(path, `${before}\n`);
    const target = join(base, 'changed-text.aio');
    const { jobs, id } = await setup(target);
    expect(
      await jobs.export({
        jobId: 'changed-text',
        options: options(id),
        textRevision: createHash('sha256').update(before).digest('hex'),
      }),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/report text.*changed/i) as unknown,
    });
    expect(existsSync(target)).toBe(false);
  });

  it('pins the checked report text when it is saved again during archive streaming', async () => {
    const path = join(root, 'report', 'volumetric.json');
    await mkdir(join(root, 'report'), { recursive: true });
    const before = JSON.stringify({ schema: 'aio.report-text/1', report: 'volumetric', parts: {} });
    await writeFileFs(path, before);
    const target = join(base, 'pinned-text.aio');
    const { jobs, id } = await setup(target, () => {
      writeFileSync(path, `${before}\n`);
    });
    expect(
      await jobs.export({
        jobId: 'pinned-text',
        options: options(id),
        textRevision: createHash('sha256').update(before).digest('hex'),
      }),
    ).toMatchObject({ ok: true });
    const zip = await openZip(target);
    expect((await zip.read('report/volumetric.json')).toString('utf8')).toBe(before);
  });

  it('leaves out report text that first appears after the check', async () => {
    const target = join(base, 'late-text.aio');
    const { jobs, id } = await setup(target);
    // the text is saved between its check and the scan of the project folder
    const spy = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementationOnce(async (algorithm, data) => {
        spy.mockRestore();
        await mkdir(join(root, 'report'), { recursive: true });
        await writeFileFs(join(root, 'report', 'volumetric.json'), '{"later":true}');
        return crypto.subtle.digest(algorithm, data);
      });
    expect(
      await jobs.export({
        jobId: 'late-text',
        options: options(id),
        textRevision: createHash('sha256').update('').digest('hex'),
      }),
    ).toMatchObject({ ok: true });
    expect(existsSync(join(root, 'report', 'volumetric.json'))).toBe(true);
    expect((await openZip(target)).entries.has('report/volumetric.json')).toBe(false);
  });

  it('adds no report text to the package of a project without any', async () => {
    const target = join(base, 'no-text.aio');
    const { jobs, id } = await setup(target);
    expect(
      await jobs.export({
        jobId: 'no-text',
        options: options(id),
        textRevision: createHash('sha256').update('').digest('hex'),
      }),
    ).toMatchObject({ ok: true });
    expect((await openZip(target)).entries.has('report/volumetric.json')).toBe(false);
  });

  it('pins the verified measurement bytes when the saved file changes during archive streaming', async () => {
    const path = join(root, 'survey', 'measurements.json');
    await mkdir(join(root, 'survey'), { recursive: true });
    const before = JSON.stringify({ schema: 'aio.measurements/1', measurements: [] });
    await writeFileFs(path, before);
    const revision = createHash('sha256').update(before).digest('hex');
    const target = join(base, 'pinned-measurements.aio');
    let changed = false;
    const { jobs, id } = await setup(target, () => {
      if (!changed) {
        changed = true;
        writeFileSync(path, `${before}\n`);
      }
    });
    expect(
      await jobs.export({
        jobId: 'pinned-measurements',
        options: options(id),
        measurementRevision: revision,
      }),
    ).toMatchObject({ ok: true });
    expect(changed).toBe(true);
    const zip = await openZip(target);
    expect((await zip.read('survey/measurements.json')).toString('utf8')).toBe(before);
  });

  it('pins empty measurements when an absent file appears during archive streaming', async () => {
    await mkdir(join(root, 'survey'), { recursive: true });
    const path = join(root, 'survey', 'measurements.json');
    const target = join(base, 'initially-absent.aio');
    const { jobs, id } = await setup(target, () => {
      writeFileSync(path, '{"unexpected":"later"}');
    });
    expect(
      await jobs.export({
        jobId: 'absent',
        options: options(id),
        measurementRevision: createHash('sha256').update('').digest('hex'),
      }),
    ).toMatchObject({ ok: true });
    const zip = await openZip(target);
    expect(JSON.parse((await zip.read('survey/measurements.json')).toString('utf8'))).toEqual({
      schema: 'aio.measurements/1',
      measurements: [],
    });
  });

  it.each([true, false])(
    'keeps private files out of a reopened customer package (cloud selected: %s)',
    async (selected) => {
      const privateFiles = [
        'team.json',
        'journal/ops/device/000001.jsonl',
        'journal/devices/person.json',
        'imports/flyability/room/videos.json',
        'jobs/id/job.json',
        'notes-to-self.txt',
        'ai/memory.json',
        '.trash/test.txt',
        'engineering/run/photo.jpg',
        'manifest.json.bak',
        'package-origin.json',
        'clouds/spare.bin',
        'report/private.txt',
        'models/unused.glb',
        'other/a.pdf',
        'extra.json',
        'change/private.json',
        'detections/private.json',
        'survey/designs/extra/private.glb',
        'packs/private.pmtiles',
      ];
      await writeProject(
        root,
        sampleManifest({
          layers: [
            {
              kind: 'pointcloud',
              id: 'cloud',
              name: 'Cloud',
              format: 'kit-packed',
              src: { path: 'clouds/tiny.bin' },
            },
          ],
        }),
        {
          ...Object.fromEntries(privateFiles.map((file) => [file, `PRIVATE-${file}`])),
          'clouds/tiny.bin': 'cloud',
          'report/report.pdf': 'report',
        },
      );
      const at = '2026-12-01T00:00:00.000Z';
      const saved = await saveConversation(
        root,
        Conversation.parse({
          schema: 'aio.conversation/1',
          id: 'sample',
          title: 'Chat',
          window: 'scene3d',
          createdAt: at,
          updatedAt: at,
          steps: {},
          turns: [{ kind: 'user', id: 'u1', text: 'PRIVATE-chat', chips: [], frame: false }],
          usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, costKnown: true },
        }),
      );
      expect(saved.ok).toBe(true);
      const out = join(base, 'customer.aio');
      const { jobs, id } = await setup(out);
      const exclude = selected ? [] : ['cloud'];
      const estimate = await jobs.plan({ projectId: id, exclude });
      if (!estimate.ok) throw new Error(estimate.error);
      const result = await jobs.export({
        jobId: 'customer',
        options: { ...options(id), exclude, editPolicy: 'allow' },
      });
      if (!result.ok) throw new Error(result.error);
      const reader = new ProjectRegistry();
      const reopened = await openProject(out, reader);
      if (!reopened.ok) throw new Error(reopened.error);
      const pkg = reader.package(reopened.id);
      if (!pkg) throw new Error('expected an open package');
      expect(pkg.header).toMatchObject({ readOnly: true, excludedLayers: exclude });
      expect(reopened.manifest.layers.map((l) => l.id)).toEqual(selected ? ['cloud'] : []);
      const expected = [
        'aio-package.json',
        'manifest.json',
        'issues.json',
        'thumbnail.jpg',
        'report/report.pdf',
        ...(selected ? ['clouds/tiny.bin'] : []),
      ];
      expect([...pkg.archive.entries.keys()].sort()).toEqual(expected.sort());
      for (const path of expected)
        expect((await pkg.archive.read(path)).toString()).not.toContain('PRIVATE-');
      expect(estimate.plan.totalFiles).toBe(expected.length);
    },
  );

  it('replans when switching modes and keeps the working archive without local locks', async () => {
    const locks = [
      '.manifest.lock',
      '.manifest.sqlite',
      '.manifest.sqlite-wal',
      '.manifest.sqlite-shm',
      '.manifest.sqlite-journal',
    ];
    await writeProject(root, sampleManifest(), {
      'journal/ops/device/000001.jsonl': 'history',
      'extra/notes.txt': 'private notes',
      ...Object.fromEntries(locks.map((name) => [`jobs/${name}`, 'local'])),
    });
    const out = join(base, 'working.aio');
    const { jobs, id } = await setup(out);
    const calculate = async (readOnly: boolean) => {
      const result = await jobs.plan({ projectId: id, exclude: [], readOnly });
      if (!result.ok) throw new Error(result.error);
      return result.plan;
    };
    const customer = await calculate(true);
    const working = await calculate(false);
    expect(working.totalFiles - customer.totalFiles).toBe(2);
    expect(working.totalBytes - customer.totalBytes).toBe('historyprivate notes'.length);
    expect((await calculate(true)).totalBytes).toBe(customer.totalBytes);
    const result = await jobs.export({
      jobId: 'working',
      options: { ...options(id), readOnly: false },
    });
    if (!result.ok) throw new Error(result.error);
    const registry = new ProjectRegistry();
    const opened = await openProject(out, registry);
    if (!opened.ok) throw new Error(opened.error);
    const archive = registry.package(opened.id)?.archive;
    expect(archive?.entries.size).toBe(working.totalFiles);
    expect((await archive?.read('journal/ops/device/000001.jsonl'))?.toString()).toBe('history');
    expect((await archive?.read('extra/notes.txt'))?.toString()).toBe('private notes');
    for (const name of locks) expect(archive?.entries.has(`jobs/${name}`)).toBe(false);
  });

  it('rejects a package if findings changed while the save dialog was open', async () => {
    const out = join(base, 'outdated.aio');
    const { jobs, id } = await setup(out);
    const result = await jobs.export({
      jobId: 'old',
      options: options(id),
      issueRevision: 'a'.repeat(64),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('saved findings changed');
    expect(existsSync(out)).toBe(false);
  });

  it('writes the package where the person chose, adding the .aio extension', async () => {
    const { jobs, id } = await setup(join(base, 'out', 'delivery'));
    await mkdir(join(base, 'out'));
    const r = await jobs.export({ jobId: 'j1', options: options(id) });
    expect(r).toMatchObject({ ok: true, path: join(base, 'out', 'delivery.aio') });
    expect(existsSync(join(base, 'out', 'delivery.aio'))).toBe(true);
  });

  it('answers a cancelled dialog or a cancelled job with no path and leaves no file', async () => {
    const none = await setup(null);
    expect(await none.jobs.export({ jobId: 'j1', options: options(none.id) })).toEqual({
      ok: true,
      path: null,
    });
    const cancelled = await setup(join(base, 'cancel'));
    const r = await cancelled.jobs.export({ jobId: 'j2', options: options(cancelled.id) });
    expect(r).toEqual({ ok: true, path: null });
    expect(existsSync(join(base, 'cancel.aio'))).toBe(false);
    expect(existsSync(join(base, 'cancel.aio.partial'))).toBe(false);
  });

  it('refuses to export a package from a package', async () => {
    const file = await makePackage(join(base, 'alzour.aio'));
    const registry = new ProjectRegistry();
    const opened = await openProject(file, registry);
    if (!opened.ok) throw new Error(opened.error);
    const jobs = createPackageJobs({
      registry,
      cache: createPlanCache(),
      createdBy: 'test',
      chooseTarget: () => Promise.resolve(join(base, 'x.aio')),
      progress: () => undefined,
    });
    const r = await jobs.export({ jobId: 'j', options: options(opened.id) });
    expect(r.ok).toBe(false);
    const plan = await jobs.plan({ projectId: opened.id, exclude: [] });
    expect(!plan.ok && plan.error).toMatch(/project folder/);
  });
});

describe('extract to edit', () => {
  async function opened(header: Partial<PackageHeader>, passphrase?: string) {
    const file = await makePackage(join(base, 'Al-Zour delivery.aio'), {
      header,
      ...(passphrase ? { passphrase } : {}),
    });
    const registry = new ProjectRegistry();
    const r = await openProject(file, registry, passphrase);
    if (!r.ok) throw new Error(r.error);
    const events: number[] = [];
    const jobs = createPackageJobs({
      registry,
      cache: createPlanCache(),
      createdBy: 'test',
      chooseTarget: () => Promise.resolve(null),
      progress: (e) => events.push(e.filesDone),
      dataRoot: () => join(base, 'data'),
      user: 'surveyor',
    });
    return { jobs, id: r.id, events, registry };
  }

  it('extracts an unlocked package into an editable project that saves issues', async () => {
    const { jobs, id, events } = await opened({ editPolicy: 'allow' }, 'correct horse battery');
    const r = await jobs.extract({ jobId: 'x', projectId: id });
    if (!r.ok || !r.root) throw new Error(r.ok ? 'cancelled' : r.error);
    expect(r.root).toBe(join(base, 'data', 'projects', 'al-zour-delivery-edit'));
    expect(events.length).toBeGreaterThan(0);
    const origin = JSON.parse(await readFile(join(r.root, 'package-origin.json'), 'utf8')) as {
      package: string;
      extractedBy: string;
    };
    expect(origin).toMatchObject({ package: 'Al-Zour delivery.aio', extractedBy: 'surveyor' });

    // The copy is a normal project: it opens as a folder and takes issue edits.
    const registry = new ProjectRegistry();
    const copy = await openProject(r.root, registry);
    if (!copy.ok) throw new Error(copy.error);
    expect(copy.package).toBeUndefined();
    expect(copy.issues).toHaveLength(1);
    const saved = await writeProjectIssues(registry, copy.id, [
      ...copy.issues,
      sampleIssue({ id: 'i2', code: 'F02', title: 'Added after extract' }),
    ]);
    expect(saved).toEqual({ ok: true });
  });

  it('refuses a package that forbids editing and a project that is not a package', async () => {
    const { jobs, id } = await opened({ readOnly: true });
    const r = await jobs.extract({ jobId: 'x', projectId: id });
    expect(!r.ok && r.error).toMatch(/did not allow editing/);
    const folder = await jobs.extract({ jobId: 'y', projectId: 'nope' });
    expect(!folder.ok && folder.error).toMatch(/Open the package first/);
    expect(existsSync(join(base, 'data', 'projects'))).toBe(false);
  });
});

describe('raster packs in packages', () => {
  const siteBox: [number, number, number, number] = [14, 44, 16, 46];

  async function setup(target: string) {
    const dataRoot = join(base, 'data');
    const dir = join(dataRoot, 'packs', 'imagery');
    await mkdir(dir, { recursive: true });
    const fx = imageryPack({ id: 'site', label: 'Site', bbox: siteBox, minZoom: 0, maxZoom: 5 });
    await writeFileFs(join(dir, 'site.pmtiles'), fx.pmtiles);
    await writeFileFs(join(dir, 'site.json'), JSON.stringify(fx.meta));
    const project = await writeProject(
      join(base, 'utm'),
      sampleManifest({ id: 'utm', crs: { epsg: 32633 }, origin: [500000, 5000000, 0], layers: [] }),
    );
    const registry = new ProjectRegistry();
    const opened = await openProject(project, registry);
    if (!opened.ok) throw new Error(opened.error);
    const jobs = createPackageJobs({
      registry,
      cache: createPlanCache(),
      createdBy: 'test',
      chooseTarget: () => Promise.resolve(target),
      progress: () => undefined,
      rasterPacks: {
        list: (kind) => listRasterPacks(dataRoot, kind),
        dataRoot: () => dataRoot,
      },
    });
    return { jobs, id: opened.id };
  }

  const exportOptions = (projectId: string, rasterPacks?: { kind: 'imagery'; id: string }[]) => ({
    projectId,
    exclude: [],
    readOnly: true,
    aiPolicy: 'forbid' as const,
    exports: ['issues-csv' as const],
    ...(rasterPacks ? { rasterPacks } : {}),
  });

  it('plans the covering pack and counts its bytes only when it is asked for', async () => {
    const { jobs, id } = await setup(join(base, 'r.aio'));
    const plain = await jobs.plan({ projectId: id, exclude: [] });
    const asked = await jobs.plan({
      projectId: id,
      exclude: [],
      rasterPacks: [{ kind: 'imagery', id: 'site' }],
    });
    if (!plain.ok || !asked.ok) throw new Error('plan failed');
    expect(plain.plan.rasterPacks?.map((r) => r.id)).toEqual(['site']);
    const entry = plain.plan.rasterPacks?.[0];
    expect(entry?.ok).toBe(true);
    const bytes = entry?.ok ? entry.bytes : 0;
    expect(bytes).toBeGreaterThan(0);
    expect(asked.plan.totalBytes - plain.plan.totalBytes).toBe(bytes);
    expect(asked.plan.totalFiles - plain.plan.totalFiles).toBe(2);
  });

  it('writes a ticked pack into the package', async () => {
    const out = join(base, 'r.aio');
    const { jobs, id } = await setup(out);
    const r = await jobs.export({
      jobId: 'j',
      options: exportOptions(id, [{ kind: 'imagery', id: 'site' }]),
    });
    expect(r).toMatchObject({ ok: true, path: out });
    const zip = await openZip(out);
    expect([...zip.entries.keys()]).toEqual(
      expect.arrayContaining(['packs/imagery/site.pmtiles', 'packs/imagery/site.json']),
    );
  });

  it('refuses a pack that is not installed and writes no file', async () => {
    const out = join(base, 'none.aio');
    const { jobs, id } = await setup(out);
    const r = await jobs.export({
      jobId: 'j',
      options: exportOptions(id, [{ kind: 'imagery', id: 'gone' }]),
    });
    expect(!r.ok && r.error).toContain('gone');
    expect(existsSync(out)).toBe(false);
  });
});

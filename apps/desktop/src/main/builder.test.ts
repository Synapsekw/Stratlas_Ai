import { MAX_FOLDER_FILES } from '@aio/project/builder';
import { withExif, writeInspectorFixture } from '@aio/project/builder/testing';
import type { Georef } from '@aio/schema';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  builderAddDrawingPage,
  builderAltitudePlan,
  builderCloudDates,
  builderRemoveCapture,
  FOLDER_LIMIT_TEXT,
  builderCloseDrawing,
  builderImport,
  builderInspectorScan,
  builderRenameSpace,
  spaceInLineRefusal,
  FLYABILITY_MIN_PACK,
  flyabilityPackRefusal,
  builderEnsureCapture,
  builderTemplates,
  builderUpdateCapture,
  builderLayerExtents,
  builderRecentre,
  builderUpdateLayers,
  createBuilderProject,
  drawingJobRefusal,
  photoGps,
  outsidePanoFolder,
  withoutExcluded,
} from './builder';
import { ProjectRegistry } from './project';
import { sampleManifest, writeProject } from './testing';

let base: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-builder-main-'));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const request = {
  name: 'New flare',
  type: 'inspection' as const,
  epsg: 32639,
  origin: [221029, 3214462, 31.7] as [number, number, number],
  severityTemplate: null,
};

describe('builder main handlers', () => {
  it('offers the severity models of the library projects and the report brands', async () => {
    await writeProject(join(base, 'projects', 'hcl'), sampleManifest());
    const t = await builderTemplates(base, []);
    expect(t.severity.map((s) => s.id)).toContain(sampleManifest().severityModels[0]?.id);
    expect(t.severity.slice(-3).map((s) => s.id)).toEqual([
      'general-inspection',
      'road-astm-d6433',
      'confined-space-4',
    ]);
    expect(t.brands.map((b) => b.id)).toContain('eand');
  });

  it('creates a project in the data folder from a template id, and refuses unknown ids', async () => {
    await writeProject(join(base, 'projects', 'hcl'), sampleManifest());
    const id = sampleManifest().severityModels[0]?.id ?? '';
    const ok = await createBuilderProject({ ...request, severityTemplate: id }, base, []);
    expect(ok).toMatchObject({ ok: true, path: join(base, 'projects', 'new-flare') });
    expect(ok.ok && ok.manifest.severityModels[0]?.id).toBe(id);
    const bad = await createBuilderProject({ ...request, severityTemplate: 'nope' }, base, []);
    expect(bad).toMatchObject({ ok: false });
    expect(await createBuilderProject(request, '', [])).toMatchObject({ ok: false });
  });

  it('reads the GPS position of a photo, or says it has none', async () => {
    const a = join(base, 'a.jpg');
    await writeFile(
      a,
      withExif({ lat: 29.0276, lon: 48.1352, alt: 31.7, dateTimeOriginal: '2019:01:24 11:45:58' }),
    );
    const r = await photoGps(a);
    expect(r).toMatchObject({ ok: true, takenAt: '2019-01-24T11:45:58' });
    expect(r.ok && r.lat).toBeCloseTo(29.0276, 6);
    const b = join(base, 'b.jpg');
    await writeFile(b, withExif({ make: 'X' }));
    expect(await photoGps(b)).toMatchObject({ ok: false });
  });

  it('only saves alignments to open projects', async () => {
    const r = await builderUpdateLayers(
      { projectId: 'x', layerIds: ['m'], patch: { offsetMs: 1 } },
      new ProjectRegistry(),
    );
    expect(r).toMatchObject({ ok: false });
  });

  it('logs each walk file that could not be used when a walk is placed', async () => {
    const dir = join(base, 'projects', 'walked');
    const manifest = sampleManifest();
    await writeProject(dir, {
      ...manifest,
      layers: [
        ...manifest.layers,
        {
          kind: 'walk',
          id: 'walk-w',
          name: 'W',
          visible: true,
          record: { path: 'walks/w/walk.json' },
          src: { path: 'walks/w/playback.mp4' },
          durationS: 10,
        },
      ],
    });
    await mkdir(join(dir, 'walks', 'w'), { recursive: true });
    await writeFile(join(dir, 'walks', 'w', 'raw-path.json'), '{ not json');
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const lines: string[] = [];
    const r = await builderUpdateLayers(
      {
        projectId,
        layerIds: ['walk-w'],
        patch: {
          walk: {
            pins: [
              { t: 0, surface: '@model', at: [0, 0], y: 0 },
              { t: 10, surface: '@model', at: [10, 0], y: 0 },
            ],
            yawOffsetDeg: 0,
            heightM: 1.7,
            quality: 'unplaced',
          },
        },
      },
      registry,
      (l) => lines.push(l),
    );
    expect(r.ok).toBe(true);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('walks/w/raw-path.json');
  });

  it("rewrites a model's georeference sidecar when its layer is placed, so the two agree", async () => {
    const dir = join(base, 'projects', 'placed');
    const manifest = sampleManifest();
    const layer = (id: string, draft = false) => ({
      kind: 'mesh' as const,
      id,
      name: id,
      visible: true,
      src: { path: `models/${id}.glb` },
      transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      derived: { kind: 'model' as const, source: ['stack'], ...(draft ? { draft: true } : {}) },
    });
    await writeProject(dir, {
      ...manifest,
      layers: [...manifest.layers, layer('model-stack'), layer('model-draft-stack', true)],
    });
    await mkdir(join(dir, 'models'), { recursive: true });
    await writeFile(join(dir, 'models', 'stack.procmodel.json'), '{}');
    await writeFile(join(dir, 'models', 'stack.georeference.json'), '{"stale":true}\n');
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const georef: Georef = {
      schema: 'aio.georef/1',
      crs: { epsg: 32639 },
      anchor: [221030, 3214470, 32],
      axes: 'x-east,y-up,z-south',
      units: 'm',
      modelToCrs: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 221030, 3214470, 32, 1],
      heading: { deg: 0, status: 'user' },
      scale: { factor: 1, status: 'user' },
      horizontal: { status: 'user' },
      vertical: { datum: 'unknown', status: 'unknown' },
      provenance: { by: 'place-model' },
    };
    const transform = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0.3, -8, 1];
    const r = await builderUpdateLayers(
      { projectId, layerIds: ['model-stack'], patch: { transform, georef, placement: 'placed' } },
      registry,
    );
    expect(r.ok).toBe(true);
    const sidecar = join(dir, 'models', 'stack.georeference.json');
    expect(JSON.parse(await readFile(sidecar, 'utf8'))).toEqual(georef);
    // the draft preview is not the model's placement: its sidecar is left alone
    await writeFile(sidecar, '{"kept":true}\n');
    await builderUpdateLayers(
      { projectId, layerIds: ['model-draft-stack'], patch: { georef, placement: 'placed' } },
      registry,
    );
    expect(await readFile(sidecar, 'utf8')).toBe('{"kept":true}\n');
  });

  it('renames and colours a survey date of an open project, and only that', async () => {
    const dir = join(base, 'projects', 'dated');
    const manifest = sampleManifest();
    await writeProject(dir, manifest);
    const registry = new ProjectRegistry();
    const closed = await builderUpdateCapture(
      { projectId: 'x', captureId: 'c1', patch: { label: 'Baseline' } },
      registry,
    );
    expect(closed).toMatchObject({ ok: false });
    const projectId = registry.register(dir);
    const r = await builderUpdateCapture(
      { projectId, captureId: 'c1', patch: { label: 'Baseline', colour: 4 } },
      registry,
    );
    expect(r.ok && r.manifest.captures).toEqual([
      { id: 'c1', label: 'Baseline', date: '2023-02-21', colour: 4 },
      { id: 'c2', label: 'Resurvey', date: '2024-01-10' },
    ]);
    expect(r.ok && r.manifest.layers.map((l) => l.id)).toEqual(manifest.layers.map((l) => l.id));
    const unknown = await builderUpdateCapture(
      { projectId, captureId: 'nope', patch: { icon: 'flag' } },
      registry,
    );
    expect(unknown).toMatchObject({ ok: false });
  });

  it('a drawing page lands in an open project, after its original was staged', async () => {
    const dir = join(base, 'projects', 'drawn');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    // an 8 byte signature and an IHDR saying 30 x 20: all the page check reads
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    png[19] = 30;
    png[23] = 20;
    const page = { stem: 'sheets', name: 'sheets.pdf', png };
    const closed = await builderAddDrawingPage({ projectId: 'x', ...page }, registry);
    expect(closed).toMatchObject({ ok: false });
    const projectId = registry.register(dir);
    // a file lying in drawings/ is not a staged drawing: only an import makes one
    await mkdir(join(dir, 'drawings'), { recursive: true });
    await writeFile(join(dir, 'drawings', 'sheets.pdf'), '%PDF-1.4');
    const unstaged = await builderAddDrawingPage({ projectId, ...page }, registry);
    expect(unstaged).toEqual({
      ok: false,
      error: 'The drawing "sheets" is not waiting for pages. Import it again.',
    });
    await rm(join(dir, 'drawings'), { recursive: true });
    const pdf = join(base, 'sheets.pdf');
    await writeFile(pdf, '%PDF-1.4');
    const imported = await builderImport(
      { projectId, paths: [pdf] },
      { registry, images: { resizeJpeg: () => Promise.resolve() }, emit: () => undefined },
    );
    expect(imported.ok && imported.items[0]?.drawing?.stem).toBe('sheets');
    const r = await builderAddDrawingPage({ projectId, ...page, page: 2, pages: 4 }, registry);
    expect(r.ok && r.layerId).toBe('sheet-sheets-p2');
    expect(r.ok && r.manifest.layers.find((l) => l.id === 'sheet-sheets-p2')).toMatchObject({
      kind: 'raster',
      name: 'sheets.pdf, page 2',
      visible: false,
      role: 'plan',
      format: 'image',
      src: { path: 'drawings/sheets-p2/plan.png' },
    });
    // closed: no more pages; it got one, so its original stays
    expect(await builderCloseDrawing({ projectId, stem: 'sheets' }, registry)).toEqual({
      ok: true,
      removed: false,
    });
    expect(await builderAddDrawingPage({ projectId, ...page }, registry)).toMatchObject({
      ok: false,
    });
    expect(await builderCloseDrawing({ projectId: 'x', stem: 'sheets' }, registry)).toMatchObject({
      ok: false,
    });
  });

  it('a drawing.import job started by hand never lands on a picture drawing', async () => {
    const dir = join(base, 'projects', 'clash');
    await writeProject(dir, sampleManifest());
    const job = (src: string) =>
      drawingJobRefusal({ pipeline: 'drawing.import', project: dir, params: { src } });
    expect(await job('C:/in/Layout.dxf')).toBeNull();
    // a picture drawing called layout: its original lies in drawings/
    await mkdir(join(dir, 'drawings', 'layout'), { recursive: true });
    await writeFile(join(dir, 'drawings', 'layout.png'), 'png');
    expect(await job('C:/in/Layout.dxf')).toBe(
      'A picture drawing is already called Layout. Rename the DXF file, then import it.',
    );
    expect(await job('C:/in/other.dxf')).toBeNull();
    // other pipelines are not looked at
    expect(
      await drawingJobRefusal({
        pipeline: 'pointcloud.to_copc',
        project: dir,
        params: { src: 'C:/in/Layout.dxf' },
      }),
    ).toBeNull();
  });

  it('ensureCapture adds the survey date of a day once, and refuses a closed project', async () => {
    const dir = join(base, 'projects', 'dated');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const closed = await builderEnsureCapture({ projectId: 'x', date: '2026-03-14' }, registry);
    expect(closed).toEqual({
      ok: false,
      error: 'Project "x" is not open. Open it, then try again.',
    });
    const first = await builderEnsureCapture({ projectId, date: '2026-03-14' }, registry);
    expect(first.ok && first.created).toBe(true);
    expect(first.ok && first.captureId).toBe('capture-2026-03-14');
    const again = await builderEnsureCapture({ projectId, date: '2026-03-14' }, registry);
    expect(again.ok && again.created).toBe(false);
    expect(again.ok && again.manifest.captures.filter((c) => c.date === '2026-03-14')).toHaveLength(
      1,
    );
  });
});

describe('folder imports and removeCapture', () => {
  const known = (ext: string): boolean => ext === '.mp4' || ext === '.srt';
  const images = { resizeJpeg: () => Promise.resolve() };

  async function flightFolder(): Promise<string> {
    const folder = join(base, 'flight');
    await mkdir(folder);
    for (const f of ['DJI_0001.MP4', 'DJI_0001.SRT', 'DJI_0001.LRF', 'Thumbs.db'])
      await writeFile(join(folder, f), 'x');
    return folder;
  }

  it('imports a folder, answers one summary row for the left-out files and counts two files', async () => {
    const dir = join(base, 'projects', 'folder');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const folder = await flightFolder();
    const events: { total: number }[] = [];
    const r = await builderImport(
      { projectId, paths: [folder] },
      { registry, images, emit: (e) => events.push(e), known },
    );
    expect(r.ok).toBe(true);
    const rows = r.ok ? r.items : [];
    // the SRT pairs with its MP4: no row of its own, and the clip is not the "no SRT" skip
    // (the stand-in file is not a real movie, so the clip itself ends as a read error)
    expect(rows.some((i) => i.file.toLowerCase().endsWith('.srt'))).toBe(false);
    const clip = rows.find((i) => i.file === 'DJI_0001.MP4');
    expect(clip).toBeDefined();
    expect(clip?.message ?? '').not.toContain('No DJI SRT');
    expect(clip?.status).not.toBe('skipped');
    const summary = rows.filter((i) => i.file === 'flight');
    expect(summary).toEqual([
      {
        file: 'flight',
        kind: 'unknown',
        status: 'skipped',
        message: '2 files in flight are not data this app imports (.db, .lrf).',
      },
    ]);
    expect(rows.some((i) => i.file.endsWith('.LRF') || i.file === 'Thumbs.db')).toBe(false);
    expect(events.length > 0 && events.every((e) => e.total === 2)).toBe(true);
    // the files the folder expanded to, absolute, so the app can find a walk's original
    expect(r.ok ? [...(r.files ?? [])].sort() : []).toEqual(
      [join(folder, 'DJI_0001.MP4'), join(folder, 'DJI_0001.SRT')].sort(),
    );
  });

  it('hands back the survey dates the import itself created', async () => {
    const dir = join(base, 'projects', 'dates');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const photo = join(base, 'a.jpg');
    await writeFile(
      photo,
      withExif({ dateTimeOriginal: '2024:11:06 10:00:00', lat: 25.2, lon: 55.3, alt: 100 }),
    );
    const first = await builderImport(
      { projectId, paths: [photo] },
      { registry, images, emit: () => undefined },
    );
    expect(first.ok && first.createdCaptures).toEqual(['capture-2024-11-06']);
    const again = await builderImport(
      { projectId, paths: [photo] },
      { registry, images, emit: () => undefined },
    );
    expect(again.ok && again.createdCaptures).toEqual([]);
  });

  it('saves a thermal twin placement in orientation.json and keeps the other corrections', async () => {
    const dir = join(base, 'projects', 'twins');
    await writeProject(dir, sampleManifest());
    const kept = { yawDeg: 4, pitchDeg: 0, rollDeg: 0 };
    await writeFile(
      join(dir, 'orientation.json'),
      JSON.stringify({ schema: 'aio.orientation/1', clips: {}, photos: { other: { p: kept } } }),
    );
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const thermal = join(base, 'X_0005_R.JPG');
    const visual = join(base, 'X_0006.jpg');
    await writeFile(
      thermal,
      withExif({ dateTimeOriginal: '2024:11:06 10:00:00', lat: 25.2, lon: 55.3, alt: 30 }),
    );
    await writeFile(
      visual,
      withExif({
        dateTimeOriginal: '2024:11:06 10:00:01',
        lat: 25.20005,
        lon: 55.30005,
        alt: 31,
        dji: { GimbalYawDegree: '+10', GimbalPitchDegree: '-40', GimbalRollDegree: '0' },
      }),
    );
    const r = await builderImport(
      { projectId, paths: [thermal, visual] },
      { registry, images, emit: () => undefined },
    );
    if (!r.ok) throw new Error(r.error);
    const layerId = r.items[0]?.layerId ?? '';
    const layer = r.manifest.layers.find((l) => l.id === layerId);
    if (layer?.kind !== 'photos') throw new Error('no photos layer');
    const [th, vi] = layer.items;
    const file = JSON.parse(await readFile(join(dir, 'orientation.json'), 'utf8')) as {
      photos: Record<string, Record<string, { offsetM?: number[] }>>;
    };
    expect(file.photos.other).toEqual({ p: kept });
    const fix = file.photos[layerId]?.['x-0005-r'];
    expect(fix).toMatchObject({ yawDeg: 0, pitchDeg: 0, rollDeg: 0 });
    expect(fix?.offsetM).toHaveLength(3);
    fix?.offsetM?.forEach((o, i) => {
      expect(o).toBeCloseTo((vi?.pos?.[i] ?? 0) - (th?.pos?.[i] ?? 0), 4);
    });
    expect(th?.q).toEqual(vi?.q);
  });

  it('answers an error for a folder over the limit and for an empty folder', async () => {
    const dir = join(base, 'projects', 'big');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const folder = await flightFolder();
    const over = await builderImport(
      { projectId, paths: [folder] },
      { registry, images, emit: () => undefined, known, limit: 1 },
    );
    expect(over).toEqual({
      ok: false,
      error: 'flight holds more than 20,000 files. Import a smaller folder.',
    });
    expect(FOLDER_LIMIT_TEXT).toBe(MAX_FOLDER_FILES.toLocaleString('en-US'));
    const empty = join(base, 'empty');
    await mkdir(empty);
    const none = await builderImport(
      { projectId, paths: [empty] },
      { registry, images, emit: () => undefined, known },
    );
    expect(none).toEqual({ ok: false, error: 'The folder holds no files to import.' });
  });

  it('the altitude plan accepts a folder and refuses one over the limit', async () => {
    const dir = join(base, 'projects', 'alt');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const folder = await flightFolder();
    const ok = await builderAltitudePlan({ projectId, paths: [folder] }, registry, { known });
    expect(ok.ok).toBe(true);
    const over = await builderAltitudePlan({ projectId, paths: [folder] }, registry, {
      known,
      limit: 1,
    });
    expect(over).toEqual({
      ok: false,
      error: 'flight holds more than 20,000 files. Import a smaller folder.',
    });
  });

  it('removeCapture removes an empty date, refuses a named date and a closed project', async () => {
    const dir = join(base, 'projects', 'rm');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    expect(await builderRemoveCapture({ projectId: 'x', captureId: 'c' }, registry)).toEqual({
      ok: false,
      error: 'Project "x" is not open. Open it, then try again.',
    });
    const added = await builderEnsureCapture({ projectId, date: '2026-03-14' }, registry);
    expect(added.ok && added.created).toBe(true);
    const gone = await builderRemoveCapture(
      { projectId, captureId: 'capture-2026-03-14' },
      registry,
    );
    expect(gone.ok && gone.manifest.captures.some((c) => c.id === 'capture-2026-03-14')).toBe(
      false,
    );
    const missing = await builderRemoveCapture(
      { projectId, captureId: 'capture-2026-03-14' },
      registry,
    );
    expect(missing.ok).toBe(false);
    const filed = await builderUpdateLayers(
      { projectId, layerIds: ['plant'], patch: { capture: 'c1' } },
      registry,
    );
    expect(filed.ok).toBe(true);
    const refused = await builderRemoveCapture({ projectId, captureId: 'c1' }, registry);
    expect(refused.ok).toBe(false);
  });
});

describe('withoutExcluded', () => {
  it('leaves out the excluded files, without case on Windows', () => {
    const files = ['D:\\card\\SYN_0001.JPG', 'D:\\card\\SYN_0002.JPG', 'D:\\card\\notes.las'];
    const out = withoutExcluded(files, ['d:\\card\\syn_0001.jpg']);
    expect(out).toEqual(process.platform === 'win32' ? files.slice(1) : files);
    expect(withoutExcluded(files, ['D:\\card\\SYN_0001.JPG'])).toEqual(files.slice(1));
    expect(withoutExcluded(files, undefined)).toBe(files);
  });

  it('matches forward and back slashes alike on Windows', () => {
    if (process.platform !== 'win32') return;
    const files = ['D:\\card\\100MEDIA\\SYN_0001.JPG', 'D:\\card\\100MEDIA\\SYN_0002.JPG'];
    expect(withoutExcluded(files, ['d:/card/100media/syn_0002.JPG'])).toEqual(files.slice(0, 1));
    expect(withoutExcluded(['d:/Card/100MEDIA/SYN_0001.jpg'], files.slice(0, 1))).toEqual([]);
  });
});

describe('builder:import exclude', () => {
  it('imports and counts only the files not handed to the panorama import', async () => {
    const dir = join(base, 'projects', 'exclude');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const folder = join(base, 'excl');
    await mkdir(folder);
    for (const f of ['SYN_0001.MP4', 'SYN_0002.MP4']) await writeFile(join(folder, f), 'x');
    const events: { total: number }[] = [];
    const known = (ext: string): boolean => ext === '.mp4';
    // the scan reports resolved paths; Add data may hold them in another spelling
    const other =
      process.platform === 'win32'
        ? join(folder, 'syn_0002.mp4').replaceAll('\\', '/').toUpperCase()
        : join(folder, 'SYN_0002.MP4');
    const r = await builderImport(
      { projectId, paths: [folder], exclude: [other] },
      {
        registry,
        images: { resizeJpeg: () => Promise.resolve() },
        emit: (e) => events.push(e),
        known,
      },
    );
    expect(r.ok).toBe(true);
    expect(r.ok ? r.files : []).toEqual([join(folder, 'SYN_0001.MP4')]);
    expect(r.ok ? r.items.map((i) => i.file) : []).toEqual(['SYN_0001.MP4']);
    expect(events.length > 0 && events.every((e) => e.total === 1)).toBe(true);
  });

  it('answers ok with nothing imported when every file is excluded', async () => {
    const dir = join(base, 'projects', 'exclude-all');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const folder = join(base, 'excl-all');
    await mkdir(folder);
    await writeFile(join(folder, 'SYN_0001.MP4'), 'x');
    const r = await builderImport(
      { projectId, paths: [folder], exclude: [join(folder, 'SYN_0001.MP4')] },
      {
        registry,
        images: { resizeJpeg: () => Promise.resolve() },
        emit: () => undefined,
        known: (ext) => ext === '.mp4',
      },
    );
    expect(r).toMatchObject({ ok: true, items: [], files: [], createdCaptures: [] });
    expect(r.ok ? r.manifest.id : null).toBe(sampleManifest().id);
  });

  it('leaves the excluded frames out of the camera heights', async () => {
    const dir = join(base, 'projects', 'exclude-heights');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const folder = join(base, 'excl-heights');
    await mkdir(folder);
    const frames = ['SYN_0001.JPG', 'SYN_0002.JPG'].map((f) => join(folder, f));
    for (const f of frames)
      await writeFile(
        f,
        withExif({
          make: 'DJI',
          dji: { GpsLatitude: '28.9', GpsLongitude: '51.0', RelativeAltitude: '70' },
        }),
      );
    const known = (ext: string): boolean => ext === '.jpg';
    const all = await builderAltitudePlan({ projectId, paths: [folder] }, registry, { known });
    expect(all.ok ? all.plan.files : -1).toBe(2);
    const rest = await builderAltitudePlan(
      { projectId, paths: [folder], exclude: [frames[0] ?? ''] },
      registry,
      { known },
    );
    expect(rest.ok ? rest.plan.files : -1).toBe(1);
  });
});

/** A ZIP whose one stored member is a LAS header created on `day` of `year`. */
function zpcOf(year: number, day: number): Buffer {
  const las = Buffer.alloc(227);
  las.write('LASF', 0, 'latin1');
  las.writeUInt16LE(day, 90);
  las.writeUInt16LE(year, 92);
  const name = Buffer.from('tile.las', 'latin1');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt32LE(las.length, 18);
  local.writeUInt32LE(las.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(las.length, 20);
  central.writeUInt32LE(las.length, 24);
  central.writeUInt16LE(name.length, 28);
  const cdOffset = local.length + name.length + las.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, name, las, central, name, end]);
}

describe('builder:cloudDates', () => {
  it('lists the .zpc clouds of an import with their LAS header day', async () => {
    const dir = join(base, 'projects', 'clouds');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const folder = join(base, 'export');
    await mkdir(folder);
    const block = join(folder, 'Block.zpc');
    await writeFile(block, zpcOf(2026, 285));
    const broken = join(folder, 'Other.zpc');
    await writeFile(broken, 'not a zip');
    await writeFile(join(folder, 'scan.laz'), 'x');
    const known = (ext: string): boolean => ext === '.zpc' || ext === '.laz';
    const r = await builderCloudDates({ projectId, paths: [folder] }, registry, { known });
    expect(r.ok && [...r.clouds].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { path: block, name: 'Block.zpc', headerDay: '2026-10-12' },
      { path: broken, name: 'Other.zpc', headerDay: null },
    ]);
    const rest = await builderCloudDates(
      { projectId, paths: [folder], exclude: [broken] },
      registry,
      { known },
    );
    expect(rest.ok && rest.clouds.map((c) => c.name)).toEqual(['Block.zpc']);
    expect(await builderCloudDates({ projectId: 'nope', paths: [folder] }, registry)).toEqual({
      ok: false,
      error: 'Project "nope" is not open. Open it, then import.',
    });
  });
});

describe("builder:import leaves the project's panorama frames out", () => {
  it('drops files under <root>/panoramas/ only', () => {
    const root = join(base, 'proj');
    const inside = join(root, 'panoramas', 'panos-1', 'p01', 'frames', 'SYN_0001.JPG');
    const near = join(root, 'panoramas-old', 'SYN_0002.JPG');
    const other = join(base, 'card', 'SYN_0003.JPG');
    expect(outsidePanoFolder(root, [inside, near, other])).toEqual([near, other]);
    if (process.platform === 'win32')
      expect(outsidePanoFolder(root, [inside.toUpperCase().replaceAll('\\', '/')])).toEqual([]);
  });

  it('imports nothing from the frames folder of a sphere', async () => {
    const dir = join(base, 'projects', 'frames');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const frames = join(dir, 'panoramas', 'panos-1', 'p01', 'frames');
    await mkdir(frames, { recursive: true });
    await writeFile(join(frames, 'SYN_0001.MP4'), 'x');
    const r = await builderImport(
      { projectId, paths: [frames] },
      {
        registry,
        images: { resizeJpeg: () => Promise.resolve() },
        emit: () => undefined,
        known: (ext) => ext === '.mp4',
      },
    );
    expect(r).toMatchObject({ ok: true, items: [], files: [] });
  });
});

it('answers layer extents and the re-centre blockers, and re-centres an open project', async () => {
  const dir = join(base, 'projects', 'placed');
  await writeProject(dir, sampleManifest({ layers: [] }));
  const registry = new ProjectRegistry();
  const projectId = registry.register(dir);
  const ex = await builderLayerExtents({ projectId }, registry);
  expect(ex).toEqual({ ok: true, extents: [], recentre: { blockers: [] } });
  const r = await builderRecentre({ projectId, at: [245984.4, 3179697.6] }, registry);
  expect(r.ok && r.manifest.origin).toEqual([245984, 3179698, 0]);
  expect(await builderRecentre({ projectId: 'nope', at: [0, 0] }, registry)).toMatchObject({
    ok: false,
  });
});

it('answers photo extents with their hand corrections', async () => {
  const dir = join(base, 'projects', 'corrected');
  await writeProject(
    dir,
    sampleManifest({
      layers: [
        {
          kind: 'photos',
          id: 'ph',
          name: 'Photos',
          visible: true,
          items: [
            { id: 'a', src: { path: 'photos/ph/a.jpg' }, pos: [100, 10, -200] },
            { id: 'b', src: { path: 'photos/ph/b.jpg' }, pos: [102, 12, -198] },
          ],
        },
      ],
    }),
    {
      'orientation.json': JSON.stringify({
        schema: 'aio.orientation/1',
        photos: { ph: { a: { yawDeg: 0, pitchDeg: 0, rollDeg: 0, offsetM: [-100, 0, 200] } } },
      }),
    },
  );
  const registry = new ProjectRegistry();
  const projectId = registry.register(dir);
  const ex = await builderLayerExtents({ projectId }, registry);
  expect(ex.ok && ex.extents).toEqual([{ layerId: 'ph', min: [0, 10, -198], max: [102, 12, 0] }]);
});

it('sends extents with the date shifts', async () => {
  const dir = join(base, 'projects', 'dated');
  await writeProject(
    dir,
    sampleManifest({
      captures: [
        {
          id: 'c1',
          label: 'Before',
          date: '2026-01-01',
          lineUp: {
            eastM: 2,
            northM: 1,
            with: 'c2',
            at: '2026-10-16T08:00:00.000Z',
          },
        },
        { id: 'c2', label: 'After', date: '2026-02-01' },
      ],
      layers: [
        {
          kind: 'photos',
          id: 'ph',
          name: 'Photos',
          visible: true,
          capture: 'c1',
          items: [{ id: 'a', src: { path: 'photos/ph/a.jpg' }, pos: [100, 10, -200] }],
        },
      ],
    }),
  );
  const registry = new ProjectRegistry();
  const projectId = registry.register(dir);
  const ex = await builderLayerExtents({ projectId }, registry);
  expect(ex.ok && ex.extents).toEqual([
    { layerId: 'ph', min: [102, 10, -201], max: [102, 10, -201] },
  ]);
});

it('answers a kit-pyramid ortho with corners only in tiles.json when asked for full extents', async () => {
  const dir = join(base, 'projects', 'kit');
  await writeProject(
    dir,
    sampleManifest({
      layers: [
        {
          kind: 'raster',
          id: 'ortho',
          name: 'Ortho',
          visible: true,
          src: { path: 'rasters/ortho/tiles.json' },
          role: 'ortho',
          format: 'kit-pyramid',
        },
      ],
    }),
    {
      'rasters/ortho/tiles.json': JSON.stringify({
        schema: 'aio.tiles/1',
        levels: [
          { z: 0, tileSize: 256, cols: 1, rows: 1, pattern: 'rasters/ortho/0/{x}_{y}.webp' },
        ],
        corners: { tl: [0, 0, -50], tr: [80, 0, -50], bl: [0, 0, 30] },
        crs: { epsg: 32639 },
        topLeft: [245884.9, 3179647.1],
        metresPerPx: [0.5],
      }),
    },
  );
  const registry = new ProjectRegistry();
  const projectId = registry.register(dir);
  expect(await builderLayerExtents({ projectId }, registry)).toMatchObject({ extents: [] });
  expect(await builderLayerExtents({ projectId, full: true }, registry)).toMatchObject({
    ok: true,
    extents: [{ layerId: 'ortho', min: [0, 0, -50], max: [80, 0, 30] }],
  });
});

describe('Flyability Inspector exports', () => {
  const images = { resizeJpeg: () => Promise.resolve() };

  async function setup(available: boolean) {
    const dir = join(base, 'projects', 'chamber');
    await writeProject(dir, sampleManifest());
    const registry = new ProjectRegistry();
    const projectId = registry.register(dir);
    const exp = join(base, 'export');
    const ids = await writeInspectorFixture(exp);
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs = {
      available: () => Promise.resolve(available),
      start: (method: string, params: Record<string, unknown>) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: 'job-fly' });
      },
    };
    return {
      registry,
      projectId,
      exp,
      ids,
      started,
      deps: { registry, images, jobs, emit: () => undefined, flyabilityUi: true },
    };
  }

  it('an inspector export queues one flyability job with the chosen inspections', async () => {
    const t = await setup(true);
    const inspections = [{ id: t.ids.inspectionId, flights: [t.ids.flightIds[0] ?? ''] }];
    const r = await builderImport(
      { projectId: t.projectId, paths: [t.exp], inspector: { inspections } },
      t.deps,
    );
    expect(r.ok && r.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'queued', jobId: 'job-fly' }),
    ]);
    expect(t.started).toHaveLength(1);
    expect(t.started[0]).toMatchObject({
      method: 'flyability.import',
      params: {
        // the job reads the export by its real folder (a short 8.3 temp path comes back long)
        src: await realpath(t.exp),
        inspections,
        catalogueId: 'confined-space',
        severityModel: { id: 'confined-space-4' },
      },
    });
  });

  it('without a choice it asks for the inspections', async () => {
    const t = await setup(true);
    const r = await builderImport({ projectId: t.projectId, paths: [t.exp] }, t.deps);
    expect(r.ok && r.items).toEqual([
      {
        file: 'export',
        kind: 'flyability',
        status: 'skipped',
        message: 'Choose the inspections to import.',
      },
    ]);
    expect(t.started).toHaveLength(0);
  });

  it('without the pipeline pack it says so', async () => {
    const t = await setup(false);
    const r = await builderImport(
      {
        projectId: t.projectId,
        paths: [t.exp],
        inspector: { inspections: [{ id: t.ids.inspectionId }] },
      },
      t.deps,
    );
    expect(r.ok && r.items[0]).toMatchObject({ kind: 'flyability', status: 'needs-pipeline' });
    expect(t.started).toHaveLength(0);
  });

  it('an old pack gets the refusal as the item message and nothing starts', async () => {
    const t = await setup(true);
    const r = await builderImport(
      {
        projectId: t.projectId,
        paths: [t.exp],
        inspector: { inspections: [{ id: t.ids.inspectionId }] },
      },
      { ...t.deps, packVersion: () => Promise.resolve('0.36.0') },
    );
    expect(r.ok && r.items[0]).toMatchObject({
      kind: 'flyability',
      status: 'error',
      message: expect.stringContaining('0.39.0') as string,
    });
    expect(t.started).toHaveLength(0);
  });

  it('notes the other files of a folder that holds an export one level down', async () => {
    const t = await setup(true);
    const parent = join(base, 'drop');
    await mkdir(parent, { recursive: true });
    await writeInspectorFixture(join(parent, 'export'));
    await writeFile(join(parent, 'notes.txt'), 'x');
    const r = await builderImport({ projectId: t.projectId, paths: [parent] }, t.deps);
    expect(r.ok && r.items.map((i) => [i.file, i.status])).toEqual([
      ['drop', 'skipped'],
      ['notes.txt', 'skipped'],
    ]);
  });

  it('os clutter beside an export one level down is not listed', async () => {
    const t = await setup(true);
    const parent = join(base, 'drop');
    await mkdir(parent, { recursive: true });
    await writeInspectorFixture(join(parent, 'export'));
    for (const f of ['Thumbs.db', 'desktop.ini', '.DS_Store', '._export']) {
      await writeFile(join(parent, f), 'x');
    }
    await writeFile(join(parent, 'notes.txt'), 'x');
    const r = await builderImport({ projectId: t.projectId, paths: [parent] }, t.deps);
    expect(r.ok && r.items.map((i) => i.file)).toEqual(['drop', 'notes.txt']);
  });

  it('without the picker an export folder imports as any folder, with no Flyability item', async () => {
    const t = await setup(true);
    const r = await builderImport(
      { projectId: t.projectId, paths: [t.exp] },
      { ...t.deps, flyabilityUi: false },
    );
    expect(r.ok && r.items.filter((x) => x.kind === 'flyability')).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('Choose the inspections');
    expect(t.started.filter((x) => x.method === 'flyability.import')).toEqual([]);
    t.started.length = 0;
    // a request that carries a selection still queues the job
    const sel = await builderImport(
      {
        projectId: t.projectId,
        paths: [t.exp],
        inspector: { inspections: [{ id: t.ids.inspectionId }] },
      },
      { ...t.deps, flyabilityUi: false },
    );
    expect(sel.ok && sel.items[0]).toMatchObject({ kind: 'flyability', status: 'queued' });
  });

  it('a survey folder with an export deep inside keeps its own photos', async () => {
    const t = await setup(true);
    const survey = join(base, 'survey');
    await writeInspectorFixture(join(survey, 'Deep', 'Exports', 'Chamber A'));
    await writeFile(join(survey, 'DSC0001.JPG'), withExif({ lat: 29.0276, lon: 48.1352 }));
    const r = await builderImport({ projectId: t.projectId, paths: [survey] }, t.deps);
    expect(r.ok && r.items.filter((i) => i.kind === 'flyability')).toEqual([]);
    expect(r.ok && r.items.find((i) => i.file === 'DSC0001.JPG')).toMatchObject({
      kind: 'photo',
      status: 'imported',
    });
  });

  it('scan answers for an open project', async () => {
    const t = await setup(true);
    const r = await builderInspectorScan({ projectId: t.projectId, path: t.exp }, t.registry);
    expect(r.ok && r.mission.exports.map((e) => e.scan.inspections[0]?.id)).toEqual([
      t.ids.inspectionId,
    ]);
    expect(await builderInspectorScan({ projectId: null, path: t.exp }, t.registry)).toMatchObject({
      ok: true,
    });
    expect(
      await builderInspectorScan({ projectId: 'nope', path: t.exp }, t.registry),
    ).toMatchObject({ ok: false });
    // a folder with no export: an empty answer, the picker says so
    const none = await builderInspectorScan(
      { projectId: null, path: join(base, 'projects') },
      t.registry,
    );
    expect(none.ok && none.mission.exports).toEqual([]);
  });

  it('scan finds every chamber of a mission folder', async () => {
    const t = await setup(true);
    const mission = join(base, 'Mission 1');
    await writeInspectorFixture(join(mission, 'Exports', 'Chamber A'));
    await writeInspectorFixture(join(mission, 'Exports', 'Chamber B'), { seed: 1 });
    await mkdir(join(mission, 'Raw drone data'), { recursive: true });
    const r = await builderInspectorScan({ projectId: null, path: mission }, t.registry);
    expect(r.ok && r.mission.exports.map((e) => e.name)).toEqual(['Chamber A', 'Chamber B']);
    expect(r.ok && r.mission.skipped).toEqual({ folders: ['Raw drone data'], files: 0 });
  });
});

describe('spaces', () => {
  const twoSpaces = async () => {
    const dir = join(base, 'projects', 'tanks');
    const m = sampleManifest();
    const space = (id: string, name: string, inspectionId: string) => ({
      id,
      name,
      crs: { local: 'flyability' },
      origin: [0, 0, 0] as [number, number, number],
      source: { kind: 'flyability' as const, inspectionId },
    });
    await writeProject(dir, {
      ...m,
      spaces: [space('fly-1', 'Tank 1', 'insp-1'), space('fly-2', 'Tank 2', 'insp-2')],
    });
    const registry = new ProjectRegistry();
    return { dir, registry, projectId: registry.register(dir) };
  };
  const names = async (dir: string) =>
    (
      JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as {
        spaces: { name: string }[];
      }
    ).spaces.map((s) => s.name);

  it('renames a listed space and hands back the manifest', async () => {
    const t = await twoSpaces();
    const r = await builderRenameSpace(
      { projectId: t.projectId, spaceId: 'fly-2', name: 'North tank' },
      t.registry,
    );
    expect(r.ok && r.manifest.spaces?.map((s) => s.name)).toEqual(['Tank 1', 'North tank']);
    expect(await names(t.dir)).toEqual(['Tank 1', 'North tank']);
    // its own name again, also in another case, is no clash
    const same = await builderRenameSpace(
      { projectId: t.projectId, spaceId: 'fly-2', name: 'north tank' },
      t.registry,
    );
    expect(same.ok).toBe(true);
    expect(await names(t.dir)).toEqual(['Tank 1', 'north tank']);
  });

  it('a rename changes the name only: the flight videos of the space stay as they are', async () => {
    const t = await twoSpaces();
    // the space with a copied flight video (`flyability.videos`): its layer and its plan file
    const file = join(t.dir, 'manifest.json');
    const m = JSON.parse(await readFile(file, 'utf8')) as { layers: unknown[] };
    m.layers.push({
      kind: 'video',
      id: 'fly-2-aaaaaaaa-video',
      name: 'Flight #1 video',
      visible: true,
      src: { path: 'video/flyability/fly-2/aaaaaaaa.mp4' },
      flight: {
        src: { path: 'imports/flyability/fly-2/poses/aaaaaaaa.flight.json' },
        startUtcMs: 0,
      },
      lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
      offsetMs: 0,
      space: 'fly-2',
    });
    await writeFile(file, JSON.stringify(m));
    const plan = join(t.dir, 'imports', 'flyability', 'fly-2', 'videos.json');
    await mkdir(join(plan, '..'), { recursive: true });
    await writeFile(plan, '{"schema":"aio.flyability-videos/1","items":[]}');
    const read = async () =>
      JSON.parse(await readFile(file, 'utf8')) as { spaces: { id: string; name: string }[] };
    const before = await read();
    const r = await builderRenameSpace(
      { projectId: t.projectId, spaceId: 'fly-2', name: 'North tank' },
      t.registry,
    );
    expect(r.ok).toBe(true);
    const after = await read();
    // the same ids, the same layers, the same source: only the one name differs
    expect(after).toEqual({
      ...before,
      spaces: before.spaces.map((sp) => (sp.id === 'fly-2' ? { ...sp, name: 'North tank' } : sp)),
    });
    expect(JSON.stringify(after)).toContain('"space":"fly-2"');
    expect(await readFile(plan, 'utf8')).toBe('{"schema":"aio.flyability-videos/1","items":[]}');
  });

  it("takes the project's own name while something lies outside the spaces", async () => {
    // sampleManifest has layers that name no space, so the crumb lists "Outside the spaces";
    // that entry is never shown under the project's name, so the name is free (as at an import)
    const t = await twoSpaces();
    const name = sampleManifest().name;
    const r = await builderRenameSpace(
      { projectId: t.projectId, spaceId: 'fly-2', name },
      t.registry,
    );
    expect(r).toMatchObject({ ok: true });
    expect(await names(t.dir)).toEqual(['Tank 1', name]);
  });

  it('refuses a name another space has, the project own space, an unknown space and a closed project', async () => {
    const t = await twoSpaces();
    const rename = (spaceId: string, name: string, projectId = t.projectId) =>
      builderRenameSpace({ projectId, spaceId, name }, t.registry);
    expect(await rename('fly-2', ' tank 1 ')).toEqual({
      ok: false,
      error: 'Another space of this project has that name.',
    });
    expect(await rename('main', 'Anything')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Rename the project instead') as string,
    });
    expect(await rename('nope', 'Anything')).toEqual({
      ok: false,
      error: 'There is no space "nope" in this project.',
    });
    expect(await rename('fly-2', 'X', 'closed')).toMatchObject({ ok: false });
    expect(await names(t.dir)).toEqual(['Tank 1', 'Tank 2']);
  });

  it('a space whose Inspector import is in the line cannot be deleted', async () => {
    const t = await twoSpaces();
    const refusal = (targets: Parameters<typeof spaceInLineRefusal>[1], inLine: string[]) =>
      spaceInLineRefusal(t.dir, targets, new Set(inLine));
    expect(await refusal([{ space: 'fly-1' }], ['insp-1'])).toBe(
      'An Inspector import into "Tank 1" is waiting or running. Cancel it first.',
    );
    // another space's import, an empty line and a removal that names no space do not refuse
    expect(await refusal([{ space: 'fly-1' }], ['insp-2'])).toBeNull();
    expect(await refusal([{ space: 'fly-1' }], [])).toBeNull();
    expect(await refusal([{ layer: 'plant' }], ['insp-1'])).toBeNull();
  });

  it('an import with a space on screen notes it for the jobs it starts, never for main', async () => {
    const t = await twoSpaces();
    const las = join(base, 'scan.las');
    await writeFile(las, 'x');
    const noted: string[][] = [];
    const deps = {
      registry: t.registry,
      images: { resizeJpeg: () => Promise.resolve() },
      jobs: {
        available: () => Promise.resolve(true),
        start: () => Promise.resolve({ jobId: 'job-1' }),
      },
      emit: () => undefined,
      jobSpace: (root: string, jobId: string, space: string) => {
        noted.push([root, jobId, space]);
        return Promise.resolve();
      },
    };
    const r = await builderImport({ projectId: t.projectId, paths: [las], space: 'fly-2' }, deps);
    expect(r.ok && r.items).toEqual([
      expect.objectContaining({ kind: 'pointcloud', status: 'queued', jobId: 'job-1' }),
    ]);
    expect(noted).toEqual([[t.dir, 'job-1', 'fly-2']]);
    await builderImport({ projectId: t.projectId, paths: [las], space: 'main' }, deps);
    await builderImport({ projectId: t.projectId, paths: [las] }, deps);
    expect(noted).toHaveLength(1);
  });

  it('an Inspector import takes no note of the space on screen', async () => {
    const t = await twoSpaces();
    const exp = join(base, 'export');
    const ids = await writeInspectorFixture(exp);
    const noted: string[] = [];
    const r = await builderImport(
      {
        projectId: t.projectId,
        paths: [exp],
        inspector: { inspections: [{ id: ids.inspectionId }] },
        space: 'fly-2',
      },
      {
        registry: t.registry,
        images: { resizeJpeg: () => Promise.resolve() },
        jobs: {
          available: () => Promise.resolve(true),
          start: () => Promise.resolve({ jobId: 'job-fly' }),
        },
        emit: () => undefined,
        jobSpace: (_root, jobId) => {
          noted.push(jobId);
          return Promise.resolve();
        },
      },
    );
    expect(r.ok && r.items[0]).toMatchObject({ kind: 'flyability', status: 'queued' });
    expect(noted).toEqual([]);
  });
});

describe('a folder inside an export', () => {
  it('is read for the picker as the export, which says which folder it read', async () => {
    const exp = join(base, 'Tank export');
    const ids = await writeInspectorFixture(exp);
    const r = await builderInspectorScan(
      { projectId: null, path: join(exp, 'inspections') },
      new ProjectRegistry(),
    );
    expect(r.ok && r.mission.exportAbove).toBe(exp);
    expect(r.ok && r.mission.exports.map((e) => e.path)).toEqual([exp]);
    expect(r.ok && r.mission.exports[0]?.scan.inspections.map((i) => i.id)).toEqual([
      ids.inspectionId,
    ]);
  });
});

describe('flyabilityPackRefusal', () => {
  it('refuses flyability.import on processing tools older than 0.39.0 only', () => {
    expect(FLYABILITY_MIN_PACK).toBe('0.39.0');
    expect(flyabilityPackRefusal('flyability.import', '0.30.0')).toContain('0.39.0');
    // the packs that ran the import before this round: refused, and the sentence names both versions
    expect(flyabilityPackRefusal('flyability.import', '0.33.0')).toBe(
      'Importing Flyability Inspector exports needs processing tools 0.39.0 or later (these are 0.33.0). Update them in Settings, Processing tools.',
    );
    expect(flyabilityPackRefusal('flyability.import', '0.38.0')).toContain('0.39.0');
    expect(flyabilityPackRefusal('flyability.import', '0.39.0')).toBeNull();
    expect(flyabilityPackRefusal('flyability.import', '0.39.1')).toBeNull();
    expect(flyabilityPackRefusal('flyability.import', 'dev')).toBeNull();
    expect(flyabilityPackRefusal('flyability.import', null)).toBeNull();
    expect(flyabilityPackRefusal('pano.stitch', '0.1.0')).toBeNull();
  });
});

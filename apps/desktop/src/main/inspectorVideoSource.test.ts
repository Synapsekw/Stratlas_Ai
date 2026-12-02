import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  exportInspections,
  NOT_AN_EXPORT,
  OTHER_EXPORT,
  prepareSource,
  recordedExport,
} from './inspectorVideoSource';

let base = '';
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-video-source-'));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** An Inspector export folder holding the inspections `ids` (only their records). */
async function anExport(name: string, ids: readonly string[]): Promise<string> {
  const dir = join(base, name);
  for (const id of ids) {
    await mkdir(join(dir, 'inspections', id), { recursive: true });
    await writeFile(join(dir, 'inspections', id, 'inspection.json'), JSON.stringify({ id }));
  }
  await mkdir(dir, { recursive: true });
  return dir;
}

/** A project with one space of inspection `insp-a`, and its plan with `record` (or none). */
async function aProject(name: string, record?: { folder: string; inspections: string[] }) {
  const root = join(base, name);
  await mkdir(join(root, 'imports', 'flyability', 's-a'), { recursive: true });
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      spaces: [
        { id: 'main', name: 'Site' },
        { id: 's-a', name: 'Tank', source: { kind: 'flyability', inspectionId: 'insp-a' } },
      ],
    }),
  );
  await writeFile(
    join(root, 'imports', 'flyability', 's-a', 'videos.json'),
    JSON.stringify({
      schema: 'aio.flyability-videos/1',
      ...(record ? { export: record } : {}),
      items: [{ layer: 's-a-f1-video', files: ['flights/f1/000_0001.MOV'] }],
    }),
  );
  return root;
}

describe('where Prepare the videos finds the export (a moved project, 2 Dec 2026)', () => {
  it('reads the export folder the import recorded inside the project', async () => {
    const src = await anExport('export', ['insp-a', 'insp-b']);
    const root = await aProject('moved', { folder: src, inspections: ['insp-a', 'insp-b'] });
    expect(await recordedExport(root, 'insp-a')).toEqual({
      folder: src,
      inspections: ['insp-a', 'insp-b'],
    });
    expect(await recordedExport(root, 'insp-x')).toBeNull();
    const pick = vi.fn(() => Promise.resolve(null));
    // no job record names the project's new folder: the record is enough, nothing is asked
    expect(await prepareSource({ root, inspectionId: 'insp-a', pick })).toEqual({ src });
    expect(pick).not.toHaveBeenCalled();
  });

  it('a project imported before the record falls back to the folder its jobs name', async () => {
    const src = await anExport('export', ['insp-a']);
    const root = await aProject('older');
    expect(await recordedExport(root, 'insp-a')).toBeNull();
    const pick = vi.fn(() => Promise.resolve(null));
    expect(await prepareSource({ root, inspectionId: 'insp-a', fallback: src, pick })).toEqual({
      src,
    });
    expect(pick).not.toHaveBeenCalled();
  });

  it('the export is no longer there: the person picks it, and the same export goes on', async () => {
    const src = await anExport('export', ['insp-a', 'insp-b']);
    const root = await aProject('p', { folder: src, inspections: ['insp-a', 'insp-b'] });
    await rm(src, { recursive: true });
    const found = await anExport('on-another-drive', ['insp-b', 'insp-a']);
    const pick = vi.fn(() => Promise.resolve(found));
    expect(await prepareSource({ root, inspectionId: 'insp-a', pick })).toEqual({ src: found });
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('a recorded folder that holds another export now is not taken: the person is asked', async () => {
    const src = await anExport('export', ['insp-z']);
    const root = await aProject('p', { folder: src, inspections: ['insp-a'] });
    const right = await anExport('right', ['insp-a']);
    const pick = vi.fn(() => Promise.resolve(right));
    expect(await prepareSource({ root, inspectionId: 'insp-a', pick })).toEqual({ src: right });
  });

  it('a different export is refused in plain words, and a cancelled pick starts nothing', async () => {
    const root = await aProject('p', {
      folder: join(base, 'unplugged'),
      inspections: ['insp-a', 'insp-b'],
    });
    const other = await anExport('other', ['insp-a']);
    expect(
      await prepareSource({ root, inspectionId: 'insp-a', pick: () => Promise.resolve(other) }),
    ).toEqual({
      error: OTHER_EXPORT,
    });
    const empty = join(base, 'empty');
    await mkdir(empty);
    expect(
      await prepareSource({ root, inspectionId: 'insp-a', pick: () => Promise.resolve(empty) }),
    ).toEqual({
      error: NOT_AN_EXPORT,
    });
    expect(
      await prepareSource({ root, inspectionId: 'insp-a', pick: () => Promise.resolve(null) }),
    ).toEqual({
      cancelled: true,
    });
  });

  it('an older project whose jobs name no folder that is there asks too, and checks the inspection', async () => {
    const root = await aProject('older');
    const other = await anExport('other', ['insp-b']);
    expect(
      await prepareSource({
        root,
        inspectionId: 'insp-a',
        fallback: join(base, 'gone'),
        pick: () => Promise.resolve(other),
      }),
    ).toEqual({ error: OTHER_EXPORT });
    const right = await anExport('right', ['insp-a', 'insp-b']);
    expect(
      await prepareSource({ root, inspectionId: 'insp-a', pick: () => Promise.resolve(right) }),
    ).toEqual({
      src: right,
    });
  });

  it('reads the inspections of an export as the import names them', async () => {
    const src = await anExport('export', ['insp-a']);
    await mkdir(join(src, 'inspections', 'no-id-folder'), { recursive: true });
    await writeFile(join(src, 'inspections', 'no-id-folder', 'inspection.json'), '{}');
    expect((await exportInspections(src))?.sort()).toEqual(['insp-a', 'no-id-folder']);
    expect(await exportInspections(join(base, 'nothing'))).toBeNull();
  });
});

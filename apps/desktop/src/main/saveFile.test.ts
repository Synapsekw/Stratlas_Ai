import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { safeFileName, saveFile } from './saveFile';
import { readMeasurements, writeMeasurements } from './survey';

describe('safeFileName', () => {
  it.each([
    ['register.csv', 'register.csv'],
    ['../../evil.csv', 'evil.csv'],
    ['C:\\Users\\x\\b.csv', 'b.csv'],
    ['a<b>:c|d?.csv', 'a_b__c_d_.csv'],
    ['', 'download'],
    ['..', 'download'],
    ['  .hidden ', 'hidden'],
  ])('%j becomes %j', (name, expected) => {
    expect(safeFileName(name)).toBe(expected);
  });
});

describe('saveFile', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'aio-save-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('offers the cleaned name in the downloads folder and writes text', async () => {
    let offered = '';
    const r = await saveFile(
      { defaultName: '../register.csv', data: 'a,b\n' },
      {
        downloadsDir: dir,
        choose: (defaultPath) => {
          offered = defaultPath;
          return Promise.resolve(join(dir, 'out.csv'));
        },
      },
    );
    expect(offered).toBe(join(dir, 'register.csv'));
    expect(r).toEqual({ path: join(dir, 'out.csv') });
    expect(await readFile(join(dir, 'out.csv'), 'utf8')).toBe('a,b\n');
  });

  it('writes bytes', async () => {
    const target = join(dir, 'model.glb');
    await saveFile(
      { defaultName: 'model.glb', data: new Uint8Array([1, 2, 3]) },
      { downloadsDir: dir, choose: () => Promise.resolve(target) },
    );
    expect([...(await readFile(target))]).toEqual([1, 2, 3]);
  });

  it('returns a null path when the person cancels', async () => {
    const r = await saveFile(
      { defaultName: 'x.csv', data: 'x' },
      { downloadsDir: dir, choose: () => Promise.resolve(null) },
    );
    expect(r).toEqual({ path: null });
  });

  it('reports a write failure in words', async () => {
    const r = await saveFile(
      { defaultName: 'x.csv', data: 'x' },
      { downloadsDir: dir, choose: () => Promise.resolve(join(dir, 'missing', 'x.csv')) },
    );
    expect(r.path).toBeNull();
    expect(r.error).toMatch(/could not be saved/);
  });

  it('refuses a CSV whose saved source changed, without acknowledging the replacement for editing', async () => {
    const root = join(dir, 'measurement-project');
    await mkdir(join(root, 'survey'), { recursive: true });
    const source = join(root, 'survey', 'measurements.json');
    const original = '{"schema":"aio.measurements/1","measurements":[]}';
    await writeFile(source, original);
    const projects = { root: () => root, package: () => undefined };
    const loaded = await readMeasurements(projects, 'p');
    if (!loaded.ok || !loaded.revision) throw new Error('No loaded revision');
    const external = `${original}\n`;
    await writeFile(source, external);
    const target = join(dir, 'changed-measurement.csv');
    const result = await saveFile(
      {
        defaultName: 'measurement.csv',
        data: 'old figures',
        outPath: target,
        measurementSource: { projectId: 'p', revision: loaded.revision },
      },
      {
        downloadsDir: dir,
        choose: () => Promise.resolve(target),
        verifyMeasurements: async (id, revision) => {
          const read = await readMeasurements(projects, id, true);
          if (!read.ok || read.revision !== revision)
            throw new Error('The saved measurements changed.');
        },
      },
    );
    expect(result).toMatchObject({
      path: null,
      error: expect.stringContaining('changed') as unknown,
    });
    expect(existsSync(target)).toBe(false);
    expect(await writeMeasurements(projects, 'p', loaded.file)).toMatchObject({ ok: false });
    expect(await readFile(source, 'utf8')).toBe(external);
  });

  it('writes a verified snapshot to its already chosen absolute path without another dialog', async () => {
    const target = join(dir, 'chosen.csv');
    let checked = false;
    const result = await saveFile(
      {
        defaultName: 'measurement.csv',
        data: 'requested figures',
        outPath: target,
        measurementSource: { projectId: 'p', revision: 'a'.repeat(64) },
      },
      {
        downloadsDir: dir,
        choose: () => {
          throw new Error('A second dialog must not open');
        },
        verifyMeasurements: () => {
          checked = true;
          return Promise.resolve();
        },
      },
    );
    expect(checked).toBe(true);
    expect(result).toEqual({ path: target });
    expect(await readFile(target, 'utf8')).toBe('requested figures');
  });

  it('refuses a supplied relative destination before opening a dialog or writing', async () => {
    const result = await saveFile(
      { defaultName: 'x.csv', data: 'x', outPath: 'relative.csv' },
      {
        downloadsDir: dir,
        choose: () => {
          throw new Error('No dialog expected');
        },
      },
    );
    expect(result).toMatchObject({
      path: null,
      error: expect.stringContaining('absolute') as unknown,
    });
  });
});

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { programFromEnv } from '../fs/program';
import { ensureCapture, readManifestFile, updateManifestFile, withManifest } from './create';

// Only the standard library is needed to run the real pipeline lock in a separate process.
const cwd = resolve(import.meta.dirname, '../../../../python/src');
const python = programFromEnv(
  process.env.QUADRION_PIPELINE_PYTHON,
  process.platform === 'win32' ? 'python.exe' : 'python3',
);
const script = String.raw`
import json, sys
from pathlib import Path
from aio_pipelines.runtime import JobError, atomic_write_json, manifest_lock

root = Path(sys.argv[1])
path = root / 'manifest.json'

if sys.argv[2] == 'second':
    # The desktop is inside its change callback. Prove this writer must wait
    # before it even reads, then retry as a real job would.
    try:
        with manifest_lock(root, timeout_s=0.1):
            print('overlapped')
    except JobError:
        print('busy')

with manifest_lock(root, timeout_s=5):
    m = json.loads(path.read_text('utf-8'))
    if sys.argv[2] == 'first':
        print('read')
        assert input() == 'commit'
    m['layers'].append(dict(kind='pointcloud', id='cloud', name='Cloud',
                            format='kit-packed', src=dict(path='clouds/tiny.bin')))
    atomic_write_json(path, m)
`;

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aio-manifest-lock-'));
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      schema: 'aio.project/1',
      id: 'demo',
      name: 'Site',
      crs: { epsg: 32639 },
      origin: [0, 0, 0],
      captures: [],
      layers: [],
      severityModels: [],
      classCatalogues: [],
    }),
  );
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

function job(order: 'first' | 'second') {
  const child = spawn(python, ['-B', '-u', '-c', script, root, order], {
    cwd,
    windowsHide: true,
    timeout: 15_000,
  });
  const done = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let error = '';
  child.stderr.on('data', (data: Buffer) => {
    error += data.toString();
  });
  return {
    child,
    done,
    async line() {
      const r = await lines.next();
      if (r.done) throw new Error(error || 'Job exited before reporting its lock status');
      return r.value;
    },
    async checkExit() {
      expect((await done)[0], error).toBe(0);
    },
  };
}

it('times out without running a busy save and lets the next one through', async () => {
  const jobs = join(root, 'jobs');
  await mkdir(jobs);
  const other = new DatabaseSync(join(jobs, '.manifest.sqlite'));
  try {
    other.exec('BEGIN IMMEDIATE');
    const save = withManifest(root, () => writeFile(join(root, 'manifest.json'), 'lost'), 50);
    await expect(save).rejects.toThrow(/manifest.*busy/);
    expect((await readManifestFile(root)).name).toBe('Site');
  } finally {
    other.close();
  }
  expect((await ensureCapture(root, '2026-04-03')).created).toBe(true);
});

it('refuses a jobs folder redirected outside the project', async () => {
  const external = await mkdtemp(join(tmpdir(), 'aio-lock-outside-'));
  try {
    await symlink(external, join(root, 'jobs'), 'junction');
    await expect(ensureCapture(root, '2026-04-03')).rejects.toThrow();
    expect(existsSync(join(external, '.manifest.sqlite'))).toBe(false);
    expect((await readManifestFile(root)).captures).toEqual([]);
  } finally {
    await rm(external, { recursive: true, force: true, maxRetries: 5 });
  }
});

describe.runIf(existsSync(python))('desktop and pipeline manifest saves', () => {
  it('keeps a survey date requested after Python read but before its layer commit', async () => {
    const holder = job('first');
    try {
      expect(await holder.line()).toBe('read');
      const date = ensureCapture(root, '2026-04-03');
      await Promise.race([date, delay(150)]);
      holder.child.stdin.end('commit\n');
      await holder.checkExit();
      expect((await date).created).toBe(true);
      const after = await readManifestFile(root);
      expect(after.captures.map((c) => c.date)).toEqual(['2026-04-03']);
      expect(after.layers.map((l) => l.id)).toEqual(['cloud']);
      // The previous manifest backed up by the desktop includes the job's change.
      expect(JSON.parse(await readFile(join(root, 'manifest.json.bak'), 'utf8'))).toMatchObject({
        captures: [],
        layers: [{ id: 'cloud' }],
      });
    } finally {
      holder.child.kill();
      await holder.done;
    }
  });

  it('makes Python wait for a desktop change, then preserves both changes', async () => {
    const result = await updateManifestFile(root, async (m) => {
      const writer = job('second');
      return { manifest: { ...m, name: 'Renamed' }, status: await writer.line(), writer };
    });
    await result.writer.checkExit();
    expect(result.status).toBe('busy');
    expect(await readManifestFile(root)).toMatchObject({
      name: 'Renamed',
      layers: [{ id: 'cloud' }],
    });
  });

  it('lets a waiting save finish after the job is killed mid-change', async () => {
    const holder = job('first');
    try {
      expect(await holder.line()).toBe('read');
      const date = ensureCapture(root, '2026-04-03');
      const early = await Promise.race([date, delay(150)]);
      holder.child.kill();
      await holder.done;
      expect((await date).created).toBe(true);
      expect(early).toBeUndefined();
      expect((await readManifestFile(root)).captures).toHaveLength(1);
    } finally {
      holder.child.kill();
      await holder.done;
    }
  });
});

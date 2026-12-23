import type { JobEvent, JobRecord } from '@aio/schema';
import { spawn } from 'node:child_process';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { odmJobEnv } from '../odm/install';
import { JobRunner, jobBaseEnv, jobDir, readLogTail } from './runner';
import { JobStore } from './store';

const FAKE = join(import.meta.dirname, '__fixtures__', 'fake-runtime.mjs');

let base: string;
let project: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-jobs-'));
  project = join(base, 'project');
  await import('node:fs/promises').then((fs) => fs.mkdir(project));
});
const stores: JobStore[] = [];
afterEach(async () => {
  // A finished job's index write may still be in flight; removing the folder under it fails.
  await Promise.all(stores.splice(0).map((s) => s.flush()));
  await rm(base, { recursive: true, force: true });
});

function setup(
  mode: string,
  opts: {
    pack?: boolean;
    grace?: number;
    jobEnv?: (
      j: JobRecord,
      pack: { dir: string; version: string },
    ) => Record<string, string> | Promise<Record<string, string>>;
  } = {},
) {
  const store = new JobStore(join(base, 'jobs.json'));
  stores.push(store);
  const events: JobEvent[] = [];
  const spawned: string[][] = [];
  const envs: NodeJS.ProcessEnv[] = [];
  const runner = new JobRunner({
    store,
    ...(opts.jobEnv ? { jobEnv: opts.jobEnv } : {}),
    emit: (e) => events.push(e),
    cancelGraceMs: opts.grace ?? 2000,
    findPack: () =>
      Promise.resolve(
        opts.pack === false
          ? { pack: null, runtime: { found: false, problem: 'No processing tools in X.' } }
          : {
              pack: { dir: base, version: '0.1.0', python: 'python.exe' },
              runtime: { found: true, version: '0.1.0', dir: base },
            },
      ),
    spawn: (_cmd, args, options) => {
      spawned.push(args);
      envs.push(options.env ?? {});
      return spawn(process.execPath, [FAKE], {
        ...options,
        env: { ...options.env, FAKE_MODE: mode },
      });
    },
  });
  return { store, runner, events, spawned, envs };
}

function finished(runner: JobRunner, id: string, closed = true): Promise<JobRecord> {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const poll = () => {
      const j = runner.get(id);
      const ended = j && ['done', 'failed', 'cancelled'].includes(j.status);
      if (j && ended && (!closed || !runner.isRunning(id))) resolve(j);
      else if (Date.now() - t0 > 15_000) reject(new Error(`timeout, status ${String(j?.status)}`));
      else setTimeout(poll, 20);
    };
    poll();
  });
}

const START = { pipeline: 'system.selftest' as const, params: { seconds: 1 } };

describe('JobRunner', () => {
  it('runs a job to the end: plan, steps, progress, artifacts, log file', async () => {
    const { runner, events, spawned, store } = setup('ok');
    const r = await runner.start({ ...START, project });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(spawned[0]).toEqual(['-I', '-u', '-X', 'utf8', '-m', 'aio_pipelines']);
    const job = await finished(runner, r.job.id);
    expect(job.status).toBe('done');
    expect(job.progress).toBe(1);
    expect(job.steps.map((s) => [s.name, s.title, s.state])).toEqual([
      ['one', 'Step one', 'done'],
      ['two', 'Step two', 'done'],
    ]);
    expect(job.artifacts).toEqual([{ path: 'out/result.json', kind: 'file' }]);
    expect(job.packVersion).toBe('0.1.0');
    const lines = await runner.log(job.id);
    expect(lines.map((l) => l.message)).toEqual(
      expect.arrayContaining(['working', 'second line', 'a library warning', 'Done.']),
    );
    expect(lines.find((l) => l.message === 'a library warning')?.level).toBe('stderr');
    const file = await readFile(join(jobDir(job), 'job.log'), 'utf8');
    expect(file).toContain('\tinfo\tone\tworking\n');
    expect(events.some((e) => e.type === 'update' && e.job.status === 'running')).toBe(true);
    await store.flush();
    const saved = JSON.parse(await readFile(join(base, 'jobs.json'), 'utf8')) as JobRecord[];
    expect(saved[0]?.status).toBe('done');
  });

  it('a failing job keeps the error and the traceback in the log, and can resume', async () => {
    const { runner } = setup('fail');
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    const job = await finished(runner, r.job.id);
    expect(job.status).toBe('failed');
    expect(job.error).toBe('Bad input');
    expect(
      (await runner.log(job.id)).some((l) => l.level === 'debug' && l.message === '  line'),
    ).toBe(true);
    const again = await runner.start({ resume: job.id });
    expect(again.ok).toBe(true);
    expect((await finished(runner, job.id)).status).toBe('failed');
  });

  it('reserves one process per resume and keeps a pending job out of Clear finished', async () => {
    const { runner, spawned } = setup('fail');
    const first = await runner.start({ ...START, project });
    if (!first.ok) throw new Error(first.error);
    const { id } = await finished(runner, first.job.id);
    const attempts = Array.from({ length: 10 }, () => runner.start({ resume: id }));
    const active = runner.isRunning(id);
    const answers = await Promise.all(attempts);
    await finished(runner, id);
    expect(active).toBe(true);
    expect(answers.filter((r) => r.ok)).toHaveLength(1);
    expect(spawned).toHaveLength(2);
  });

  it('releases the reservation after a failed start so a later retry can run', async () => {
    const options = { pack: true };
    const { runner, spawned } = setup('fail', options);
    const first = await runner.start({ ...START, project });
    if (!first.ok) throw new Error(first.error);
    const { id } = await finished(runner, first.job.id);
    options.pack = false;
    const pending = runner.start({ resume: id });
    const removed = await runner.remove([id]);
    expect((await pending).ok).toBe(false);
    expect(removed.removed).toEqual([]);
    expect(runner.isRunning(id)).toBe(false);
    options.pack = true;
    expect((await runner.start({ resume: id })).ok).toBe(true);
    await finished(runner, id);
    expect(spawned).toHaveLength(2);
  });

  it('reads a saved log from the end, keeping UTF-8 and tabs across chunk boundaries', async () => {
    const path = join(base, 'job.log');
    const row = 'now\tinfo\tone\t';
    const message = '🌐'.repeat(19000) + '\tmeasured';
    await writeFile(
      path,
      (row + 'earlier\n').repeat(30000) + row + message + '\nbad\n' + row + 'last',
    );
    const file = await open(path, 'r');
    try {
      const read = vi.spyOn(file, 'read');
      expect((await readLogTail(file, 2)).map((line) => line.message)).toEqual([message, 'last']);
      expect(read.mock.calls.length).toBeLessThanOrEqual(3);
      expect(read.mock.calls[0]?.[0]?.position).toBeGreaterThan(500000);
    } finally {
      await file.close();
    }
  });

  it('carries a failure code from job.json', async () => {
    const { runner } = setup('coded');
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    const job = await finished(runner, r.job.id);
    expect(job.status).toBe('failed');
    expect(job.error).toBe('x');
    expect(job.failure).toEqual({ code: 'misaligned', data: { shiftM: 2.01 } });
  });

  it('cancel asks the runtime to stop, and the job can resume with the same id', async () => {
    const { runner } = setup('slow');
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    await new Promise((res) => setTimeout(res, 300));
    expect(runner.cancel(r.job.id)).toEqual({ ok: true });
    // Resume as soon as it reads Cancelled, while the runtime may still be closing.
    const job = await finished(runner, r.job.id, false);
    expect(job.status).toBe('cancelled');
    expect(job.steps.find((s) => s.name === 'two')?.state).toBe('cancelled');
    const resumed = await runner.start({ resume: job.id });
    expect(resumed.ok && resumed.job.id).toBe(job.id);
    runner.cancel(job.id);
    await finished(runner, job.id);
  });

  it('kills a runtime that ignores cancel after the grace period', async () => {
    const { runner } = setup('stubborn', { grace: 200 });
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    await new Promise((res) => setTimeout(res, 300));
    runner.cancel(r.job.id);
    const job = await finished(runner, r.job.id);
    expect(job.status).toBe('cancelled');
    expect((await runner.log(job.id)).some((l) => l.message.includes('did not stop'))).toBe(true);
  });

  it('a crash is a failure with the last stderr lines', async () => {
    const { runner } = setup('crash');
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    const job = await finished(runner, r.job.id);
    expect(job.status).toBe('failed');
    expect(job.error).toMatch(/exit code 3.*Fatal Python error: boom/);
  });

  it('adds the job environment (the photo memory cap) to the runtime', async () => {
    const { runner, envs } = setup('ok', {
      jobEnv: (j) => (j.pipeline === 'system.selftest' ? { AIO_PHOTO_MEMORY_MB: '1234' } : {}),
    });
    const r = await runner.start({ ...START, project });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    await finished(runner, r.job.id);
    expect(envs[0]?.AIO_PHOTO_MEMORY_MB).toBe('1234');
  });

  it("hands ODM's folder and GPU setting to the job, and waits for them", async () => {
    const { runner, envs } = setup('ok', {
      jobEnv: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return odmJobEnv(
          'photo.align',
          { dir: 'C:\\Q\\odm-3.6.2', version: '3.6.2', owned: true },
          'auto',
        );
      },
    });
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    await finished(runner, r.job.id);
    expect(envs[0]?.AIO_ODM).toBe('C:\\Q\\odm-3.6.2');
    expect(envs[0]?.AIO_ODM_GPU).toBe('auto');
    expect(envs[0]?.AIO_ODM_OWNED).toBe('1');
  });

  it("never hands the app's PYTHONHOME or PYTHONPATH to a job (ODM's own Python inherits it)", async () => {
    vi.stubEnv('PYTHONHOME', 'C:\\Elsewhere\\Python');
    // Windows names are not case sensitive: a mixed-case name is the same variable
    vi.stubEnv('PythonPath', 'C:\\Elsewhere\\lib');
    try {
      const { runner, envs } = setup('ok');
      const r = await runner.start({ ...START, project });
      if (!r.ok) throw new Error(r.error);
      await finished(runner, r.job.id);
      expect(Object.keys(envs[0] ?? {}).filter((k) => /^python(home|path)$/i.test(k))).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('hands a job only the environment a pipeline needs, never the app’s secrets', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'ghp_secret');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'secret');
    vi.stubEnv('QUADRION_PANO_WIDTH', '2048');
    vi.stubEnv('CUDA_VISIBLE_DEVICES', '0');
    vi.stubEnv('Path', 'C:\\Windows\\System32');
    try {
      const { runner, envs } = setup('ok');
      const r = await runner.start({ ...START, project });
      if (!r.ok) throw new Error(r.error);
      await finished(runner, r.job.id);
      const env = envs[0] ?? {};
      expect(env.GITHUB_TOKEN).toBeUndefined();
      expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
      expect(env.QUADRION_PANO_WIDTH).toBe('2048');
      expect(env.CUDA_VISIBLE_DEVICES).toBe('0');
      expect(Object.keys(env).some((k) => k.toUpperCase() === 'PATH')).toBe(true);
      // Python's shutil.which must not look in the current folder first on Windows
      expect(env.NoDefaultCurrentDirectoryInExePath).toBe('1');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a job environment that cannot be worked out does not stop the job', async () => {
    const { runner, envs } = setup('ok', {
      jobEnv: () => Promise.reject(new Error('the runtime folder cannot be read')),
    });
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    expect((await finished(runner, r.job.id)).status).toBe('done');
    expect(envs[0]?.AIO_ODM).toBeUndefined();
  });

  it('refuses bad params, a missing project and a missing pack before spawning', async () => {
    const { runner, spawned } = setup('ok');
    const bad = await runner.start({
      pipeline: 'aik.cameras',
      project,
      params: { photos: 'x', out: '../x' },
    });
    expect(bad).toMatchObject({
      ok: false,
      error: expect.stringContaining('inside the project') as string,
    });
    const missing = await runner.start({ ...START, project: join(base, 'nope') });
    expect(missing).toMatchObject({
      ok: false,
      error: expect.stringContaining('does not exist') as string,
    });
    const nopack = await setup('ok', { pack: false }).runner.start({ ...START, project });
    expect(nopack).toEqual({ ok: false, error: 'No processing tools in X.' });
    expect(spawned).toEqual([]);
  });

  it('resumes a photo.products job saved with the retired dense choice, without it', async () => {
    const file = join(base, 'jobs.json');
    const old: JobRecord = {
      id: 'p1',
      pipeline: 'photo.products',
      project,
      params: { run: '20261007-0915', products: ['ortho'], dense: 'cpu' },
      status: 'failed',
      progress: 0.4,
      steps: [],
      artifacts: [],
      createdAt: '2026-10-04T10:00:00.000Z',
      updatedAt: '2026-10-04T10:00:00.000Z',
    };
    await import('node:fs/promises').then((fs) => fs.writeFile(file, JSON.stringify([old])));
    const { store, runner } = setup('ok');
    await store.load();
    const r = await runner.start({ resume: 'p1' });
    if (!r.ok) throw new Error(r.error);
    expect(r.job.params).toEqual({ run: '20261007-0915', products: ['ortho'] });
    await finished(runner, 'p1');
    expect(store.get('p1')?.params).not.toHaveProperty('dense');
  });

  it('starts a photo.products job asked for with the retired dense choice, without it', async () => {
    const { runner } = setup('ok');
    const r = await runner.start({
      pipeline: 'photo.products',
      project,
      params: { run: '20261007-0915', products: ['ortho'], dense: 'auto' },
    });
    if (!r.ok) throw new Error(r.error);
    expect(r.job.params).toEqual({ run: '20261007-0915', products: ['ortho'] });
    await finished(runner, r.job.id);
  });

  it('keeps live progress while a step runs and drops it when the job ends', async () => {
    const { runner, events } = setup('live');
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    const job = await finished(runner, r.job.id);
    expect(job.live).toBeUndefined();
    expect(job.startedAt).toBeDefined();
    const updates = events.flatMap((e) => (e.type === 'update' ? [e.job] : []));
    const at = updates.findIndex((j) => j.live?.detail?.label === 'Matching photos');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(updates[at]?.live?.detail).toEqual({
      label: 'Matching photos',
      done: 10,
      total: 20,
      unit: 'pairs',
    });
    expect(updates[at]?.live?.etaSeconds).toBe(30);
    // the next progress carries an invalid live, which clears it
    expect(updates.slice(at + 1).some((j) => j.live === undefined && j.status === 'running')).toBe(
      true,
    );
    // a progress with no live at all clears it too: ODM's frozen last activity never outlives ODM
    const back = updates.findIndex((j) => j.live?.lastActivityAt === '2026-10-20T10:01:00.000Z');
    expect(back).toBeGreaterThan(at);
    const plain = updates.find((j) => j.message === 'Converting');
    expect(plain?.status).toBe('running');
    expect(plain?.live).toBeUndefined();
    const first = job.startedAt;
    await new Promise((res) => setTimeout(res, 10));
    const again = await runner.start({ resume: job.id });
    expect(again.ok && again.job.live).toBeUndefined();
    expect(again.ok && again.job.startedAt).toBeDefined();
    expect(again.ok && again.job.startedAt).not.toBe(first);
    await finished(runner, job.id);
  });

  it('an index left with running jobs loads them as interrupted', async () => {
    const file = join(base, 'jobs.json');
    const job: JobRecord = {
      id: 'j1',
      pipeline: 'system.selftest',
      project,
      params: {},
      status: 'running',
      progress: 0.3,
      steps: [{ name: 'one', state: 'running' }],
      artifacts: [],
      createdAt: '2026-10-04T10:00:00.000Z',
      updatedAt: '2026-10-04T10:00:00.000Z',
    };
    await import('node:fs/promises').then((fs) => fs.writeFile(file, JSON.stringify([job])));
    const store = new JobStore(file);
    await store.load();
    expect(store.get('j1')?.status).toBe('interrupted');
    expect(store.get('j1')?.steps[0]?.state).toBe('cancelled');
  });

  it('remove forgets finished jobs for good, never a running one or any output', async () => {
    const { runner, store } = setup('ok');
    const r = await runner.start({ ...START, project });
    if (!r.ok) throw new Error(r.error);
    const done = await finished(runner, r.job.id);
    const cancelled = { ...done, id: 'j-cancelled', status: 'cancelled' as const };
    const running = { ...done, id: 'j-running', status: 'running' as const };
    store.put(cancelled);
    store.put(running);
    const output = join(project, 'out', 'kept.txt');
    await import('node:fs/promises').then(async (fs) => {
      await fs.mkdir(join(project, 'out'), { recursive: true });
      await fs.writeFile(output, 'a map');
    });

    expect(await runner.remove([done.id, 'j-running', 'j-unknown'])).toEqual({
      removed: [done.id],
    });
    expect(runner.get(done.id)).toBeUndefined();
    expect(runner.get('j-running')?.status).toBe('running');
    expect(await runner.remove(['j-cancelled'])).toEqual({ removed: ['j-cancelled'] });

    // the outputs and the job's own folder stay on disk
    expect(await readFile(output, 'utf8')).toBe('a map');
    expect(await readFile(join(jobDir(done), 'job.log'), 'utf8')).toContain('working');
    // and the index on disk no longer holds them after a restart
    const again = new JobStore(join(base, 'jobs.json'));
    await again.load();
    expect(again.all().map((j) => j.id)).toEqual(['j-running']);
  });
});

describe('jobBaseEnv', () => {
  const base = {
    PATH: 'C:/Windows/System32',
    COMSPEC: 'C:/Windows/System32/cmd.exe',
    AIO_ODM: 'C:/odm',
    QUADRION_ODM_DIR: 'C:/odm',
    GITHUB_TOKEN: 'secret',
    PYTHONPATH: 'C:/elsewhere',
    FAKE_ODM_PYTHON: 'C:/venv/python.exe',
    FAKE_ODM_UDP_PORT: '0',
  };

  it('keeps what programs need and drops secrets and Python overrides', () => {
    const env = jobBaseEnv(base);
    expect(env.PATH).toBe(base.PATH);
    expect(env.COMSPEC).toBe(base.COMSPEC);
    expect(env.AIO_ODM).toBe(base.AIO_ODM);
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.PYTHONPATH).toBeUndefined();
    expect(env.NoDefaultCurrentDirectoryInExePath).toBe('1');
  });

  it("hands the fake ODM's settings to a job only in an end to end run", () => {
    expect(jobBaseEnv(base).FAKE_ODM_PYTHON).toBeUndefined();
    const e2e = jobBaseEnv({ ...base, QUADRION_E2E: '1' });
    expect(e2e.FAKE_ODM_PYTHON).toBe(base.FAKE_ODM_PYTHON);
    expect(e2e.FAKE_ODM_UDP_PORT).toBe('0');
    expect(e2e.GITHUB_TOKEN).toBeUndefined();
  });
});

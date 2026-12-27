// @vitest-environment jsdom
import type { IpcRequest, JobRecord, ProjectManifest, VlmDetector } from '@aio/schema';
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreApi } from 'zustand/vanilla';
import type { DetectItem } from '../../detections/convert';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const h = vi.hoisted(() => ({
  calls: [] as { channel: string; req: unknown }[],
  detect: [] as { req: IpcRequest<'ai:detect'>; answer: Deferred<unknown> }[],
  ask: [] as { req: IpcRequest<'ai:ask'>; answer: Deferred<unknown> }[],
  prepared: [] as { item: unknown; maxPx: unknown }[],
  inference: null as Deferred<unknown> | null,
  queueStarted: false,
  started: [] as IpcRequest<'jobs:start'>[],
  /** Jobs started quietly (walk.track after a local walk run), and why they are refused. */
  quiet: [] as IpcRequest<'jobs:start'>[],
  quietRefused: null as string | null,
  /** The status a quiet job starts in (`running`: the test ends it). */
  quietStatus: 'done',
  /** Jobs cancelled through the jobs store. */
  cancelled: [] as string[],
  startAnswer: null as string | null,
  progress: [] as ((e: unknown) => void)[],
  /** The review cannot be read again (a reload that throws). */
  readFails: false,
  /** What `ai:status` says of the vision route now. */
  status: {},
}));

vi.mock('../../shell', async () => {
  const { createStore } = await import('zustand/vanilla');
  const jobs = createStore<{ jobs: JobRecord[] } & Record<string, unknown>>((set) => ({
    jobs: [] as JobRecord[],
    start: (req: IpcRequest<'jobs:start'>) => {
      h.started.push(req);
      return Promise.resolve(h.startAnswer);
    },
    startQuiet: (req: IpcRequest<'jobs:start'>) => {
      h.quiet.push(req);
      if (h.quietRefused) return Promise.resolve({ error: h.quietRefused });
      const id = `quiet-${String(h.quiet.length)}`;
      set((s) => ({
        jobs: [{ id, pipeline: 'walk.track', status: h.quietStatus } as JobRecord, ...s.jobs],
      }));
      return Promise.resolve({ jobId: id });
    },
    cancel: (id: string) => {
      h.cancelled.push(id);
      return Promise.resolve(null);
    },
  }));
  return {
    jobs,
    bridge: {
      call: (channel: string, req: unknown) => {
        h.calls.push({ channel, req });
        if (channel === 'ai:detect') {
          const answer = deferred<unknown>();
          h.detect.push({ req: req as IpcRequest<'ai:detect'>, answer });
          return answer.promise;
        }
        if (channel === 'ai:ask') {
          const answer = deferred<unknown>();
          h.ask.push({ req: req as IpcRequest<'ai:ask'>, answer });
          return answer.promise;
        }
        if (channel === 'inference:run') {
          h.inference = deferred<unknown>();
          return h.inference.promise;
        }
        if (channel === 'ai:status') return Promise.resolve({ ok: true, value: h.status });
        if (channel === 'detections:read' && h.readFails)
          return Promise.reject(new Error('The review could not be read.'));
        if (channel === 'detect:queue')
          return Promise.resolve({
            ok: true,
            value: {
              items: h.queueStarted
                ? h.started.map((r) => ({
                    run: (r as unknown as { params: { run: string } }).params.run,
                  }))
                : [],
            },
          });
        return Promise.resolve({ ok: false, error: 'not in this test' });
      },
    },
  };
});
vi.mock('../../detections/prepare', () => ({
  prepareItem: (_p: string, _l: unknown, item: unknown, maxPx: unknown) => {
    h.prepared.push({ item, maxPx });
    return Promise.resolve({ dataUrl: 'data:image/jpeg;base64,x', width: 4000, height: 3000 });
  },
  openPhoto: () =>
    Promise.resolve({
      width: 4000,
      height: 3000,
      part: (view: { width: number; height: number }) => ({
        dataUrl: 'data:image/jpeg;base64,crop',
        width: Math.min(768, view.width),
        height: Math.min(768, view.height),
      }),
    }),
}));

const shell = (await import('../../shell')) as unknown as {
  jobs: StoreApi<{ jobs: JobRecord[] }>;
};
const { detections } = await import('../../detections/store');
const { askAiRun, clearAskRun, retryAskRun, startAskRun, stopAskRun } = await import('./runs');
const { readPrefs, lastCheck, skipCloudConfirm } = await import('./prefs');
const { addMissed, compareTotals, missingCount, comparison, startComparison } =
  await import('./compare');

const MANIFEST = {
  layers: [
    { kind: 'photos', id: 'ph', name: 'Photos', items: [] },
    { kind: 'photos', id: 'ph2', name: 'More', items: [] },
  ],
  severityModels: [],
  classCatalogues: [{ assetType: 'tank', classes: [{ id: 'corrosion', label: 'Corrosion' }] }],
} as unknown as ProjectManifest;
const VISION = { task: 'vision', provider: 'anthropic', model: 'claude-x' };
const PROJECT = { id: 'p', root: '/projects/p', manifest: MANIFEST };
const OTHER = { id: 'q', root: '/projects/q', manifest: MANIFEST };

const photos = (n: number, layer = 'ph'): DetectItem[] =>
  Array.from({ length: n }, (_, i) => ({ kind: 'photo', layer, photo: `${layer}-${String(i)}` }));

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

function answerOk(n: number) {
  const d = h.detect[n];
  if (!d) throw new Error(`no batch ${String(n)}`);
  d.answer.resolve({
    ok: true,
    value: {
      ok: true,
      provider: 'anthropic',
      model: 'claude-x',
      promptVersion: 'detect-v1',
      results: d.req.images.map((im) => ({
        key: im.key,
        detections: [{ classId: 'corrosion', label: 'corrosion', box: [0.1, 0.1, 0.2, 0.2] }],
      })),
      inputTokens: 10,
      outputTokens: 10,
      costUsd: 0.01,
      warnings: [],
    },
  });
}

const cloud = (items: DetectItem[], over: object = {}) =>
  startAskRun({
    projectId: 'p',
    projectRoot: '/projects/p',
    manifest: MANIFEST,
    items,
    check: { kind: 'class', classId: 'corrosion' },
    what: 'All photos',
    backend: { kind: 'cloud', provider: 'anthropic', model: 'claude-x' },
    prefs: { ...readPrefs(), cloudBatch: 2 },
    confirmed: true,
    ...over,
  });

beforeEach(() => {
  h.calls = [];
  h.detect = [];
  h.ask = [];
  h.prepared = [];
  h.inference = null;
  h.queueStarted = false;
  h.started = [];
  h.startAnswer = null;
  h.quiet = [];
  h.quietRefused = null;
  h.quietStatus = 'done';
  h.cancelled = [];
  h.progress = [];
  h.readFails = false;
  h.status = { ready: true, cloud: true, route: VISION };
  window.localStorage.clear();
  (window as unknown as { aio: unknown }).aio = {
    on: (channel: string, cb: (e: unknown) => void) => {
      if (channel !== 'inference:progress') return () => undefined;
      h.progress.push(cb);
      return () => {
        h.progress = h.progress.filter((f) => f !== cb);
      };
    },
  };
  workspace.setState({ project: PROJECT, issues: [] });
  detections.setState({
    projectId: 'p',
    readOnly: false,
    review: { ...detections.getState().review, detections: [] },
  });
  shell.jobs.setState({ jobs: [] });
});
afterEach(() => {
  clearAskRun();
});

describe('Ask AI runs', () => {
  it('does not send to the cloud before the person confirms', async () => {
    await expect(cloud(photos(2), { confirmed: false })).rejects.toThrow();
    expect(h.calls.filter((c) => c.channel === 'ai:detect')).toHaveLength(0);
    expect(askAiRun.getState().run).toBeNull();
    skipCloudConfirm('p');
    void cloud(photos(2), { confirmed: false });
    await flush();
    expect(h.detect).toHaveLength(1);
  });

  it('streams cloud suggestions into the review as batches answer', async () => {
    void cloud(photos(4));
    await flush();
    expect(askAiRun.getState().run).toMatchObject({
      projectId: 'p',
      backend: 'cloud',
      what: 'All photos',
      frames: false,
      total: 4,
      done: 0,
      phase: 'running',
    });
    expect(lastCheck('p')).toEqual({ kind: 'class', classId: 'corrosion' });
    expect(h.detect[0]?.req.hint).toBe('Corrosion');
    answerOk(0);
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ done: 2, found: 2, phase: 'running' });
    expect(detections.getState().review.detections).toHaveLength(2);
    answerOk(1);
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ done: 4, found: 4, phase: 'done' });
    expect(askAiRun.getState().run?.remaining).toEqual([]);
    expect(detections.getState().review.detections).toHaveLength(4);
  });

  it('keeps what arrived when a cloud run fails', async () => {
    void cloud(photos(4));
    await flush();
    answerOk(0);
    await flush();
    h.detect[1]?.answer.resolve({ ok: true, value: { ok: false, error: 'rate limited' } });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({
      phase: 'failed',
      error: 'rate limited',
      found: 2,
    });
    expect(detections.getState().review.detections).toHaveLength(2);
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);

    // Try again sends the two left, without a new confirm, once the route is still the confirmed one
    void retryAskRun();
    await flush();
    expect(h.calls.filter((c) => c.channel === 'ai:status').at(-1)?.req).toEqual({
      projectId: 'p',
      task: 'vision',
    });
    expect(h.detect).toHaveLength(3);
    expect(h.detect[2]?.req.images.map((i) => i.key)).toHaveLength(2);
    expect(askAiRun.getState().run).toMatchObject({ total: 2, phase: 'running' });
  });

  it('does not try a cloud run again on a provider or model the person did not confirm', async () => {
    const failed = async () => {
      clearAskRun();
      h.detect = [];
      void cloud(photos(2));
      await flush();
      h.detect[0]?.answer.resolve({ ok: true, value: { ok: false, error: 'rate limited' } });
      await flush();
      expect(askAiRun.getState().run?.phase).toBe('failed');
    };
    const refused = t('askAi.run.retryConfirm');
    for (const status of [
      { ready: true, cloud: true, route: { ...VISION, provider: 'openai' } },
      { ready: true, cloud: true, route: { ...VISION, model: 'claude-y' } },
      { ready: false, cloud: true, reason: 'offline-only', route: VISION },
    ]) {
      await failed();
      h.status = status;
      await expect(retryAskRun()).resolves.toEqual({ refused });
      expect(h.detect).toHaveLength(1);
      expect(askAiRun.getState().run).toMatchObject({ phase: 'failed', total: 2 });
    }
  });

  it('says stopping until a stopped cloud run ends, and keeps a late batch', async () => {
    void cloud(photos(4));
    await flush();
    stopAskRun();
    expect(askAiRun.getState().run?.phase).toBe('stopping');
    expect(h.calls.some((c) => c.channel === 'ai:cancel')).toBe(true);
    answerOk(0);
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped', done: 2 });
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);
  });

  it('stops a local run: stopping until the run answers, then stopped, not running', async () => {
    window.localStorage.setItem(
      'stratlas.detect.classMap.p.yolo',
      JSON.stringify({ rust: 'corrosion' }),
    );
    const model = {
      id: 'yolo',
      card: {
        name: 'Yolo',
        classes: ['rust', 'Corrosion', 'bird'],
        minConfidence: 0.3,
        input: { width: 640, height: 640 },
      },
    };
    void startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items: photos(3),
      check: { kind: 'everything' },
      what: 'All photos',
      backend: { kind: 'local', model: model as never },
      prefs: { ...readPrefs(), tile: { on: true, size: null, overlap: null } },
    });
    await flush();
    const req = h.calls.find((c) => c.channel === 'inference:run')
      ?.req as IpcRequest<'inference:run'>;
    expect(req).toMatchObject({
      projectId: 'p',
      model: 'yolo',
      classMap: { rust: 'corrosion', Corrosion: 'corrosion' },
      minConfidence: 0.3,
      tile: { size: 640, overlap: 128 },
    });
    expect(
      JSON.parse(window.localStorage.getItem('stratlas.detect.classMap.p.yolo') ?? ''),
    ).toEqual({ rust: 'corrosion', Corrosion: 'corrosion', bird: '' });
    h.progress.forEach((f) => {
      f({ runId: 'other', done: 3, total: 3, found: 9 });
      f({ runId: req.runId, done: 1, total: 3, found: 2 });
    });
    expect(askAiRun.getState().run).toMatchObject({ backend: 'local', done: 1, found: 2 });
    stopAskRun();
    expect(h.calls.some((c) => c.channel === 'inference:cancel')).toBe(true);
    // the run still writes its pass: not stopped before it answers
    expect(askAiRun.getState().run?.phase).toBe('stopping');
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'model-x.json', count: 2 } });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped', done: 1, found: 2 });
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);
    expect(h.calls.some((c) => c.channel === 'detections:read')).toBe(true);

    // Try again continues the same run on every item: the run skips what it already read
    void retryAskRun();
    await flush();
    const again = h.calls.filter((c) => c.channel === 'inference:run').at(-1)
      ?.req as IpcRequest<'inference:run'>;
    expect(again.runId).toBe(req.runId);
    expect(again.items).toHaveLength(3);
  });

  it('starts one run when asked twice at once', async () => {
    void cloud(photos(2));
    void cloud(photos(2));
    await flush();
    expect(h.detect).toHaveLength(1);
  });

  it('does not start another run while one is stopping', async () => {
    void cloud(photos(4));
    await flush();
    stopAskRun();
    void cloud(photos(2));
    await flush();
    expect(h.detect).toHaveLength(1);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopping', total: 4 });
  });

  it('drops a run when the project changes', async () => {
    void cloud(photos(2));
    await flush();
    workspace.setState({ project: OTHER });
    expect(askAiRun.getState().run).toBeNull();
    answerOk(0);
    await flush();
    // the late answer of the old run is not dispatched
    expect(detections.getState().review.detections).toHaveLength(0);
    expect(askAiRun.getState().run).toBeNull();
  });

  it('starts one detect.vlm job per photo layer with the detector threshold', async () => {
    const detector = { id: 'rust-v1', name: 'Rust', classId: 'corrosion', threshold: 0.9 };
    void startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items: [...photos(2), ...photos(1, 'ph2')],
      check: { kind: 'class', classId: 'corrosion' },
      what: 'All photos',
      backend: {
        kind: 'detectors',
        chosen: [
          { where: 'library', detector: detector as unknown as VlmDetector, threshold: 0.65 },
        ],
      },
      prefs: readPrefs(),
    });
    await flush();
    expect(h.started).toHaveLength(2);
    expect(h.started[1]).toMatchObject({ pipeline: 'detect.vlm', params: { layer: 'ph2' } });
    expect(h.started[0]).toMatchObject({
      pipeline: 'detect.vlm',
      project: '/projects/p',
      params: { layer: 'ph', photos: ['ph-0', 'ph-1'], detectors: [{ threshold: 0.65 }] },
    });
    const run = askAiRun.getState().run;
    expect(run).toMatchObject({ backend: 'detectors', total: 3, phase: 'running' });
    expect(run?.runIds).toHaveLength(2);

    const job = (i: number, status: JobRecord['status'], progress: number) =>
      ({
        id: `j${String(i)}`,
        pipeline: 'detect.vlm',
        project: '/projects/p',
        params: { run: run?.runIds[i] },
        status,
        progress,
      }) as unknown as JobRecord;
    shell.jobs.setState({ jobs: [job(0, 'running', 0.5), job(1, 'starting', 0)] });
    expect(askAiRun.getState().run).toMatchObject({ done: 1, phase: 'running' });
    shell.jobs.setState({ jobs: [job(0, 'done', 1), job(1, 'done', 1)] });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ done: 3, phase: 'done' });
  });

  it('stops detector runs: stopping until their jobs end, then stopped', async () => {
    const detector = { id: 'rust-v1', name: 'Rust', classId: 'corrosion', threshold: 0.9 };
    void startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items: photos(2),
      check: { kind: 'everything' },
      what: 'All photos',
      backend: {
        kind: 'detectors',
        chosen: [
          { where: 'library', detector: detector as unknown as VlmDetector, threshold: 0.7 },
        ],
      },
      prefs: readPrefs(),
    });
    await flush();
    const id = askAiRun.getState().run?.runIds[0];
    const job = (status: JobRecord['status']) =>
      ({
        id: 'j0',
        pipeline: 'detect.vlm',
        project: '/projects/p',
        params: { run: id },
        status,
        progress: 0.5,
      }) as unknown as JobRecord;
    shell.jobs.setState({ jobs: [job('running')] });
    stopAskRun();
    expect(askAiRun.getState().run?.phase).toBe('stopping');
    shell.jobs.setState({ jobs: [job('cancelled')] });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped' });
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);
  });

  it('ends a stopped detector run as stopped even when the review cannot be read again', async () => {
    h.readFails = true;
    const detector = { id: 'rust-v1', name: 'Rust', classId: 'corrosion', threshold: 0.9 };
    void startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items: photos(2),
      check: { kind: 'everything' },
      what: 'All photos',
      backend: {
        kind: 'detectors',
        chosen: [
          { where: 'library', detector: detector as unknown as VlmDetector, threshold: 0.7 },
        ],
      },
      prefs: readPrefs(),
    });
    await flush();
    stopAskRun();
    await flush();
    // never left stopping (Ask AI would stay off for good)
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped' });
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);
  });

  it('says a detector run waits while the queue holds it', async () => {
    h.startAnswer = 'Waiting for the graphics card.';
    h.queueStarted = true;
    const detector = { id: 'rust-v1', name: 'Rust', classId: 'corrosion', threshold: 0.9 };
    await startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items: photos(2),
      check: { kind: 'everything' },
      what: 'All photos',
      backend: {
        kind: 'detectors',
        chosen: [
          { where: 'library', detector: detector as unknown as VlmDetector, threshold: 0.7 },
        ],
      },
      prefs: readPrefs(),
    });
    await flush();
    expect(askAiRun.getState().run?.phase).toBe('queued');
  });
  const localModel = {
    id: 'yolo',
    card: {
      name: 'Yolo',
      classes: ['rust'],
      minConfidence: 0.3,
      input: { width: 640, height: 640 },
    },
  };
  const frames = (n: number): DetectItem[] =>
    Array.from({ length: n }, (_, i) => ({ kind: 'frame', layer: 'w1', t: 1 + i * 2 }));
  const localFrames = (items: DetectItem[]) =>
    startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items,
      check: { kind: 'everything' },
      what: 'Frames',
      backend: { kind: 'local', model: localModel as never },
      prefs: readPrefs(),
    });

  it('sends walk frames to the local model as layer and time, counted as frames', async () => {
    void localFrames(frames(5));
    await flush();
    const req = h.calls.find((c) => c.channel === 'inference:run')
      ?.req as IpcRequest<'inference:run'>;
    expect(req.items).toEqual([1, 3, 5, 7, 9].map((time) => ({ layer: 'w1', t: time })));
    expect('tile' in req).toBe(false);
    expect(askAiRun.getState().run).toMatchObject({ frames: true, total: 5, phase: 'running' });
  });

  const WALK_MANIFEST = {
    ...MANIFEST,
    layers: [...MANIFEST.layers, { kind: 'walk', id: 'w1', name: 'Walk', durationS: 60 }],
  } as unknown as ProjectManifest;
  const localWalk = (items: DetectItem[]) =>
    startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: WALK_MANIFEST,
      items,
      check: { kind: 'everything' },
      what: 'Frames',
      backend: { kind: 'local', model: localModel as never },
      prefs: readPrefs(),
    });

  it('tracks the walk pass quietly once a local walk run is done', async () => {
    const run = localWalk(frames(3));
    await flush();
    const req = h.calls.find((c) => c.channel === 'inference:run')
      ?.req as IpcRequest<'inference:run'>;
    expect(h.quiet).toEqual([]);
    h.progress.forEach((f) => {
      f({ runId: req.runId, done: 3, total: 3, found: 3 });
    });
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'f.json', count: 3 } });
    await run;
    expect(h.quiet).toEqual([
      {
        pipeline: 'walk.track',
        project: '/projects/p',
        params: { pass: `detections/model-${req.runId}.json`, layer: 'w1' },
      },
    ]);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'done' });
    // the review is read once, after the tracking
    expect(h.calls.filter((c) => c.channel === 'detections:read')).toHaveLength(1);
    const quietAt = h.calls.findIndex((c) => c.channel === 'detections:read');
    expect(quietAt).toBeGreaterThan(h.calls.findIndex((c) => c.channel === 'inference:run'));
  });

  it('stays running until the walk tracking has ended, so Review never opens on untracked drafts', async () => {
    h.quietStatus = 'running';
    const run = localWalk(frames(3));
    await flush();
    const req = h.calls.find((c) => c.channel === 'inference:run')
      ?.req as IpcRequest<'inference:run'>;
    h.progress.forEach((f) => {
      f({ runId: req.runId, done: 3, total: 3, found: 3 });
    });
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'f.json', count: 3 } });
    await flush();
    expect(h.quiet).toHaveLength(1);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'running' });
    // the tracking ends: only now is the run done
    shell.jobs.setState((s) => ({
      jobs: s.jobs.map((j) => (j.pipeline === 'walk.track' ? { ...j, status: 'done' } : j)),
    }));
    await run;
    expect(askAiRun.getState().run).toMatchObject({ phase: 'done' });
  });

  it('Stop during the walk tracking cancels its job and ends the run as stopped', async () => {
    h.quietStatus = 'running';
    const run = localWalk(frames(3));
    await flush();
    const req = h.calls.find((c) => c.channel === 'inference:run')
      ?.req as IpcRequest<'inference:run'>;
    h.progress.forEach((f) => {
      f({ runId: req.runId, done: 3, total: 3, found: 3 });
    });
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'f.json', count: 3 } });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ phase: 'running' });
    stopAskRun();
    // the tracking job never ends by itself here: Stop alone ends the run
    await run;
    expect(h.cancelled).toEqual(['quiet-1']);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped', found: 3 });
  });

  it('Stop before the tracking starts starts none', async () => {
    const run = localWalk(frames(2));
    await flush();
    stopAskRun();
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'f.json', count: 1 } });
    await run;
    expect(h.quiet).toEqual([]);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped' });
  });

  it('keeps the drafts as they are when the processing tools refuse walk.track', async () => {
    h.quietRefused = 'Walk detections tracked and placed needs processing tools 0.35.0 or later.';
    const run = localWalk(frames(2));
    await flush();
    const req = h.calls.find((c) => c.channel === 'inference:run')
      ?.req as IpcRequest<'inference:run'>;
    h.progress.forEach((f) => {
      f({ runId: req.runId, done: 2, total: 2, found: 2 });
    });
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'f.json', count: 2 } });
    await run;
    expect(h.quiet).toHaveLength(1);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'done', found: 2 });
    expect(askAiRun.getState().run?.error).toBeUndefined();
  });

  it('sends walk frames to the detectors as a detect.vlm run of the walk', async () => {
    const detector = { id: 'rust-v1', name: 'Rust', classId: 'corrosion', threshold: 0.9 };
    void startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: WALK_MANIFEST,
      items: [...photos(1), ...frames(2)],
      check: { kind: 'class', classId: 'corrosion' },
      what: 'Frames',
      backend: {
        kind: 'detectors',
        chosen: [
          { where: 'library', detector: detector as unknown as VlmDetector, threshold: 0.65 },
        ],
      },
      prefs: readPrefs(),
    });
    await flush();
    expect(h.started).toHaveLength(2);
    expect(h.started[1]).toMatchObject({
      pipeline: 'detect.vlm',
      params: {
        layer: 'w1',
        photos: [],
        frames: [
          { layer: 'w1', t: 1 },
          { layer: 'w1', t: 3 },
        ],
      },
    });
    expect(askAiRun.getState().run).toMatchObject({ total: 3, frames: true });
    // the run tracks its own frames when it commits: nothing is started after it
    expect(h.quiet).toEqual([]);
  });

  it('does not track a walk run that failed, nor a photo run', async () => {
    const failed = localWalk(frames(2));
    await flush();
    h.inference?.resolve({ ok: false, error: 'no model' });
    await failed;
    expect(h.quiet).toEqual([]);
    clearAskRun();
    const photoRun = startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: WALK_MANIFEST,
      items: photos(2),
      check: { kind: 'everything' },
      what: 'Photos',
      backend: { kind: 'local', model: localModel as never },
      prefs: readPrefs(),
    });
    await flush();
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'f.json', count: 1 } });
    await photoRun;
    expect(h.quiet).toEqual([]);
  });

  it('keeps the frames that could not be read as the ones left to try again', async () => {
    void localFrames(frames(5));
    await flush();
    const req = h.calls.find((c) => c.channel === 'inference:run')
      ?.req as IpcRequest<'inference:run'>;
    h.progress.forEach((f) => {
      f({ runId: req.runId, done: 5, total: 5, found: 0, skipped: 2 });
    });
    h.inference?.resolve({
      ok: true,
      value: { ok: true, file: 'f.json', count: 0, skipped: 2, reason: "the codec can't be read" },
    });
    await flush();
    // the frames not read are not assessed: the same run tries them again
    expect(askAiRun.getState().run).toMatchObject({ phase: 'done', done: 5 });
    expect(askAiRun.getState().run?.remaining).toEqual(frames(5).slice(3));
  });

  it('ends a stopped local run as stopped even when the review cannot be read again', async () => {
    h.readFails = true;
    void localFrames(frames(3));
    await flush();
    stopAskRun();
    h.inference?.resolve({ ok: true, value: { ok: true, file: 'f.json', count: 0 } });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped' });
  });

  it('fails with the reason, not done, when no frame could be read', async () => {
    void localFrames(frames(5));
    await flush();
    const error = 'None of the 5 frames could be read: ffmpeg could not be started';
    h.inference?.resolve({ ok: true, value: { ok: false, error } });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ phase: 'failed', error });
    expect(askAiRun.getState().run?.remaining).toHaveLength(5);
  });

  const detectorRun = (items: DetectItem[]) =>
    startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items,
      check: { kind: 'everything' },
      what: 'All photos',
      backend: {
        kind: 'detectors',
        chosen: [
          {
            where: 'library',
            detector: {
              id: 'rust-v1',
              name: 'Rust',
              classId: 'corrosion',
            } as unknown as VlmDetector,
            threshold: 0.8,
          },
        ],
      },
      prefs: readPrefs(),
    });

  it('fails with the reason and keeps the photos when the detector run is refused', async () => {
    h.startAnswer = 'The detector model did not start: no exe';
    await detectorRun(photos(2));
    await flush();
    expect(askAiRun.getState().run).toMatchObject({
      phase: 'failed',
      error: 'The detector model did not start: no exe',
    });
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);
  });

  it('counts the queue message as queued even when the queue no longer lists the run', async () => {
    h.startAnswer = t('detect.preset.queued');
    await detectorRun(photos(2));
    await flush();
    expect(askAiRun.getState().run?.phase).toBe('queued');
    expect(askAiRun.getState().run?.error).toBeUndefined();
  });

  it('joins the reasons when every run of several is refused', async () => {
    h.startAnswer = 'Out of memory.';
    await detectorRun([...photos(1), ...photos(1, 'ph2')]);
    await flush();
    expect(h.started).toHaveLength(2);
    expect(askAiRun.getState().run).toMatchObject({
      phase: 'failed',
      error: 'Out of memory. Out of memory.',
    });
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);
  });
});

describe('custom request runs', () => {
  const REQUEST = {
    id: 'gauges',
    name: 'Read gauges',
    kind: 'find' as const,
    prompt: 'Find every gauge.',
    fields: [{ key: 'bar', label: 'Pressure', type: 'number' as const, unit: 'bar' }],
  };
  const LOCAL = { kind: 'local' as const };
  const HAIKU = {
    kind: 'cloud' as const,
    provider: 'anthropic' as const,
    model: 'claude-haiku-5-5',
  };

  const custom = (
    items: DetectItem[],
    over: Partial<Parameters<typeof startAskRun>[0]> = {},
    route: typeof LOCAL | typeof HAIKU = LOCAL,
  ) =>
    startAskRun({
      projectId: 'p',
      projectRoot: '/projects/p',
      manifest: MANIFEST,
      items,
      check: { kind: 'everything' },
      what: 'unused',
      backend: { kind: 'cloud', provider: 'anthropic', model: 'claude-x' },
      prefs: readPrefs(),
      custom: { request: REQUEST, route },
      ...over,
    });

  function answer(n: number, items = 1) {
    const a = h.ask[n];
    if (!a) throw new Error(`no ask ${String(n)}`);
    a.answer.resolve({
      ok: true,
      value: {
        ok: true,
        provider: a.req.backend.kind === 'cloud' ? a.req.backend.provider : 'local',
        model: a.req.backend.kind === 'cloud' ? a.req.backend.model : 'qwen3.5-9b-q4_k_m',
        promptVersion: 'ask-v1',
        items: Array.from({ length: items }, () => ({
          box: [0.1, 0.1, 0.2, 0.2],
          label: 'corrosion',
          note: 'near the base',
          fields: [{ key: 'bar', label: 'Pressure', type: 'number', value: 4, unit: 'bar' }],
        })),
        inputTokens: 10,
        outputTokens: 5,
        warnings: [],
      },
    });
  }
  const drafts = () => detections.getState().review.detections;

  it('runs a local request over three photos, one ask each, drafts as answers arrive', async () => {
    void custom(photos(3));
    await flush();
    expect(askAiRun.getState().run).toMatchObject({
      backend: 'local',
      what: 'Read gauges',
      total: 3,
      done: 0,
      phase: 'running',
    });
    expect(h.ask).toHaveLength(1);
    const runId = askAiRun.getState().run?.runIds[0] ?? '';
    expect(h.ask[0]?.req).toMatchObject({
      runId: `${runId}-0`,
      projectId: 'p',
      backend: { kind: 'local' },
      kind: 'find',
      prompt: 'Find every gauge.',
      requestId: 'gauges',
      // the 4000 x 3000 original goes at the local cap of a find, 2560 px on the long side
      images: [{ key: 'photo:ph:ph-0', width: 2560, height: 1920 }],
    });
    expect(h.prepared[0]?.maxPx).toBe(2560);
    answer(0, 2);
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ done: 1, found: 2, phase: 'running' });
    expect(drafts()).toHaveLength(2);
    expect(drafts()[0]).toMatchObject({
      classId: 'corrosion',
      status: 'draft',
      size: [4000, 3000],
      geom: { type: 'box', x: 400, y: 300, w: 400, h: 300 },
      origin: { kind: 'ai', request: 'gauges', promptVersion: 'ask-v1' },
    });
    answer(1);
    await flush();
    answer(2);
    await flush();
    expect(h.ask.map((a) => a.req.runId)).toEqual([`${runId}-0`, `${runId}-1`, `${runId}-2`]);
    expect(askAiRun.getState().run).toMatchObject({ done: 3, found: 4, phase: 'done' });
    expect(askAiRun.getState().run?.remaining).toEqual([]);
    expect(detections.getState().review.runs.at(-1)).toMatchObject({
      id: runId,
      images: 3,
      detections: 4,
    });
  });

  it('a cloud run does not start without the confirm', async () => {
    await expect(custom(photos(2), {}, HAIKU)).rejects.toThrow();
    expect(h.ask).toHaveLength(0);
    expect(askAiRun.getState().run).toBeNull();
    void custom(photos(1), { confirmed: true }, HAIKU);
    await flush();
    expect(h.ask[0]?.req.backend).toEqual(HAIKU);
    expect(h.ask[0]?.req.images[0]).toMatchObject({ width: 1568, height: 1176 });
    expect(askAiRun.getState().run).toMatchObject({ backend: 'cloud', provider: 'Anthropic' });
  });

  it('a custom run that fails on item 3 keeps items 1 and 2 and lists the rest', async () => {
    const items = photos(5);
    void custom(items);
    await flush();
    answer(0);
    await flush();
    answer(1);
    await flush();
    h.ask[2]?.answer.resolve({
      ok: true,
      value: { ok: false, error: 'The card is busy.', code: 'busy' },
    });
    await flush();
    expect(h.ask).toHaveLength(3);
    expect(askAiRun.getState().run).toMatchObject({
      phase: 'failed',
      error: 'The card is busy.',
      done: 2,
      found: 2,
    });
    expect(drafts()).toHaveLength(2);
    expect(askAiRun.getState().run?.remaining).toEqual(items.slice(2));

    // Try again sends only what is left
    void retryAskRun();
    await flush();
    expect(h.calls.some((c) => c.channel === 'ai:status')).toBe(false);
    expect(h.ask).toHaveLength(4);
    expect(h.ask[3]?.req.images[0]?.key).toBe('photo:ph:ph-2');
    expect(askAiRun.getState().run).toMatchObject({ total: 3, done: 0, phase: 'running' });
  });

  it('Try again on a cloud custom run skips the vision route check', async () => {
    void custom(photos(2), { confirmed: true }, HAIKU);
    await flush();
    h.ask[0]?.answer.resolve({ ok: true, value: { ok: false, error: 'rate limited' } });
    await flush();
    h.status = { ready: true, cloud: true, route: { ...VISION, provider: 'openai' } };
    void retryAskRun();
    await flush();
    expect(h.ask).toHaveLength(2);
    expect(h.ask[1]?.req.backend).toEqual(HAIKU);
  });

  it('Stop cancels the ask in flight and keeps what arrived', async () => {
    void custom(photos(3));
    await flush();
    answer(0);
    await flush();
    stopAskRun();
    const runId = askAiRun.getState().run?.runIds[0] ?? '';
    expect(askAiRun.getState().run?.phase).toBe('stopping');
    expect(h.calls.filter((c) => c.channel === 'ai:cancel').map((c) => c.req)).toEqual([
      { runId: `${runId}-1` },
    ]);
    h.ask[1]?.answer.resolve({ ok: true, value: { ok: false, error: 'Stopped.', stopped: true } });
    await flush();
    expect(h.ask).toHaveLength(2);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped', done: 1, found: 1 });
    expect(askAiRun.getState().run?.remaining).toHaveLength(2);
    expect(drafts()).toHaveLength(1);
  });

  it('a pair run sends both dates in one ask and puts the drafts on the newer photo', async () => {
    const before = { kind: 'photo' as const, layer: 'ph', photo: 'old' };
    const after = { kind: 'photo' as const, layer: 'ph2', photo: 'new' };
    void custom([after], {
      confirmed: true,
      custom: {
        request: { ...REQUEST, kind: 'change', fields: [] },
        route: HAIKU,
        pair: { before, after, labels: ['3 March 2026', '9 October 2026'] },
      },
    });
    await flush();
    expect(h.ask).toHaveLength(1);
    const req = h.ask[0]?.req;
    expect(req?.kind).toBe('change');
    expect(req?.images.map((i) => [i.key, i.label])).toEqual([
      ['photo:ph:old', '3 March 2026'],
      ['photo:ph2:new', '9 October 2026'],
    ]);
    expect(req?.fields.map((f) => f.key)).toEqual(['change_type', 'what']);
    expect(askAiRun.getState().run).toMatchObject({ total: 1 });
    answer(0, 2);
    await flush();
    expect(drafts()).toHaveLength(2);
    expect(drafts().every((d) => d.source.kind === 'photo' && d.source.photo === 'new')).toBe(true);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'done', done: 1, found: 2 });
  });

  const unreadable = { ok: true, value: { ok: false, error: 'No list.', code: 'format' } };

  it('goes on after a photo whose answer cannot be read, and leaves it for Try again', async () => {
    const items = photos(3);
    void custom(items);
    await flush();
    answer(0);
    await flush();
    h.ask[1]?.answer.resolve(unreadable);
    await flush();
    answer(2);
    await flush();
    const run = askAiRun.getState().run;
    expect(run).toMatchObject({ phase: 'failed', done: 2, found: 2 });
    expect(run?.error).toBe('1 photo gave no readable answer. No list.');
    expect(run?.remaining).toEqual([items[1]]);
  });

  it('gives up after three unreadable answers in a row, also once some were read', async () => {
    void custom(photos(8));
    await flush();
    answer(0);
    await flush();
    for (const n of [1, 2, 3]) {
      h.ask[n]?.answer.resolve(unreadable);
      await flush();
    }
    expect(h.ask).toHaveLength(4);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'failed', done: 1 });
    expect(askAiRun.getState().run?.remaining).toHaveLength(7);
  });

  it('Try again of a find keeps what it had: ids, answers and count', async () => {
    const rest = photos(5).slice(3);
    void custom(photos(3), { custom: { request: REQUEST, route: LOCAL, trialRest: rest } });
    await flush();
    answer(0);
    await flush();
    h.ask[1]?.answer.resolve(unreadable);
    await flush();
    answer(2);
    await flush();
    const first = askAiRun.getState().run;
    void retryAskRun();
    await flush();
    answer(3);
    await flush();
    const run = askAiRun.getState().run;
    expect(run).toMatchObject({ phase: 'done', done: 1, found: 1, trialRest: rest });
    expect(run?.find?.runIds).toEqual([first?.runIds[0], run?.runIds[0]]);
    expect(run?.find?.answers).toHaveLength(3);
    expect(run?.find?.found).toBe(3);
  });

  it('gives up after three unreadable answers with nothing read', async () => {
    void custom(photos(6));
    await flush();
    for (const n of [0, 1, 2]) {
      h.ask[n]?.answer.resolve(unreadable);
      await flush();
    }
    expect(h.ask).toHaveLength(3);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'failed', done: 0 });
    expect(askAiRun.getState().run?.remaining).toHaveLength(6);
  });

  const say = (n: number, text: string) => {
    h.ask[n]?.answer.resolve({
      ok: true,
      value: {
        ok: true,
        provider: 'local',
        model: 'qwen3.5-9b-q4_k_m',
        promptVersion: 'ask-v1',
        items: [],
        text,
        inputTokens: 1,
        outputTokens: 1,
        warnings: [],
      },
    });
  };

  it('a double-checked find asks about each find on a crop and drops the ones denied', async () => {
    void custom(photos(1), { custom: { request: REQUEST, route: LOCAL, doubleCheck: true } });
    await flush();
    answer(0, 3);
    await flush();
    const runId = askAiRun.getState().run?.runIds[0] ?? '';
    expect(h.ask[1]?.req).toMatchObject({ runId: `${runId}-0-c0`, kind: 'ask', fields: [] });
    expect(h.ask[1]?.req.prompt).toContain('"Find every gauge."');
    expect(h.ask[1]?.req.images[0]?.dataUrl).toContain('crop');
    say(1, 'Yes, a gauge.');
    await flush();
    say(2, 'No, a bolt.');
    await flush();
    expect(drafts()).toHaveLength(0);
    say(3, 'Hard to tell.');
    await flush();
    expect(drafts()).toHaveLength(2);
    expect(askAiRun.getState().run).toMatchObject({ phase: 'done', found: 2 });
    expect(askAiRun.getState().run?.find?.answers[0]?.items).toHaveLength(2);
  });

  it('Stop during the double-check leaves the photo for Try again', async () => {
    void custom(photos(1), { custom: { request: REQUEST, route: LOCAL, doubleCheck: true } });
    await flush();
    answer(0, 2);
    await flush();
    stopAskRun();
    h.ask[1]?.answer.resolve({ ok: true, value: { ok: false, error: 'Stopped.', stopped: true } });
    await flush();
    expect(askAiRun.getState().run).toMatchObject({ phase: 'stopped', done: 0 });
    expect(askAiRun.getState().run?.remaining).toHaveLength(1);
    expect(drafts()).toHaveLength(0);
  });

  describe('compared with another model', () => {
    const SOL = { kind: 'cloud' as const, provider: 'openai' as const, model: 'gpt-6.1-sol' };
    const start = (over: object = {}) =>
      startComparison({
        projectId: 'p',
        manifest: MANIFEST,
        route: SOL,
        runId: askAiRun.getState().run?.runIds[0] ?? '',
        confirmed: true,
        ...over,
      });
    const reference = (n: number, boxes: number[][]) => {
      h.ask[n]?.answer.resolve({
        ok: true,
        value: {
          ok: true,
          provider: 'openai',
          model: 'gpt-6.1-sol',
          promptVersion: 'ask-v1',
          items: boxes.map((box) => ({ box, label: 'gauge', note: '', fields: [] })),
          inputTokens: 10,
          outputTokens: 5,
          costUsd: 0.01,
          warnings: [],
        },
      });
    };

    async function found() {
      void custom(photos(1));
      await flush();
      answer(0);
      await flush();
    }

    it('does not start without the confirm', async () => {
      await found();
      await expect(start({ confirmed: false })).rejects.toThrow();
      expect(h.ask).toHaveLength(1);
    });

    it('sends the same photos and words, counts, and adds the missed ones when asked', async () => {
      await found();
      void start();
      await flush();
      expect(h.ask[1]?.req).toMatchObject({
        backend: SOL,
        kind: 'find',
        prompt: 'Find every gauge.',
        images: [{ key: 'photo:ph:ph-0', width: 1568, height: 1176 }],
      });
      reference(1, [
        [0.1, 0.1, 0.21, 0.2],
        [0.6, 0.6, 0.7, 0.7],
      ]);
      await flush();
      const c = comparison.getState().value;
      expect(c?.phase).toBe('done');
      expect(c && compareTotals(c)).toEqual({ both: 1, missed: 1, extra: 0 });
      expect(drafts()).toHaveLength(1);
      addMissed(MANIFEST);
      addMissed(MANIFEST);
      expect(drafts()).toHaveLength(2);
      expect(drafts().at(-1)).toMatchObject({
        status: 'draft',
        geom: { type: 'box', x: 2400, y: 1800, w: 400, h: 300 },
        origin: { provider: 'openai', model: 'gpt-6.1-sol' },
      });
    });

    it('adds an object once, also when a second comparison finds it again', async () => {
      await found();
      void start();
      await flush();
      reference(1, [[0.6, 0.6, 0.7, 0.7]]);
      await flush();
      addMissed(MANIFEST);
      expect(drafts()).toHaveLength(2);
      void start();
      await flush();
      reference(2, [
        [0.6, 0.6, 0.7, 0.71],
        [0.8, 0.1, 0.9, 0.2],
      ]);
      await flush();
      const c = comparison.getState().value;
      expect(c && missingCount(c)).toBe(1);
      addMissed(MANIFEST);
      expect(drafts()).toHaveLength(3);
    });

    it('goes on after a photo it cannot read, and compares only the run it was asked for', async () => {
      void custom(photos(2));
      await flush();
      answer(0);
      await flush();
      answer(1);
      await flush();
      await start({ runId: 'another' });
      expect(h.ask).toHaveLength(2);
      void start();
      await flush();
      h.ask[2]?.answer.resolve(unreadable);
      await flush();
      reference(3, [[0.6, 0.6, 0.7, 0.7]]);
      await flush();
      expect(comparison.getState().value).toMatchObject({ phase: 'done', unread: 1 });
      expect(comparison.getState().value?.rows).toHaveLength(1);
    });

    it('ends when the run it belongs to is closed, and nothing late is kept', async () => {
      await found();
      void start();
      await flush();
      clearAskRun();
      expect(comparison.getState().value).toBeNull();
      expect(h.calls.some((c) => c.channel === 'ai:cancel')).toBe(true);
      reference(1, [[0.6, 0.6, 0.7, 0.7]]);
      await flush();
      expect(comparison.getState().value).toBeNull();
    });
  });
});

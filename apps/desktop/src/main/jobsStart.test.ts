import type { IpcRequest, JobRecord } from '@aio/schema';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { en } from '@aio/ui/i18n/en';
import { describe, expect, it, vi } from 'vitest';
import { depthBandRefusal, GROUND_ADDON_MISSING, groundGate, liftRefusal } from './addons/gates';
import { detectPackRefusal } from './analytics/detectPack';
import { flyabilityPackRefusal } from './builder';
import { type VideoStart, VIDEOS, VIDEOS_RUNNING, videoStartAnswer } from './inspectorVideos';

const copyJob = { id: 'copy-1', pipeline: 'flyability.videos' } as unknown as JobRecord;
import { evidenceJobPackRefusal, evidencePackRefusal } from './evidencePack';
import { thermalPackRefusal } from './thermalPack';
import { walkTrackPackRefusal } from './walkTrackPack';

/** Exercise the registered IPC callback without starting Electron or a pipeline process. */
function jobsStart(
  version: string,
  status: 'failed' | 'cancelled' | 'interrupted',
  saved: {
    params: Record<string, unknown>;
    packVersion: string;
    project?: string;
    pipeline?: string;
  } = {
    params: {},
    packVersion: '0.13.1',
  },
  gpuBusy: (pipeline: string) => string | null = () => null,
) {
  const source = ts.createSourceFile(
    'index.ts',
    readFileSync(new URL('./index.ts', import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  let callback: ts.ArrowFunction | undefined;
  function visit(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(source) === 'handle' &&
      node.arguments[0]?.getText(source) === "'jobs:start'"
    ) {
      const fn = node.arguments[1];
      if (fn && ts.isArrowFunction(fn)) callback = fn;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!callback) throw new Error('jobs:start handler is not registered.');
  const start = vi.fn(() => Promise.resolve({ ok: true }));
  const detectStart = vi.fn(() => Promise.resolve({ ok: true }));
  const laneStart = vi.fn((): Promise<{ ok: boolean; queued?: true }> =>
    Promise.resolve({ ok: true }),
  );
  const videoStart = vi.fn((): Promise<VideoStart> => Promise.resolve({ ok: true, job: copyJob }));
  const photoStarting = vi.fn();
  const findPack = vi.fn(() => Promise.resolve({ pack: { version } }));
  const compiled = ts.transpileModule(`(${callback.getText(source)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const handle = runInNewContext(compiled, {
    PACKAGE_EXTENSION: '.aio',
    jobs: {
      get: () => ({
        id: 'saved-evidence',
        project: 'synthetic',
        pipeline: 'model.evidence',
        status,
        ...saved,
      }),
      start,
    },
    jobStore: { all: () => [] },
    drawingJobRefusal: () => Promise.resolve(null),
    photoBusyRefusal: () => null,
    odmGuard: { busy: () => null },
    settings: { current: () => ({ dataRoot: 'synthetic' }) },
    process: { env: {} },
    packApp: {},
    findPack,
    walkPackRefusal: () => null,
    panoPackRefusal: () => null,
    cleanPackRefusal: () => null,
    cleanLayerInSpace: () => Promise.resolve(false),
    flyabilityPackRefusal,
    antennaPackRefusal: () => null,
    readAntennaInventory: () => Promise.resolve(null),
    readAntennaDeletions: () => Promise.resolve(false),
    rfPackRefusal: () => null,
    thermalPackRefusal,
    evidenceJobPackRefusal,
    detectPackRefusal,
    walkTrackPackRefusal,
    detectQueue: { start: detectStart, gpuBusy, photoStarting },
    laneSphere: () => null,
    inspectorQueue: { start: laneStart },
    INSPECTOR_QUEUED: 'waits',
    VIDEOS,
    videoQueue: { start: videoStart },
    videoStartAnswer,
    // the add-on gates, with no add-on installed
    depthBandRefusal,
    groundGate,
    liftRefusal,
    readGroundAddon: () => Promise.resolve(null),
    installedAddon: () => Promise.resolve(null),
  }) as (req: IpcRequest<'jobs:start'>) => Promise<{ ok: boolean; error?: string }>;
  return { handle, start, detectStart, findPack, photoStarting, laneStart, videoStart };
}

describe('jobs:start add-on gates', () => {
  const banded = {
    schema: 'aio.pccleanup/1',
    layerId: 'cloud',
    regions: [{ id: 'r', depth: { near: 1, far: 9 } }],
  };

  it('refuses a save or an export of depth bands on a pack that cannot read them', async () => {
    const t = jobsStart('0.34.0', 'failed');
    for (const req of [
      {
        pipeline: 'pointcloud.clean' as const,
        project: 'synthetic',
        params: { mode: 'save', recipe: banded },
      },
      {
        pipeline: 'survey.export' as const,
        project: 'synthetic',
        params: { what: 'cloud', cleanup: banded },
      },
    ]) {
      expect(await t.handle(req)).toEqual({
        ok: false,
        error:
          'This cleanup has regions from Classify on point cloud, which need processing tools 0.35.0 or later (these are 0.34.0). Update them in Settings, Processing tools.',
      });
    }
    expect(t.start).not.toHaveBeenCalled();
    const fresh = jobsStart('0.35.0', 'failed');
    expect(
      await fresh.handle({
        pipeline: 'pointcloud.clean',
        project: 'synthetic',
        params: { mode: 'save', recipe: banded },
      }),
    ).toEqual({ ok: true });
  });

  it('refuses ground and lifting without their add-ons', async () => {
    const t = jobsStart('0.35.0', 'failed');
    expect(
      await t.handle({
        pipeline: 'pointcloud.clean',
        project: 'synthetic',
        params: { mode: 'noise', ground: { cell: 1 } },
      }),
    ).toEqual({ ok: false, error: GROUND_ADDON_MISSING });
    expect(
      await t.handle({ pipeline: 'segment.lift', project: 'synthetic', params: {} }),
    ).toMatchObject({ ok: false, error: /Install the Segmentation add-on/ });
    expect(t.start).not.toHaveBeenCalled();
  });
});

describe('jobs:start resume feature gate', () => {
  it.each(['failed', 'cancelled', 'interrupted'] as const)(
    'refuses resuming %s evidence jobs on the unrepaired pack',
    async (status) => {
      const t = jobsStart('0.13.0', status);
      expect(await t.handle({ resume: 'saved-evidence' })).toEqual({
        ok: false,
        error: evidencePackRefusal('model.evidence', '0.13.0', {
          params: {},
          packVersion: '0.13.1',
        }),
      });
      expect(t.start).not.toHaveBeenCalled();
    },
  );

  it.each(['0.13.1', '0.15.0', '0.16.0', 'dev'])(
    'allows the saved evidence pipeline to resume on pack %s',
    async (version) => {
      const t = jobsStart(version, 'failed');
      expect(await t.handle({ resume: 'saved-evidence' })).toEqual({ ok: true });
      expect(t.findPack).toHaveBeenCalledOnce();
      expect(t.start).toHaveBeenCalledWith({ resume: 'saved-evidence' });
    },
  );

  it('refuses new component evidence and drawing-free enhanced resumes on an older pack', async () => {
    const fresh = jobsStart('0.15.0', 'failed');
    const req = { pipeline: 'model.evidence' as const, project: 'synthetic', params: {} };
    expect(await fresh.handle(req)).toMatchObject({ ok: false });
    expect(fresh.start).not.toHaveBeenCalled();
    const resumed = jobsStart('0.15.0', 'failed', {
      params: { clouds: [{ layer: 'scan' }] },
      packVersion: '0.16.0',
    });
    expect(await resumed.handle({ resume: 'saved-evidence' })).toMatchObject({ ok: false });
    expect(resumed.start).not.toHaveBeenCalled();
  });

  it('refuses thermal.decode on a pack below 0.22.0 with the update text', async () => {
    const req = {
      pipeline: 'thermal.decode' as const,
      project: 'synthetic',
      params: { layerId: 'ph' },
    };
    const old = jobsStart('0.20.0', 'failed');
    expect(await old.handle(req)).toEqual({
      ok: false,
      error: thermalPackRefusal('thermal.decode', '0.20.0'),
    });
    expect(old.start).not.toHaveBeenCalled();
    const current = jobsStart('0.22.0', 'failed');
    expect(await current.handle(req)).toEqual({ ok: true });
  });

  it('refuses flyability.import on a pack below 0.37.0, the new minimum', async () => {
    const req = { pipeline: 'flyability.import' as const, project: 'synthetic', params: {} };
    // 0.31.0 to 0.36.x ran the import before 29 Nov 2026 and are refused now, with the version
    for (const v of ['0.30.0', '0.33.0', '0.36.0']) {
      const old = jobsStart(v, 'failed');
      const answer = await old.handle(req);
      expect(answer).toEqual({ ok: false, error: flyabilityPackRefusal('flyability.import', v) });
      expect(JSON.stringify(answer)).toContain(`0.37.0 or later (these are ${v})`);
      expect(old.start).not.toHaveBeenCalled();
      expect(old.laneStart).not.toHaveBeenCalled();
    }
    const current = jobsStart('0.37.0', 'failed');
    expect(await current.handle(req)).toEqual({ ok: true });
    // through the one-at-a-time Inspector lane, a resume too; a waiting one says so
    expect(current.laneStart).toHaveBeenCalledWith(req);
    expect(current.start).not.toHaveBeenCalled();
    current.laneStart.mockResolvedValueOnce({ ok: true, queued: true });
    expect(await current.handle(req)).toEqual({ ok: false, error: 'waits' });
    const resumed = jobsStart('0.37.0', 'failed', {
      params: {},
      packVersion: '0.33.0',
      pipeline: 'flyability.import',
    });
    await resumed.handle({ resume: 'saved-evidence' });
    expect(resumed.laneStart).toHaveBeenCalledWith({ resume: 'saved-evidence' });
  });

  it('sends a copy job of flight videos, new or resumed, through the video lane, which can answer that it runs', async () => {
    const req = { pipeline: 'flyability.videos' as const, project: 'synthetic', params: {} };
    const t = jobsStart('0.37.0', 'cancelled', {
      params: {},
      packVersion: '0.37.0',
      pipeline: 'flyability.videos',
    });
    expect(await t.handle(req)).toEqual({ ok: true, job: copyJob });
    expect(t.videoStart).toHaveBeenCalledWith(req);
    await t.handle({ resume: 'saved-evidence' });
    expect(t.videoStart).toHaveBeenCalledWith({ resume: 'saved-evidence' });
    expect(t.start).not.toHaveBeenCalled();
    t.videoStart.mockResolvedValueOnce({ ok: true, already: 'running' });
    expect(await t.handle(req)).toEqual({ ok: false, error: VIDEOS_RUNNING });
  });

  it('refuses thermal.hotspots on a pack below 0.32.0 with the update text', async () => {
    const req = {
      pipeline: 'thermal.hotspots' as const,
      project: 'synthetic',
      params: { layerId: 'ph', rule: 'delta', thresholdC: 4 },
    };
    const old = jobsStart('0.31.0', 'failed');
    expect(await old.handle(req)).toEqual({
      ok: false,
      error: thermalPackRefusal('thermal.hotspots', '0.31.0'),
    });
    expect(old.start).not.toHaveBeenCalled();
    const current = jobsStart('0.32.0', 'failed');
    expect(await current.handle(req)).toEqual({ ok: true });
  });

  it('refuses detect.vlm on processing tools below 0.28.0 before the detector queue', async () => {
    const req = { pipeline: 'detect.vlm' as const, project: 'synthetic', params: {} };
    const old = jobsStart('0.27.0', 'failed');
    expect(await old.handle(req)).toEqual({
      ok: false,
      error: detectPackRefusal('detect.vlm', '0.27.0'),
    });
    expect(old.detectStart).not.toHaveBeenCalled();
    const current = jobsStart('0.28.0', 'failed');
    expect(await current.handle(req)).toEqual({ ok: true });
    expect(current.detectStart).toHaveBeenCalledWith(req);
  });

  it('refuses detect.vlm over walk frames below 0.35.0, new or resumed; photos run as before', async () => {
    const frames = {
      run: 'run-a1',
      layer: 'walk-1',
      photos: [],
      frames: [{ layer: 'walk-1', t: 1 }],
    };
    const req = { pipeline: 'detect.vlm' as const, project: 'synthetic', params: frames };
    const old = jobsStart('0.34.0', 'failed');
    expect(await old.handle(req)).toEqual({
      ok: false,
      error: detectPackRefusal('detect.vlm', '0.34.0', frames),
    });
    expect(old.detectStart).not.toHaveBeenCalled();
    const photos = { ...req, params: { run: 'run-a2', layer: 'photos-1', photos: ['p1'] } };
    expect(await old.handle(photos)).toEqual({ ok: true });
    const resumed = jobsStart('0.34.0', 'interrupted', {
      params: frames,
      packVersion: '0.35.0',
      pipeline: 'detect.vlm',
    });
    expect(await resumed.handle({ resume: 'saved-evidence' })).toEqual({
      ok: false,
      error: detectPackRefusal('detect.vlm', '0.34.0', frames),
    });
    expect(resumed.detectStart).not.toHaveBeenCalled();
    const current = jobsStart('0.35.0', 'failed');
    expect(await current.handle(req)).toEqual({ ok: true });
    expect(current.detectStart).toHaveBeenCalledWith(req);
  });

  it('refuses walk.track on processing tools below 0.35.0', async () => {
    const req = {
      pipeline: 'walk.track' as const,
      project: 'synthetic',
      params: { pass: 'detections/model-r1.json' },
    };
    const old = jobsStart('0.34.0', 'failed');
    expect(await old.handle(req)).toEqual({
      ok: false,
      error: walkTrackPackRefusal('walk.track', '0.34.0'),
    });
    expect(old.start).not.toHaveBeenCalled();
    const current = jobsStart('0.35.0', 'failed');
    expect(await current.handle(req)).toEqual({ ok: true });
    expect(current.start).toHaveBeenCalledWith(req);
  });

  it('refuses a photo job while a detector run holds the graphics card', async () => {
    const busy = (p: string) => (p === 'photo.align' ? en['detect.preset.gpuBusy'] : null);
    const t = jobsStart('0.23.0', 'failed', undefined, busy);
    const req = { pipeline: 'photo.align' as const, project: 'synthetic', params: {} };
    expect(await t.handle(req)).toEqual({ ok: false, error: en['detect.preset.gpuBusy'] });
    expect(t.start).not.toHaveBeenCalled();
    expect(t.photoStarting).not.toHaveBeenCalled();
    const other = { pipeline: 'walk.process' as const, project: 'synthetic', params: {} };
    expect(await t.handle(other)).toEqual({ ok: true });
  });

  it('stops a model kept warm after a local ask before a job that is let through starts', async () => {
    const t = jobsStart('0.23.0', 'failed');
    const req = { pipeline: 'photo.align' as const, project: 'synthetic', params: {} };
    expect(await t.handle(req)).toEqual({ ok: true });
    expect(t.photoStarting).toHaveBeenCalledWith('photo.align');
    expect(t.photoStarting.mock.invocationCallOrder[0]).toBeLessThan(
      t.start.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('allows new component evidence on the component-processing pack', async () => {
    const fresh = jobsStart('0.16.0', 'failed');
    const req = { pipeline: 'model.evidence' as const, project: 'synthetic', params: {} };
    expect(await fresh.handle(req)).toEqual({ ok: true });
    expect(fresh.start).toHaveBeenCalledWith(req);
  });

  it('recognizes a prerelease drawing-free component checkpoint independently of its pack label', async () => {
    const project = await mkdtemp(join(tmpdir(), 'evidence-checkpoint-gate-'));
    try {
      const folder = join(project, 'jobs', 'saved-evidence');
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, 'job.json'),
        JSON.stringify({ pipeline: 'model.evidence', pipelineVersion: 'components/7' }),
      );
      const old = jobsStart('0.15.0', 'interrupted', {
        params: { clouds: [{ layer: 'scan' }] },
        packVersion: '0.14.0',
        project,
      });
      expect(await old.handle({ resume: 'saved-evidence' })).toMatchObject({ ok: false });
      expect(old.start).not.toHaveBeenCalled();
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  ipc,
  ipcEvents,
  JobLive,
  JobRecord,
  newJobId,
  PipelineAddonManifest,
  PipelinePackManifest,
  PIPELINES,
  pipelineParams,
  type JobRecord as JobRecordT,
} from './index';

const record: JobRecordT = {
  id: '20261004-101500-aik-cameras-a1b2',
  pipeline: 'aik.cameras',
  project: 'E:/Stratlas Data/projects/ebsm',
  params: { photos: 'E:/raw' },
  status: 'running',
  progress: 0.4,
  steps: [{ name: 'scan', title: 'Read photo metadata', state: 'done' }],
  artifacts: [],
  createdAt: '2026-10-04T10:15:00.000Z',
  updatedAt: '2026-10-04T10:15:02.000Z',
};

describe('pipeline params', () => {
  it('flyability.import params parse and refuse unknown keys', () => {
    const valid = {
      src: 'E:/exports/inspection',
      inspections: [{ id: 'i1', flights: ['f1'] }, { id: 'i2' }],
      severityModel: {
        id: 'sev',
        name: 'Sev',
        levels: [{ value: 1, label: 'Low', color: '#00ff00', criteria: 'c' }],
      },
      catalogueId: 'cat',
    };
    const params = pipelineParams('flyability.import');
    expect(params.safeParse(valid).success).toBe(true);
    expect(params.safeParse({ ...valid, extra: 1 }).success).toBe(false);
    expect(params.safeParse({ ...valid, inspections: [] }).success).toBe(false);
  });

  it('flyability.videos params name the export and its inspections', () => {
    const params = pipelineParams('flyability.videos');
    expect(params.safeParse({ src: 'E:/exports/inspection', inspections: ['i1'] }).success).toBe(
      true,
    );
    expect(params.safeParse({ src: 'E:/exports/inspection', inspections: [] }).success).toBe(false);
    expect(
      params.safeParse({ src: 'E:/exports/inspection', inspections: ['i1'], extra: 1 }).success,
    ).toBe(false);
  });

  it('accepts the cameras params the app sends and refuses unknown keys', () => {
    const p = pipelineParams('aik.cameras');
    expect(
      p.safeParse({ photos: 'C:/raw', origin: [29.02, 48.13, 31.7], longEdge: 2560 }).success,
    ).toBe(true);
    expect(p.safeParse({ photos: 'C:/raw', bogus: 1 }).success).toBe(false);
    expect(p.safeParse({ photos: 'C:/raw', origin: [95, 0, 0] }).success).toBe(false);
  });

  it('keeps outputs inside the project', () => {
    const p = pipelineParams('aik.records');
    expect(p.safeParse({ out: 'records.json' }).success).toBe(true);
    expect(p.safeParse({ out: '../escape.json' }).success).toBe(false);
    expect(p.safeParse({ out: 'C:/abs.json' }).success).toBe(false);
  });

  it('takes a volumetric build as surveys with a DSM or a point cloud each', () => {
    const p = pipelineParams('volumetric.build');
    const dsm = { date: '2026-01-01', dsm: 'D:/s/e1_dsm.tif', ortho: 'D:/s/e1_ortho.tif' };
    const cloud = { date: '2026-01-10', cloud: 'D:/s/e2.laz' };
    expect(p.safeParse({ config: { epochs: [dsm, cloud] } }).success).toBe(true);
    expect(p.safeParse({ job: 'volumetric/job.json' }).success).toBe(true);
    expect(p.safeParse({}).success).toBe(true);
    expect(p.safeParse({ config: { epochs: [] } }).success).toBe(false);
    expect(p.safeParse({ config: { epochs: [dsm, cloud, dsm] } }).success).toBe(false);
    expect(p.safeParse({ config: { epochs: [{ date: '2026-01-01' }] } }).success).toBe(false);
    expect(p.safeParse({ config: { epochs: [{ ...dsm, cloud: 'D:/s/e1.laz' }] } }).success).toBe(
      false,
    );
    expect(p.safeParse({ config: { epochs: [{ ...dsm, date: '1 Jan' }] } }).success).toBe(false);
    expect(p.safeParse({ config: { epochs: [dsm] }, out: 'x' }).success).toBe(false);
  });

  it('lists every pipeline with a title', () => {
    expect(PIPELINES.map((p) => p.name)).toEqual([
      'aik.cameras',
      'aik.project',
      'aik.records',
      'volumetric.process',
      'volumetric.build',
      'pointcloud.to_copc',
      'inspection.run',
      'road.build',
      'system.selftest',
      'change.raster',
      'change.surface',
      'change.cloud',
      'change.mesh',
      'change.frames',
      'change.lineup',
      'drawing.import',
      'model.fit_cloud',
      'photo.align',
      'photo.georef',
      'photo.products',
      'opf.import',
      'opf.export',
      'bentley.import',
      'flyability.import',
      'flyability.videos',
      'tiles.mesh',
      'tiles.cloud',
      'packs.imagery',
      'packs.terrain',
      'survey.prepare',
      'survey.compare',
      'survey.overlay',
      'survey.section',
      'survey.export',
      'survey.qa',
      'survey.cleanup',
      'design.import',
      'geo.calibration',
      'hydro.flood',
      'hydro.flow',
      'hydro.rainfall',
      'haul.analyse',
      'walk.process',
      'pano.stitch',
      'model.evidence',
      'pointcloud.clean',
      'segment.lift',
      'telecom.antennas',
      'telecom.flag',
      'rf.coverage',
      'thermal.decode',
      'thermal.hotspots',
      'detect.vlm',
      'walk.track',
    ]);
    for (const p of PIPELINES) expect(p.title.length).toBeGreaterThan(3);
  });

  it('knows the change.lineup pipeline and its params', () => {
    expect(PIPELINES.find((x) => x.name === 'change.lineup')?.title).toBe('Line up dates');
    const p = pipelineParams('change.lineup');
    expect(p.safeParse({ keep: 'd1', move: 'd2' }).success).toBe(true);
    expect(
      p.safeParse({ keep: 'd1', move: 'd2', layerKeep: 'ortho-d1', layerMove: 'dsm-d2' }).success,
    ).toBe(true);
    expect(p.safeParse({ keep: 'd1' }).success).toBe(false);
    expect(p.safeParse({ keep: 'd1', move: 'd1' }).success).toBe(false);
    expect(p.safeParse({ keep: 'd1', move: 'd2', maxShiftPx: 2 }).success).toBe(false);
  });

  it('takes the road builder inputs: one ortho or several blocks, units along the road or a grid', () => {
    const p = pipelineParams('road.build');
    expect(p.safeParse({ centreline: 'road/centreline-drawn.geojson' }).success).toBe(true);
    expect(
      p.safeParse({
        centreline: 'C:/raw/cl.dxf',
        centrelineEpsg: 32638,
        ortho: ['C:/raw/b1.tif', 'C:/raw/b2.tif'],
        defects: 'C:/raw/defects.shp',
        units: 'grid',
        unitLength: 15,
        gridOrigin: [787313.5, 3254469.2],
      }).success,
    ).toBe(true);
    expect(p.safeParse({}).success).toBe(false);
    expect(p.safeParse({ centreline: 'x', units: 'hex' }).success).toBe(false);
    expect(p.safeParse({ centreline: 'x', laneWidth: 12 }).success).toBe(false);
  });
});

describe('job ids, records and events', () => {
  it('makes ids the Python runtime accepts', () => {
    // The stamp is the workstation's local time, so the instant is built in local time: an
    // instant in UTC falls on another day east of UTC+13 (Kiritimati) or west of UTC-10.
    const id = newJobId('volumetric.process', new Date(2026, 9, 4, 10, 15, 0), () => 0.5);
    expect(id).toMatch(/^20261004-101500-volumetric-process-[0-9a-z]{4}$/);
    expect(id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/);
  });

  it('keeps a job failure code', () => {
    const failed = {
      ...record,
      status: 'failed',
      failure: { code: 'misaligned', data: { shiftM: 2.01 } },
    };
    expect(JobRecord.parse(failed).failure).toEqual({ code: 'misaligned', data: { shiftM: 2.01 } });
    expect(JobRecord.parse(record).failure).toBeUndefined();
    expect(
      JobRecord.safeParse({ ...failed, failure: { code: 'Bad Code', data: {} } }).success,
    ).toBe(false);
  });

  it('a job record carries live progress and its start, both optional', () => {
    const live = {
      detail: { label: 'Matching photos', done: 4210, total: 12467, unit: 'pairs' },
      stepStartedAt: '2026-10-19T10:01:00.000Z',
      lastActivityAt: '2026-10-19T10:05:00.000Z',
      etaSeconds: 720,
    };
    const parsed = JobRecord.parse({ ...record, startedAt: '2026-10-19T10:00:00.000Z', live });
    expect(parsed.live?.detail?.total).toBe(12467);
    expect(parsed.startedAt).toBe('2026-10-19T10:00:00.000Z');
    expect(JobRecord.parse(record).live).toBeUndefined();
  });

  it('refuses a bad live object', () => {
    expect(JobLive.safeParse({ etaSeconds: -1 }).success).toBe(false);
    expect(JobLive.safeParse({ detail: { label: '' } }).success).toBe(false);
    expect(JobLive.safeParse({ detail: { label: 'x', done: 1.5 } }).success).toBe(false);
  });

  it('validates a job record and the jobs:event union', () => {
    expect(JobRecord.safeParse(record).success).toBe(true);
    expect(ipcEvents['jobs:event'].safeParse({ type: 'update', job: record }).success).toBe(true);
    expect(
      ipcEvents['jobs:event'].safeParse({
        type: 'log',
        jobId: record.id,
        line: { time: record.createdAt, level: 'info', message: 'hi' },
      }).success,
    ).toBe(true);
  });

  it('starts a job or resumes one, nothing else', () => {
    const start = ipc['jobs:start'].request;
    expect(
      start.safeParse({ pipeline: 'aik.cameras', project: 'E:/p', params: { photos: 'x' } })
        .success,
    ).toBe(true);
    expect(start.safeParse({ resume: record.id }).success).toBe(true);
    expect(start.safeParse({ resume: '../x' }).success).toBe(false);
    expect(start.safeParse({ pipeline: 'rm -rf', project: 'E:/p', params: {} }).success).toBe(
      false,
    );
  });

  it('reads a pipeline pack manifest', () => {
    const m = PipelinePackManifest.safeParse({
      schema: 'aio.pipeline-pack/1',
      version: '0.1.0',
      protocol: 'aio.pipelines/1',
      python: { version: '3.13.7', build: '20260924', executable: 'python/python.exe' },
      platform: 'win32-x64',
      createdAt: '2026-10-04T10:00:00Z',
      pipelines: [{ name: 'aik.cameras', title: 'Cameras from photos' }],
      files: { 'python/python.exe': { size: 10, sha256: 'a'.repeat(64) } },
    });
    expect(m.success).toBe(true);
  });

  it('reads a GPU add-on manifest, and refuses a pack manifest or another kind in its place', () => {
    const addon = {
      schema: 'aio.pipeline-addon/1',
      kind: 'gpu-cuda',
      version: '0.1.0',
      packRange: '>=0.5.0 <0.6.0',
      python: '3.13',
      platform: 'win32-x64',
      runtime: { cuda: '12.9', minDriver: '528.33' },
      createdAt: '2026-10-11T10:00:00Z',
      packages: [{ name: 'cupy-cuda12x', version: '14.2.0', license: 'MIT' }],
      files: { 'site/cupy/__init__.py': { size: 10, sha256: 'a'.repeat(64) } },
    };
    expect(PipelineAddonManifest.safeParse(addon).success).toBe(true);
    expect(PipelineAddonManifest.safeParse({ ...addon, packages: undefined }).success).toBe(true);
    expect(PipelineAddonManifest.safeParse({ ...addon, kind: 'gpu-metal' }).success).toBe(false);
    expect(
      PipelineAddonManifest.safeParse({ ...addon, schema: 'aio.pipeline-pack/1' }).success,
    ).toBe(false);
    expect(PipelinePackManifest.safeParse(addon).success).toBe(false);
  });
});

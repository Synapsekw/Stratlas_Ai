// @vitest-environment jsdom
// The volumetric report's run on the hidden house page: the editor's model kind publishes the
// model and lays nothing out; the PDF kind lays out the pages the text file turns on, one per
// printed page of the plan, with the person's edits read from `report/volumetric.json` (a `user`
// part as written, a `template` part generated again from the figures); without pictures the
// exports refuse and the model kind carries on. The model's input keeps every pile (one never
// computed too), names the overlapping pairs and carries each pile's profile, sampled against the
// date the model compares with.
import {
  pagePlan,
  savedFileRevision,
  type VolumetricModel,
  type VolumetricPileProfile,
} from '@aio/project/export';
import type {
  ProjectManifest,
  ReportTextFile,
  ReportViewsFrame,
  SiteMaterial,
  SurveyMeasurement,
} from '@aio/schema';
import { t } from '@aio/ui';
import { describe, expect, it, vi } from 'vitest';
import type { ReportSurveyData, SurveyFiles, SurveyReader } from '../house/surveyData';
import { isVolumetricKind, runVolumetric, volumetricInputOf, type VolumetricRun } from './run';

const square = (e: number, side = 10): [number, number][] => [
  [e, 0],
  [e + side, 0],
  [e + side, side],
  [e, side],
];

const CAPTURES = [
  { id: 'c1', label: 'Survey 1', date: '2026-09-03' },
  { id: 'c2', label: 'Survey 2', date: '2026-10-01' },
];

const sand: SiteMaterial = {
  id: 'sand',
  name: 'Sand',
  densityTPerM3: 1.6,
  densityHistory: [
    { fromCapture: 'c1', tPerM3: 1.5 },
    { fromCapture: 'c2', tPerM3: 1.6 },
  ],
};

const measurement = (i: number): SurveyMeasurement => ({
  id: `m${String(i)}`,
  family: 'polygon',
  tool: 'volume',
  label: `P${String(i + 1)}`,
  points: [
    [0, 0, 0],
    [10, 0, 0],
    [10, 10, 0],
  ],
  items: [{ id: 'i1', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
  results: [],
  scope: { kind: 'site' },
  createdAt: '2026-10-16T00:00:00Z',
});

const PILES = 3;

function files(): SurveyFiles {
  return {
    manifest: {
      name: 'Demo yard',
      customer: 'A customer',
      captures: CAPTURES,
      crs: { epsg: 32632 },
    } as unknown as ProjectManifest,
    measurements: Array.from({ length: PILES }, (_, i) => measurement(i)),
    surfaces: [{ id: 's2', capture: 'c2', cellM: 0.25, source: { kind: 'dsm' } }],
    settings: { materials: [sand] },
    kit: { densityTPerM3: 1.8, names: {} },
  } as unknown as SurveyFiles;
}

function survey(): ReportSurveyData {
  return {
    basis: { crs: 'EPSG:32632' },
    captures: CAPTURES,
    volumes: {
      inventory: [],
      piles: Array.from({ length: PILES }, (_, i) => ({
        id: `m${String(i)}`,
        ref: `M${String(i + 1)}`,
        label: `P${String(i + 1)}`,
        folder: null,
        // the first pile is the kit's, carrying its site-wide density
        material: i === 0 ? { id: 'kit', name: 'Stockpile', densityTPerM3: 1.8 } : sand,
        base: 'Lowest point on the outline',
        carried: null,
        rows: CAPTURES.map((c, k) => ({
          capture: c.id,
          date: c.date,
          label: c.label,
          valueM3: 100 * (i + 1) + k * 10,
          changeM3: null,
          tonnes: null,
          status: 'ok',
          stale: false,
          latest: k === 1,
        })),
        outline: square(20 * i, 12),
        // the first date has its own (smaller) outline
        outlines: { c1: square(20 * i, 10), c2: square(20 * i, 12) },
      })),
    },
  } as unknown as ReportSurveyData;
}

const FRAME: ReportViewsFrame = {
  schema: 'aio.report-views/1',
  extent: [0, 0, 100, 100],
  widthPx: 1000,
  heightPx: 1000,
  mPerPx: 0.1,
  views: [
    { name: 'photo-c1', kind: 'photo', capture: 'c1', file: 'photo-c1.jpg' },
    { name: 'photo-c2', kind: 'photo', capture: 'c2', file: 'photo-c2.jpg' },
  ],
  markers3d: {},
  fingerprint: 'f',
};

const TEXT: ReportTextFile = {
  schema: 'aio.report-text/1',
  report: 'volumetric',
  parts: {
    summary: {
      versions: [{ text: 'Our own words.', source: 'user', createdAt: '2026-10-20T00:00:00Z' }],
    },
    method: {
      versions: [
        { text: 'A stale method note.', source: 'template', createdAt: '2026-10-20T00:00:00Z' },
      ],
    },
  },
  pileNotes: {
    m2: {
      versions: [{ text: 'Being loaded out.', source: 'user', createdAt: '2026-10-20T00:00:00Z' }],
    },
  },
  pages: { change: false },
};

function reader(over: { text?: unknown; frame?: unknown } = {}): SurveyReader {
  const store: Record<string, unknown> = {
    'report/volumetric.json': 'text' in over ? over.text : TEXT,
    'report/views/volumetric/frame.json': 'frame' in over ? over.frame : FRAME,
  };
  return {
    json: (path) => Promise.resolve(store[path] ?? null),
    text: () => Promise.resolve(null),
    bytes: () => Promise.resolve(null),
  };
}

type Published = Record<string, unknown>;

function harness(kind: VolumetricRun['kind'], over: Partial<VolumetricRun> = {}) {
  let state: Published = {};
  const root = document.createElement('div');
  const build = vi.fn(() => Promise.resolve(survey()));
  const run: VolumetricRun = {
    kind,
    read: reader(),
    files: files(),
    build,
    compare: null,
    companyName: 'Our company',
    pictureUrl: (path) => `aio://p/${path}`,
    root,
    set: (patch) => {
      state = { ...state, ...patch };
    },
    settle: () => Promise.resolve(),
    ...over,
  };
  return { run, root, build, state: () => state };
}

describe('the volumetric report kinds', () => {
  it('knows its three kinds and nothing else', () => {
    expect(isVolumetricKind('volumetric-pdf')).toBe(true);
    expect(isVolumetricKind('volumetric-html')).toBe(true);
    expect(isVolumetricKind('volumetric-model')).toBe(true);
    expect(isVolumetricKind('survey')).toBe(false);
    expect(isVolumetricKind(null)).toBe(false);
  });
});

describe("the model's input from the app's figures", () => {
  it('takes each date on its own outline, with its density on that date', () => {
    const input = volumetricInputOf(files(), survey(), { compareWith: null, frame: null });
    expect(input.piles).toHaveLength(PILES);
    const [kit, own] = input.piles;
    expect(kit?.material).toEqual({ id: 'kit', name: 'Stockpile' });
    // the kit's site-wide density on every date
    expect(kit?.dates.map((d) => d.densityTPerM3)).toEqual([1.8, 1.8]);
    // the material's density on each date (`densityOn`: its history by date)
    expect(own?.dates.map((d) => d.densityTPerM3)).toEqual([1.5, 1.6]);
    expect(own?.dates.map((d) => d.outline)).toEqual([square(20, 10), square(20, 12)]);
    expect(own?.dates.map((d) => d.areaM2)).toEqual([100, 144]);
    expect(own?.dates.map((d) => d.volumeM3)).toEqual([200, 210]);
    expect(input.method).toEqual({ cellM: 0.25, gsdCm: null, siteDensityTPerM3: 1.8 });
    expect(input.project).toEqual({
      name: 'Demo yard',
      customer: 'A customer',
      site: null,
      crs: 'EPSG:32632',
    });
  });

  it("reads a date's area and survey error from the pile's own current result", () => {
    const f = files();
    const m = f.measurements[1];
    if (!m) throw new Error('no measurement');
    const res = (item: string, area: number, pm: number) =>
      ({
        item,
        toCapture: 'c2',
        status: 'ok',
        areaM2: area,
        netM3: 210,
        uncertainty: { plusMinusM3: pm },
      }) as unknown as SurveyMeasurement['results'][number];
    m.items = [...m.items, { id: 'i2', from: { kind: 'smart' }, to: { kind: 'current' } } as never];
    // another item's row, and a superseded per-date row of the pile's own item
    m.series = [res('i2', 999, 9), res('i1', 111, 1)];
    m.results = [res('i1', 150, 5)];
    const input = volumetricInputOf(f, survey(), { compareWith: null, frame: null });
    const d = input.piles[1]?.dates[1];
    expect(d?.areaM2).toBe(150);
    expect(d?.plusMinusM3).toBe(5);
    // a stale date falls back to the outline's area
    const s = survey();
    const row = s.volumes.piles[1]?.rows[1];
    if (row) row.stale = true;
    expect(
      volumetricInputOf(f, s, { compareWith: null, frame: null }).piles[1]?.dates[1]?.areaM2,
    ).toBe(144);
  });

  it("names each pile's base from its measurement's base spec, by the picker's name", () => {
    const f = files();
    const [a, b, c] = f.measurements;
    if (!a || !b || !c) throw new Error('no measurements');
    b.items = [{ id: 'i1', from: { kind: 'previous' }, to: { kind: 'current' } } as never];
    // a figure carried over from the kit is named by the kit base it was computed on
    c.results = [
      {
        item: 'i1',
        toCapture: 'c2',
        status: 'ok',
        netM3: 1,
        carried: { from: 'kit', base: 'plane', pile: 'p3', epoch: 'c2' },
      } as unknown as SurveyMeasurement['results'][number],
    ];
    const input = volumetricInputOf(f, survey(), { compareWith: null, frame: null });
    expect(input.piles.map((p) => p.base)).toEqual([
      t('base.smart'),
      'Previous survey',
      t('base.plane'),
    ]);
  });

  it('says of a pile moved to the new calculation that it waits, until a person accepts', () => {
    const f = files();
    const [a] = f.measurements;
    if (!a) throw new Error('no pile');
    const moved = {
      from: 'kit' as const,
      changedAt: '2026-12-05T00:00:00.000Z',
      rows: [{ item: a.items[0]?.id ?? '', capture: 'c2', netM3: 9, base: 'tin', cellM: 0.1 }],
    };
    a.methodReview = moved;
    const base = () =>
      volumetricInputOf(f, survey(), { compareWith: null, frame: null }).piles[0]?.base;
    const pending = () =>
      volumetricInputOf(f, survey(), { compareWith: null, frame: null }).piles[0]?.pendingBase;
    expect(base()).toBe('Toe surface (new calculation, waiting for review)');
    expect(pending()).toBe('Toe surface');
    a.methodReview = { ...moved, acceptedAt: '2026-12-06T00:00:00.000Z' };
    expect(base()).toBe('Toe surface');
    expect(pending()).toBeUndefined();
  });

  it('leaves out a stale date', () => {
    const s = survey();
    const row = s.volumes.piles[1]?.rows[0];
    if (row) row.stale = true;
    const input = volumetricInputOf(files(), s, { compareWith: null, frame: null });
    expect(input.piles[1]?.dates[0]?.volumeM3).toBeNull();
  });

  it("carries each date's peak height, none on a stale date or a date without one", () => {
    const s = survey();
    const pile = s.volumes.piles[1];
    if (pile) pile.peaks = { c1: 3.25, c2: 4.5 };
    const row = s.volumes.piles[1]?.rows[0];
    if (row) row.stale = true;
    const input = volumetricInputOf(files(), s, { compareWith: null, frame: null });
    expect(input.piles[1]?.dates.map((d) => d.peakM)).toEqual([null, 4.5]);
    expect(input.piles[0]?.dates.map((d) => d.peakM)).toEqual([null, null]);
  });
});

/** A sampled profile, as `pileProfile` returns it. */
const PROFILE: VolumetricPileProfile = {
  a: [0, 5],
  b: [12, 5],
  lengthM: 12,
  series: [
    { kind: 'current', capture: 'c2', date: '2026-10-01', chainage: [0, 6, 12], z: [1, 4, 1] },
    { kind: 'earlier', capture: 'c1', date: '2026-09-03', chainage: [0, 6, 12], z: [1, 2, 1] },
    { kind: 'base', chainage: [0, 6, 12], z: [null, 1, null] },
  ],
  baseLevel: [1, 1],
  baseKind: 'own',
};

describe('every pile, overlaps and profiles in the input', () => {
  it('keeps a pile that was never computed, with its outline and a real area on each date', () => {
    const s = survey();
    const never = s.volumes.piles[2];
    if (!never) throw new Error('no pile');
    // no figure on any date
    never.rows = never.rows.map((r) => ({ ...r, valueM3: null, status: 'missing' as const }));
    // and a pile the survey data has no rows for at all
    const bare = s.volumes.piles[1];
    if (bare) bare.rows = [];
    const input = volumetricInputOf(files(), s, { compareWith: null, frame: null });
    expect(input.piles).toHaveLength(PILES);
    for (const p of [input.piles[1], input.piles[2]]) {
      expect(p?.dates.map((d) => d.capture)).toEqual(['c1', 'c2']);
      expect(p?.dates.map((d) => d.volumeM3)).toEqual([null, null]);
      expect(p?.dates.map((d) => d.areaM2)).toEqual([100, 144]);
      expect(p?.dates.map((d) => d.peakM)).toEqual([null, null]);
    }
    expect(input.piles[2]?.dates.map((d) => d.outline)).toEqual([square(40, 10), square(40, 12)]);
    // the pile without rows has no density history to read, yet its material's density on each date
    expect(input.piles[1]?.dates.map((d) => d.densityTPerM3)).toEqual([1.5, 1.6]);
  });

  it('names two piles whose outlines share ground on the latest date, as the Volumes header does', () => {
    const at = (offsets: number[]) => {
      const s = survey();
      s.volumes.piles.forEach((p, i) => {
        // apart on the first date, where they are on the latest
        p.outlines = { c1: square(100 * i, 10), c2: square(offsets[i] ?? 0, 10) };
      });
      return volumetricInputOf(files(), s, { compareWith: null, frame: null }).overlaps;
    };
    // 60 % of the first two in common, the third far away
    expect(at([0, 4, 500])).toEqual([{ a: 'm0', b: 'm1' }]);
    // 30 % too: that ground is in the site total twice
    expect(at([0, 7, 500])).toEqual([{ a: 'm0', b: 'm1' }]);
    // piles that touch, or cross by a sliver, are neighbours
    expect(at([0, 10, 500])).toEqual([]);
    expect(at([0, 9.8, 500])).toEqual([]);
    // every pair once
    expect(at([0, 1, 2])).toHaveLength(3);
  });

  it("names the piles measured with another date's outlines, as the Volumes header does", () => {
    const f = files();
    const m = f.measurements[0];
    if (!m) throw new Error('no pile');
    const traced = { ...m, outlines: [{ capture: 'c1', points: m.points }] };
    const input = volumetricInputOf(
      { ...f, measurements: [traced, ...f.measurements.slice(1)] },
      survey(),
      { compareWith: null, frame: null },
    );
    expect(input.oldOutlines).toEqual([{ capture: 'c2', from: 'c1', piles: [m.id] }]);
  });

  it('reads the overlap on the newest date that has a figure', () => {
    const s = survey();
    s.volumes.piles.forEach((p, i) => {
      p.outlines = { c1: square(6 * i, 10), c2: square(100 * i, 10) };
      // nothing computed on the newest date
      const last = p.rows[1];
      if (last) last.valueM3 = null;
    });
    const input = volumetricInputOf(files(), s, { compareWith: null, frame: null });
    expect(input.overlaps).toEqual([
      { a: 'm0', b: 'm1' },
      { a: 'm1', b: 'm2' },
    ]);
  });

  it("carries each pile's profile, null for one that was not sampled", () => {
    const input = volumetricInputOf(files(), survey(), {
      compareWith: null,
      frame: null,
      profiles: { m0: PROFILE, m1: null },
    });
    expect(input.piles.map((p) => p.profile)).toEqual([PROFILE, null, null]);
    // without sampled profiles every pile has none
    const bare = volumetricInputOf(files(), survey(), { compareWith: null, frame: null });
    expect(bare.piles.map((p) => p.profile)).toEqual([null, null, null]);
  });
});

describe('the volumetric run', () => {
  const bytesOf = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

  it('refuses report text that is not the revision the export checked', async () => {
    const read = { ...reader(), bytes: () => Promise.resolve(bytesOf({ ...TEXT, later: true })) };
    const h = harness('volumetric-pdf', {
      read,
      textRevision: await savedFileRevision(bytesOf(TEXT)),
    });
    await expect(runVolumetric(h.run)).rejects.toThrow(/report text.*changed/i);
    expect(h.root.innerHTML).toBe('');
  });

  it('prints the checked bytes, not a later read of the text file', async () => {
    const paths: string[] = [];
    const read = {
      ...reader({ text: { ...TEXT, parts: {} } }),
      bytes: (path: string) => {
        paths.push(path);
        return Promise.resolve(bytesOf(TEXT));
      },
    };
    const h = harness('volumetric-pdf', {
      read,
      textRevision: await savedFileRevision(bytesOf(TEXT)),
    });
    await runVolumetric(h.run);
    expect(paths).toEqual(['report/volumetric.json']);
    expect(h.root.textContent).toContain('Our own words.');
  });

  it('publishes the model for the editor and lays nothing out', async () => {
    const h = harness('volumetric-model', { compare: 'c1' });
    await runVolumetric(h.run);
    const s = h.state();
    expect(s.state).toBe('ready');
    const model = s.model as VolumetricModel;
    expect(model.piles).toHaveLength(PILES);
    expect(model.compared?.id).toBe('c1');
    expect(model.frame).toEqual(FRAME);
    expect(h.root.innerHTML).toBe('');
    expect(h.build).toHaveBeenCalledOnce();
    // JSON safe: main reads it through JSON.stringify
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  it("gives the editor's model the profiles, sampled against the model's compared date", async () => {
    const pileProfiles = vi.fn(() => Promise.resolve({ m0: PROFILE, m1: null }));
    const withProfiles = () => Promise.resolve({ ...survey(), pileProfiles });
    // the editor's Compare with choice
    const h = harness('volumetric-model', { compare: 'c1', build: withProfiles });
    await runVolumetric(h.run);
    const model = h.state().model as VolumetricModel;
    expect(pileProfiles).toHaveBeenCalledOnce();
    expect(pileProfiles).toHaveBeenCalledWith('c2', 'c1');
    expect(model.piles.find((p) => p.id === 'm0')?.profile).toEqual(PROFILE);
    expect(model.piles.find((p) => p.id === 'm1')?.profile).toBeNull();
    expect(model.piles.find((p) => p.id === 'm2')?.profile).toBeNull();
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
    // a pick that is not an earlier date with figures: the date the model falls back to
    const other = vi.fn(() => Promise.resolve({}));
    const g = harness('volumetric-model', {
      compare: 'nope',
      build: () => Promise.resolve({ ...survey(), pileProfiles: other }),
    });
    await runVolumetric(g.run);
    expect(other).toHaveBeenCalledWith('c2', 'c1');
  });

  it('prints whether the two surveys agree in height, asked of the dates the model compares', async () => {
    const surveyHeights = vi.fn(() => Promise.resolve({ state: 'lean' as const }));
    const h = harness('volumetric-model', {
      compare: 'c1',
      build: () => Promise.resolve({ ...survey(), surveyHeights }),
    });
    await runVolumetric(h.run);
    expect(surveyHeights).toHaveBeenCalledExactlyOnceWith('c2', 'c1');
    expect((h.state().model as VolumetricModel).heights).toEqual({ state: 'lean' });
    // the printed page says it
    const pdf = harness('volumetric-pdf', {
      read: reader({ text: null }),
      build: () => Promise.resolve({ ...survey(), surveyHeights }),
    });
    await runVolumetric(pdf.run);
    expect(pdf.root.querySelector('.vr-c-heat-note')?.textContent).toContain('lean');
  });

  it('prints the report without profiles when sampling them fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness('volumetric-model', {
      build: () =>
        Promise.resolve({
          ...survey(),
          pileProfiles: () => Promise.reject(new Error('no surface')),
        }),
    });
    await runVolumetric(h.run);
    expect(h.state().state).toBe('ready');
    expect((h.state().model as VolumetricModel).piles.every((p) => p.profile === null)).toBe(true);
    warn.mockRestore();
  });

  it('gives the editor its model without pictures (the preview shows placeholders)', async () => {
    const h = harness('volumetric-model', { read: reader({ frame: null }) });
    await runVolumetric(h.run);
    expect(h.state().state).toBe('ready');
    expect((h.state().model as VolumetricModel).frame).toBeNull();
  });

  it('lays out the pages the text file turns on, one per printed page', async () => {
    const h = harness('volumetric-pdf');
    await runVolumetric(h.run);
    const s = h.state();
    expect(s.state).toBe('ready');
    const pages = h.root.querySelectorAll('.vr-page');
    expect(pages.length).toBeGreaterThan(0);
    expect(s.pages).toBe(pages.length);
    // page C is off in the text file
    const model = (await (async () => {
      const m = harness('volumetric-model');
      await runVolumetric(m.run);
      return m.state().model as VolumetricModel;
    })()) satisfies VolumetricModel;
    const plan = pagePlan(model, { cover: true, piles: true, change: false });
    expect(s.pages).toBe(plan.length);
    expect(h.root.innerHTML).toContain('aio://p/report/views/volumetric/photo-c2.jpg');
  });

  it("prints the person's edits and regenerates the parts that follow the figures", async () => {
    const h = harness('volumetric-pdf');
    await runVolumetric(h.run);
    const html = h.root.innerHTML;
    expect(html).toContain('Our own words.');
    expect(html).not.toContain('A stale method note.');
    expect(html).toContain('Being loaded out.');
  });

  it('compares with the date the text file names, not the query, for the exports', async () => {
    const two = survey();
    const h = harness('volumetric-pdf', {
      read: reader({ text: { ...TEXT, compareWith: 'c1' } }),
      build: () => Promise.resolve(two),
    });
    await runVolumetric(h.run);
    expect(h.state().state).toBe('ready');
  });

  it('refuses the exports without pictures', async () => {
    for (const kind of ['volumetric-pdf', 'volumetric-html'] as const) {
      const h = harness(kind, { read: reader({ frame: null }) });
      await expect(runVolumetric(h.run)).rejects.toThrow(t('vreport.error.noPictures'));
      expect(h.root.innerHTML).toBe('');
    }
  });

  it('refuses a project with no stockpile volumes', async () => {
    const h = harness('volumetric-pdf', { files: null });
    await expect(runVolumetric(h.run)).rejects.toThrow(t('vreport.error.notOffered'));
  });

  it('reads an unreadable text file as no edits', async () => {
    const h = harness('volumetric-pdf', { read: reader({ text: { schema: 'nope' } }) });
    await runVolumetric(h.run);
    expect(h.state().state).toBe('ready');
    expect(h.root.innerHTML).not.toContain('Our own words.');
  });
});

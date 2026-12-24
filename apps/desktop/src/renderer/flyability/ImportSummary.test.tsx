// @vitest-environment jsdom
import { ProjectManifest, type InspectorImportSummary } from '@aio/schema';
import { clearToasts, t, toastQueue } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  shell: {
    pkg: null as {
      header: {
        excludedLayers: string[];
        delivery?: { reportId: string; revision: number; omitted: string[]; clouds: boolean };
      };
    } | null,
    screen: 'issues',
    folded: true,
    go: vi.fn((screen: string) => {
      h.shell.screen = screen;
    }),
    toggleSidebar: vi.fn(() => Promise.resolve()),
  },
  chooseStrip: vi.fn(),
  copying: { copying: false, queued: false, percent: 0 },
  /** The inspections whose own copies are at work or wait (review C5); empty: all, as `copying` says. */
  only: null as string | null,
  retryVideos: vi.fn<(space: unknown) => Promise<boolean>>(() => Promise.resolve(true)),
}));
vi.mock('./videoRetry', () => ({
  useVideoCopying: () => (inspection: string | undefined) =>
    h.only === null || h.only === inspection
      ? h.copying
      : { copying: false, queued: false, percent: 0 },
  retryVideos: h.retryVideos,
}));
vi.mock('../shell', () => ({
  shell: { getState: () => h.shell },
  useShell: (pick: (s: typeof h.shell) => unknown) => pick(h.shell),
}));
vi.mock('../store', () => ({ isSidebarFolded: () => h.shell.folded }));
vi.mock('../layout/useApplyPreset', () => ({ chooseStrip: h.chooseStrip }));

import { activeSpace, setActiveSpace } from '../spaces/activeSpace';
import { setSpaceBusyProbe } from '../spaces/switchGuard';
import { ImportSummaryHost } from './ImportSummary';
import { closeImportSummary, importSummary, openImportSummary } from './summaryStore';

const INSP_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const INSP_B = 'bbbbbbbb-0000-4000-8000-000000000002';

const summary: InspectorImportSummary = {
  at: '2026-11-29T10:00:00Z',
  clouds: { flights: 6, merged: 1 },
  flightLines: 6,
  flights: [{ id: 'f-1', name: 'Flight 1', startedAt: '2026-11-20T08:00:00Z', durationS: 512 }],
  findings: { total: 95, unrated: 95, unplaced: 4, differ: 0 },
  pictures: { original: 95, annotated: 95, thermal: 93 },
  videos: { main: 2, thermal: 1, bytes: 1024 ** 3, missing: 0 },
  leftOut: {
    poisWithoutSnapshot: 13,
    adjustedPictures: 95,
    cameraFrames: 60,
    thumbnails: 0,
    invalidPoses: 0,
  },
};
const space = (id: string, name: string, inspectionId: string, s?: InspectorImportSummary) => ({
  id,
  name,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability', inspectionId, ...(s ? { summary: s } : {}) },
});
const videoLayer = (id: string, spaceId: string) => ({
  kind: 'video',
  id,
  name: id,
  space: spaceId,
  src: { path: `video/${id}.mp4` },
  flight: { src: { path: `flights/${id}.json` }, startUtcMs: 0 },
  lens: { model: 'pinhole', hfovDeg: 80, aspect: 16 / 9 },
});
const manifest = (spaces: unknown[], layers: unknown[] = []) =>
  ProjectManifest.parse({
    schema: 'aio.project/1',
    id: 'p1',
    name: 'Tank survey',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [],
    severityModels: [],
    classCatalogues: [],
    layers,
    spaces,
  });

let root: Root;
let host: HTMLElement;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => {
  const el = byId(id);
  if (!el) throw new Error(`no ${id}`);
  act(() => {
    el.click();
  });
};
const open = (spaces: unknown[], ids: string | string[], layers: unknown[] = []) => {
  act(() => {
    workspace
      .getState()
      .openProject({ id: 'p1', root: 'E:/p', manifest: manifest(spaces, layers) });
    openImportSummary(ids);
  });
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  h.shell.screen = 'issues';
  h.shell.folded = true;
  h.shell.pkg = null;
  vi.clearAllMocks();
  act(() => {
    root.render(<ImportSummaryHost />);
  });
});
afterEach(() => {
  act(() => {
    closeImportSummary();
    root.unmount();
  });
  host.remove();
  setSpaceBusyProbe(null);
  clearToasts();
  workspace.getState().closeProject();
});

describe('What arrived', () => {
  const two = [
    { ...space('s-a', 'North tank', INSP_A, summary), description: 'After cleaning' },
    space('s-b', 'South tank', INSP_B),
  ];

  it('lists what arrived in the space with its counts, where each thing is and what was left out', () => {
    open(two, 's-a');
    expect(byId('import-summary')?.textContent).toContain(
      t('fly.summary.titleSpace', { name: 'North tank' }),
    );
    expect(byId('import-summary-flights')?.querySelector('h3')).toBeTruthy();
    expect(byId('import-summary-leftout')?.querySelector('h3')).toBeTruthy();
    const cell = (kind: string) => byId(`import-summary-row-${kind}`);
    expect(cell('clouds')?.querySelector('.fly-arrived-n')?.textContent).toBe('7');
    expect(cell('clouds')?.textContent).toContain('point clouds');
    expect(cell('clouds')?.textContent).toContain(t('fly.summary.where.clouds'));
    expect(cell('flightLines')?.querySelector('.fly-arrived-n')?.textContent).toBe('6');
    expect(cell('findings')?.textContent).toContain(t('fly.summary.unrated', { count: 95 }));
    expect(cell('findings')?.textContent).toContain(t('fly.summary.unplaced', { count: 4 }));
    expect(cell('pictures')?.querySelector('.fly-arrived-n')?.textContent).toBe('283');
    expect(cell('pictures')?.textContent).toContain('95 original, 95 annotated, 93 thermal');
    expect(cell('videos')?.textContent).toContain('2 main camera, 1 thermal, 1.0 GB');
    expect(byId('import-summary-description')?.textContent).toContain('After cleaning');
    expect(byId('import-summary-flights')?.textContent).toContain(
      'Flight 1, 20 Nov 2026, 08:00:00 UTC, flown for 8:32',
    );
    const left = byId('import-summary-leftout')?.textContent ?? '';
    expect(left).toContain('13 points of interest without a snapshot');
    expect(left).toContain('95 adjusted pictures: they repeat the originals');
    expect(left).toContain(t('fly.summary.neverRead'));
    expect(left).not.toContain(t('fly.summary.leftOut.none'));
  });

  const withCopies = (...states: ('waiting' | 'ready' | 'failed' | 'gone' | 'space')[]) => [
    space('s-a', 'North tank', INSP_A, {
      ...summary,
      videos: {
        main: states.length,
        thermal: 0,
        bytes: 1024 ** 3,
        missing: 0,
        copies: states.map((state, n) => ({
          flight: `f-${String(n)}`,
          kind: 'main' as const,
          layer: `s-a-f${String(n)}-video`,
          state,
        })),
      },
    }),
  ];

  /** The video layers of the copies that were made (a ready copy has its layer in the project). */
  const made = (...ns: number[]) => ns.map((n) => videoLayer(`s-a-f${String(n)}-video`, 's-a'));

  it('shows the revision scope and package omissions instead of import errors for an issued delivery', () => {
    h.shell.pkg = {
      header: {
        excludedLayers: [],
        delivery: {
          reportId: 'INS-1',
          revision: 2,
          omitted: ['Point clouds and their 3D pins are omitted.'],
          clouds: false,
        },
      },
    };
    open(two, 's-a');
    expect(byId('import-summary-delivery')?.textContent).toContain('INS-1 · Rev 2');
    expect(byId('import-summary-delivery')?.textContent).toContain(
      'Point clouds and their 3D pins are omitted.',
    );
    expect(byId('import-summary-leftout')).toBeNull();
    expect(byId('import-summary-row-findings')?.textContent).not.toContain(
      t('fly.summary.unplaced', { count: 4 }),
    );
  });

  it('shows package omissions separately from unavailable copies, without repair or empty footage actions', () => {
    h.shell.pkg = { header: { excludedLayers: ['s-a-f0-video'] } };
    open(withCopies('ready', 'gone', 'waiting', 'ready'), 's-a', [videoLayer('other', 's-b')]);
    expect(byId('import-summary-videos-omitted')?.textContent).toBe(
      '1 video was left out of the package.',
    );
    expect(byId('import-summary-videos-unavailable')?.textContent).toBe(
      '3 videos are unavailable in the package.',
    );
    expect(byId('import-summary-videos-retry')).toBeNull();
    expect(byId('import-summary-show-videos')).toBeNull();
    expect(byId('import-summary')?.textContent).not.toMatch(/prepare|footage strip/i);
  });

  it('keeps Show for an included copy in a package without offering to prepare the rest', () => {
    h.shell.pkg = { header: { excludedLayers: ['s-a-f1-video'] } };
    open(withCopies('ready', 'ready'), 's-a', made(0));
    expect(byId('import-summary-videos-retry')).toBeNull();
    expect(byId('import-summary-videos-omitted')?.textContent).toBe(
      '1 video was left out of the package.',
    );
    click('import-summary-show-videos');
    expect(h.chooseStrip).toHaveBeenCalledWith('footage');
  });

  it('uses only this space’s videos when an older import recorded counts without layer ids', () => {
    h.shell.pkg = { header: { excludedLayers: ['unknown-layer'] } };
    open(two, 's-a', [videoLayer('other', 's-b')]);
    expect(byId('import-summary-videos-unavailable')?.textContent).toBe(
      '3 videos are unavailable in the package.',
    );
    expect(byId('import-summary-videos-omitted')).toBeNull();
    expect(byId('import-summary-show-videos')).toBeNull();
    expect(byId('import-summary-videos-retry')).toBeNull();
  });

  it('says how far the videos are while their copies are being made, and offers no second start', () => {
    h.copying = { copying: true, queued: false, percent: 0.5 };
    open(withCopies('ready', 'waiting', 'waiting'), 's-a', made(0));
    const line = byId('import-summary-videos-preparing');
    expect(line?.textContent).toBe(
      '1 of 3 videos are ready, and the copies are 50 % made. Each video plays once its copy is made.',
    );
    expect(line?.getAttribute('role')).toBe('status');
    expect(byId('import-summary-videos-retry')).toBeNull();
    h.copying = { copying: false, queued: false, percent: 0 };
  });

  it("another space's copy job is not this space's: its videos read as not prepared (C5)", () => {
    h.copying = { copying: true, queued: false, percent: 0.5 };
    h.only = 'another inspection';
    open(withCopies('ready', 'waiting'), 's-a', made(0));
    expect(byId('import-summary-videos-preparing')).toBeNull();
    expect(byId('import-summary-videos-stopped')?.textContent).toBe(
      '1 video is not prepared yet, and nothing is preparing it now.',
    );
    expect(byId('import-summary-videos-retry')).not.toBeNull();
    h.only = null;
    h.copying = { copying: false, queued: false, percent: 0 };
  });

  it("says the space's videos wait their turn in the app's line, and offers no start (C1)", () => {
    h.copying = { copying: false, queued: true, percent: 0 };
    open(withCopies('ready', 'waiting', 'waiting'), 's-a', made(0));
    const line = byId('import-summary-videos-queued');
    expect(line?.textContent).toBe(
      '2 videos wait for the videos of another space, then are prepared.',
    );
    expect(line?.getAttribute('role')).toBe('status');
    expect(byId('import-summary-videos-stopped')).toBeNull();
    expect(byId('import-summary-videos-retry')).toBeNull();
    h.copying = { copying: false, queued: false, percent: 0 };
  });

  it('says the videos were left out and the earlier copies are kept, with nothing to prepare', () => {
    const kept = withCopies('ready', 'ready').at(0);
    const summary = kept?.source.summary;
    if (!kept || !summary?.videos) throw new Error('fixture');
    const left = {
      ...kept,
      source: {
        ...kept.source,
        summary: { ...summary, videos: { ...summary.videos, leftOut: true } },
      },
    };
    open([left], 's-a', made(0, 1));
    expect(byId('import-summary-videos-leftOut')?.textContent).toBe(
      'The flight videos were left out of this import; 2 copies from an earlier import are kept.',
    );
    expect(byId('import-summary-videos-retry')).toBeNull();
  });

  it('says when copies failed, lost their original or had no room, and prepares them again', () => {
    open(withCopies('ready', 'failed', 'gone', 'space', 'waiting'), 's-a', made(0));
    expect(byId('import-summary-videos-stopped')?.textContent).toContain('1 video is not prepared');
    expect(byId('import-summary-videos-failed')?.textContent).toContain('could not be made');
    expect(byId('import-summary-videos-gone')?.textContent).toContain('no longer where it was');
    expect(byId('import-summary-videos-space')?.textContent).toContain('too little free room');
    expect(byId('import-summary-videos-failed')?.getAttribute('data-tone')).toBe('warn');
    click('import-summary-videos-retry');
    expect(h.retryVideos).toHaveBeenCalledTimes(1);
    expect(h.retryVideos.mock.calls[0]?.[0]).toMatchObject({ id: 's-a' });
  });

  it('says nothing of copies once every video is ready', () => {
    open(withCopies('ready', 'ready'), 's-a', made(0, 1));
    expect(byId('import-summary-videos')).toBeNull();
  });

  it('a ready copy whose video dataset was deleted reads as not prepared, at once', () => {
    // both copies were made; the person then deleted the video dataset of the second flight
    open(withCopies('ready', 'ready'), 's-a', made(0, 1));
    expect(byId('import-summary-videos')).toBeNull();
    const m = workspace.getState().project?.manifest;
    if (!m) throw new Error('no project');
    act(() => {
      workspace.getState().openProject({
        id: 'p1',
        root: 'E:/p',
        manifest: { ...m, layers: m.layers.filter((l) => l.id !== 's-a-f1-video') },
      });
    });
    expect(byId('import-summary-videos-stopped')?.textContent).toBe(
      '1 video is not prepared yet, and nothing is preparing it now.',
    );
    click('import-summary-videos-retry');
    expect(h.retryVideos).toHaveBeenCalledTimes(1);
  });

  it('each line opens where the thing is', () => {
    setActiveSpace('p1', 's-b');
    open(two, 's-a');
    click('import-summary-show-clouds');
    // the space it arrived in is shown, on the scene, with the Layers column open
    expect(activeSpace().getState().byProject.p1).toBe('s-a');
    expect(h.shell.go).toHaveBeenLastCalledWith('scene');
    expect(h.shell.toggleSidebar).toHaveBeenCalledTimes(1);
    expect(importSummary.getState().open).toBeNull();

    h.shell.folded = false;
    act(() => {
      openImportSummary('s-a');
    });
    click('import-summary-show-flightLines');
    expect(h.shell.go).toHaveBeenLastCalledWith('scene');
    // already open: it is not folded away
    expect(h.shell.toggleSidebar).toHaveBeenCalledTimes(1);

    for (const kind of ['findings', 'pictures']) {
      act(() => {
        openImportSummary('s-a');
      });
      click(`import-summary-show-${kind}`);
      expect(h.shell.go).toHaveBeenLastCalledWith('issues');
    }

    act(() => {
      openImportSummary('s-a');
    });
    click('import-summary-show-videos');
    expect(h.shell.go).toHaveBeenLastCalledWith('scene');
    expect(h.chooseStrip).toHaveBeenCalledWith('footage');
    expect(importSummary.getState().open).toBeNull();
  });

  it('with a tool open in another space the space stays, a notice says why and the summary stays open', () => {
    setActiveSpace('p1', 's-b');
    open(two, 's-a');
    setSpaceBusyProbe(() => 'measure');
    click('import-summary-show-findings');
    expect(activeSpace().getState().byProject.p1).toBe('s-b');
    expect(h.shell.go).not.toHaveBeenCalled();
    expect(toastQueue().map((x) => x.message)).toContain(t('fly.space.busy'));
    expect(importSummary.getState().open).not.toBeNull();
  });

  it('a line with nothing behind it offers no Show', () => {
    open([space('s-a', 'North tank', INSP_A, { ...summary, flightLines: 0 })], 's-a');
    expect(
      byId('import-summary-row-flightLines')?.querySelector('.fly-arrived-n')?.textContent,
    ).toBe('0');
    expect(byId('import-summary-show-flightLines')).toBeNull();
    expect(byId('import-summary-show-clouds')).not.toBeNull();
  });

  it('a space whose import is still queued or running says so, not that it ran on older tools', () => {
    // made ahead of its import: pending, and no summary yet
    const ahead = {
      ...space('s-c', 'South tank', INSP_B),
      source: { kind: 'flyability', inspectionId: INSP_B, pending: true },
    };
    open([ahead], 's-c');
    expect(byId('import-summary-pending')?.textContent).toBe(
      'This space is still being imported. What arrived is listed here when its import ends.',
    );
    expect(byId('import-summary-unknown')).toBeNull();
    expect(byId('import-summary')?.textContent).not.toContain('older processing tools');
    expect(byId('import-summary-row-clouds')).toBeNull();
  });

  it('an old project with no summary says only that nothing was recorded', () => {
    open(two, 's-b');
    expect(byId('import-summary-unknown')?.textContent).toBe(t('fly.summary.unknown'));
    expect(byId('import-summary-pending')).toBeNull();
    expect(byId('import-summary-row-clouds')).toBeNull();
    expect(byId('import-summary-leftout')).toBeNull();
    expect(byId('import-summary-videos-preparing')).toBeNull();
    expect(byId('import-summary')?.textContent).not.toMatch(/\d+ (point cloud|finding|picture)/);
  });

  it('several spaces of one export are listed one under the other, each by name', () => {
    open(two, ['s-a', 's-b']);
    const text = byId('import-summary')?.textContent ?? '';
    expect(text).toContain(t('fly.summary.titleSpace', { name: 'North tank' }));
    expect(text).toContain(t('fly.summary.titleSpace', { name: 'South tank' }));
    expect(document.querySelectorAll('[data-testid="import-summary-space"]')).toHaveLength(2);
  });

  it('says that nothing was left out when that is so, and no word of videos being prepared once they are there', () => {
    const all = {
      ...summary,
      videos: { main: 1, thermal: 0, bytes: 10, missing: 0 },
      leftOut: {
        poisWithoutSnapshot: 0,
        adjustedPictures: 0,
        cameraFrames: 0,
        thumbnails: 0,
        invalidPoses: 0,
      },
    };
    open([space('s-a', 'North tank', INSP_A, all)], 's-a', [videoLayer('v1', 's-a')]);
    expect(byId('import-summary-leftout')?.textContent).toContain(t('fly.summary.leftOut.none'));
    expect(byId('import-summary-videos-preparing')).toBeNull();
  });

  it('closes when its space is gone, and shows nothing for a space that is not of an import', () => {
    open(two, 's-a');
    expect(byId('import-summary')).not.toBeNull();
    act(() => {
      workspace.getState().replaceManifest(manifest([two[1]]));
    });
    expect(byId('import-summary')).toBeNull();
  });
});

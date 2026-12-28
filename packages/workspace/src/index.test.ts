import type { Issue, ProjectManifest } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { assetUrl, clockOf, COMMIT_HZ, COMMIT_MS, createWorkspace, nowOf } from './index';

const manifest: ProjectManifest = {
  schema: 'aio.project/1',
  id: 'hcl',
  name: 'HCl Tank 710-D-130335',
  crs: { epsg: 32639 },
  origin: [0, 0, 0],
  captures: [],
  layers: [
    {
      kind: 'video',
      id: 'f110',
      name: 'Flight 110',
      visible: true,
      src: { path: 'video/f110.mp4' },
      flight: { src: { path: 'flights/f110.json' }, startUtcMs: 1_700_000_000_000 },
      lens: { model: 'ftheta', hfovDeg: 114, aspect: 16 / 9 },
      offsetMs: 250,
    },
    {
      kind: 'mesh',
      id: 'tank',
      name: 'Tank',
      visible: false,
      src: { path: 'tank.glb' },
      transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    },
  ],
  severityModels: [],
  classCatalogues: [],
};

describe('workspace store', () => {
  it('opens a project on its first clip and hides layers saved as hidden', () => {
    const ws = createWorkspace();
    ws.getState().openProject({ id: 'hcl', root: 'E:/x', manifest });
    const s = ws.getState();
    expect(s.activeClip).toBe('f110');
    expect(s.nowMs).toBe(1_700_000_000_250);
    expect(s.isLayerVisible('tank')).toBe(false);
    expect(s.isLayerVisible('f110')).toBe(true);
  });

  it('marks the orientation not loaded on every open, the same project too', () => {
    const ws = createWorkspace();
    const orientation = {
      schema: 'aio.orientation/1' as const,
      clips: { f110: { keys: [{ t: 0, yaw: 10, pitch: -20, roll: 0, fill: 'hold' }] } },
      photos: {},
    };
    expect(ws.getState().orientationLoaded).toBe(false);
    ws.getState().openProject({ id: 'hcl', root: 'E:/x', manifest });
    expect(ws.getState().orientationLoaded).toBe(false);
    ws.getState().setOrientation(orientation);
    expect(ws.getState().orientationLoaded).toBe(true);
    // the same project again (the sidebar, the palette, a finished build) reloads the file:
    // until it is read, nothing may be edited from the empty orientation
    ws.getState().openProject({ id: 'hcl', root: 'E:/x', manifest });
    expect(ws.getState().orientation).toBeNull();
    expect(ws.getState().orientationLoaded).toBe(false);
    ws.getState().setOrientation(null);
    expect(ws.getState().orientationLoaded).toBe(true);
    ws.getState().setOrientation(null, false);
    expect(ws.getState().orientationLoaded).toBe(false);
  });

  it('counts opens in openSeq, not manifest replacements, issue edits or closes', () => {
    const ws = createWorkspace();
    expect(ws.getState().openSeq).toBe(0);
    ws.getState().openProject({ id: 'hcl', root: 'E:/x', manifest });
    expect(ws.getState().openSeq).toBe(1);
    ws.getState().replaceManifest({ ...manifest });
    ws.getState().upsertIssue({ id: 'i1' } as unknown as Issue);
    ws.getState().removeIssue('i1');
    expect(ws.getState().openSeq).toBe(1);
    ws.getState().closeProject();
    expect(ws.getState().openSeq).toBe(1);
    ws.getState().openProject({ id: 'hcl', root: 'E:/x', manifest });
    expect(ws.getState().openSeq).toBe(2);
    ws.getState().openProject({ id: 'hcl', root: 'E:/x', manifest });
    expect(ws.getState().openSeq).toBe(3);
  });

  it('toggles layer visibility', () => {
    const ws = createWorkspace();
    ws.getState().setLayerVisible('a', false);
    expect(ws.getState().isLayerVisible('a')).toBe(false);
    ws.getState().setLayerVisible('a', true);
    expect(ws.getState().isLayerVisible('a')).toBe(true);
  });

  it('shows and hides many layers in one update', () => {
    const ws = createWorkspace();
    ws.getState().setLayerVisible('c', false);
    let updates = 0;
    const off = ws.subscribe(() => {
      updates += 1;
    });
    ws.getState().setLayersVisible(['a', 'b', 'c'], false);
    expect(updates).toBe(1);
    expect(ws.getState().hidden).toEqual({ a: true, b: true, c: true });
    ws.getState().setLayersVisible(['a', 'b', 'c'], false);
    expect(updates).toBe(1);
    ws.getState().setLayersVisible(['a', 'c'], true);
    expect(updates).toBe(2);
    expect(ws.getState().hidden).toEqual({ b: true });
    off();
  });

  it('rejects an absurd playback rate', () => {
    expect(() => {
      createWorkspace().getState().setRate(0);
    }).toThrow('between 0 and 16');
  });

  it('does not replay the previous indoor photo when the next finding has no position', () => {
    const ws = createWorkspace();
    const inspect = { issueId: 'placed', photo: 'photo1', layer: 'photos' };
    ws.getState().flyTo({ kind: 'point', p: [0, 0, 0], inspection: inspect });
    ws.getState().select({ kind: 'issue', id: 'placed' });
    expect(ws.getState().camera).not.toBeNull();
    ws.getState().select({ kind: 'issue', id: 'unplaced' });
    expect(ws.getState().camera).toBeNull();
    ws.getState().flyTo({ kind: 'home' });
    ws.getState().select(null);
    expect(ws.getState().camera?.target.kind).toBe('home');
  });

  it('issues camera requests with increasing sequence numbers and consumes them', () => {
    const ws = createWorkspace();
    ws.getState().flyTo({ kind: 'home' });
    const first = ws.getState().camera?.seq ?? 0;
    ws.getState().flyTo({ kind: 'home' });
    expect(ws.getState().camera?.seq).toBe(first + 1);
    ws.getState().consumeCamera(first + 1);
    expect(ws.getState().camera).toBeNull();
  });

  it('keeps the last camera request after the 3D view consumes it, so the map can follow', () => {
    const ws = createWorkspace();
    const seen: (number | undefined)[] = [];
    // the 3D view consumes inside its listener, before later listeners run
    ws.subscribe((s) => {
      if (s.camera) s.consumeCamera(s.camera.seq);
    });
    ws.subscribe((s, prev) => {
      if (s.lastCamera !== prev.lastCamera) seen.push(s.lastCamera?.seq);
    });
    ws.getState().flyTo({ kind: 'point', p: [1, 0, 2] });
    expect(ws.getState().camera).toBeNull();
    expect(ws.getState().lastCamera?.target).toEqual({ kind: 'point', p: [1, 0, 2] });
    expect(seen).toHaveLength(1);
  });

  it('asks to open a panorama, a new request every time', () => {
    const ws = createWorkspace();
    expect(ws.getState().panoRequest).toBeNull();
    ws.getState().openPano('panos-1', 'p01');
    const first = ws.getState().panoRequest;
    expect(first).toMatchObject({ layer: 'panos-1', id: 'p01' });
    ws.getState().openPano('panos-1', 'p01');
    expect(ws.getState().panoRequest?.seq).toBe((first?.seq ?? 0) + 1);
  });
});

describe('replaceManifest', () => {
  it('hides a manually shown flight only when its cleaned copy arrives', () => {
    const ws = createWorkspace();
    const flight = {
      kind: 'pointcloud' as const,
      format: 'copc' as const,
      src: { path: 'flight.copc.laz' },
      id: 'flight',
      name: 'Flight 3',
      visible: false,
    };
    const before = { ...manifest, layers: [...manifest.layers, flight] };
    ws.getState().openProject({ id: 'hcl', root: 'R', manifest: before });
    ws.getState().setLayerVisible('flight', true);
    ws.getState().setLayerVisible('tank', true);
    const clean = {
      ...flight,
      id: 'clean',
      visible: true,
      derived: { kind: 'cleanup' as const, source: [flight.id] },
    };
    const after = { ...before, layers: [...before.layers, clean] };
    ws.getState().replaceManifest(after);
    expect(ws.getState().isLayerVisible('clean')).toBe(true);
    expect(ws.getState().isLayerVisible('flight')).toBe(false);
    expect(ws.getState().isLayerVisible('tank')).toBe(true);
    ws.getState().setLayerVisible('flight', true);
    ws.getState().replaceManifest({ ...after, name: 'Renamed' });
    expect(ws.getState().isLayerVisible('flight')).toBe(true);
  });

  it('swaps the manifest of the open project and keeps clock, selection and visibility', () => {
    const ws = createWorkspace();
    ws.getState().openProject({ id: 'hcl', root: 'R', manifest });
    ws.getState().setTime(123);
    ws.getState().select({ kind: 'layer', id: 'tank' });
    const hidden = ws.getState().hidden;
    const next = { ...manifest, name: 'Renamed' };
    ws.getState().replaceManifest(next);
    const s = ws.getState();
    expect(s.project).toEqual({ id: 'hcl', root: 'R', manifest: next });
    expect(s.nowMs).toBe(123);
    expect(s.selection?.id).toBe('tank');
    expect(s.hidden).toBe(hidden);
  });

  it('shows layers that are new in the manifest unless they are saved hidden', () => {
    const ws = createWorkspace();
    ws.getState().openProject({ id: 'hcl', root: 'R', manifest });
    const extra = {
      ...manifest,
      layers: [...manifest.layers, { ...manifest.layers[1], id: 'new', visible: false }],
    };
    ws.getState().replaceManifest(extra as typeof manifest);
    expect(ws.getState().hidden).toEqual({ tank: true, new: true });
  });

  it('hides a known layer the new manifest saves as switched off (a saved cleaned copy)', () => {
    const ws = createWorkspace();
    ws.getState().openProject({ id: 'hcl', root: 'R', manifest });
    expect(ws.getState().isLayerVisible('f110')).toBe(true);
    const off = {
      ...manifest,
      layers: manifest.layers.map((l) => (l.id === 'f110' ? { ...l, visible: false } : l)),
    };
    ws.getState().replaceManifest(off);
    expect(ws.getState().isLayerVisible('f110')).toBe(false);
    expect(ws.getState().hidden).toEqual({ tank: true, f110: true });
  });

  it('leaves a layer the person switched on alone while its saved state does not change', () => {
    const ws = createWorkspace();
    ws.getState().openProject({ id: 'hcl', root: 'R', manifest });
    // saved hidden, switched on in this session: a reload that keeps it saved hidden keeps it on
    ws.getState().setLayerVisible('tank', true);
    ws.getState().replaceManifest({ ...manifest, name: 'Renamed' });
    expect(ws.getState().isLayerVisible('tank')).toBe(true);
  });

  it('makes the first imported clip active when none was', () => {
    const ws = createWorkspace();
    const noClips = { ...manifest, layers: manifest.layers.filter((l) => l.kind !== 'video') };
    ws.getState().openProject({ id: 'hcl', root: 'R', manifest: noClips });
    expect(ws.getState().activeClip).toBeNull();
    ws.getState().replaceManifest(manifest);
    expect(ws.getState().activeClip).toBe('f110');
    expect(ws.getState().nowMs).toBe(1_700_000_000_250);
  });

  it('does nothing without an open project', () => {
    const ws = createWorkspace();
    ws.getState().replaceManifest(manifest);
    expect(ws.getState().project).toBeNull();
  });
});

describe('assetUrl', () => {
  it('builds project asset urls', () => {
    expect(assetUrl('al-zour', { path: 'video/DJI 0789.mp4' })).toBe(
      'aio://project/al-zour/video/DJI%200789.mp4',
    );
  });

  it('refuses paths that leave the project', () => {
    expect(() => assetUrl('p', { path: '../secret.txt' })).toThrow('may not leave the project');
  });
});

describe('clock', () => {
  it('a seek moves the clock and the workspace at once', () => {
    const ws = createWorkspace();
    const seen: number[] = [];
    clockOf(ws).subscribe((c) => seen.push(c.nowMs));
    ws.getState().setTime(5_000);
    expect(nowOf(ws)).toBe(5_000);
    expect(ws.getState().nowMs).toBe(5_000);
    expect(seen).toEqual([5_000]);
  });

  it('a playing tick moves the clock every frame and the workspace about COMMIT_HZ a second', () => {
    const ws = createWorkspace();
    ws.getState().setTime(0);
    ws.getState().play();
    let wsWrites = 0;
    let clockWrites = 0;
    ws.subscribe(() => (wsWrites += 1));
    clockOf(ws).subscribe(() => (clockWrites += 1));
    // one second at 144 Hz
    for (let i = 1; i <= 144; i++) ws.getState().tick((i * 1000) / 144);
    expect(clockWrites).toBe(144);
    expect(nowOf(ws)).toBeCloseTo(1000);
    expect(wsWrites).toBeGreaterThanOrEqual(COMMIT_HZ - 2);
    expect(wsWrites).toBeLessThanOrEqual(COMMIT_HZ);
    expect(1000 - ws.getState().nowMs).toBeLessThan(COMMIT_MS);
  });

  it('commits at the same wall rate when playing faster', () => {
    const ws = createWorkspace();
    ws.getState().setRate(8);
    ws.getState().play();
    let wsWrites = 0;
    ws.subscribe(() => (wsWrites += 1));
    for (let i = 1; i <= 60; i++) ws.getState().tick((i * 8000) / 60);
    expect(wsWrites).toBeLessThanOrEqual(COMMIT_HZ);
  });

  it('pause writes the exact clock into the workspace', () => {
    const ws = createWorkspace();
    ws.getState().play();
    ws.getState().tick(10);
    ws.getState().tick(20);
    expect(ws.getState().nowMs).toBe(0);
    ws.getState().pause();
    expect(ws.getState().nowMs).toBe(20);
    expect(ws.getState().playing).toBe(false);
  });

  it('a tick while paused is a seek', () => {
    const ws = createWorkspace();
    ws.getState().tick(42);
    expect(ws.getState().nowMs).toBe(42);
  });

  it('opening a project or writing nowMs directly moves the clock first', () => {
    const ws = createWorkspace();
    let atNotify: number | null = null;
    ws.subscribe(() => (atNotify = nowOf(ws)));
    ws.getState().openProject({ id: 'hcl', root: 'R', manifest });
    expect(atNotify).toBe(1_700_000_000_250);
    ws.setState({ nowMs: 7 });
    expect(nowOf(ws)).toBe(7);
  });

  it('other workspace changes while playing leave the clock alone', () => {
    const ws = createWorkspace();
    ws.getState().play();
    ws.getState().tick(30);
    ws.getState().select({ kind: 'layer', id: 'x' });
    expect(nowOf(ws)).toBe(30);
  });

  it('follows a store not made by createWorkspace', () => {
    const fake = createStore<{ nowMs: number }>()(() => ({ nowMs: 3 }));
    expect(nowOf(fake)).toBe(3);
    fake.setState({ nowMs: 9 });
    expect(nowOf(fake)).toBe(9);
  });
});

// @vitest-environment jsdom
import { getAdapter, type SceneHandle } from '@aio/engine';
import type { Layer, ProjectManifest } from '@aio/schema';
import { createWorkspace } from '@aio/workspace';
import {
  Line,
  PerspectiveCamera,
  Plane,
  Quaternion,
  Scene,
  Vector3,
  type Mesh,
  type WebGLRenderer,
} from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cameraModeOf,
  onCameraModeChange,
  registerVideoAdapters,
  setDroneTelemetry,
  setFlightPaths,
  setFrustumOn,
  traceOriginHeight,
  VideoRig,
  videoRig,
} from './rig';
import { configureVideo } from './runtime';

const flight = {
  schema: 'aio.flight/1',
  startUtcMs: 1_700_000_000_000,
  lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
  samples: [
    { t: 0, pos: [0, 1, 0], q: [0, 0, 0, 1] },
    { t: 1000, pos: [1, 1, 0], q: [0, 0, 0, 1] },
  ],
};

const clip = (n: number, file: string): Extract<Layer, { kind: 'video' }> => ({
  kind: 'video',
  id: `v${String(n)}`,
  name: `clip ${String(n)}`,
  visible: true,
  src: { path: `video/v${String(n)}.mp4` },
  flight: { src: { path: file }, startUtcMs: flight.startUtcMs },
  lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
  offsetMs: n * 60_000,
});

function handle(frames: ((dtMs: number) => void)[] = []): SceneHandle {
  return {
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    renderer: {} as WebGLRenderer,
    projectId: 'p',
    requestRender: () => undefined,
    onFrame: (fn) => {
      frames.push(fn);
      return () => undefined;
    },
    holdContinuous: () => () => undefined,
    projectionReceivers: (): Mesh[] => [],
    raycast: () => null,
    raycastRay: () => null,
    addRaycastProvider: () => () => undefined,
    clippingPlanes: [],
    addRaycastTarget: () => () => undefined,
    addContentBounds: () => () => undefined,
    addProjectionReceiver: () => () => undefined,
  };
}

const lines = (rig: VideoRig) =>
  rig.group.children.filter((o) => o instanceof Line && o.userData.videoLayer !== undefined);

describe('VideoRig flight paths', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function adapterScene() {
    const store = createWorkspace();
    configureVideo({ store });
    registerVideoAdapters();
    const adapter = getAdapter('video');
    if (!adapter) throw new Error('No video adapter');
    const scene = handle();
    return {
      scene,
      adapter,
      url: (ref: { path: string } | { hash: string }) => ('path' in ref ? ref.path : ref.hash),
    };
  }

  it('drops the rig when the only flight file fails to load', async () => {
    const ctx = adapterScene();
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 404 })));
    await expect(ctx.adapter.create(clip(0, 'flights/missing.json'), ctx)).rejects.toThrow(/404/);
    expect(ctx.scene.scene.getObjectByName('VideoRig')).toBeUndefined();
  });

  it('keeps the new path when a late handle from an earlier visit is disposed', async () => {
    const ctx = adapterScene();
    let finish: (response: Response) => void = () => {
      throw new Error('Flight was not requested');
    };
    const delayed = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('late.json') ? delayed : Promise.resolve(new Response(JSON.stringify(flight))),
    );
    const old = ctx.adapter.create(clip(0, 'flights/late.json'), ctx);
    const current = await ctx.adapter.create(clip(0, 'flights/current.json'), ctx);
    const rig = videoRig(ctx.scene);
    finish(new Response(JSON.stringify(flight)));
    (await old).dispose();
    expect(rig.flightOf('v0')?.samples).toHaveLength(2);
    expect(lines(rig)).toHaveLength(1);
    current.dispose();
    expect(ctx.scene.scene.getObjectByName('VideoRig')).toBeUndefined();
  });

  it('draws one path per flight log, however many clips were cut from it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(flight)))),
    );
    const store = createWorkspace();
    const manifest = { layers: [] } as unknown as ProjectManifest;
    store.getState().openProject({ id: 'p', root: 'x', manifest });
    store.getState().setActiveClip(null);
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const rig = new VideoRig(handle());
    const ctx = {
      scene: rig.handle,
      url: (r: { path: string } | { hash: string }) => ('path' in r ? `aio://${r.path}` : r.hash),
    };
    await Promise.all([
      rig.addLayer(clip(0, 'flights/a.json'), ctx),
      rig.addLayer(clip(1, 'flights/a.json'), ctx),
      rig.addLayer(clip(2, 'flights/b.json'), ctx),
    ]);
    expect(lines(rig)).toHaveLength(2);
    rig.removeLayer('v0');
    expect(lines(rig)).toHaveLength(2);
    rig.removeLayer('v1');
    expect(lines(rig)).toHaveLength(1);
    rig.dispose();
  });

  it('draws the flight path of a lined-up video at the corrected place', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(flight)))),
    );
    const store = createWorkspace();
    const manifest = { layers: [] } as unknown as ProjectManifest;
    store.getState().openProject({ id: 'p', root: 'x', manifest });
    store.getState().setActiveClip(null);
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const rig = new VideoRig(handle());
    const url = (r: { path: string } | { hash: string }) =>
      'path' in r ? `aio://${r.path}` : r.hash;
    await rig.addLayer(clip(0, 'flights/a.json'), {
      scene: rig.handle,
      url,
      shiftOf: () => ({ eastM: 2, northM: -1 }),
    });
    // a second clip of the same flight on a date that did not move draws its own path
    await rig.addLayer(clip(1, 'flights/a.json'), { scene: rig.handle, url });
    const first = (id: string) => {
      const line = lines(rig).find((l) => l.userData.videoLayer === id) as Line;
      return Array.from(line.geometry.getAttribute('position').array.slice(0, 3));
    };
    expect(lines(rig)).toHaveLength(2);
    expect(first('v0')).toEqual([2, 1, 1]);
    expect(first('v1')).toEqual([0, 1, 0]);
    rig.removeLayer('v0');
    expect(lines(rig)).toHaveLength(1);
    rig.dispose();
  });

  it('cuts video paths, telemetry and the live marker and suppresses them in photo inspection', async () => {
    const route = {
      ...flight,
      samples: [
        { t: 0, pos: [-3, 1, 0], q: [0, 0, 0, 1] },
        { t: 1000, pos: [3, 1, 0], q: [0, 0, 0, 1] },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(route)))),
    );
    const layer = clip(0, 'flights/section.json');
    const store = createWorkspace();
    const manifest = {
      layers: [layer],
      crs: { local: 'flyability' },
      origin: [0, 0, 0],
    } as unknown as ProjectManifest;
    store.getState().openProject({ id: 'p', root: 'x', manifest });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    host.append(canvas);
    const frames: ((dtMs: number) => void)[] = [];
    const h = Object.assign(handle(frames), {
      camera: new PerspectiveCamera(50, 4 / 3, 0.1, 1000),
      renderer: { domElement: canvas } as WebGLRenderer,
      setViewPreset: vi.fn(),
      setTool: vi.fn(),
      uiKeepOut: () => [],
      inspection: null as { issueId: string; layer: string; photo: string } | null,
    });
    h.camera.position.set(0, 1, 7);
    const rig = new VideoRig(h);
    await rig.addLayer(layer, { scene: h, url: (r) => ('path' in r ? r.path : r.hash) });
    const step = () => {
      for (const f of frames) f(16);
    };
    store.getState().setActiveClip(layer.id);
    store.getState().setTime(flight.startUtcMs + 500);
    step();
    const start = host.querySelector<HTMLElement>('[data-trace-start]');
    const hud = host.querySelector<HTMLElement>('[data-trace-hud]');
    const trace = host.querySelector<HTMLElement>('.aio-trace');
    const drone = rig.group.getObjectByName('Drone');
    const frustum = rig.group.getObjectByName('DroneFrustum') as Line;
    const path = lines(rig)[0] as Line;
    expect(start?.style.display).toBe('');
    expect(drone?.visible).toBe(true);
    const plane = new Plane(new Vector3(1, 0, 0), 1);
    h.clippingPlanes.push(plane);
    step();
    expect(start?.style.display).toBe('none');
    expect(hud?.style.display).toBe('');
    expect(frustum.visible).toBe(true);
    for (const line of [path, frustum, ...rig.trace.group.children]) {
      expect(((line as Line).material as { clippingPlanes: Plane[] }).clippingPlanes).toBe(
        h.clippingPlanes,
      );
    }
    plane.negate();
    step();
    expect(start?.style.display).toBe('');
    expect(hud?.style.display).toBe('none');
    expect(drone?.visible).toBe(false);
    expect(frustum.visible).toBe(false);
    h.clippingPlanes.length = 0;
    step();
    expect(drone?.visible).toBe(true);
    expect(frustum.visible).toBe(true);
    expect(hud?.style.display).toBe('');
    h.inspection = { issueId: 'a', layer: 'photos', photo: 'frame' };
    step();
    expect(path.visible).toBe(false);
    expect(drone?.visible).toBe(false);
    expect(frustum.visible).toBe(false);
    expect(trace?.style.display).toBe('none');
    expect(rig.trace.group.visible).toBe(false);
    expect(rig.currentPose()).not.toBeNull();
    h.inspection = null;
    step();
    expect(path.visible).toBe(true);
    expect(drone?.visible).toBe(true);
    expect(trace?.style.display).toBe('');
    expect(start?.style.display).toBe('');
    rig.dispose();
  });

  it('shows every, only the active or no flight path, and hides single flights', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(flight)))),
    );
    const clips = [clip(0, 'flights/a.json'), clip(1, 'flights/a.json'), clip(2, 'flights/b.json')];
    const store = createWorkspace();
    const manifest = { layers: clips } as unknown as ProjectManifest;
    store.getState().openProject({ id: 'p', root: 'x', manifest });
    store.getState().setActiveClip(null);
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: ((dtMs: number) => void)[] = [];
    const rig = new VideoRig(handle(frames));
    const ctx = {
      scene: rig.handle,
      url: (r: { path: string } | { hash: string }) => ('path' in r ? `aio://${r.path}` : r.hash),
    };
    await Promise.all(clips.map((c) => rig.addLayer(c, ctx)));
    const shown = () => {
      for (const f of frames) f(16);
      return lines(rig)
        .filter((l) => l.visible)
        .map((l) => String(l.userData.videoLayer))
        .sort();
    };
    expect(shown()).toEqual(['v0', 'v2']);

    store.getState().setActiveClip('v1');
    rig.setFlightPaths({ mode: 'active' });
    expect(shown()).toEqual(['v0']); // the path of flight a, which holds v1
    rig.setFlightPaths({ mode: 'off' });
    expect(shown()).toEqual([]);
    // the clips themselves stay available: paths off never hides a layer
    expect(store.getState().hidden).toEqual({});

    rig.setFlightPaths({ mode: 'all', hiddenClips: new Set(['v2']) });
    expect(shown()).toEqual(['v0']);
    rig.setFlightPaths({ mode: 'all', hiddenClips: new Set() });
    expect(shown()).toEqual(['v0', 'v2']);
    rig.dispose();
  });

  it('draws the telemetry trace of the active clip whatever the paths, and turns it off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(flight)))),
    );
    const clips = [clip(0, 'flights/a.json'), clip(1, 'flights/b.json')];
    const store = createWorkspace();
    const manifest = { layers: clips, origin: [0, 0, 100] } as unknown as ProjectManifest;
    store.getState().openProject({ id: 'p', root: 'x', manifest });
    store.getState().setActiveClip(null);
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: ((dtMs: number) => void)[] = [];
    const rig = new VideoRig(handle(frames));
    const ctx = {
      scene: rig.handle,
      url: (r: { path: string } | { hash: string }) => ('path' in r ? `aio://${r.path}` : r.hash),
    };
    await Promise.all(clips.map((c) => rig.addLayer(c, ctx)));
    const step = () => {
      for (const f of frames) f(16);
    };
    const activePath = () =>
      lines(rig).find((l) => l.userData.videoLayer === 'v0') as Line | undefined;
    store.getState().setActiveClip('v0');
    store.getState().setTime(flight.startUtcMs + 500);
    step();
    expect(rig.trace.group.visible).toBe(true);
    // the trace leads: the active flight's path steps back
    expect((activePath()?.material as { opacity: number }).opacity).toBeLessThan(1);
    rig.setFlightPaths({ mode: 'off' });
    step();
    expect(rig.trace.group.visible).toBe(true);
    rig.setDroneTelemetry({ on: false });
    step();
    expect(rig.trace.group.visible).toBe(false);
    expect(rig.droneTelemetry).toBe(false);
    expect((activePath()?.material as { opacity: number }).opacity).toBe(1);
    rig.dispose();
  });

  it('keeps the path choice for a scene across rigs (a new project builds a new rig)', () => {
    const h = handle();
    setFlightPaths(h, { mode: 'off', hiddenClips: new Set(['v1']) });
    const rig = new VideoRig(h);
    expect(rig.flightPaths.mode).toBe('off');
    expect([...rig.flightPaths.hiddenClips]).toEqual(['v1']);
    rig.dispose();
  });

  it('keeps the view footprint switch for a scene without building a rig on it', () => {
    // A rig listens to the workspace store until disposed, and only its video layers dispose it:
    // a rig built for a project with no video kept the closed 3D view alive (the nightly soak).
    const frames: ((dtMs: number) => void)[] = [];
    const h = handle(frames);
    setFrustumOn(h, false);
    expect(cameraModeOf(h)).toBe('free');
    expect(h.scene.children).toHaveLength(0);
    expect(frames).toHaveLength(0);
    // a rig built later (the scene's first video layer) starts with the choice
    const rig = videoRig(h);
    expect(rig.frustumOn).toBe(false);
    setFrustumOn(h, true);
    expect(rig.frustumOn).toBe(true);
    rig.dispose();
  });

  it('observes camera modes across rigs without building one or keeping a closed one', () => {
    const h = handle();
    const seen: string[] = [];
    const off = onCameraModeChange(h, () => seen.push(cameraModeOf(h)));
    expect(h.scene.children).toHaveLength(0);
    const first = videoRig(h);
    first.setCameraMode('follow');
    first.setCameraMode('follow');
    first.dispose();
    const next = videoRig(h);
    expect(next).not.toBe(first);
    next.setCameraMode('drone');
    off();
    next.dispose();
    expect(seen).toEqual(['follow', 'free', 'drone']);
  });

  it('draws the trace without its HUD plate when the app shows the telemetry elsewhere', () => {
    const h = handle();
    const rig = new VideoRig(h);
    expect(rig.trace.hudShown).toBe(true);
    rig.setDroneTelemetry({ hud: false });
    expect(rig.trace.hudShown).toBe(false);
    // the trace itself stays on
    expect(rig.droneTelemetry).toBe(true);
    rig.dispose();
    // the scene's choice: a rig built later starts without it
    setDroneTelemetry(h, { hud: false });
    const next = new VideoRig(h);
    expect(next.trace.hudShown).toBe(false);
    next.dispose();
  });
});

describe('VideoRig drone-eye', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function cameraScene() {
    const layer = clip(0, 'flights/indoor.json');
    const route = {
      ...flight,
      samples: [
        { t: 0, pos: [0, -30, 0], q: [0, 0, 0, 1] },
        { t: 1000, pos: [2, -30, 0], q: [0, 0, 0, 1] },
      ],
    };
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify(route))));
    const store = createWorkspace();
    store.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [layer] } as unknown as ProjectManifest,
    });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: ((dtMs: number) => void)[] = [];
    const h = Object.assign(handle(frames), {
      indoorNavigation: true,
      controls: { target: new Vector3(4, 2, 0), enabled: true },
    });
    h.camera.position.set(4, 2, 8);
    const rig = videoRig(h);
    await rig.addLayer(layer, { scene: h, url: (r) => ('path' in r ? r.path : r.hash) });
    const step = (ms: number) => {
      store.getState().setTime(flight.startUtcMs + ms);
      for (const f of frames) f(16);
    };
    return { rig, h, store, step };
  }

  it('keeps the lower half of the indoor camera footprint below the take-off plane', async () => {
    const { rig, step } = await cameraScene();
    try {
      step(500);
      const frustum = rig.group.getObjectByName('DroneFrustum') as Line;
      const positions = frustum.geometry.getAttribute('position');
      const ys = Array.from({ length: frustum.geometry.drawRange.count }, (_, i) =>
        positions.getY(i),
      );
      expect(Math.min(...ys)).toBeLessThan(-30);
      expect(Math.max(...ys)).toBeGreaterThan(-30);
    } finally {
      rig.dispose();
    }
  });

  it('centres follow on the drone, keeps orbit distance and restores the original free view', async () => {
    const { rig, h, step } = await cameraScene();
    try {
      rig.setCameraMode('follow');
      step(0);
      expect(h.controls.target.toArray()).toEqual([0, -30, 0]);
      expect(h.camera.position.toArray()).toEqual([0, -30, 8]);
      step(500);
      expect(h.camera.position.toArray()).toEqual([1, -30, 8]);
      expect(h.controls.target.toArray()).toEqual([1, -30, 0]);
      rig.setCameraMode('free');
      expect(h.camera.position.toArray()).toEqual([4, 2, 8]);
      expect(h.controls.target.toArray()).toEqual([4, 2, 0]);
    } finally {
      rig.dispose();
    }
  });

  it('leaves an inspected photo when the user explicitly starts following the drone', async () => {
    const { rig, h, step } = await cameraScene();
    const stage = Object.assign(h, {
      inspection: null as SceneHandle['inspection'],
      setViewPreset: vi.fn(),
      setTool: vi.fn(),
      setInspection: (view: SceneHandle['inspection']) => {
        stage.inspection = view ?? null;
      },
      saveView: () => ({
        position: h.camera.position.toArray(),
        target: h.controls.target.toArray(),
      }),
      restoreView: vi.fn(),
    });
    try {
      stage.inspection = { issueId: 'a', layer: 'photos', photo: 'frame' };
      step(0);
      expect(rig.group.getObjectByName('Drone')?.visible).toBe(false);
      rig.setCameraMode('follow');
      step(500);
      expect(stage.inspection).toBeNull();
      expect(rig.group.getObjectByName('Drone')?.visible).toBe(true);
      expect(h.controls.target.toArray()).toEqual([1, -30, 0]);
      expect(rig.cameraMode).toBe('follow');
    } finally {
      rig.dispose();
    }
  });

  it('restores the orbit target and original control state when leaving drone eye', async () => {
    const { rig, h, step } = await cameraScene();
    h.controls.enabled = false;
    rig.setCameraMode('drone');
    step(500);
    expect(h.camera.position.toArray()).toEqual([1, -30, 0]);
    rig.setCameraMode('free');
    expect(h.controls.target.toArray()).toEqual([4, 2, 0]);
    expect(h.controls.enabled).toBe(false);
    rig.setCameraMode('drone');
    step(500);
    rig.dispose();
    expect(h.camera.position.toArray()).toEqual([4, 2, 8]);
    expect(h.controls.target.toArray()).toEqual([4, 2, 0]);
    expect(cameraModeOf(h)).toBe('free');
  });

  it('releases drone eye for a new navigation request without replacing the chosen view', async () => {
    const { rig, h, store, step } = await cameraScene();
    try {
      rig.setCameraMode('drone');
      step(500);
      expect(h.controls.enabled).toBe(false);
      h.camera.position.set(7, 8, 9);
      h.controls.target.set(7, 8, 0);
      store.getState().flyTo({ kind: 'point', p: [7, 8, 0] });
      step(750);
      expect(rig.cameraMode).toBe('free');
      expect(h.controls.enabled).toBe(true);
      expect(h.camera.position.toArray()).toEqual([7, 8, 9]);
      expect(h.controls.target.toArray()).toEqual([7, 8, 0]);
    } finally {
      rig.dispose();
    }
  });

  it('keeps the orbit target on the ground the drone films, not a metre ahead of the lens', async () => {
    // 120 m up, camera pitched 45 degrees down: the view ray meets the ground ~170 m away. The
    // stage derives near / far, the shadow frustum and the ortho tile LOD from the distance to
    // the orbit target; a target 1 m ahead gave a near plane of 1 cm against a 58 km far plane on
    // Al-Zour, and the sea plane z-fought through the plant and the ortho (flicker).
    const s = Math.sin(-Math.PI / 8);
    const c = Math.cos(Math.PI / 8);
    const high = {
      ...flight,
      lens: { model: 'pinhole', hfovDeg: 80, aspect: 1.7778 },
      samples: [
        { t: 0, pos: [0, 120, 0], q: [s, 0, 0, c] },
        { t: 10_000, pos: [10, 120, 0], q: [s, 0, 0, c] },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(high)))),
    );
    const layer = {
      ...clip(0, 'flights/high.json'),
      lens: { model: 'pinhole' as const, hfovDeg: 80, aspect: 1.7778 },
      offsetMs: 0,
    };
    const store = createWorkspace();
    const manifest = { layers: [layer] } as unknown as ProjectManifest;
    store.getState().openProject({ id: 'p', root: 'x', manifest });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: (() => void)[] = [];
    const controls = { target: new Vector3(), enabled: true };
    const h = Object.assign(handle(), {
      controls,
      onFrame: (cb: () => void) => {
        frames.push(cb);
        return () => undefined;
      },
    });
    const rig = new VideoRig(h);
    await rig.addLayer(layer, { scene: h, url: (r) => ('path' in r ? r.path : r.hash) });
    store.getState().setActiveClip(layer.id);
    store.getState().setTime(high.startUtcMs + 2_000);
    rig.setCameraMode('drone');
    for (const f of frames) f();

    const cam = h.camera;
    expect(cam.position.y).toBeCloseTo(120);
    const toTarget = controls.target.clone().sub(cam.position);
    const look = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    // on the view axis, at the ground
    expect(toTarget.clone().normalize().dot(look)).toBeCloseTo(1, 5);
    expect(controls.target.y).toBeCloseTo(0, 3);
    expect(toTarget.length()).toBeCloseTo(120 / Math.sin(Math.PI / 4), 1);
    rig.dispose();
  });

  it('tries a calibration lens on the drone-eye camera and restores the clip lens', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(flight)))),
    );
    const layer = {
      ...clip(0, 'flights/cal.json'),
      lens: { model: 'pinhole' as const, hfovDeg: 80, aspect: 2 },
      offsetMs: 0,
    };
    const store = createWorkspace();
    store.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [layer] } as unknown as ProjectManifest,
    });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: (() => void)[] = [];
    const h = Object.assign(handle(), {
      onFrame: (cb: () => void) => {
        frames.push(cb);
        return () => undefined;
      },
    });
    const rig = new VideoRig(h);
    await rig.addLayer(layer, { scene: h, url: (r) => ('path' in r ? r.path : r.hash) });
    store.getState().setActiveClip(layer.id);
    store.getState().setTime(flight.startUtcMs + 500);
    rig.setCameraMode('drone');
    const vfov = (hfov: number) =>
      (2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / 2) * 180) / Math.PI;
    for (const f of frames) f();
    expect(h.camera.fov).toBeCloseTo(vfov(80), 3);
    rig.setLensOverride({ model: 'pinhole', hfovDeg: 70, aspect: 2 });
    for (const f of frames) f();
    expect(h.camera.fov).toBeCloseTo(vfov(70), 3);
    rig.setLensOverride(null);
    for (const f of frames) f();
    expect(h.camera.fov).toBeCloseTo(vfov(80), 3);
    rig.dispose();
  });

  it('points the camera by direction keyframes, an unsaved draft first, over the bias', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(flight)))),
    );
    const layer = {
      ...clip(0, 'flights/dir.json'),
      lens: { model: 'pinhole' as const, hfovDeg: 80, aspect: 2 },
      offsetMs: 0,
      orientation: { yawDeg: 30, pitchDeg: 0, rollDeg: 0 },
    };
    const store = createWorkspace();
    store.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [layer] } as unknown as ProjectManifest,
    });
    // the saved keyframes, from the project's orientation.json
    store.getState().setOrientation({
      schema: 'aio.orientation/1',
      clips: {
        [layer.id]: {
          keys: [
            { t: 0, yaw: 90, pitch: -30, roll: 0, fill: 'smooth' },
            { t: 1000, yaw: 130, pitch: -30, roll: 0, fill: 'smooth' },
          ],
        },
      },
      photos: {},
    });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: (() => void)[] = [];
    const h = Object.assign(handle(), {
      onFrame: (cb: () => void) => {
        frames.push(cb);
        return () => undefined;
      },
    });
    const rig = new VideoRig(h);
    await rig.addLayer(layer, { scene: h, url: (r) => ('path' in r ? r.path : r.hash) });
    store.getState().setActiveClip(layer.id);
    store.getState().setTime(flight.startUtcMs + 500);
    const heading = () => {
      for (const f of frames) f();
      const q = rig.currentPose()?.q;
      const d = new Vector3(0, 0, -1).applyQuaternion(q ?? new Quaternion());
      return ((Math.atan2(d.x, -d.z) * 180) / Math.PI + 360) % 360;
    };
    // half way between 90 and 130; the calibration bias does not apply
    expect(heading()).toBeCloseTo(110, 3);
    // the logged pose stays what the flight file says
    expect(rig.loggedPose()?.q).toEqual([0, 0, 0, 1]);
    store.getState().setDirectionDraft({
      layerId: layer.id,
      keys: [{ t: 0, yaw: 200, pitch: -30, roll: 0, fill: 'smooth' }],
    });
    expect(heading()).toBeCloseTo(200, 3);
    store.getState().setDirectionDraft({ layerId: layer.id, keys: [] });
    // no keyframes in the draft: the log (looking north) turned left by the 30 degree bias
    expect(heading()).toBeCloseTo(330, 3);
    store.getState().setDirectionDraft(null);
    expect(heading()).toBeCloseTo(110, 3);
    rig.dispose();
  });

  it('aims a lined-up clip at the shifted target', async () => {
    const still = {
      ...flight,
      samples: [
        { t: 0, pos: [0, 10, 0], q: [0, 0, 0, 1] },
        { t: 1000, pos: [0, 10, 0], q: [0, 0, 0, 1] },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(still)))),
    );
    const shift = { eastM: 10, northM: 0 };
    const stored = { ...clip(0, 'flights/aim.json'), offsetMs: 0 };
    // the engine hands the adapter the layer as placed on its date
    const layer = { ...stored, positionOffsetM: [10, 0, 0] as [number, number, number] };
    const store = createWorkspace();
    store.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [stored] } as unknown as ProjectManifest,
    });
    // stored 10 m east of the stored drone position, on the ground
    store.getState().setOrientation({
      schema: 'aio.orientation/1',
      clips: {
        [layer.id]: {
          keys: [{ t: 0, yaw: 0, pitch: 0, roll: 0, fill: 'lookAt', target: [10, 0, 0] }],
        },
      },
      photos: {},
    });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: (() => void)[] = [];
    const h = Object.assign(handle(), {
      onFrame: (cb: () => void) => {
        frames.push(cb);
        return () => undefined;
      },
    });
    const rig = new VideoRig(h);
    await rig.addLayer(layer, {
      scene: h,
      url: (r) => ('path' in r ? r.path : r.hash),
      shiftOf: () => shift,
    });
    store.getState().setActiveClip(layer.id);
    store.getState().setTime(flight.startUtcMs + 500);
    for (const f of frames) f();
    const pose = rig.currentPose();
    expect(pose?.pos.x).toBeCloseTo(10, 6);
    // drone and target moved together: it still looks 10 m east and 10 m down
    const d = new Vector3(0, 0, -1).applyQuaternion(pose?.q ?? new Quaternion());
    expect(d.x).toBeCloseTo(Math.SQRT1_2, 3);
    expect(d.y).toBeCloseTo(-Math.SQRT1_2, 3);
    rig.dispose();
  });
  it('tries a calibration position on a lined-up clip relative to its date', async () => {
    const still = {
      ...flight,
      samples: [
        { t: 0, pos: [0, 10, 0], q: [0, 0, 0, 1] },
        { t: 1000, pos: [0, 10, 0], q: [0, 0, 0, 1] },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(still)))),
    );
    const shift = { eastM: 2, northM: 1 };
    const stored = { ...clip(0, 'flights/trial.json'), offsetMs: 0 };
    // the engine hands the adapter the layer as placed on its date
    const layer = { ...stored, positionOffsetM: [2, 0, -1] as [number, number, number] };
    const store = createWorkspace();
    store.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [stored] } as unknown as ProjectManifest,
    });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const frames: (() => void)[] = [];
    const h = Object.assign(handle(), {
      onFrame: (cb: () => void) => {
        frames.push(cb);
        return () => undefined;
      },
    });
    const rig = new VideoRig(h);
    await rig.addLayer(layer, {
      scene: h,
      url: (r) => ('path' in r ? r.path : r.hash),
      shiftOf: () => shift,
    });
    store.getState().setActiveClip(layer.id);
    store.getState().setTime(flight.startUtcMs + 500);
    // the clip's own (stored) offset tried: the camera stays where the date has it
    rig.setPositionOverride([0, 0, 0]);
    for (const f of frames) f();
    expect(rig.currentPose()?.pos.toArray()).toEqual([2, 10, -1]);
    // a trial offset adds to the date's shift
    rig.setPositionOverride([1, 0, 0]);
    for (const f of frames) f();
    expect(rig.currentPose()?.pos.toArray()).toEqual([3, 10, -1]);
    rig.dispose();
  });
});

describe('the height the telemetry trace reads its elevation from', () => {
  const site = {
    name: 'Site',
    crs: { epsg: 32633 },
    origin: [500_000, 4_000_000, 62],
    layers: [],
    spaces: [
      { id: 'tank', name: 'Tank', crs: { local: 'flyability' }, origin: [0, 0, 0] },
      { id: 'yard', name: 'Yard', crs: { epsg: 32633 }, origin: [500_100, 4_000_100, 48] },
    ],
  } as unknown as ProjectManifest;

  it('is the project origin for a drone video on the map', () => {
    expect(traceOriginHeight(site, clip(0, 'flights/a.json'))).toBe(62);
  });

  it('is the origin of the space for a flight of a space with its own frame, never the project one', () => {
    expect(traceOriginHeight(site, { ...clip(0, 'flights/a.json'), space: 'tank' })).toBe(0);
    expect(traceOriginHeight(site, { ...clip(0, 'flights/a.json'), space: 'yard' })).toBe(48);
  });

  it('is zero without a project, and the project origin for a manifest of layers alone', () => {
    expect(traceOriginHeight(undefined, clip(0, 'flights/a.json'))).toBe(0);
    const bare = { layers: [], origin: [0, 0, 7] } as unknown as ProjectManifest;
    expect(traceOriginHeight(bare, clip(0, 'flights/a.json'))).toBe(7);
  });
});

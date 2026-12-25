// @vitest-environment jsdom
import { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ go: vi.fn(), toast: vi.fn() }));
vi.mock('../shell', () => ({ shell: { getState: () => ({ go: h.go }) } }));
vi.mock('@aio/ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  toast: h.toast,
}));

const { activeSpace, activeSpaceNow, setActiveSpace } = await import('../spaces/activeSpace');
const { setSpaceBusyProbe } = await import('../spaces/switchGuard');
const { followFindingVideo, openVideoAt } = await import('./videoOpen');

const video = (id: string, startUtcMs: number, space?: string) => ({
  kind: 'video' as const,
  id,
  name: id,
  src: { path: `video/${id}.mp4` },
  flight: { src: { path: `flights/${id}.json` }, startUtcMs },
  lens: { model: 'pinhole' as const, hfovDeg: 80, aspect: 1.7778 },
  offsetMs: 0,
  ...(space ? { space } : {}),
});
const localSpace = (id: string) => ({
  id,
  name: `Tank ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
});
/** Two tanks with a flight video each, and a video whose space was deleted on the way. */
const manifest = ProjectManifest.parse({
  schema: 'aio.project/1',
  id: 'p',
  name: 'Site',
  crs: { epsg: 32636 },
  origin: [0, 0, 0],
  captures: [],
  severityModels: [],
  classCatalogues: [],
  layers: [video('a1', 2000, 's-a'), video('b1', 4000, 's-b'), video('lost', 6000, 'gone')],
  spaces: [localSpace('s-a'), localSpace('s-b')],
});
type Clip = Parameters<typeof openVideoAt>[0];
const layer = (id: string) => manifest.layers.find((l) => l.id === id) as Clip;

beforeEach(() => {
  localStorage.clear();
  activeSpace().setState({ byProject: {} });
  setSpaceBusyProbe(null);
  h.go.mockClear();
  h.toast.mockClear();
  workspace.getState().openProject({ id: 'p', root: 'x', manifest });
});
afterEach(() => {
  setSpaceBusyProbe(null);
  workspace.getState().closeProject();
});

describe('Open in video', () => {
  it('brings the space of the video on screen, then its clip at the moment, not playing', () => {
    expect(activeSpaceNow()).toBe('s-a');
    expect(openVideoAt(layer('b1'), 12)).toBe(true);
    const ws = workspace.getState();
    expect(activeSpaceNow()).toBe('s-b');
    expect(ws.activeClip).toBe('b1');
    expect(ws.nowMs).toBe(4000 + 12_000);
    expect(ws.playing).toBe(false);
    expect(h.go).toHaveBeenCalledWith('scene');
  });

  it('a video whose space the project no longer lists opens outside the spaces', () => {
    expect(openVideoAt(layer('lost'), 3)).toBe(true);
    expect(activeSpaceNow()).toBe('main');
    expect(workspace.getState().activeClip).toBe('lost');
    expect(workspace.getState().nowMs).toBe(6000 + 3000);
  });

  it('with a tool open the space stays, the clip too, and a notice says why', () => {
    setActiveSpace('p', 's-a');
    setSpaceBusyProbe(() => 'measure');
    expect(openVideoAt(layer('b1'), 12)).toBe(false);
    expect(activeSpaceNow()).toBe('s-a');
    expect(workspace.getState().activeClip).toBe('a1');
    expect(h.toast).toHaveBeenCalledTimes(1);
  });
});

describe('a finding picked', () => {
  type Issues = Parameters<ReturnType<typeof workspace.getState>['openProject']>[1];
  const finding = (id: string, ext: Record<string, unknown>) => ({
    id,
    code: id,
    sightings: [],
    external: { source: 'flyability', poi: id, ...ext },
  });
  const open = (issues: unknown[]) => {
    workspace.getState().openProject({ id: 'p', root: 'x', manifest }, issues as Issues);
  };

  it('brings its video to its moment, not playing, and leaves the screen and the space as they are', () => {
    open([finding('f1', { flight: 'a', video: { layer: 'a1', t: 39 } })]);
    workspace.getState().setActiveClip(null);
    workspace.getState().play();
    expect(followFindingVideo('f1')).toBe(true);
    const ws = workspace.getState();
    expect(ws.activeClip).toBe('a1');
    expect(ws.nowMs).toBe(2000 + 39_000);
    expect(ws.playing).toBe(false);
    expect(activeSpaceNow()).toBe('s-a');
    expect(h.go).not.toHaveBeenCalled();
  });

  it('a second finding moves the video again', () => {
    open([
      finding('f1', { flight: 'a', video: { layer: 'a1', t: 39 } }),
      finding('f2', { flight: 'a', video: { layer: 'a1', t: 49 } }),
    ]);
    followFindingVideo('f1');
    expect(followFindingVideo('f2')).toBe(true);
    expect(workspace.getState().nowMs).toBe(2000 + 49_000);
  });

  it('returns to a locally drawn video finding at its first marked frame', () => {
    const marked = (layer: string) => ({
      id: layer,
      code: layer,
      source: 'human',
      sightings: [
        {
          on: 'video',
          layer,
          track: [{ t: 9.125, geom: { type: 'box', x: 10, y: 20, w: 30, h: 40 } }],
        },
      ],
    });
    open([marked('a1'), marked('b1'), marked('lost')]);
    workspace.getState().play();
    expect(followFindingVideo('a1')).toBe(true);
    expect(workspace.getState()).toMatchObject({ activeClip: 'a1', nowMs: 11_125, playing: false });
    expect(followFindingVideo('b1')).toBe(false);
    setActiveSpace('p', 'main');
    expect(followFindingVideo('lost')).toBe(false);
    expect(h.go).not.toHaveBeenCalled();
  });

  it('moves nothing for a finding without a moment, of a video of another space, or for any other issue', () => {
    open([
      finding('none', { flight: 'a' }),
      finding('other', { flight: 'b', video: { layer: 'b1', t: 5 } }),
      { id: 'plain', code: 'plain', sightings: [] },
    ]);
    const before = workspace.getState().nowMs;
    for (const id of ['none', 'other', 'plain', 'missing'])
      expect(followFindingVideo(id)).toBe(false);
    expect(workspace.getState().nowMs).toBe(before);
    expect(activeSpaceNow()).toBe('s-a');
  });
});

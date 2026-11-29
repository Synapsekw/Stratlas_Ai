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
const { openVideoAt } = await import('./videoOpen');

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

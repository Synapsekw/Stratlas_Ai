// @vitest-environment jsdom
import type * as Video from '@aio/video';
import type { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The drone's right-click menu on the flight video of a space with its own frame: the rows that
 * need a map stay listed, greyed, each with its reason as a second line (never a native tooltip).
 * The 3D view is stood in for: a right-click on its pane hits the drone of the active clip.
 */
const scene = { fake: true };
vi.mock('./activeViews', () => ({ useScene: () => scene, useMap: () => null }));
vi.mock('./droneHits', () => ({
  rigHit: () => ({ kind: 'rig' }),
  claimEvent: () => undefined,
  clipAtFlightTime: () => null,
  nearestSampleMs: () => null,
}));
vi.mock('@aio/video', async (importOriginal) => ({
  ...(await importOriginal<typeof Video>()),
  videoRig: () => ({ cameraMode: 'free', flightOf: () => null }),
  setCameraMode: () => undefined,
  setFrustumOn: () => undefined,
}));
vi.mock('../media', () => ({
  loadFlight: () => undefined,
  getMedia: () => ({ projectId: 'p', durations: {}, flights: {} }),
}));

const { DroneMenu } = await import('./DroneMenu');
const { alignCamera } = await import('./alignSession');

const video = (id: string, space?: string) => ({
  kind: 'video',
  id,
  name: id,
  visible: true,
  src: { path: `video/${id}.mp4` },
  flight: { src: { path: `flights/${id}.json` }, startUtcMs: 0 },
  lens: { model: 'pinhole', hfovDeg: 80, aspect: 1.7778 },
  offsetMs: 0,
  ...(space ? { space } : {}),
});
const manifest = {
  schema: 'aio.project/1',
  id: 'p',
  name: 'Site',
  crs: { epsg: 32640 },
  origin: [0, 0, 0],
  captures: [],
  severityModels: [],
  classCatalogues: [],
  spaces: [{ id: 's-a', name: 'Tank 4', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
  layers: [video('site'), video('tank', 's-a')],
} as unknown as ProjectManifest;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let pane: HTMLDivElement;
let root: Root | undefined;
beforeEach(() => {
  pane = document.createElement('div');
  pane.className = 'pane-3d';
  host = document.createElement('div');
  document.body.append(pane, host);
  workspace.getState().openProject({ id: 'p', root: '/p', manifest });
  root = createRoot(host);
  act(() => root?.render(<DroneMenu />));
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  pane.remove();
  workspace.getState().closeProject();
});

const row = (id: string) => document.querySelector<HTMLElement>(`[data-testid="drone-menu-${id}"]`);
/** Right-click the drone of `clip` in the 3D view. */
function openOn(clip: string): void {
  act(() => {
    workspace.getState().setActiveClip(clip);
  });
  act(() => {
    pane.dispatchEvent(new MouseEvent('pointerdown', { button: 2, clientX: 40, clientY: 40 }));
    pane.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 40, clientY: 40, bubbles: true, cancelable: true }),
    );
  });
}

describe('the drone menu on a flight video of a space with its own frame', () => {
  it('greys Align camera to map and Copy position, each with its reason as text', () => {
    const start = vi.spyOn(alignCamera.getState(), 'start');
    openOn('tank');
    for (const [id, reason] of [
      ['align', 'This space has its own frame'],
      ['copy', 'Needs map coordinates. This space has its own frame.'],
    ] as const) {
      const el = row(id);
      expect(el, id).not.toBeNull();
      expect(el?.getAttribute('aria-disabled')).toBe('true');
      // the reason is a second line of the row, and no native tooltip
      expect(el?.querySelector('.menu-note')?.textContent).toContain(reason);
      expect(el?.hasAttribute('title')).toBe(false);
    }
    // no keyframe row on a flight that has nothing to be aligned to
    expect(row('set-key')).toBeNull();
    // the rows that need no map stay as they are
    for (const id of ['drone-eye', 'play', 'footprint'])
      expect(row(id)?.hasAttribute('aria-disabled'), id).toBe(false);
    act(() => row('align')?.click());
    expect(start).not.toHaveBeenCalled();
    start.mockRestore();
  });

  it('leaves the same rows open on a flight video that is on the map', () => {
    openOn('site');
    for (const id of ['align', 'copy']) {
      expect(row(id)?.hasAttribute('aria-disabled'), id).toBe(false);
      expect(row(id)?.querySelector('.menu-note'), id).toBeNull();
    }
  });
});

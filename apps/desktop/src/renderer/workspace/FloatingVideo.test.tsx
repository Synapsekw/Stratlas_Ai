// @vitest-environment jsdom
import type { Layer } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { pairedCamera } from './video/pairedCamera';
import { act, createRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { threeDates } from './__fixtures__/threeDates';
import { FloatingVideo } from './FloatingVideo';
import { VideoStripStart } from './video/VideoTile';
import { videoDock, dockClipOf } from './video/videoDockStore';
import { useVideoDockBridge } from './video/videoDockBridge';
import { useStageKeys } from './stageKeys';
import { shell, useShell } from '../shell';

// the frame and the annotator draw nothing here: the tile and the window's controls are under test
vi.mock('@aio/video', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  VideoWindow: ({ children }: { children?: ReactNode }) => <div data-video-window>{children}</div>,
}));
vi.mock('@aio/annotate', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  VideoAnnotator: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class {
  observe = () => undefined;
  unobserve = () => undefined;
  disconnect = () => undefined;
};

const clip = {
  kind: 'video',
  id: 'c1',
  name: 'Clip c1',
  visible: true,
  src: { path: 'video/c1.mp4' },
  flight: { src: { path: 'flights/f1.json' }, startUtcMs: 1_700_000_000_000 },
  lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
  offsetMs: 0,
} as Layer;
const manifest = { ...threeDates, layers: [clip] };

let host: HTMLDivElement;
let root: Root | undefined;
const stageRef = createRef<HTMLDivElement>();

function render(ui: ReactNode) {
  act(() => {
    root ??= createRoot(host);
    root.render(ui);
  });
}
const button = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.getAttribute('aria-label') === name,
  );
const mode = () => videoDock.getState().byProject.p;

beforeEach(() => {
  localStorage.clear();
  videoDock.setState({ byProject: {}, rect: null, beforeClose: {}, focus: null });
  shell.setState({ videoHidden: false, videoDocked: true });
  host = document.createElement('div');
  document.body.append(host);
  workspace.getState().openProject({ id: 'p', root: '/p', manifest });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  workspace.getState().closeProject();
  vi.restoreAllMocks();
});

describe('inspection flight controls', () => {
  const space = {
    id: 'room',
    name: 'Room',
    crs: { local: 'flyability' },
    origin: [0, 0, 0] as [number, number, number],
    source: { kind: 'flyability' as const, inspectionId: 'inspection' },
  };
  const main = { ...clip, id: 'room-flight-video', space: space.id };
  const thermal = { ...clip, id: 'room-flight-thermal-video', space: space.id };
  const room = { ...manifest, spaces: [space], layers: [main, thermal] };

  it('pairs older copies by stable ids only inside the same room and flight', () => {
    expect(pairedCamera(room, main.id)).toEqual({ id: thermal.id, kind: 'thermal' });
    expect(pairedCamera(room, thermal.id)).toEqual({ id: main.id, kind: 'main' });
    expect(
      pairedCamera({ ...room, layers: [main, { ...thermal, space: 'other' }] }, main.id),
    ).toBeNull();
    expect(pairedCamera({ ...room, layers: [main] }, main.id)).toBeNull();
    expect(pairedCamera(manifest, 'c1')).toBeNull();
  });

  it('uses the import record for renamed cameras and excludes missing or stale copies', () => {
    const other = { ...thermal, id: 'second-camera' };
    const from = { flight: 'f', kind: 'main' as const, layer: main.id, state: 'ready' as const };
    const to = { ...from, kind: 'thermal' as const, layer: other.id };
    function withCopy(state: 'ready' | 'waiting' | 'failed', flight = from.flight) {
      const summary = {
        at: '2026-01-01T00:00:00Z',
        clouds: { flights: 1, merged: 0 },
        flightLines: 1,
        findings: { total: 0, unrated: 0, unplaced: 0, differ: 0 },
        pictures: { original: 0, annotated: 0, thermal: 0 },
        leftOut: {
          poisWithoutSnapshot: 0,
          adjustedPictures: 0,
          cameraFrames: 0,
          thumbnails: 0,
          invalidPoses: 0,
        },
        videos: {
          main: 1,
          thermal: 1,
          bytes: 1000,
          missing: 0,
          copies: [from, { ...to, state, flight }],
        },
      };
      return {
        ...room,
        layers: [main, other],
        spaces: [{ ...space, source: { ...space.source, summary } }],
      };
    }
    expect(pairedCamera(withCopy('ready'), main.id)).toEqual({ id: other.id, kind: 'thermal' });
    expect(pairedCamera(withCopy('ready'), other.id)).toEqual({ id: main.id, kind: 'main' });
    expect(pairedCamera(withCopy('waiting'), main.id)).toBeNull();
    expect(pairedCamera(withCopy('failed'), other.id)).toBeNull();
    expect(pairedCamera(withCopy('ready', 'different-flight'), main.id)).toBeNull();
    expect(pairedCamera({ ...withCopy('ready'), layers: [main] }, main.id)).toBeNull();
  });

  it('offers the paired video, stepping and follow in both layouts without losing the selection', () => {
    workspace.getState().openProject({ id: 'p', root: '/p', manifest: room });
    workspace.getState().select({ kind: 'issue', id: 'finding' });
    workspace.getState().setTime(1_700_000_008_125);
    render(<VideoStripStart />);
    expect(button('Switch to thermal video')).toBeDefined();
    expect(button('Next frame')).toBeDefined();
    act(() => button('Switch to thermal video')?.click());
    expect(workspace.getState().activeClip).toBe(thermal.id);
    expect(workspace.getState().selection).toMatchObject({ kind: 'issue', id: 'finding' });
    expect(workspace.getState().nowMs).toBe(1_700_000_008_125);
    act(() => button('Pop out the video')?.click());
    render(<FloatingVideo layerId={thermal.id} stageRef={stageRef} />);
    expect(button('Previous frame')).toBeDefined();
    expect(button('Follow the drone')).toBeDefined();
    act(() => button('Switch to main video')?.click());
    expect(workspace.getState().activeClip).toBe(main.id);
  });
});

describe('the docked tile in the bottom strip', () => {
  it('shows the project video with Play, Pop out and Close', () => {
    render(<VideoStripStart />);
    const tile = host.querySelector('[data-testid="video-tile"]');
    expect(tile?.getAttribute('aria-label')).toBe('Video Clip c1');
    expect(tile?.querySelector('[data-video-window]')).not.toBeNull();
    expect(button('Play the video')).toBeDefined();
    act(() => button('Pop out the video')?.click());
    expect(mode()).toBe('floating');
    expect(host.querySelector('[data-testid="video-tile"]')).toBeNull();
  });

  it('closed, a Show button brings the tile back', () => {
    render(<VideoStripStart />);
    act(() => button('Close the video')?.click());
    expect(mode()).toBe('closed');
    expect(host.querySelector('[data-testid="video-tile"]')).toBeNull();
    act(() => button('Show the video')?.click());
    expect(mode()).toBe('docked');
    expect(host.querySelector('[data-testid="video-tile"]')).not.toBeNull();
  });

  it('has nothing to show without video', () => {
    workspace
      .getState()
      .openProject({ id: 'p', root: '/p', manifest: { ...manifest, layers: [] } });
    render(<VideoStripStart />);
    expect(host.innerHTML).toBe('');
  });
});

describe('the popped-out window', () => {
  it('pops in to the strip and closes', () => {
    videoDock.getState().popOut('p');
    render(<FloatingVideo layerId="c1" stageRef={stageRef} />);
    expect(host.querySelector('[data-testid="video-window"]')).not.toBeNull();
    expect(host.querySelectorAll('.vwin-rs')).toHaveLength(8);
    act(() => button('Pop in to the bottom strip')?.click());
    expect(mode()).toBe('docked');
    act(() => button('Close the video')?.click());
    expect(mode()).toBe('closed');
  });
});

describe('a project with no active clip', () => {
  function Scene() {
    useVideoDockBridge();
    useStageKeys(null);
    const hidden = useShell((s) => s.videoHidden);
    // as the Scene's strip does: closed shows the Show button, hidden otherwise
    return <VideoStripStart hidden={hidden && videoDock.getState().byProject.p !== 'closed'} />;
  }
  const pressW = () => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
    });
  };

  it('shows the tile, W hides and shows it, and the island tile reads the same clip', () => {
    act(() => {
      workspace.getState().setActiveClip(null);
    });
    expect(workspace.getState().activeClip).toBeNull();
    // the island's Video tile and the W key read this: a clip to show, though none is active
    expect(dockClipOf(workspace.getState())).toBe('c1');
    render(<Scene />);
    expect(host.querySelector('[data-testid="video-tile"]')).not.toBeNull();
    pressW();
    expect(shell.getState().videoHidden).toBe(true);
    expect(mode()).toBe('closed');
    expect(host.querySelector('[data-testid="video-tile"]')).toBeNull();
    expect(host.querySelector('[data-testid="video-show"]')).not.toBeNull();
    pressW();
    expect(shell.getState().videoHidden).toBe(false);
    expect(host.querySelector('[data-testid="video-tile"]')).not.toBeNull();
  });
});

// @vitest-environment jsdom
import type { Layer, ProjectManifest } from '@aio/schema';
import { createWorkspace, nowOf } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acquirePlayer, releasePlayer, stepVideoFrame } from './player';
import * as frameIndex from './frameIndex';
import { configureVideo } from './runtime';

const START = 1_776_000_000_000;
const layer: Extract<Layer, { kind: 'video' }> = {
  kind: 'video',
  id: 'v1',
  name: 'clip',
  visible: true,
  src: { path: 'video/v1.mp4' },
  flight: { src: { path: 'flights/a.json' }, startUtcMs: START },
  lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
  offsetMs: 0,
};

/** jsdom has no media playback: a video that plays and pauses as asked, and fires the events. */
function fakeMedia() {
  const paused = new WeakMap<HTMLMediaElement, boolean>();
  const plays = vi.fn();
  const proto = HTMLMediaElement.prototype;
  vi.spyOn(proto, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return paused.get(this) ?? true;
  });
  vi.spyOn(proto, 'readyState', 'get').mockReturnValue(4);
  vi.spyOn(proto, 'duration', 'get').mockReturnValue(30);
  vi.spyOn(proto, 'play').mockImplementation(function (this: HTMLMediaElement) {
    plays();
    paused.set(this, false);
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(proto, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    if (paused.get(this) ?? true) return;
    paused.set(this, true);
    this.dispatchEvent(new Event('pause'));
  });
  vi.spyOn(proto, 'load').mockImplementation(() => undefined);
  /** What the browser does when a playing video leaves the page. */
  const pauseByBrowser = (v: HTMLMediaElement) => {
    paused.set(v, true);
    v.dispatchEvent(new Event('pause'));
  };
  return { plays, pauseByBrowser };
}

describe('the clip player', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });
  afterEach(() => {
    releasePlayer(layer.id);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function setupPlayer() {
    fakeMedia();
    const store = createWorkspace();
    store.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [layer] } as unknown as ProjectManifest,
    });
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    return { store, player: acquirePlayer(layer.id) };
  }

  it('seeks a newly opened camera before letting its first frame drive playback', () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => callbacks.push(cb));
    const { store, player } = setupPlayer();
    const video = player.video;
    let ready = 0;
    let seeking = false;
    Object.defineProperties(video, {
      readyState: { get: () => ready },
      seeking: { get: () => seeking },
    });
    store.getState().setTime(START + 9000);
    store.getState().play();
    // A compositor callback for frame zero can precede delivery of loadedmetadata.
    ready = 4;
    callbacks.shift()?.(16);
    expect(nowOf(store)).toBe(START + 9000);
    expect(video.paused).toBe(true);
    ready = 1;
    seeking = true;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(9);
    expect(video.paused).toBe(true);
    ready = 4;
    seeking = false;
    video.dispatchEvent(new Event('seeked'));
    expect(video.paused).toBe(false);
    expect(nowOf(store)).toBe(START + 9000);
    video.currentTime = 9.1;
    callbacks.shift()?.(32);
    expect(nowOf(store)).toBe(START + 9100);
  });

  it('ignores a late frame from before a seek while the decoder is catching up', () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => callbacks.push(cb));
    const { store, player } = setupPlayer();
    store.getState().play();
    store.getState().setTime(START + 9000);
    Object.defineProperty(player.video, 'seeking', { value: true });
    player.video.currentTime = 1;
    callbacks.shift()?.(16);
    expect(nowOf(store)).toBe(START + 9000);
  });

  it('does not let a closed player stop another view of the same clip', () => {
    const { store, player } = setupPlayer();
    releasePlayer(layer.id);
    store.getState().play();
    player.video.dispatchEvent(new Event('ended'));
    expect(store.getState().playing).toBe(true);
    expect(nowOf(store)).toBe(START);
  });

  it('rejects waiting frame captures on disposal or an earlier decode error', async () => {
    const { player } = setupPlayer();
    Object.defineProperty(player.video, 'seeking', { value: true });
    const pending = player.ready();
    releasePlayer(layer.id);
    await expect(pending).rejects.toThrow(/closed/i);
    const broken = acquirePlayer(layer.id);
    broken.video.dispatchEvent(new Event('error'));
    await expect(broken.ready()).rejects.toThrow(/could not play/i);
  });

  it('steps through actual thermal timestamps in order and stays on the first and last frames', async () => {
    vi.spyOn(frameIndex, 'loadFrameIndex').mockResolvedValue({
      frameTimesMs: [0, 116.75, 233.4, 350],
      fps: 8.57,
    });
    const { store, player } = setupPlayer();
    store.getState().play();
    stepVideoFrame(layer.id, 1);
    stepVideoFrame(layer.id, 1);
    expect(store.getState().playing).toBe(false);
    await vi.waitFor(() => {
      expect(player.fps).toBe(8.57);
    });
    expect(nowOf(store) - START).toBeCloseTo(233.4, 0);
    expect(player.video.currentTime).toBeCloseTo(0.2334, 3);
    stepVideoFrame(layer.id, 1);
    stepVideoFrame(layer.id, 1);
    expect(nowOf(store) - START).toBeCloseTo(350, 0);
    stepVideoFrame(layer.id, -1);
    expect(nowOf(store) - START).toBeCloseTo(233.4, 0);
    stepVideoFrame(layer.id, -1);
    stepVideoFrame(layer.id, -1);
    stepVideoFrame(layer.id, -1);
    expect(nowOf(store)).toBe(START);
    expect(player.status).toBe('ready');
  });

  it.each(['seek', 'clip switch'])('does not apply a pending step after a %s', async (action) => {
    vi.spyOn(frameIndex, 'loadFrameIndex').mockResolvedValue({
      frameTimesMs: [0, 117, 234],
      fps: 8.55,
    });
    const { store, player } = setupPlayer();
    stepVideoFrame(layer.id, 1);
    if (action === 'seek') store.getState().setTime(START + 20);
    else store.getState().setActiveClip(null);
    await vi.waitFor(() => {
      expect(player.fps).toBe(8.55);
    });
    expect(nowOf(store)).toBe(action === 'seek' ? START + 20 : START);
  });

  it('bounds the fallback frame step when a media source has no MP4 index', async () => {
    vi.spyOn(frameIndex, 'loadFrameIndex').mockRejectedValue(new Error('Not an MP4'));
    const { store } = setupPlayer();
    store.getState().setTime(START + 5);
    stepVideoFrame(layer.id, -1);
    await vi.waitFor(() => {
      expect(nowOf(store)).toBe(START);
    });
    store.getState().setTime(START + 29_999);
    stepVideoFrame(layer.id, 1);
    expect(nowOf(store)).toBe(START + 30_000);
  });

  it('plays on when the browser pauses the clock video, while the workspace plays', () => {
    const media = fakeMedia();
    const store = createWorkspace();
    store.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [layer] } as unknown as ProjectManifest,
    });
    store.getState().setActiveClip('v1');
    store.getState().setTime(START + 2000);
    configureVideo({ store, resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash) });
    const player = acquirePlayer('v1');
    store.getState().play();
    expect(player.video.paused).toBe(false);
    const asked = media.plays.mock.calls.length;

    // taken out of the page (the video window closed, the Scene screen left with its 3D view
    // kept): it is still the clock, so it plays on
    media.pauseByBrowser(player.video);
    expect(media.plays.mock.calls.length).toBe(asked + 1);
    expect(player.video.paused).toBe(false);

    // a pause the workspace asks for stays
    store.getState().pause();
    expect(player.video.paused).toBe(true);
    expect(media.plays.mock.calls.length).toBe(asked + 1);
    releasePlayer('v1');
  });
});

import { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as media from '../media';
import { threeDates } from './__fixtures__/threeDates';
import { pickClip, selectClip, stepToClip, switchCameraClip } from './pickClip';

beforeEach(() => {
  workspace.getState().openProject({ id: 'p3', root: '/p3', manifest: threeDates });
});
afterEach(() => {
  workspace.getState().closeProject();
  vi.restoreAllMocks();
});

describe('camera changes within a flight', () => {
  const start = 1_700_000_000_000;
  const main = 'room-flight-video';
  const thermal = 'room-flight-thermal-video';
  const layer = (id: string, space = 'room') => ({
    kind: 'video',
    id,
    name: id,
    space,
    src: { path: `video/${id}.mp4` },
    flight: { src: { path: 'flights/flight.json' }, startUtcMs: start },
    lens: { model: 'pinhole', hfovDeg: 70, aspect: 1.3333 },
    offsetMs: 1200.375,
  });
  const room = ProjectManifest.parse({
    ...threeDates,
    captures: [],
    severityModels: [],
    classCatalogues: [],
    spaces: ['room', 'other'].map((id) => ({
      id,
      name: id,
      crs: { local: 'flyability' },
      origin: [0, 0, 0],
      source: { kind: 'flyability', inspectionId: id },
    })),
    layers: [layer(main), layer(thermal), layer('other-video', 'other'), layer('later')],
  });
  const bar = { layerId: thermal, startMs: start + 1200.375, endMs: start + 61_200.375 };

  beforeEach(() => {
    vi.spyOn(media, 'getMedia').mockReturnValue({
      projectId: 'p',
      durations: { [main]: 60_090, [thermal]: 60_000 },
      flights: {},
    });
    workspace.getState().openProject({ id: 'p', root: '/p', manifest: room });
    workspace.getState().select({ kind: 'issue', id: 'finding' });
    workspace.getState().setTime(start + 13_456.75);
  });

  it('keeps the finding, exact clock and playback when switching to a hidden camera', () => {
    const ws = workspace.getState();
    ws.setLayerVisible(thermal, false);
    ws.setRate(2);
    ws.play();
    switchCameraClip(thermal);
    expect(workspace.getState()).toMatchObject({
      activeClip: thermal,
      selection: { kind: 'issue', id: 'finding' },
      nowMs: start + 13_456.75,
      playing: true,
      rate: 2,
    });
    expect(workspace.getState().hidden[thermal]).toBeUndefined();
  });

  it('uses the last available frame if the other camera stopped slightly earlier', () => {
    workspace.getState().setTime(start + 61_260);
    pickClip(thermal, undefined, bar);
    expect(workspace.getState().nowMs).toBe(start + 61_199.375);
    expect(workspace.getState().playing).toBe(false);
  });

  it('never starts a running camera outside its recording, even for a synchronous player', () => {
    const ws = workspace.getState();
    ws.setTime(start + 61_260);
    ws.play();
    const stop = workspace.subscribe((s) => {
      if (s.activeClip === thermal && s.playing && s.nowMs > bar.endMs) s.pause();
    });
    try {
      switchCameraClip(thermal);
      expect(workspace.getState().playing).toBe(true);
    } finally {
      stop();
    }
  });

  it('ignores durations from a previous project while the new files are being probed', () => {
    vi.mocked(media.getMedia).mockReturnValue({
      projectId: 'previous',
      durations: { later: 2000 },
      flights: {},
    });
    selectClip('later');
    expect(workspace.getState().nowMs).toBe(start + 13_456.75);
  });

  it('steps to the paired camera in place, and to a different clip at its start', () => {
    stepToClip(bar);
    expect(workspace.getState().activeClip).toBe(thermal);
    expect(workspace.getState().nowMs).toBe(start + 13_456.75);
    expect(workspace.getState().selection?.kind).toBe('issue');
    stepToClip({ ...bar, layerId: 'later', startMs: start + 100_000 });
    expect(workspace.getState().activeClip).toBe('later');
    expect(workspace.getState().nowMs).toBe(start + 100_000);
    expect(workspace.getState().selection?.kind).toBe('clip');
  });

  it('ignores a stale camera request from another space', () => {
    switchCameraClip('other-video');
    expect(workspace.getState().activeClip).toBe(main);
    expect(workspace.getState().nowMs).toBe(start + 13_456.75);
  });
});
const clip = { startMs: 0, endMs: 60_000 };

describe('pickClip', () => {
  it('selects the clip and seeks to the clicked time without playing', () => {
    pickClip('clip-oct', 12_345, clip);
    const s = workspace.getState();
    expect(s.activeClip).toBe('clip-oct');
    expect(s.selection).toMatchObject({ kind: 'clip', id: 'clip-oct' });
    expect(s.nowMs).toBe(12_345);
    expect(s.playing).toBe(false);
  });
  it('from the keyboard moves the clock to the clip start only when it is outside', () => {
    workspace.getState().setTime(100_000);
    pickClip('clip-oct', undefined, clip);
    expect(workspace.getState().nowMs).toBe(0);
    workspace.getState().setTime(30_000);
    pickClip('clip-oct', undefined, clip);
    expect(workspace.getState().nowMs).toBe(30_000);
    expect(workspace.getState().playing).toBe(false);
  });

  it('keeps the last few frames when a clip is chosen from the keyboard', () => {
    workspace.getState().setTime(59_950);
    pickClip('clip-oct', undefined, clip);
    expect(workspace.getState().nowMs).toBe(59_950);
  });

  it('does not rewind a longer recording while the timeline still estimates its length', () => {
    workspace.getState().setTime(179_950);
    pickClip('clip-oct', undefined, { ...clip, estimated: true });
    expect(workspace.getState().nowMs).toBe(179_950);
  });
});

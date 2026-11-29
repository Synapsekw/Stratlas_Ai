import { ProjectManifest } from '@aio/schema';
import { createWorkspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createActiveSpaceStore } from '../../spaces/activeSpace';
import { dockClipOf } from './videoDockStore';
import {
  clipOnScreen,
  followClipScope,
  layersOnScreen,
  videoOnStrip,
  videosOnScreen,
} from './videoScope';

const video = (id: string, startUtcMs: number, space?: string) => ({
  kind: 'video' as const,
  id,
  name: id,
  src: { path: `video/${id}.mp4` },
  flight: { src: { path: `flights/${id}.json` }, startUtcMs },
  lens: { model: 'pinhole' as const, hfovDeg: 80, aspect: 1.7778 },
  offsetMs: 500,
  ...(space ? { space } : {}),
});
const photos = (id: string, space?: string) => ({
  kind: 'photos' as const,
  id,
  name: id,
  items: [],
  ...(space ? { space } : {}),
});
const localSpace = (id: string) => ({
  id,
  name: `Tank ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability' as const, inspectionId: `insp-${id}` },
});
const base = {
  schema: 'aio.project/1' as const,
  id: 'p1',
  name: 'Tank survey',
  crs: { epsg: 32636 },
  origin: [0, 0, 0] as [number, number, number],
  captures: [],
  severityModels: [],
  classCatalogues: [],
};
/** A drone video on the map, then two tanks: one with two flight videos, one with one. */
const mixed = ProjectManifest.parse({
  ...base,
  layers: [
    video('site', 1000),
    video('a1', 2000, 's-a'),
    video('a2', 3000, 's-a'),
    video('b1', 4000, 's-b'),
    photos('shots', 's-c'),
  ],
  spaces: [localSpace('s-a'), localSpace('s-b'), localSpace('s-c')],
});
/** One listed space that holds everything: the window is not scoped. */
const single = ProjectManifest.parse({
  ...base,
  layers: [video('a1', 2000, 's-a'), video('a2', 3000, 's-a')],
  spaces: [localSpace('s-a')],
});
const ids = (ls: readonly { id: string }[]) => ls.map((l) => l.id);

describe('the videos of the space on screen', () => {
  it('lists the videos of that space only, in manifest order', () => {
    expect(ids(videosOnScreen(mixed, 's-a'))).toEqual(['a1', 'a2']);
    expect(ids(videosOnScreen(mixed, 's-b'))).toEqual(['b1']);
    expect(ids(videosOnScreen(mixed, 'main'))).toEqual(['site']);
    expect(videosOnScreen(mixed, 's-c')).toEqual([]);
    expect(ids(layersOnScreen(mixed, 's-c'))).toEqual(['shots']);
  });

  it('a space without a video has no footage for the strip, whatever the other spaces hold', () => {
    // the strip lists the videos of the space on screen: with none it is not shown at all
    expect(videoOnStrip(mixed, 's-c', true)).toBe(false);
    expect(videoOnStrip(mixed, 's-a', true)).toBe(true);
    expect(videoOnStrip(mixed, 'main', true)).toBe(true);
    // a project that shows one space is not scoped: its videos are the strip's
    expect(videoOnStrip(single, 's-a', false)).toBe(true);
    expect(videoOnStrip(mixed, 's-c', false)).toBe(true);
    expect(videoOnStrip({ ...single, layers: [] }, 's-a', false)).toBe(false);
  });

  it('lists every video of a project that shows one space', () => {
    expect(ids(videosOnScreen(single, 's-a'))).toEqual(['a1', 'a2']);
    expect(layersOnScreen(single, 's-a')).toBe(single.layers);
  });

  it('the clip a command acts on: the active one while on screen, else the first on screen', () => {
    expect(clipOnScreen(mixed, 's-a', 'a2')?.id).toBe('a2');
    expect(clipOnScreen(mixed, 's-a', 'b1')?.id).toBe('a1');
    expect(clipOnScreen(mixed, 's-a', null)?.id).toBe('a1');
    expect(clipOnScreen(mixed, 's-c', 'a1')).toBeNull();
  });

  it('the video tile never falls back to a video of another space', () => {
    const ws = { project: { manifest: mixed }, activeClip: null };
    // unscoped, as before: the project's first video
    expect(dockClipOf(ws)).toBe('site');
    expect(dockClipOf(ws, layersOnScreen(mixed, 's-b'))).toBe('b1');
    expect(dockClipOf(ws, layersOnScreen(mixed, 's-c'))).toBeNull();
    // an active clip of another space is not shown either
    expect(dockClipOf({ ...ws, activeClip: 'a2' }, layersOnScreen(mixed, 's-b'))).toBe('b1');
    expect(dockClipOf({ ...ws, activeClip: 'a2' }, layersOnScreen(mixed, 's-a'))).toBe('a2');
  });
});

describe('the active clip follows the space on screen', () => {
  let store: ReturnType<typeof createWorkspace>;
  let spaces: ReturnType<typeof createActiveSpaceStore>;
  let stop: () => void;
  const clip = () => store.getState().activeClip;
  const open = (manifest: ProjectManifest) => {
    store.getState().openProject({ id: 'p1', root: 'x', manifest });
  };

  beforeEach(() => {
    store = createWorkspace();
    spaces = createActiveSpaceStore(null);
    stop = followClipScope(store, spaces);
  });
  afterEach(() => {
    stop();
  });

  it('opening a project picks a video of the space on screen, not the first of the project', () => {
    open(mixed);
    // the first listed space is on screen: its first video, at its start
    expect(clip()).toBe('a1');
    expect(store.getState().nowMs).toBe(2500);
  });

  it('opening on the space left last time picks a video of that space', () => {
    spaces.getState().set('p1', 's-b');
    open(mixed);
    expect(clip()).toBe('b1');
    expect(store.getState().nowMs).toBe(4500);
  });

  it('a space without a video has no active clip', () => {
    spaces.getState().set('p1', 's-c');
    open(mixed);
    expect(clip()).toBeNull();
  });

  it('another space coming on screen takes its own video and stops the playback', () => {
    open(mixed);
    store.getState().setActiveClip('a2');
    store.getState().play();
    spaces.getState().set('p1', 's-b');
    expect(clip()).toBe('b1');
    expect(store.getState().playing).toBe(false);
    expect(store.getState().nowMs).toBe(4500);
    spaces.getState().set('p1', 'main');
    expect(clip()).toBe('site');
  });

  it('a clip of the space on screen is left alone, and so is its clock', () => {
    open(mixed);
    store.getState().setActiveClip('a2');
    store.getState().setTime(3900);
    // an edit of the project (a rename) changes nothing
    store.getState().replaceManifest({ ...mixed, name: 'Renamed' });
    expect(clip()).toBe('a2');
    expect(store.getState().nowMs).toBe(3900);
  });

  it('a video opened in another space is not undone: the caller switches first', () => {
    spaces.getState().set('p1', 's-b');
    open(mixed);
    // as Open in video does: the space first, then the clip and its moment
    spaces.getState().set('p1', 's-a');
    store.getState().setActiveClip('a2');
    store.getState().setTime(3800);
    expect(clip()).toBe('a2');
    expect(store.getState().nowMs).toBe(3800);
  });

  it('the active clip leaving with its space is replaced by one on screen', () => {
    spaces.getState().set('p1', 's-b');
    open(mixed);
    // s-b is deleted with its video: the first space comes on screen
    store.getState().replaceManifest({
      ...mixed,
      layers: mixed.layers.filter((l) => l.id !== 'b1'),
      spaces: (mixed.spaces ?? []).filter((s) => s.id !== 's-b'),
    });
    expect(clip()).toBe('a1');
  });

  it('a project that shows one space keeps the clip the workspace picked', () => {
    open(single);
    expect(clip()).toBe('a1');
    store.getState().setActiveClip(null);
    store.getState().replaceManifest({ ...single, name: 'Renamed' });
    // the workspace's own rule, untouched
    expect(clip()).toBe('a1');
  });

  it('after the stop nothing is followed', () => {
    open(mixed);
    stop();
    spaces.getState().set('p1', 's-b');
    expect(clip()).toBe('a1');
  });
});

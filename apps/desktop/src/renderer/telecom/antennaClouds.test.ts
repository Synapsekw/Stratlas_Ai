import type { ProjectManifest } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { antennaClouds, localAntennaClouds } from './antennaClouds';

const cloud = (id: string, space?: string) => ({
  kind: 'pointcloud',
  id,
  name: id,
  visible: true,
  ...(space ? { space } : {}),
});
const tank = { id: 's-a', name: 'Tank', crs: { local: 'tank' }, origin: [0, 0, 0] };
const manifest = (over: Record<string, unknown>) =>
  ({
    id: 'p',
    name: 'P',
    crs: { epsg: 32636 },
    origin: [0, 0, 0],
    layers: [],
    ...over,
  }) as unknown as ProjectManifest;
const ids = (ls: { id: string }[]) => ls.map((l) => l.id);

describe('the clouds the telecom tools work on', () => {
  it('are every point cloud of a georeferenced project, in order, as before', () => {
    const m = manifest({
      layers: [cloud('tower'), { kind: 'mesh', id: 'm', name: 'm' }, cloud('tower-2')],
    });
    expect(ids(antennaClouds(m))).toEqual(['tower', 'tower-2']);
    expect(localAntennaClouds(m)).toEqual([]);
    // the same layer objects: a memo on them holds
    expect(antennaClouds(m)[0]).toBe(m.layers[0]);
  });

  it('leave out a cloud in a local frame, which is listed apart', () => {
    const m = manifest({ spaces: [tank], layers: [cloud('tower'), cloud('tank', 's-a')] });
    expect(ids(antennaClouds(m))).toEqual(['tower']);
    expect(ids(localAntennaClouds(m))).toEqual(['tank']);
  });

  it('are none in a project whose own frame is local', () => {
    const m = manifest({ crs: { local: 'tank' }, layers: [cloud('tank')] });
    expect(antennaClouds(m)).toEqual([]);
    expect(ids(localAntennaClouds(m))).toEqual(['tank']);
  });

  it('are none without a project', () => {
    expect(antennaClouds(null)).toEqual([]);
  });
});

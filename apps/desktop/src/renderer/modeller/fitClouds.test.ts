import type { ProjectManifest } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { fitClouds } from './fitClouds';

const cloud = (id: string, name: string, space?: string) => ({
  kind: 'pointcloud',
  id,
  name,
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

describe('the point clouds the Model builder can fit to', () => {
  it('are every point cloud of a georeferenced project, as before', () => {
    const m = manifest({
      layers: [cloud('a', 'Site'), { kind: 'mesh', id: 'm', name: 'Model' }, cloud('b', 'Scan')],
    });
    expect(fitClouds(m)).toEqual([
      { id: 'a', name: 'Site' },
      { id: 'b', name: 'Scan' },
    ]);
  });

  it('leave out a cloud in a local frame: a model is placed in the project frame', () => {
    const m = manifest({ spaces: [tank], layers: [cloud('a', 'Site'), cloud('t', 'Tank', 's-a')] });
    expect(fitClouds(m)).toEqual([{ id: 'a', name: 'Site' }]);
    // a project whose own frame is local has none to fit to
    expect(fitClouds(manifest({ crs: { local: 'tank' }, layers: [cloud('t', 'Tank')] }))).toEqual(
      [],
    );
  });

  it('are none without a project', () => {
    expect(fitClouds(null)).toEqual([]);
  });
});

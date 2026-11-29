import type { ImportItem, Layer, ProjectManifest } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { keptOutsideSpace } from './outsideSpace';

const layer = (id: string, space?: string) =>
  ({
    kind: 'photos',
    id,
    name: id,
    visible: true,
    items: [],
    ...(space ? { space } : {}),
  }) as Layer;
const project = (...layers: Layer[]) =>
  ({
    name: 'Site',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    layers,
    spaces: [
      { id: 'tank', name: 'Tank', crs: { local: 'flyability' }, origin: [0, 0, 0] },
      { id: 'yard', name: 'Yard', crs: { epsg: 32640 }, origin: [0, 0, 0] },
    ],
  }) as unknown as ProjectManifest;
const item = (kind: ImportItem['kind'], status: ImportItem['status']): ImportItem => ({
  file: 'f',
  kind,
  status,
});

describe('keptOutsideSpace', () => {
  const before = project(layer('old'));

  it('counts the new layers that name no space, and the conversions still to run', () => {
    const after = project(layer('old'), layer('in', 'tank'), layer('gps'));
    const items = [
      item('pointcloud', 'queued'),
      item('photo', 'imported'),
      item('video', 'queued'),
    ];
    expect(keptOutsideSpace(before, after, 'tank', items)).toBe(2);
  });

  it('is zero when everything went into the space', () => {
    const after = project(layer('old'), layer('in', 'tank'));
    expect(keptOutsideSpace(before, after, 'tank', [item('photo', 'imported')])).toBe(0);
  });

  it('is zero without a space, and for a space in a map frame', () => {
    const after = project(layer('old'), layer('gps'));
    const items = [item('pointcloud', 'queued')];
    expect(keptOutsideSpace(before, after, undefined, items)).toBe(0);
    expect(keptOutsideSpace(before, after, 'yard', items)).toBe(0);
  });
});

import { elevationColour, type Decoder } from '@aio/pointcloud';
import type { Layer, ProjectManifest } from '@aio/schema';
import { Box3, Color, SRGBColorSpace, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  chunkColours,
  cloudLayers,
  inspectionCloudSets,
  detailCache,
  cloudPose,
  loadCloud,
  locatorPointSize,
  pickNodes,
  pointSize,
  robustBounds,
  returnShading,
  viewLayers,
  type CloudChunk,
  type DetailNode,
} from './cloudView';

const cloud = (id: string, visible: boolean, pointCount?: number): Layer => ({
  kind: 'pointcloud',
  id,
  name: id,
  visible,
  src: { path: `clouds/${id}.copc.laz` },
  format: 'copc',
  ...(pointCount === undefined ? {} : { pointCount }),
});
const mesh = (id: string, visible = true): Layer =>
  ({ kind: 'mesh', id, name: id, visible, src: { path: `models/${id}.glb` } }) as Layer;
const of = (...layers: Layer[]) => ({ layers }) as Pick<ProjectManifest, 'layers'>;

describe('what the report views are drawn from', () => {
  it('a finding whose space holds only a cloud gets a view: the shown cloud', () => {
    const v = viewLayers(of(cloud('flight-1', false, 900), cloud('merged', true, 5000)));
    expect(v.meshes).toEqual([]);
    expect(v.clouds.map((l) => l.id)).toEqual(['merged']);
  });

  it('takes the largest cloud when a person has hidden every one', () => {
    const v = viewLayers(of(cloud('flight-1', false, 900), cloud('merged', false, 5000)));
    expect(v.clouds.map((l) => l.id)).toEqual(['merged']);
  });

  it('uses the combined Inspector scan even if only a larger single flight is visible', () => {
    const room = 'fly-room';
    const imported = (id: string, visible: boolean, space = room) => ({
      ...cloud(space + '-' + id, visible, visible ? 9000 : 5000),
      space,
      name: 'Renamed scan',
    });
    const flightA = imported('12345678-cloud', true);
    const flightB = imported('87654321-cloud', false);
    const merged = imported('merged', false);
    const layers = [
      flightA,
      imported('merged', true, 'other'),
      merged,
      flightB,
      imported('extra', true),
    ];
    const manifest = {
      ...of(...layers),
      spaces: [{ id: room, source: { kind: 'flyability' } }],
    } as ProjectManifest;
    expect(inspectionCloudSets(manifest, room)).toEqual([[merged], [flightA, flightB]]);
    manifest.layers = layers.filter((l) => l !== merged);
    expect(inspectionCloudSets(manifest, room)).toEqual([[flightA, flightB]]);
    expect(inspectionCloudSets({ ...manifest, spaces: [] }, room)).toEqual([]);
  });

  it('keeps to the models when the space has one, as before', () => {
    const v = viewLayers(of(mesh('tank'), cloud('merged', true, 5000)));
    expect(v.meshes.map((l) => l.id)).toEqual(['tank']);
    expect(v.clouds).toEqual([]);
    expect(
      cloudLayers(of(mesh('tank'), cloud('merged', true, 500), cloud('hidden', false, 10))).map(
        (l) => l.id,
      ),
    ).toEqual(['merged']);
  });

  it('has nothing to draw from a hidden model alone, or from a cloud that is not COPC', () => {
    expect(viewLayers(of(mesh('tank', false)))).toEqual({ meshes: [], clouds: [] });
    const packed = { ...cloud('old', true), format: 'kit-packed' } as Layer;
    expect(viewLayers(of(packed)).clouds).toEqual([]);
  });
});

describe('pickNodes', () => {
  const nodes = {
    '0-0-0-0': { pointCount: 100 },
    '1-0-0-0': { pointCount: 300 },
    '1-1-0-0': { pointCount: 300 },
    '2-0-0-0': { pointCount: 2000 },
    '1-0-1-0': { pointCount: 0 },
  };

  it('takes whole levels from the coarsest down, within the budget', () => {
    expect(pickNodes(nodes, 1000)).toEqual(['0-0-0-0', '1-0-0-0', '1-1-0-0']);
    expect(pickNodes(nodes, 5000)).toHaveLength(4);
  });

  it('always reads the coarsest level, and never half a level', () => {
    expect(pickNodes(nodes, 10)).toEqual(['0-0-0-0']);
    expect(pickNodes(nodes, 500)).toEqual(['0-0-0-0']);
  });
});

const chunk = (points: number[][], extra: Partial<CloudChunk> = {}): CloudChunk => ({
  count: points.length,
  // stored in millimetres from the origin
  position: Uint16Array.from(points.flat().map((v) => Math.round(v * 1000))),
  quant: { offset: [0, 0, 0], scale: [0.001, 0.001, 0.001] },
  ...extra,
});

describe('loadCloud', () => {
  it('prioritises nodes near the pin, evicts old detail and survives a damaged node', async () => {
    const reads: number[] = [];
    const nodes = [0, 1, 2, 3].map((x): DetailNode => ({
      box: new Box3(new Vector3(x, 0, -2), new Vector3(x + 0.1, 1, -1)),
      count: 1,
      read: () => {
        reads.push(x);
        return x === 2
          ? Promise.reject(new Error('missing node'))
          : Promise.resolve(chunk([[x, 0, 0]]));
      },
    }));
    let disposed = false;
    const cache = detailCache(
      nodes,
      () => ({
        decode: () => Promise.reject(new Error('unused')),
        dispose: () => {
          disposed = true;
        },
      }),
      1,
    );
    const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 10);
    for (const x of [0, 1, 1, 2, 3, 0]) {
      const detail = await cache.read(camera, [x, 0, -1.5]);
      expect(detail).toHaveLength(x === 2 ? 0 : 1);
    }
    expect(reads).toEqual([0, 1, 2, 3, 0]);
    cache.dispose();
    expect(disposed).toBe(true);
  });
  it('reads the picked nodes against the origin it is given and drops empty ones', async () => {
    const asked: { origin: readonly number[]; box: unknown }[] = [];
    const decoder: Decoder = {
      copcSource: () =>
        Promise.resolve({
          layout: {},
          cube: { min: [0, 0, 0], max: [8, 8, 8] },
          spacing: 1,
          pointCount: 3,
          rootPage: { pageOffset: 0, pageLength: 0 },
        } as never),
      copcPage: () =>
        Promise.resolve({
          nodes: {
            '0-0-0-0': { pointCount: 2, pointDataOffset: 0, pointDataLength: 1 },
            '1-0-0-0': { pointCount: 1, pointDataOffset: 1, pointDataLength: 1 },
          },
          pages: {},
        }),
      decode: (job) => {
        if (job.kind !== 'copc') throw new Error('not a COPC job');
        asked.push({ origin: job.origin, box: job.box });
        const count = job.node.pointCount === 2 ? 2 : 0;
        return Promise.resolve({
          id: 0,
          count,
          position: new Uint16Array(count * 3),
          quant: { offset: [0, 0, 0], scale: [1, 1, 1] },
          intensity: new Uint8Array(count),
          bounds: { min: [0, 0, 0], max: [0, 0, 0] },
        });
      },
      dispose: () => undefined,
    };
    const chunks = await loadCloud(decoder, 'aio://p/c.copc.laz', [1, 2, 3], 100);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.count).toBe(2);
    expect(chunks[0]?.intensity).toHaveLength(2);
    expect(asked.map((a) => a.origin)).toEqual([
      [1, 2, 3],
      [1, 2, 3],
    ]);
    // the root node's box in the report's frame: x east, y up, z south of the origin
    expect(asked[0]?.box).toEqual({ min: [-1, -3, -6], max: [7, 5, 2] });

    const reserve: DetailNode[] = [];
    await loadCloud(decoder, 'aio://p/c.copc.laz', [1, 2, 3], 2, reserve);
    expect(reserve).toHaveLength(1);
    expect(asked).toHaveLength(3);
    const cache = detailCache(reserve, () => decoder);
    const detail = new PerspectiveCamera(40, 4 / 3, 0.1, 10);
    detail.position.set(1, 0, -8);
    detail.updateMatrixWorld();
    // Behind this camera. Turning back reads only the deferred node, once, even if empty.
    await cache.read(detail, [1, 0, 0]);
    expect(asked).toHaveLength(3);
    detail.lookAt(1, 0, 0);
    detail.updateMatrixWorld();
    await cache.read(detail, [1, 0, 0]);
    await cache.read(detail, [1, 0, 0]);
    expect(asked).toHaveLength(4);
    expect(asked[3]?.box).toEqual({ min: [-1, -3, -2], max: [3, 1, 2] });
    cache.dispose();
  });
});

describe('robustBounds', () => {
  it('frames the room, not the stray points seen through a hatch', () => {
    const room: number[][] = [];
    for (let i = 0; i < 1000; i++)
      room.push([(i % 10) * 0.5, (Math.floor(i / 10) % 10) * 0.3, (i % 7) * 0.4]);
    const b = robustBounds([chunk([...room, [60, 60, 60]])]);
    expect(b?.max[0]).toBeLessThan(5);
    expect(b?.max[1]).toBeLessThan(4);
    expect(b?.min[0]).toBeGreaterThanOrEqual(0);
  });

  it('has no box without points', () => {
    expect(robustBounds([])).toBeNull();
  });
});

describe('chunkColours', () => {
  it('maps the decoded scene height to the blue, green and red ends of the room scale', () => {
    const points = chunk(
      [
        [0, 0, 0],
        [3, 5, 2],
        [1, 10, 3],
      ],
      { quant: { offset: [2, -70, 5], scale: [0.001, 0.002, 0.001] } },
    );
    const [rgb] = chunkColours([points], -70, -50);
    const expected = [0, 0.5, 1].flatMap((t) =>
      new Color()
        .setRGB(...elevationColour(t), SRGBColorSpace)
        .toArray()
        .map((c) => Math.round(255 * c)),
    );
    expect(rgb).toEqual(Uint8Array.from(expected));
  });

  it('keeps the same height colour across coarse and refined nodes, clipping outliers', () => {
    const [room] = chunkColours(
      [
        chunk([
          [0, 1, 0],
          [0, 2, 0],
          [0, 3, 0],
        ]),
      ],
      1,
      3,
    );
    const [detail] = chunkColours(
      [
        chunk([
          [2, 0, 1],
          [5, 2, 0],
          [1, 8, 2],
        ]),
      ],
      1,
      3,
    );
    expect(detail).toEqual(room);
    expect(room?.slice(0, 3)).not.toEqual(room?.slice(3, 6));
  });

  it('retains wall texture at the same height without rescaling the brightness in close-ups', () => {
    const room = chunk(
      [
        [0, 1, 0],
        [1, 1, 0],
        [2, 1, 0],
      ],
      { intensity: Uint8Array.of(90, 100, 110) },
    );
    const shade = returnShading([room]);
    const [rgb] = chunkColours([room], 0, 2, shade);
    const detail = chunk([[1, 1, 0]], { intensity: Uint8Array.of(100) });
    const [sample] = chunkColours([detail], 0, 2, shade);
    expect(sample).toEqual(rgb?.slice(3, 6));
    expect(rgb?.[1]).toBeLessThan(rgb?.[4] ?? 0);
    expect(rgb?.[4]).toBeLessThan(rgb?.[7] ?? 0);
    expect(rgb?.[1]).toBeGreaterThan(40);
    expect(returnShading([detail])).toBeUndefined();
    expect(returnShading([chunk([[0, 0, 0]])])).toBeUndefined();
  });

  it('gives a level scan a single mid-scale colour', () => {
    const level = chunk([
      [0, 1, 0],
      [2, 1, 3],
    ]);
    expect(chunkColours([level], 1, 1)).toEqual(chunkColours([level], 0, 2));
  });
});

describe('pointSize', () => {
  it('draws a dense cloud fine and a sparse one bolder', () => {
    expect(pointSize(1_500_000, 800, 600)).toBe(2);
    expect(pointSize(16_000, 800, 600)).toBe(4);
    expect(pointSize(60_000, 800, 600)).toBe(2);
    expect(pointSize(30_000, 800, 600)).toBe(3);
    expect(pointSize(0, 800, 600)).toBe(2);
  });
});

describe('locator point density', () => {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const wall = chunk(
    Array.from({ length: 20_000 }, (_, i) => [(i % 99) / 100, ((i * 7) % 100) / 100, 0]),
  );
  const elsewhere = {
    ...wall,
    quant: { ...wall.quant, offset: [15, 0, 0] as [number, number, number] },
  };
  it('keeps sparse details legible without counting the rest of the room', () => {
    const sparse = locatorPointSize([wall, elsewhere, elsewhere, elsewhere], camera, 800, 600);
    expect(sparse).toBeGreaterThan(3);
    expect(locatorPointSize([wall, wall, wall, wall], camera, 800, 600)).toBeLessThan(sparse);
    expect(locatorPointSize([elsewhere], camera, 800, 600)).toBe(0);
  });
  it('rejects a blank image when the camera points away and sees no scan', () => {
    const away = new PerspectiveCamera(40, 4 / 3, 0.1, 30);
    away.position.z = -5;
    away.updateMatrixWorld();
    expect(locatorPointSize([wall], away, 800, 600)).toBe(0);
    expect(locatorPointSize([chunk([[0, 0, 0]])], camera, 800, 600)).toBe(0);
  });
});

describe('cloudPose', () => {
  const center: [number, number, number] = [0, 2, 0];
  const radius = 6;

  it('stands across the space from the finding, raised, and looks back at it', () => {
    const pose = cloudPose([4, 1, 0], null, center, radius);
    expect(pose.eye[0]).toBeLessThan(0);
    expect(pose.eye[1]).toBeGreaterThan(center[1]);
    expect(pose.target[0]).toBeGreaterThan(0);
    expect(pose.target[0]).toBeLessThan(4);
  });

  it('cuts away what lies in front of the finding and keeps the finding', () => {
    const p: [number, number, number] = [4, 1, 0];
    const pose = cloudPose(p, null, center, radius);
    const depth = Math.hypot(p[0] - pose.eye[0], p[1] - pose.eye[1], p[2] - pose.eye[2]);
    expect(pose.cut).toBeGreaterThan(0);
    expect(pose.cut).toBeLessThan(depth);
    expect(pose.far).toBeGreaterThan(depth);
    // the wall behind the camera's side of the room (x = -5) is nearer than the cut
    const wall = Math.hypot(-5 - pose.eye[0], 1 - pose.eye[1], 0 - pose.eye[2]);
    expect(wall).toBeLessThan(pose.cut);
  });

  it('sees a finding on the axis of the space from the side its surface faces', () => {
    const pose = cloudPose([0, 0, 0], [1, 0, 0], center, radius);
    expect(pose.eye[0]).toBeGreaterThan(0);
    expect(Math.abs(pose.eye[2])).toBeLessThan(1e-9);
    const none = cloudPose([0, 0, 0], null, center, radius);
    expect(none.eye[2]).toBeGreaterThan(0);
  });
});

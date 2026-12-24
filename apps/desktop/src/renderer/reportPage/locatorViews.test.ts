import type { Issue, Vec3 } from '@aio/schema';
import type { Camera } from 'three';
import { Box3, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { createLocator } from './locatorViews';

const pin: Vec3 = [1.5, 4, -2.25];
const bounds = new Box3(new Vector3(-5, 0, -3), new Vector3(5, 6, 3));
const flight = {
  schema: 'aio.flight/1',
  startUtcMs: Date.parse('2026-11-01T08:15:29Z'),
  lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.778 },
  samples: [
    { t: 0, pos: [1, 3, 1], q: [0, 0, 0, 1] },
    { t: 2000, pos: [2, 3, -1], q: [0, 0, 0, 1] },
  ],
};

function setup(poses: unknown = flight, photo = false, failDetail = false, originZ = 0) {
  const manifest = spacesManifest();
  const roomA = manifest.spaces?.find((space) => space.id === 'tank-a');
  if (roomA?.origin) roomA.origin = [0, 0, originZ];
  const photos = manifest.layers.find((l) => l.kind === 'photos');
  const otherLine = manifest.layers.find((l) => l.kind === 'flightline');
  if (!photos || !otherLine) throw new Error('fixture');
  // A reused flight id in a different inspection should never win.
  manifest.layers.unshift({
    ...otherLine,
    id: 'line-b',
    space: 'tank-b',
    src: { path: 'flights/other.json' },
  });
  if (photo && photos.items[0]) {
    photos.items[0].pos = [1.5, 4, -1];
    photos.items[0].q = [0, 0, 0, 1];
  }
  const fetch = vi.fn(() => Promise.resolve(Response.json(poses)));
  vi.stubGlobal('fetch', fetch);
  const labels: string[] = [];
  const legend: string[] = [];
  const rendered: Camera[] = [];
  // Only canvas encoding and the WebGL draw are stand-ins. Exercise room and frame
  // selection, flight file validation, overlay geometry and the claims made for print.
  const ctx = {
    fillText: (text: string) => (/^F\d+$/.test(text) ? labels : legend).push(text),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
    measureText: (code: string) => ({ width: code.length * 18 }),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    drawImage: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    beginPath: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn<(x: number, y: number, radius: number, start: number, end: number) => void>(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    closePath: vi.fn(),
    roundRect: vi.fn(),
  };
  const canvas = () =>
    ({
      width: 800,
      height: 600,
      getContext: () => ctx,
      toBlob: (done: (value: Blob) => void) => {
        done(new Blob(['image']));
      },
    }) as unknown as HTMLCanvasElement;
  vi.stubGlobal('document', { createElement: canvas });
  const draw = (camera: Camera) => {
    rendered.push(camera);
    if (failDetail && rendered.length === 2) return null;
    return canvas();
  };
  const { locate, room } = createLocator(
    'project',
    manifest,
    'tank-a',
    bounds,
    { width: 800, height: 600, quality: 0.8 },
    draw,
  );
  const [placed, other, unplaced] = spacesIssues();
  if (!placed || !other || !unplaced) throw new Error('fixture');
  return { fetch, labels, legend, rendered, ctx, locate, room, placed, other, unplaced };
}

afterEach(() => vi.unstubAllGlobals());

describe('printed room and finding', () => {
  it('retries an empty inspection frame as an explicitly labelled cutaway', async () => {
    const { locate, placed, rendered } = setup(flight, true, true);
    const out = await locate(placed, pin, '#cc0011');
    expect(out.mode).toBe('cutaway');
    expect(out.detail).toBeInstanceOf(Blob);
    expect(rendered).toHaveLength(3);
  });
  it('reuses one oblique scan for the coverage plate and every finding in the room', async () => {
    const { locate, room, placed, rendered, fetch, ctx, labels } = setup();
    expect(
      await room([
        { position: pin, color: '#bb0011' },
        { position: [-1, 3, 0], color: '#ffcc00' },
      ]),
    ).toBeInstanceOf(Blob);
    expect(labels).toEqual([]);
    expect(ctx.arc).toHaveBeenCalledTimes(2);
    expect(ctx.lineTo).toHaveBeenCalled();
    await locate(placed, pin, '#bb0011');
    expect(fetch).toHaveBeenCalledExactlyOnceWith('aio://project/project/flights/line-a1.json');
    expect(rendered).toHaveLength(2);
  });

  it('moves the overview target between findings, centres the automatic details and prints each height', async () => {
    const { locate, placed, ctx, legend, rendered } = setup();
    const next: Vec3 = [-2, 1, -1];
    const second: Issue = {
      ...placed,
      code: 'F24',
      sightings: [{ on: 'pointcloud', layer: 'cloud-a', geom: { type: 'point3', p: next } }],
    };
    await locate(placed, pin, '#cc0011');
    await locate(second, next, '#cc0011');
    const main = rendered[0];
    if (!main) throw new Error('missing room');
    for (const [index, position] of [pin, next].entries()) {
      const p = new Vector3(...position).project(main);
      expect(ctx.arc.mock.calls[4 * index]?.slice(0, 2)).toEqual([
        (1 + p.x) * 400,
        (1 - p.y) * 300,
      ]);
      const [x, y] = ctx.arc.mock.calls[4 * index + 2] ?? [];
      expect(x).toBeCloseTo(400);
      expect(y).toBeCloseTo(300);
    }
    expect(legend).toContain('Z 4.00 m');
    expect(legend).toContain('Z 1.00 m');
    expect(legend.filter((label) => label === '6.0 m')).toHaveLength(2);
  });

  it('uses the local room datum for the scale, with no height cursor for missing positions', async () => {
    const { locate, placed, unplaced, legend, ctx } = setup(flight, false, false, -42);
    await locate(unplaced, null, '#cc0011');
    expect(legend).toEqual(['Z (m)', '-42.0 m', '-36.0 m']);
    expect(ctx.fillRect).toHaveBeenCalledTimes(2);
    await locate(placed, pin, '#cc0011');
    expect(legend.slice(3)).toEqual(['Z -38.00 m', '-42.0 m', '-36.0 m']);
  });

  it('keeps the true height and identifies the end of the scale for outlying pins', async () => {
    for (const [height, end] of [
      [-1, '\u2264 0.0 m'],
      [8, '\u2265 6.0 m'],
    ] as const) {
      const { locate, placed, legend, ctx } = setup();
      const point: Vec3 = [0, height, 0];
      await locate(
        {
          ...placed,
          sightings: [{ on: 'pointcloud', layer: 'cloud-a', geom: { type: 'point3', p: point } }],
        },
        point,
        '#cc0011',
      );
      expect(legend).toContain('Z ' + height.toFixed(2) + ' m');
      expect(legend).toContain(end);
      expect(ctx.fillRect).toHaveBeenCalledWith((height < 0 ? 384 : 656) - 3, 552, 6, 36);
    }
  });

  it('does not put an unrelated or stale position on the room image', async () => {
    const { locate, placed, labels } = setup();
    const result = await locate(placed, [1, 2, 3], '#cc0011');
    expect(result.detail).toBeNull();
    expect(labels).toEqual([]);
  });
  it('loads just the matching flight once, and reuses the room for other findings', async () => {
    const { fetch, labels, rendered, locate, placed } = setup();
    const result = await locate(placed, pin, '#cc0011');
    expect(result).toMatchObject({ mode: 'inspection', path: true });
    expect(result.overview).toBeInstanceOf(Blob);
    expect(result.detail).toBeInstanceOf(Blob);
    // Flight time is halfway between the two fixes.
    expect(rendered[1]?.position.toArray()).toEqual([1.5, 3, 0]);
    await locate({ ...placed, code: 'F22' }, pin, '#cc0011');
    expect(fetch).toHaveBeenCalledExactlyOnceWith('aio://project/project/flights/line-a1.json');
    expect(labels).toEqual(['F01', 'F01', 'F22', 'F22']);
    expect(rendered).toHaveLength(3);
  });

  it('uses the source photo ahead of the flight, then the saved view ahead of both', async () => {
    const { locate, placed, rendered } = setup(flight, true);
    expect((await locate(placed, pin, '#cc0011')).mode).toBe('inspection');
    expect(rendered[1]?.position.toArray()).toEqual([1.5, 4, -1]);
    const view = { eye: [0, 4, -2.25] as Vec3, target: pin, position: pin, layer: 'cloud-a' };
    const saved: Issue = { ...placed, inspectionReview: { locator: { view } } };
    expect((await locate(saved, pin, '#cc0011')).mode).toBe('saved');
    expect(rendered[2]?.position.toArray()).toEqual(view.eye);
  });

  it('never borrows a neighbouring room or adds a pin or close-up to an unplaced finding', async () => {
    const { locate, other, unplaced, fetch, labels, rendered } = setup();
    expect(await locate(other, [1, 2, -3], '#cc0011')).toEqual({
      overview: null,
      detail: null,
      mode: 'none',
      path: false,
    });
    expect(rendered).toHaveLength(0);
    const result = await locate(unplaced, null, '#cc0011');
    expect(result.overview).toBeInstanceOf(Blob);
    expect(result).toMatchObject({ detail: null, mode: 'none', path: false });
    expect(fetch).not.toHaveBeenCalled();
    expect(labels).toEqual([]);
    expect(rendered).toHaveLength(1);
  });

  it('does not label an out-of-range time, invalid track or stationary placeholder as an inspection angle', async () => {
    for (const poses of [
      { ...flight, startUtcMs: 100 },
      { samples: [] },
      { ...flight, samples: flight.samples.slice(0, 1) },
    ]) {
      const { locate, placed } = setup(poses);
      const result = await locate(placed, pin, '#cc0011');
      expect(result.mode).toBe('cutaway');
      expect(result.path).toBe('startUtcMs' in poses && poses.startUtcMs === 100);
    }
  });

  it('keeps missing tracks cached and never guesses a finding from a photo or a track', async () => {
    const { locate, placed, fetch, labels } = setup(flight, true);
    fetch.mockRejectedValue(new Error('missing file'));
    const result = await locate(placed, null, '#cc0011');
    expect(result).toMatchObject({ detail: null, mode: 'none', path: false });
    expect(labels).toEqual([]);
    expect((await locate(placed, pin, '#cc0011')).mode).toBe('inspection');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

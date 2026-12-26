import { Sighting, type Issue } from '@aio/schema';
import { photoMarkColor } from '@aio/annotate/photo';
import { describe, expect, it } from 'vitest';
import { inspectionOutlines } from './photoMarks';

const photo = { on: 'image', layer: 'room', photo: 'snap' } as const;
const frame = { type: 'box', x: 0, y: 0, w: 4000, h: 3000 } as const;
const imported: NonNullable<Issue['external']> = {
  source: 'flyability',
  poi: 'poi',
  snapshots: ['snap'],
  locationCheck: 'unchecked',
  wallDistanceM: null,
  hitDistanceM: null,
};
const draw = (sightings: Sighting[]) =>
  inspectionOutlines({ external: imported, sightings }, photo, 4000, 3000);

describe('inspection photo outlines in both PDFs', () => {
  it('uses cyan on unrated photos without replacing assigned severity colours', () => {
    expect(photoMarkColor('uncertain', '#9ba5ad')).toBe('#00efff');
    expect(photoMarkColor(3, '#ee3f4b')).toBe('#ee3f4b');
  });

  it('round trips explicit evidence links and excludes older full, shifted and slightly resized frames', () => {
    const link = Sighting.parse({
      ...photo,
      evidenceOnly: true,
      geom: { ...frame, w: 800, h: 600 },
    });
    expect(link).toHaveProperty('evidenceOnly', true);
    expect(
      draw([
        link,
        { ...photo, geom: frame },
        { ...photo, geom: { ...frame, x: -22, y: 320 } },
        { ...photo, geom: { ...frame, w: 3995.85, h: 3004.27 } },
      ]),
    ).toEqual([]);
  });

  it('draws all actual shapes on the exact layer and photo, keeping corner and near-full edits', () => {
    const p = { type: 'point', x: 42, y: 72 } as const;
    expect(
      draw([
        { ...photo, geom: frame },
        { ...photo, geom: p },
        { ...photo, photo: 'snap-thermal', geom: p },
        { ...photo, layer: 'elsewhere', geom: p },
        {
          ...photo,
          geom: {
            type: 'polygon',
            points: [
              [1, 2],
              [30, 20],
              [4, 80],
            ],
          },
        },
        { ...photo, geom: { ...frame, w: 3900, h: 2900 } },
        { ...photo, geom: { type: 'rotbox', x: 10, y: 20, w: 20, h: 10, angleDeg: 90 } },
      ]),
    ).toEqual([
      [{ x: 42, y: 72 }],
      [
        { x: 1, y: 2 },
        { x: 30, y: 20 },
        { x: 4, y: 80 },
      ],
      [
        { x: 0, y: 0 },
        { x: 3900, y: 0 },
        { x: 3900, y: 2900 },
        { x: 0, y: 2900 },
      ],
      [
        { x: 25, y: 15 },
        { x: 25, y: 35 },
        { x: 15, y: 35 },
        { x: 15, y: 15 },
      ],
    ]);
  });
});

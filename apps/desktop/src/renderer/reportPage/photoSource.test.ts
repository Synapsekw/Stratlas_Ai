import type { ReportRow } from '@aio/project/export';
import { expect, it } from 'vitest';
import { loadPhoto } from './photoSource';

it('tries each linked photo once, keeps the box and caption of the image it could read', async () => {
  const missing = { layer: 'a', photo: 'thermal', thermal: true, src: 'missing.jpg', box: null };
  const good = {
    ...missing,
    photo: 'visible',
    thermal: false,
    src: 'still.jpg',
    box: [1, 2, 3, 4] as [number, number, number, number],
  };
  const row: Pick<ReportRow, 'photo' | 'photoCandidates' | 'photoFallback'> = {
    photo: missing,
    photoCandidates: [
      missing,
      missing,
      { ...missing, src: null },
      { ...missing, src: 'corrupt.jpg' },
      good,
    ],
  };
  const reads: string[] = [];
  const value = await loadPhoto(row, (src) => {
    reads.push(src);
    if (src === 'missing.jpg') return Promise.reject(new Error('missing'));
    return Promise.resolve(src === 'corrupt.jpg' ? null : 'ok');
  });
  expect(value).toBe('ok');
  expect(reads).toEqual(['missing.jpg', 'corrupt.jpg', 'still.jpg']);
  expect(row.photo).toEqual(good);
  expect(row.photoFallback).toBe(true);
});

it('leaves an unavailable attachment distinct from an issue with no photos', async () => {
  const pick = { layer: 'a', photo: 'still', thermal: false, src: 'absent.jpg', box: null };
  const row = { photo: pick };
  expect(await loadPhoto(row, () => Promise.resolve(null))).toBeNull();
  expect(row.photo).toEqual(pick);
  expect(await loadPhoto({ photo: null }, () => Promise.reject(new Error()))).toBeNull();
});

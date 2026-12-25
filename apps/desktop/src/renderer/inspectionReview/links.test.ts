import { defaultSurveySettings, type SurveyMeasurement } from '@aio/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { inspectionFiles, probeInspectionVideo } from './availability';
import { linkedMeasurementText } from './measurement';

const manifest = spacesManifest();
const [a, b] = spacesIssues();
if (!a || !b) throw new Error('Missing fixture');
const length: SurveyMeasurement = {
  id: 'm1',
  family: 'line',
  tool: 'distance',
  label: 'Seam',
  scope: { kind: 'site' },
  points: [
    [0, 0, 0],
    [3, 0, 4],
  ],
  space: 'tank-a',
  source: { layer: 'cloud-a' },
  items: [],
  results: [],
  createdAt: a.createdAt,
};
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('inspection links', () => {
  it('only prints a measured value when the saved geometry belongs to this room', () => {
    const issue = { ...a, inspectionReview: { measurementId: 'm1' } };
    expect(linkedMeasurementText(issue, manifest, [length])).toMatch(/Seam.*5(?:\.0+)? m/);
    expect(linkedMeasurementText(issue, manifest, [])).toBeNull();
    expect(linkedMeasurementText(issue, manifest, [{ ...length, space: 'tank-b' }])).toBeNull();
    expect(
      linkedMeasurementText(issue, manifest, [{ ...length, source: { layer: 'deleted' } }]),
    ).toBeNull();
    expect(
      linkedMeasurementText(issue, manifest, [{ ...length, source: { layer: 'cloud-b' } }]),
    ).toBeNull();
  });
  it('reflects site display settings instead of a default precision and never chooses between duplicate IDs', () => {
    const issue = { ...a, inspectionReview: { measurementId: length.id } };
    const settings = defaultSurveySettings();
    settings.units.distance = 'ft';
    settings.precision.distance = 2;
    expect(linkedMeasurementText(issue, manifest, [length], settings)).toMatch(/16\.40 ft/);
    expect(linkedMeasurementText(issue, manifest, [length, { ...length }])).toBeNull();
  });
  it('checks shared files once, reports missing, empty and stale assets and recovers on recheck', async () => {
    const request = vi.fn((url: string) =>
      Promise.resolve(new Response(null, { status: url.includes('thermal') ? 404 : 200 })),
    );
    vi.stubGlobal('fetch', request);
    const files = await inspectionFiles('test', manifest, spacesIssues());
    expect(request).toHaveBeenCalledTimes(3);
    expect(files.availablePhotos).toBe(2);
    expect(files.missingPhotos).toEqual(new Set([a.id, b.id]));
    expect(files.unavailableVideos.size).toBe(3);
    request.mockImplementation(() => Promise.resolve(new Response(null)));
    expect((await inspectionFiles('test', manifest, [a])).missingPhotos.size).toBe(0);
    const stale = { ...a, inspectionReview: { photos: [{ layer: 'photos-a', photo: 'gone' }] } };
    expect((await inspectionFiles('test', manifest, [stale])).missingPhotos.has(a.id)).toBe(true);
    request.mockImplementation(() =>
      Promise.resolve(new Response(null, { headers: { 'content-length': '0' } })),
    );
    expect((await inspectionFiles('test', manifest, [a])).missingPhotos.has(a.id)).toBe(true);
    expect(await probeInspectionVideo('test', manifest, a)).toBe(false);
  });
});

import type { Issue, PhotoRef } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { inspectionEvidence, inspectionPhotoOptions, videoOffset } from './inspectionEvidence';
import { SHORTENED_THERMAL, shortenedThermal, spacesIssues, spacesManifest } from './spaceFixtures';

const instant = '2026-11-01T08:15:30Z';
const ref = (photo: string, layer = 'photos-a') => ({ layer, photo });
function sighting(photo: string, layer = 'photos-a'): Issue['sightings'][number] {
  return { on: 'image', ...ref(photo, layer), geom: { type: 'point', x: 2, y: 1 } };
}
const picture = (id: string, takenAt = instant): PhotoRef => ({
  id,
  takenAt,
  src: { path: 'photos/' + id + '.jpg' },
});

function setup() {
  const manifest = spacesManifest();
  const layer = manifest.layers.find((l) => l.kind === 'photos');
  const issue = spacesIssues()[0];
  if (!issue?.external || layer?.kind !== 'photos') throw new Error('Missing inspection fixture');
  issue.external.snapshots.push('snap-2');
  const extra = ['snap-2', 'snap-2-annotated', 'snap-2-thermal'];
  layer.items.push(...extra.map((id) => picture(id)));
  issue.sightings.push(...extra.map((id) => sighting(id)), sighting('snap-2'));
  return { manifest, issue, layer };
}

describe('inspection report pictures', () => {
  it('uses the capture of the imported finding, even when another snapshot has a larger box', () => {
    const { manifest, issue } = setup();
    expect(inspectionEvidence(manifest, issue).map((p) => [p.photo, p.kind])).toEqual([
      ['snap-2', 'original'],
      ['snap-2-annotated', 'marked'],
      ['snap-2-thermal', 'thermal'],
    ]);
    const options = inspectionPhotoOptions(manifest, issue);
    expect(options).toHaveLength(6);
    expect(options.find((p) => p.photo === 'snap-2')).toMatchObject({
      capturedUtcMs: Date.parse(instant),
      src: 'photos/snap-2.jpg',
      item: { id: 'snap-2' },
    });
  });

  it('keeps explicit order, layer identity and missing choices without borrowing a different sighting', () => {
    const { manifest, issue, layer } = setup();
    manifest.layers.push({ ...layer, id: 'also', items: [picture('snap-1'), picture('not-seen')] });
    issue.sightings.push(sighting('snap-1', 'also'));
    issue.inspectionReview = {
      photos: [
        ref('snap-1', 'also'),
        ref('snap-2-thermal'),
        ref('snap-1'),
        ref('not-seen', 'also'),
        ref('removed'),
      ],
    };
    expect(
      inspectionEvidence(manifest, issue).map((p) => [p.layer, p.photo, p.item?.id ?? null]),
    ).toEqual([
      ['also', 'snap-1', 'snap-1'],
      ['photos-a', 'snap-2-thermal', 'snap-2-thermal'],
      ['photos-a', 'snap-1', 'snap-1'],
      ['also', 'not-seen', null],
      ['photos-a', 'removed', null],
    ]);
  });

  it('keeps variants in their layer and snapshot when several captures share an instant', () => {
    const { manifest, issue, layer } = setup();
    layer.items = layer.items.filter((p) => p.id !== 'snap-2-annotated');
    layer.items.push(picture('snap-3-annotated'));
    manifest.layers.push({ ...layer, id: 'also', items: [picture('snap-2-annotated')] });
    issue.sightings.push(sighting('snap-2-annotated', 'also'), sighting('snap-3-annotated'));
    expect(inspectionEvidence(manifest, issue).map((p) => p.photo)).toEqual([
      'snap-2',
      'snap-2-thermal',
    ]);
  });

  it('uses the tagged thermal even when its shortened ID has no camera suffix', () => {
    const { manifest, issues } = shortenedThermal();
    const issue = issues[0];
    if (!issue) throw new Error('Missing inspection fixture');
    expect(inspectionEvidence(manifest, issue).map((p) => p.photo)).toEqual([
      'snap-1',
      'snap-1-annotated',
      SHORTENED_THERMAL,
    ]);
  });

  it('matches an opaque thermal ID to one unambiguous capture, never to a different instant', () => {
    const { manifest, issue, layer } = setup();
    layer.items = layer.items.filter((p) => !p.id.endsWith('-thermal'));
    layer.items.push({ ...picture('camera-b'), thermal: true });
    issue.sightings.push(sighting('camera-b'));
    expect(inspectionEvidence(manifest, issue).map((p) => p.photo)).toEqual([
      'snap-2',
      'snap-2-annotated',
      'camera-b',
    ]);
    const thermal = layer.items.find((p) => p.id === 'camera-b');
    if (!thermal) throw new Error('Missing thermal');
    thermal.takenAt = '2026-11-01T08:15:31Z';
    expect(inspectionEvidence(manifest, issue).map((p) => p.photo)).toEqual([
      'snap-2',
      'snap-2-annotated',
    ]);
  });

  it('uses the best surviving view when original pictures or a complete layer disappear', () => {
    const { manifest, issue, layer } = setup();
    layer.items = layer.items.filter(
      (p) => p.id === 'snap-2-annotated' || p.id === 'snap-2-thermal',
    );
    expect(inspectionEvidence(manifest, issue).map((p) => p.kind)).toEqual(['marked', 'thermal']);
    layer.items = layer.items.filter((p) => p.id.endsWith('-thermal'));
    expect(inspectionEvidence(manifest, issue).map((p) => p.kind)).toEqual(['thermal']);
    manifest.layers = manifest.layers.filter((l) => l.id !== layer.id);
    expect(inspectionEvidence(manifest, issue).every((p) => p.src === null)).toBe(true);
    expect(inspectionEvidence(manifest, { ...issue, sightings: [] })).toEqual([]);
  });
});

describe('inspector media identity', () => {
  it('does not borrow a selected image from a different space', () => {
    const { manifest, issue, layer } = setup();
    layer.space = 'tank-b';
    issue.inspectionReview = { photos: [ref('snap-1')] };
    expect(inspectionEvidence(manifest, issue)[0]).toMatchObject({ src: null, item: null });
    expect(inspectionPhotoOptions(manifest, issue).some((p) => p.item)).toBe(false);
  });

  it('recovers the marked copy when the importer had to shorten its ID', () => {
    const { manifest, issue, layer } = setup();
    if (!issue.external) throw new Error('Missing inspection');
    const id = 's'.repeat(123);
    const marked = 's'.repeat(119) + '-10ab20df';
    const thermal = 's'.repeat(119) + '-acc30de2';
    issue.external.snapshots = [id];
    layer.items = [picture(id), picture(marked), { ...picture(thermal), thermal: true }];
    issue.sightings = [sighting(id), sighting(marked), sighting(thermal)];
    expect(inspectionEvidence(manifest, issue).map((p) => p.kind)).toEqual([
      'original',
      'marked',
      'thermal',
    ]);
  });

  it('keeps fractional seconds and rolls over a rounded minute or hour', () => {
    expect([0, 64.25, 59.9999, 3605.01].map(videoOffset)).toEqual([
      '0:00',
      '1:04.25',
      '1:00',
      '1:00:05.01',
    ]);
  });
});

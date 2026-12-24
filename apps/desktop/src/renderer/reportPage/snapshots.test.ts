import type { Decoder } from '@aio/pointcloud';
import type { Layer, ProjectManifest } from '@aio/schema';
import { describe, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';
import { spaceManifest } from './layout';
import { createSnapshotter, snapshotTransform } from './snapshots';

const mesh = (id: string, capture: string): Extract<Layer, { kind: 'mesh' }> => ({
  kind: 'mesh',
  id,
  name: id,
  visible: true,
  capture,
  src: { path: `models/${id}.glb` },
  transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 5, 1],
});

describe('report 3D views', () => {
  it('draw a model of a lined-up date where the 3D view has it', () => {
    const manifest = {
      captures: [
        { id: 'jan', label: 'January', date: '2026-01-01' },
        {
          id: 'jun',
          label: 'June',
          date: '2026-06-01',
          lineUp: { eastM: 2, northM: 1, with: 'jan', at: '2026-10-16T08:00:00Z' },
        },
      ],
      layers: [mesh('jan-model', 'jan'), mesh('jun-model', 'jun')],
    } as unknown as ProjectManifest;
    const [jan, jun] = manifest.layers as Extract<Layer, { kind: 'mesh' }>[];
    if (!jan || !jun) throw new Error('fixture');
    expect(snapshotTransform(manifest, jan).slice(12, 15)).toEqual([5, 0, 5]);
    expect(snapshotTransform(manifest, jun).slice(12, 15)).toEqual([7, 0, 4]);
  });
});

describe('the cutaway views from a point cloud', () => {
  // A decoder that reads nothing: enough to see whether the cloud views were attempted at all,
  // without WebGL (no cloud is read, so no scene is made).
  const spyDecoder = () => {
    const dispose = vi.fn();
    const make = vi.fn<() => Decoder>(() => ({
      copcSource: () => Promise.reject(new Error('not read in this test')),
      copcPage: () => Promise.reject(new Error('not read in this test')),
      decode: () => Promise.reject(new Error('not read in this test')),
      dispose,
    }));
    return { make, dispose };
  };
  const surveyCloud: Layer = {
    kind: 'pointcloud',
    id: 'survey-cloud',
    name: 'Survey cloud',
    visible: true,
    src: { path: 'clouds/survey.copc.laz' },
    format: 'copc',
  };

  it('are not drawn for a georeferenced survey with clouds and no model', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const m = spacesManifest();
    const survey: ProjectManifest = { ...m, spaces: [], layers: [surveyCloud] };
    const { make } = spyDecoder();
    for (const space of ['main', null] as const) {
      const snap = await createSnapshotter('p', spaceManifest(survey, space), space, {
        decoder: make,
      });
      expect(snap).toBeNull();
    }
    expect(make).not.toHaveBeenCalled();
  });

  it('are not drawn outside the spaces of a project with map coordinates', async () => {
    const m = spacesManifest();
    const withMain: ProjectManifest = { ...m, layers: [...m.layers, surveyCloud] };
    const { make } = spyDecoder();
    const snap = await createSnapshotter('p', spaceManifest(withMain, 'main'), 'main', {
      decoder: make,
    });
    expect(snap).toBeNull();
    expect(make).not.toHaveBeenCalled();
  });

  it('are drawn for a space with its own frame that holds clouds and no model', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const m = spacesManifest();
    const { make, dispose } = spyDecoder();
    await createSnapshotter('p', spaceManifest(m, 'tank-b'), 'tank-b', { decoder: make });
    expect(make).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('falls back to every flight in the same room if the combined file cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { make } = spyDecoder();
    const decoder = make();
    const read = vi.spyOn(decoder, 'copcSource');
    const m = spacesManifest();
    m.layers = ['12345678-cloud', 'merged', '23456789-cloud'].map((suffix, i) => ({
      ...surveyCloud,
      space: 'tank-a',
      visible: i === 0,
      id: 'tank-a-' + suffix,
      src: { path: 'clouds/' + suffix + '.copc.laz' },
    }));
    await createSnapshotter('p', m, 'tank-a', { decoder: () => decoder });
    expect(read.mock.calls.map(([url]) => url)).toEqual([
      'aio://project/p/clouds/merged.copc.laz',
      'aio://project/p/clouds/12345678-cloud.copc.laz',
      'aio://project/p/clouds/23456789-cloud.copc.laz',
    ]);
  });

  it('never decodes another room even if the input manifest has not been filtered', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { make } = spyDecoder();
    const decoder = make();
    const source = vi.spyOn(decoder, 'copcSource');
    await createSnapshotter('p', spacesManifest(), 'tank-b', { decoder: () => decoder });
    expect(source).toHaveBeenCalledExactlyOnceWith('aio://project/p/clouds/cloud-b.copc.laz');
  });
});

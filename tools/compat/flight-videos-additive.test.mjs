// The flight videos of an Inspector import (contract-changes, 29 Nov 2026, T12) are additive,
// pinned against the 0.21 schema (tools/compat/schema-0.21):
// - `Space.source.summary.videos.copies` and a scan flight's `thermalVideo` are new optional
//   fields; a state this build does not know drops the summary and keeps the space;
// - the copy of a flight video is an ordinary `video` layer in the space, which 0.21 reads;
// - a `flyability.videos` job record is refused by 0.21, whose job store skips it (documented).
// The project is the committed output of the Python import of the synthetic export
// (packages/project/src/builder/flyability/__fixtures__/python-output).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as current from '../../packages/schema/src/index.ts';
import * as v021 from './schema-0.21/index.mjs';

const DIR = join(
  import.meta.dirname,
  '..',
  '..',
  'packages',
  'project',
  'src',
  'builder',
  'flyability',
  '__fixtures__',
  'python-output',
);
const base = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8'));
const round = (v) => JSON.parse(JSON.stringify(v));
const space = base.spaces[0];
const line = base.layers.find((l) => l.kind === 'flightline');

describe('the flight videos of an Inspector import are additive', () => {
  it('the committed import plans its video and says its copy waits', () => {
    const videos = space.source.summary.videos;
    expect(videos.copies).toHaveLength(videos.main + videos.thermal);
    expect(videos.copies.every((c) => c.state === 'waiting')).toBe(true);
    const r = current.parseManifest(base);
    expect(r.ok).toBe(true);
    expect(round(r.value.spaces)).toEqual(base.spaces);
  });

  it('a finished copy is a video layer of the space that this build and 0.21 both read', () => {
    const copy = space.source.summary.videos.copies[0];
    const layer = {
      kind: 'video',
      id: copy.layer,
      name: 'Flight #1 video',
      visible: true,
      src: { path: `video/flyability/${space.id}/00000000.mp4` },
      flight: { src: line.src, startUtcMs: 1732600030000 },
      lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
      offsetMs: -29000,
      space: space.id,
    };
    const ready = {
      ...base,
      layers: [...base.layers, layer],
      spaces: [
        {
          ...space,
          source: {
            ...space.source,
            summary: {
              ...space.source.summary,
              videos: {
                ...space.source.summary.videos,
                copies: [{ ...copy, state: 'ready' }],
              },
            },
          },
        },
      ],
    };
    const now = current.parseManifest(ready);
    expect(now.ok).toBe(true);
    expect(round(now.value)).toEqual(ready);
    const old = v021.parseManifestTolerant(ready);
    expect(old.ok).toBe(true);
    expect(old.value.manifest.layers.some((l) => l.id === copy.layer)).toBe(true);
  });

  it('a copy state this build does not know drops the summary and keeps the space', () => {
    const copy = space.source.summary.videos.copies[0];
    const odd = {
      ...base,
      spaces: [
        {
          ...space,
          source: {
            ...space.source,
            summary: {
              ...space.source.summary,
              videos: { ...space.source.summary.videos, copies: [{ ...copy, state: 'queued' }] },
            },
          },
        },
      ],
    };
    const r = current.parseManifest(odd);
    expect(r.ok).toBe(true);
    expect(r.value.spaces?.[0]?.id).toBe(space.id);
    expect(r.value.spaces?.[0]?.source?.summary).toBeUndefined();
  });

  it('0.21 refuses a flight videos job record; this build reads it', () => {
    const job = {
      id: '20261129-101500-ab12cd',
      pipeline: 'flyability.videos',
      project: 'E:/projects/tank',
      params: { src: 'E:/exports/inspection', inspections: ['i1'] },
      status: 'done',
      progress: 1,
      steps: [{ name: 'copies', state: 'done' }],
      artifacts: [],
      createdAt: '2026-11-29T10:15:00.000Z',
      updatedAt: '2026-11-29T10:20:00.000Z',
    };
    expect(current.JobRecord.safeParse(job).success).toBe(true);
    expect(current.pipelineParams('flyability.videos').safeParse(job.params).success).toBe(true);
    expect(v021.JobRecord.safeParse(job).success).toBe(false);
  });
});

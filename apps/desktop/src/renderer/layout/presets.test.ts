// @vitest-environment jsdom
import { ProjectPurpose, type ProjectManifest } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { EMPTY_CTX, islandModes, toolsFor, TOOLS, type ToolCtx } from '../tools/registry';
import { ALL_SETS } from '../tools/toolSets';
import { bottomSlot, timelineShown } from '../workspace/timelinePref';
import { applyPreset, gainedChanges, type LayoutOverrides } from './applyPreset';
import { PRESETS, presetFor } from './presets';
import {
  NO_PROJECT_DATA,
  panelDataOf,
  projectData,
  readDone,
  storesSettled,
  type ProjectData,
} from './projectData';

type Kinds = Pick<ProjectManifest, 'layers' | 'captures' | 'type' | 'purpose'>;

const manifest = (over: Partial<Kinds> = {}): Kinds => ({ layers: [], captures: [], ...over });

const data = (over: Partial<ProjectData> = {}): ProjectData => ({ ...NO_PROJECT_DATA, ...over });

/** Three projects: a bare one, a survey site with video and a road, a road with piles. */
const DATA_SETS: Readonly<Record<string, ProjectData>> = {
  bare: data(),
  surveyWithVideoAndRoad: data({
    pointcloud: true,
    ortho: true,
    dsm: true,
    dated: true,
    piles: true,
    video: true,
    road: true,
    photos: true,
  }),
  roadWithPiles: data({ road: true, ortho: true, piles: true, photos: true }),
};

/** A project with every tool set: the presets order what a project has, they never add to it. */
const ctxOf = (d: ProjectData): ToolCtx => ({
  ...EMPTY_CTX,
  sets: ALL_SETS,
  data: panelDataOf(d),
});

describe('presets', () => {
  it('every purpose has a preset', () => {
    for (const p of ProjectPurpose.options) {
      const preset = PRESETS[p];
      expect(preset, p).toBeDefined();
      expect(
        preset.projectSections.every((s) => s.startsWith('project.')),
        p,
      ).toBe(true);
    }
    expect(Object.keys(PRESETS).sort()).toEqual([...ProjectPurpose.options].sort());
  });

  it('the D7 table: tab, strip, island mode, stage and Layers column per purpose', () => {
    expect(PRESETS.survey).toMatchObject({
      rightTab: 'project',
      strip: 'volume',
      islandMode: 'volumes',
      stage: '3d',
      layersOpenWide: true,
    });
    expect(PRESETS.survey.projectSections.slice(0, 3)).toEqual([
      'project.volumes',
      'project.changes',
      'project.issues',
    ]);
    expect(PRESETS.construction).toMatchObject({ rightTab: 'project', islandMode: 'compare' });
    expect(PRESETS.construction.stage).toBe('map');
    expect(PRESETS['vertical-asset']).toMatchObject({ rightTab: 'selection', strip: 'footage' });
    expect(PRESETS['confined-space']).toMatchObject({ islandMode: 'video', strip: 'footage' });
    expect(PRESETS['data-fusion']).toMatchObject({ rightTab: 'layers', strip: 'dates' });
    expect(PRESETS.road).toMatchObject({
      rightTab: 'project',
      strip: 'chainage',
      islandMode: 'road',
      stage: 'map',
      layersOpenWide: false,
    });
    expect(PRESETS.road.projectSections[0]).toBe('project.road');
    expect(PRESETS.telecom).toMatchObject({ rightTab: 'selection', islandMode: 'measure' });
  });

  it('a project names its purpose: that preset', () => {
    expect(presetFor(manifest({ purpose: 'telecom', type: 'inspection' }))).toBe(PRESETS.telecom);
    expect(presetFor(manifest({ purpose: 'construction', type: 'fusion' }))).toBe(
      PRESETS.construction,
    );
  });

  it('a project without purpose falls back by type', () => {
    expect(presetFor(manifest({ type: 'volumetric' }))).toBe(PRESETS.survey);
    expect(presetFor(manifest({ type: 'road' }))).toBe(PRESETS.road);
    expect(presetFor(manifest({ type: 'inspection' }))).toBe(PRESETS['vertical-asset']);
    expect(presetFor(manifest({ type: 'fusion' }))).toBe(PRESETS['data-fusion']);
    expect(presetFor(manifest({ type: 'twin' }))).toBe(PRESETS['data-fusion']);
    // a purpose a later build wrote reads as none
    expect(presetFor(manifest({ type: 'road', purpose: 'tunnel' }))).toBe(PRESETS.road);
    // neither: the inspection row, today's opening (Selection, View, 3D)
    expect(presetFor(manifest())).toBe(PRESETS['vertical-asset']);
  });

  it('a project without purpose with piles opens as a survey, whatever its fusion, twin or no type', () => {
    const piles = { piles: true };
    expect(presetFor(manifest({ type: 'fusion' }), piles)).toBe(PRESETS.survey);
    expect(presetFor(manifest({ type: 'twin' }), piles)).toBe(PRESETS.survey);
    expect(presetFor(manifest(), piles)).toBe(PRESETS.survey);
    // without piles, its type's
    expect(presetFor(manifest({ type: 'fusion' }), { piles: false })).toBe(PRESETS['data-fusion']);
    // an inspection or a road keeps its own; a named purpose always wins
    expect(presetFor(manifest({ type: 'inspection' }), piles)).toBe(PRESETS['vertical-asset']);
    expect(presetFor(manifest({ type: 'road' }), piles)).toBe(PRESETS.road);
    expect(presetFor(manifest({ type: 'fusion', purpose: 'telecom' }), piles)).toBe(
      PRESETS.telecom,
    );
  });

  it('a preset never changes what the project shows, only the order', () => {
    for (const [name, d] of Object.entries(DATA_SETS)) {
      const ctx = ctxOf(d);
      const reach = (order: readonly (typeof PRESETS)['survey']['toolOrder'][number][]) =>
        toolsFor(ctx, order)
          .flatMap((g) => g.tools.map((x) => x.id))
          .sort();
      const modesOn = (stage: '3d' | 'map') =>
        islandModes({ ...ctx, mode: stage, tools: stage }).map((m) => m.id);
      const plain = reach([]);
      for (const [purpose, preset] of Object.entries(PRESETS)) {
        expect(reach(preset.toolOrder), `${name}, ${purpose}`).toEqual(plain);
        // the layout picks only from what the data offers: the island's modes stay the same
        const layout = applyPreset(preset, d, {});
        expect(modesOn(layout.stage), `${name}, ${purpose}: island mode`).toContain(
          layout.islandMode,
        );
      }
      // each registry tool once, whatever the preset
      expect(new Set(TOOLS.map((x) => x.id)).size).toBe(TOOLS.length);
    }
  });

  it('a preset leads the Tools tab with its groups and keeps every other group', () => {
    const ctx = ctxOf(DATA_SETS.surveyWithVideoAndRoad ?? data());
    const groups = toolsFor(ctx, PRESETS.road.toolOrder).map((g) => g.group);
    expect(groups[0]).toBe('road');
    expect(new Set(groups)).toEqual(new Set(toolsFor(ctx).map((g) => g.group)));
  });
});

describe('storesSettled', () => {
  const read = (projectId: string | null, status: string) => ({ projectId, status });

  it("waits until the stores hold the new project's data, never the last project's", () => {
    // project A's piles still in the stores while B opens: not yet
    expect(storesSettled('b', [read('a', 'ready'), read('a', 'ready')])).toBe(false);
    // B being read
    expect(storesSettled('b', [read('b', 'loading'), read('b', 'ready')])).toBe(false);
    expect(storesSettled('b', [read('b', 'ready'), read(null, 'idle')])).toBe(false);
    // both B's, done (no volumes and an error are done too)
    expect(storesSettled('b', [read('b', 'none'), read('b', 'ready')])).toBe(true);
    expect(storesSettled('b', [read('b', 'error'), read('b', 'ready')])).toBe(true);
    expect(readDone('b', read('a', 'ready'))).toBe(false);
  });
});

describe('projectData', () => {
  it('reads the layer kinds, the dated surveys and what the stores hold', () => {
    const d = projectData(
      manifest({
        layers: [
          { id: 'v', name: 'v', kind: 'video', src: 'a.mp4' },
          { id: 'o', name: 'o', kind: 'raster', role: 'ortho', src: 'o.tif' },
        ] as unknown as Kinds['layers'],
        captures: [
          { id: 'a', date: '2026-01-01' },
          { id: 'b', date: '2026-02-01' },
        ] as unknown as Kinds['captures'],
      }),
      { map: true, piles: true, road: false, antennas: false, thermal: false },
    );
    expect(d).toMatchObject({ video: true, ortho: true, dsm: false, dated: true, piles: true });
    expect(d.road).toBe(false);
    expect(panelDataOf(d)).toMatchObject({ video: true, surface: true, volumes: true });
  });
});

describe('applyPreset', () => {
  it('the preset as it is when the data honours it', () => {
    const layout = applyPreset(PRESETS.survey, data({ piles: true, dated: true }), {});
    expect(layout).toMatchObject({
      rightTab: 'project',
      strip: 'volume',
      islandMode: 'volumes',
      stage: '3d',
      layersOpenWide: true,
      videoTile: 'none',
    });
    expect(layout.projectSections[0]).toBe('project.volumes');
  });

  it('volume strip without piles falls back to dates', () => {
    const layout = applyPreset(PRESETS.survey, data({ dated: true }), {});
    expect(layout.strip).toBe('dates');
    // Volumes is no Project section without piles; the island's Volumes mode waits too
    expect(layout.projectSections).not.toContain('project.volumes');
    expect(layout.islandMode).toBe('view');
  });

  it('footage without video falls back to dates', () => {
    expect(applyPreset(PRESETS['vertical-asset'], data(), {}).strip).toBe('dates');
    expect(applyPreset(PRESETS['vertical-asset'], data({ video: true }), {}).strip).toBe('footage');
    // confined space: a walk is footage too
    expect(applyPreset(PRESETS['confined-space'], data({ walks: true }), {}).strip).toBe('footage');
  });

  it('chainage without a road falls back to dates', () => {
    const layout = applyPreset(PRESETS.road, data(), {});
    expect(layout.strip).toBe('dates');
    expect(layout.projectSections).not.toContain('project.road');
    expect(layout.islandMode).toBe('view');
    // the map and the folded Layers column stay
    expect(layout.stage).toBe('map');
    expect(layout.layersOpenWide).toBe(false);
    // a project with no layer yet opens on 3D, where its import hint is
    expect(applyPreset(PRESETS.road, data({ empty: true }), {}).stage).toBe('3d');
    expect(applyPreset(PRESETS.road, data({ empty: true }), { stage: 'map' }).stage).toBe('map');
  });

  it('Map without a map in the space opens on 3D, and the choice waits', () => {
    expect(applyPreset(PRESETS.road, data({ road: true, map: false }), {}).stage).toBe('3d');
    const over: LayoutOverrides = { stage: 'map' };
    expect(applyPreset(PRESETS.survey, data({ map: false }), over).stage).toBe('3d');
    expect(over).toEqual({ stage: 'map' });
    // the map back: the saved choice holds again
    expect(applyPreset(PRESETS.survey, data({ map: true }), over).stage).toBe('map');
  });

  it('the video tile follows the data, whatever the preset', () => {
    for (const preset of Object.values(PRESETS)) {
      expect(applyPreset(preset, data({ video: true }), {}).videoTile).toBe('docked');
      expect(applyPreset(preset, data(), {}).videoTile).toBe('none');
    }
  });

  describe('a confined-space project (29 Nov 2026)', () => {
    // what a Flyability Inspector export brings without its videos: clouds, flight lines, photos
    const inspector = manifest({
      purpose: 'confined-space',
      layers: [{ kind: 'pointcloud' }, { kind: 'flightline' }, { kind: 'photos' }] as never,
    });
    const stores = { map: false, piles: false, road: false, antennas: false, thermal: false };

    it('without a video opens on View with no strip: nothing of the footage leads', () => {
      const d = projectData(inspector, stores);
      const layout = applyPreset(presetFor(inspector), d, {});
      expect(layout).toMatchObject({
        rightTab: 'selection',
        strip: 'dates',
        islandMode: 'view',
        stage: '3d',
        videoTile: 'none',
      });
      // the island does not list Video, and no strip opens under the stage by itself
      expect(islandModes(ctxOf(d)).map((m) => m.id)).not.toContain('video');
      const shown = timelineShown(undefined, inspector.layers, inspector.captures);
      expect(shown).toBe(false);
      expect(
        bottomSlot({ hasVideo: false, datedCaptures: 0, hasVolumes: false, pref: 'dates', shown }),
      ).toBe('none');
      // the Tools tab leads with what the space holds: Video is not listed without a video
      const groups = toolsFor(ctxOf(d), layout.toolOrder).map((g) => g.group);
      expect(groups).not.toContain('video');
      expect(groups.slice(0, 3)).toEqual(['measure', 'annotate', 'pointcloud']);
    });

    it('keeps the footage and the Video mode for a project that holds a video', () => {
      const withVideo = manifest({
        purpose: 'confined-space',
        layers: [...inspector.layers, { kind: 'video' }] as never,
      });
      const d = projectData(withVideo, stores);
      const layout = applyPreset(presetFor(withVideo), d, {});
      expect(layout).toMatchObject({ strip: 'footage', islandMode: 'video', videoTile: 'docked' });
      expect(islandModes(ctxOf(d)).map((m) => m.id)).toContain('video');
      expect(toolsFor(ctxOf(d), layout.toolOrder).map((g) => g.group)[0]).toBe('video');
    });
  });

  it("the user's changes win", () => {
    const over: LayoutOverrides = {
      rightTab: 'tools',
      strip: 'dates',
      islandMode: 'measure',
      stage: 'map',
      layersOpenWide: false,
      video: 'floating',
    };
    const layout = applyPreset(PRESETS.survey, data({ piles: true, video: true }), over);
    expect(layout).toMatchObject({
      rightTab: 'tools',
      strip: 'dates',
      islandMode: 'measure',
      stage: 'map',
      layersOpenWide: false,
      videoTile: 'floating',
    });
  });

  it('stale overrides are ignored but kept', () => {
    // reopened after its only video went: the saved footage strip and the docked tile wait
    const over: LayoutOverrides = { strip: 'footage', video: 'docked', islandMode: 'video' };
    const saved = structuredClone(over);
    const layout = applyPreset(PRESETS['vertical-asset'], data(), over);
    expect(layout.strip).toBe('dates');
    expect(layout.videoTile).toBe('none');
    expect(layout.islandMode).toBe('view');
    expect(over).toEqual(saved);
    // the video back: the saved choice holds again
    const back = applyPreset(PRESETS['vertical-asset'], data({ video: true }), over);
    expect(back).toMatchObject({ strip: 'footage', videoTile: 'docked', islandMode: 'video' });
  });

  it('adding the first video docks the tile and keeps the tab', () => {
    const preset = PRESETS.survey;
    const over: LayoutOverrides = { rightTab: 'layers' };
    const before = applyPreset(preset, data({ piles: true }), over);
    const after = applyPreset(preset, data({ piles: true, video: true }), over);
    const change = gainedChanges(before, after);
    expect(change.videoTile).toBe('docked');
    // the tab, the island's mode and the stage are applied on open only
    expect(change).not.toHaveProperty('rightTab');
    expect(change).not.toHaveProperty('islandMode');
    expect(change).not.toHaveProperty('stage');
    // nothing gained, nothing to do
    expect(gainedChanges(after, after)).toEqual({});
  });
});

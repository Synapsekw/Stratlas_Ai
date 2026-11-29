import {
  defaultSurveySettings,
  emptyCleanup,
  type DesignsFile,
  type MeasurementsFile,
} from '@aio/schema';
import { t } from '@aio/ui';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';
import {
  exportFileName,
  exportParams,
  exportProblem,
  exportSuffix,
  localBlocked,
  localExport,
  localSuffix,
  measurementIds,
  siteSuffix,
  sourcesFor,
  type ExportChoice,
  type ExportCrs,
  type ExportUnits,
} from './exportHelpers';

interface NameCase {
  crs: ExportCrs;
  calibrated: boolean;
  vertical: string;
  geoid: string | null;
  units: ExportUnits;
  suffix: string;
}
const names = JSON.parse(
  readFileSync(new URL('./__fixtures__/export-names.json', import.meta.url), 'utf8'),
) as { cases: NameCase[] };

describe('exportSuffix', () => {
  it.each(names.cases)('$suffix (the rule the pipeline writes)', (c) => {
    expect(exportSuffix(c.crs, c.calibrated, c.vertical, c.geoid, c.units)).toBe(c.suffix);
  });

  it('follows the site settings', () => {
    const s = defaultSurveySettings();
    expect(siteSuffix(s, 'site', 'us-ft')).toBe('_site-grid_usft');
    const cal = { ...s, calibration: 'cal-1', verticalDatum: { kind: 'calibration' as const } };
    expect(siteSuffix(cal, 'site', 'm')).toBe('_site-grid-cal_cal_m');
    expect(siteSuffix(cal, 'wgs84', 'm')).toBe('_wgs84_ellh_m');
    expect(exportFileName('Pad design, Pad top', '_site-grid_m', 'landxml')).toBe(
      'Pad-design-Pad-top_site-grid_m.xml',
    );
  });
});

const designs: DesignsFile = {
  schema: 'aio.designs/1',
  designs: [
    {
      id: 'pad',
      name: 'Pad design',
      src: 'pad.xml',
      sha256: '0'.repeat(64),
      bytes: 1,
      format: 'landxml',
      units: 'm',
      calibrated: false,
      importedAt: '2026-10-09T00:00:00Z',
      layers: [
        {
          id: 'top',
          name: 'Pad top',
          kind: 'surface',
          file: 'top.tin',
          counts: {},
          visible: true,
          archived: false,
          verticalOffsetM: 0,
        },
        {
          id: 'cl',
          name: 'CL1',
          kind: 'alignment',
          file: 'cl.alignment.json',
          counts: {},
          visible: true,
          archived: false,
          verticalOffsetM: 0,
        },
      ],
    },
  ],
};

const base: ExportChoice = {
  what: 'surface',
  format: 'landxml',
  crs: 'site',
  units: 'm',
  detail: 1,
  source: null,
  measurements: [],
  surface: null,
};

describe('sources and parameters', () => {
  it('offers prepared surfaces, whole designs and their layers, and difference overlays', () => {
    const src = sourcesFor('surface', {
      surfaces: [],
      designs,
      overlays: null,
      manifest: null,
    });
    expect(src.map((s) => s.label)).toEqual([
      'Pad design (whole design)',
      'Pad design, Pad top',
      'Pad design, CL1',
    ]);
    expect(src[0]?.param).toEqual({ layer: 'pad' });
    expect(src[1]?.param).toEqual({ layer: 'pad/top' });
  });

  it('builds parameters the schema takes, with the destination as out', () => {
    const p = exportParams(
      { ...base, source: { key: 'k', label: 'x', param: { layer: 'pad' } }, detail: 0.25 },
      'E:/out/pad_site-grid_m.xml',
    );
    expect(p).toEqual({
      what: 'surface',
      format: 'landxml',
      crs: 'site',
      units: 'm',
      decimate: 0.25,
      layer: 'pad',
      out: 'E:/out/pad_site-grid_m.xml',
    });
    const m = exportParams(
      { ...base, what: 'measurements', format: 'csv', measurements: ['a', 'b'], detail: 0.25 },
      'E:/out/m.csv',
    );
    expect(m.decimate).toBeUndefined();
    expect(m.measurements).toEqual(['a', 'b']);
  });

  it('says why a choice cannot be exported', () => {
    expect(exportProblem({ ...base, format: 'laz' })).toMatch(/Surface exports as/);
    expect(exportProblem({ ...base, format: 'kml' })).toMatch(/WGS 84/);
    expect(exportProblem({ ...base, crs: 'wgs84' })).toMatch(/grid coordinates/);
    expect(exportProblem({ ...base, crs: { epsg: 0 } })).toMatch(/EPSG code/);
    expect(exportProblem(base)).toMatch(/Pick what/);
    expect(exportProblem({ ...base, what: 'section', format: 'csv' })).toMatch(/line measurements/);
  });

  it('picks measurements by selection, folder or all, lines only for sections', () => {
    const file: MeasurementsFile = {
      schema: 'aio.measurements/1',
      measurements: [
        {
          id: 'a',
          family: 'polygon',
          tool: 'volume',
          label: 'A',
          folder: 'Piles',
          scope: { kind: 'site' },
          points: [
            [0, 0, 0],
            [1, 0, 0],
            [1, 1, 0],
          ],
          items: [],
          results: [],
          createdAt: '2026-10-09T00:00:00Z',
        },
        {
          id: 'b',
          family: 'line',
          tool: 'section',
          label: 'B',
          scope: { kind: 'site' },
          points: [
            [0, 0, 0],
            [5, 0, 0],
          ],
          items: [],
          results: [],
          createdAt: '2026-10-09T00:00:00Z',
        },
      ],
    };
    expect(measurementIds(file, { kind: 'all' }, false)).toEqual(['a', 'b']);
    expect(measurementIds(file, { kind: 'folder', folder: 'Piles' }, false)).toEqual(['a']);
    expect(measurementIds(file, { kind: 'selected', ids: ['a', 'b'] }, true)).toEqual(['b']);
  });
});

describe('exportParams and the cleanup', () => {
  const base = {
    what: 'cloud' as const,
    format: 'laz' as const,
    crs: 'site' as const,
    units: 'm' as const,
    detail: 1,
    source: { key: 'layer:cloud-a', label: 'Scan', param: { layer: 'cloud-a' } },
    measurements: [],
    surface: null,
  };

  it('sends cleanup only for a cloud export with a recipe', () => {
    const r = { ...emptyCleanup('cloud-a'), hiddenClasses: [7] };
    expect(exportParams({ ...base, cleanup: r }, 'C:/x.laz').cleanup).toEqual(r);
    expect(exportParams({ ...base, cleanup: null }, 'C:/x.laz')).not.toHaveProperty('cleanup');
    expect(exportParams(base, 'C:/x.laz')).not.toHaveProperty('cleanup');
  });
});

describe('exports of a space with its own frame', () => {
  const manifest = spacesManifest();
  const m = (id: string, space?: string) => ({ id, ...(space ? { space } : {}) });
  const choice: ExportChoice = {
    what: 'measurements',
    format: 'dxf',
    crs: 'site',
    units: 'm',
    detail: 1,
    source: null,
    measurements: ['a'],
    surface: null,
    local: { space: 'Tank A', mixed: false },
  };

  it('names the file in local metres', () => {
    expect(localSuffix('m')).toBe('_local_m');
    expect(localSuffix('us-ft')).toBe('_local_usft');
    expect(exportFileName('Wall', localSuffix('m'), 'dxf')).toBe('Wall_local_m.dxf');
  });

  it('finds the local space of the chosen measurements', () => {
    const local = (ms: { id: string; space?: string }[], screenSpace: string | null = 'tank-a') =>
      localExport(manifest, { what: 'measurements', measurements: ms, screenSpace });
    expect(local([m('a', 'tank-a')])).toEqual({ space: 'Tank A', mixed: false });
    expect(local([m('a', 'tank-b'), m('b', 'tank-b')])).toEqual({ space: 'Tank B', mixed: false });
    // measurements of two spaces, one of them local, cannot share a file
    expect(local([m('a', 'tank-a'), m('b', 'tank-b')])).toEqual({ space: 'Tank A', mixed: true });
    expect(local([m('a'), m('b', 'tank-b')])).toEqual({ space: 'Tank B', mixed: true });
    // measurements held outside the spaces of a project with map coordinates export as ever
    expect(local([m('a')])).toBeNull();
  });

  it('is local before anything is chosen when the space on screen is', () => {
    const ask = (screenSpace: string | null) =>
      localExport(manifest, { what: 'surface', measurements: [], screenSpace });
    expect(ask('tank-b')).toEqual({ space: 'Tank B', mixed: false });
    expect(ask('main')).toBeNull();
    expect(ask(null)).toBeNull();
    // a project made by dropping an export is local throughout, and named by the project
    const dropped = spacesManifest({ local: 'flyability' });
    expect(
      localExport(dropped, { what: 'measurements', measurements: [m('a')], screenSpace: null }),
    ).toEqual({ space: 'Tank farm', mixed: false });
  });

  it('follows the frame of the layer to export', () => {
    const ask = (layer: string) =>
      localExport(manifest, { what: 'cloud', measurements: [], layer, screenSpace: 'main' });
    expect(ask('cloud-b')).toEqual({ space: 'Tank B', mixed: false });
    expect(ask('nowhere')).toBeNull();
  });

  it('lets CSV and DXF through and refuses the rest with the reason', () => {
    expect(exportProblem(choice)).toBeNull();
    expect(exportProblem({ ...choice, format: 'csv' })).toBeNull();
    const reason = t('fly.local.exportOnly');
    for (const format of ['geojson', 'shp', 'kml', 'landxml', '12da'] as const)
      expect(exportProblem({ ...choice, format })).toBe(reason);
    expect(exportProblem({ ...choice, crs: 'wgs84' })).toBe(reason);
    expect(exportProblem({ ...choice, crs: { epsg: 32639 } })).toBe(reason);
    expect(exportProblem({ ...choice, surface: 's1' })).toBe(reason);
    expect(exportProblem({ ...choice, what: 'section', format: 'csv' })).toBe(reason);
    expect(exportProblem({ ...choice, local: { space: 'Tank A', mixed: true } })).toBe(
      t('fly.local.exportSpaces'),
    );
    // the same choice in a space with map coordinates is fine
    expect(exportProblem({ ...choice, format: 'geojson', crs: 'wgs84', local: null })).toBeNull();
  });

  it('greys what a local space cannot export as', () => {
    const local = { space: 'Tank A', mixed: false };
    expect(localBlocked(local, { format: 'csv' })).toBe(false);
    expect(localBlocked(local, { format: 'shp' })).toBe(true);
    expect(localBlocked(local, { crs: 'wgs84' })).toBe(true);
    expect(localBlocked(local, { crs: 'epsg' })).toBe(true);
    expect(localBlocked(local, { crs: 'site' })).toBe(false);
    expect(localBlocked(local, { what: 'surface' })).toBe(true);
    expect(localBlocked(local, { what: 'measurements' })).toBe(false);
    expect(localBlocked(null, { format: 'shp', crs: 'wgs84', what: 'surface' })).toBe(false);
  });
});

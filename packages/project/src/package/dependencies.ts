import {
  CHANGE_SCHEMA,
  DETECTIONS_SCHEMA,
  DesignsFile,
  noiseCopyPath,
  PointcloudCleanup,
  ReportTypeId,
  ReportViewsFrame,
  reportViewsDir,
  RF_CATALOGUE_PATH,
  RfCatalogue,
  Sighting,
  TilesetsFile,
  VolumesFile,
  type ProjectManifest,
} from '@aio/schema';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { kitMaskSiblings } from '../export/node';
import { assetPath, PRIVATE, type CustomerAssets } from './customer';
import type { SourceFile } from './plan';

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** aio.pngcloud/1 uses project paths. The older levels format resolves URLs beside the index. */
function cloudChunks(index: JsonObject, path: string): string[] {
  const chunks: string[] = [];
  for (const chunk of array(index.chunks)) {
    const file = object(chunk).file;
    if (typeof file === 'string' && /\.png$/i.test(file)) chunks.push(file.replaceAll('\\', '/'));
  }
  const urls = object(index.urls);
  for (const level of array(index.levels)) {
    for (const chunk of array(level)) {
      const key = object(chunk).f;
      if (typeof key !== 'string') continue;
      const file = urls[key] ?? key;
      if (typeof file === 'string' && /\.png$/i.test(file))
        chunks.push(posix.join(posix.dirname(path), file.replaceAll('\\', '/')));
    }
  }
  return chunks;
}

/** Match existing files against each literal pattern, including sparse pyramids. Never loop
 * over arbitrary rows * cols from an index or treat user text as a regular expression. */
function rasterTiles(index: JsonObject, paths: ReadonlySet<string>): string[] {
  const tiles: string[] = [];
  for (const level of array(index.levels)) {
    const { pattern, z, cols, rows } = object(level);
    if (
      typeof pattern !== 'string' ||
      typeof z !== 'number' ||
      typeof cols !== 'number' ||
      typeof rows !== 'number' ||
      !/\.(png|webp|jpe?g)$/i.test(pattern)
    )
      continue;
    const parts = pattern
      .replaceAll('\\', '/')
      .replace('{z}', String(z))
      .split(/(\{x\}|\{y\})/);
    if (parts.length > 5) continue;
    const source = parts.map((p) => (p === '{x}' || p === '{y}' ? '(\\d+)' : escape(p))).join('');
    const re = new RegExp(`^${source}$`);
    for (const path of paths) {
      const match = re.exec(path);
      if (!match) continue;
      const x = parts.indexOf('{x}'),
        y = parts.indexOf('{y}');
      if (x !== -1 && Number(match[(x + 1) / 2]) >= cols) continue;
      if (y !== -1 && Number(match[(y + 1) / 2]) >= rows) continue;
      tiles.push(path);
    }
  }
  return tiles;
}

/** 3D Tiles may point to other tilesets, glTF buffers and implicit coordinate templates.
 * Keep those references inside their own tileset, including for a nested external index. */
async function collectTileset(
  src: string,
  paths: ReadonlySet<string>,
  read: (path: string) => Promise<JsonObject>,
  base: Set<string>,
) {
  const folder = posix.dirname(src) + '/';
  const pending = [src];
  while (pending.length) {
    const path = pending.pop();
    if (!path || base.has(path) || !paths.has(path)) continue;
    base.add(path);
    if (!/\.(?:json|gltf)$/i.test(path)) continue;
    const stack: unknown[] = [await read(path)];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      for (const [key, value] of Object.entries(node)) {
        if (value && typeof value === 'object') stack.push(value);
        if (
          !['uri', 'url', 'schemaUri'].includes(key) ||
          typeof value !== 'string' ||
          value.length > 2048
        )
          continue;
        let rel: string;
        try {
          rel = decodeURIComponent(value.split(/[?#]/, 1)[0] ?? '').replaceAll('\\', '/');
        } catch {
          continue;
        }
        const file = posix.join(posix.dirname(path), rel);
        if (!file.startsWith(folder)) continue;
        const parts = file.split(/\{(?:level|x|y|z)\}/);
        if (parts.length === 1) pending.push(file);
        else if (parts.length <= 5) {
          const re = new RegExp(`^${parts.map(escape).join('\\d{1,10}')}$`);
          for (const candidate of paths) if (re.test(candidate)) pending.push(candidate);
        }
      }
    }
  }
}

/** Only files from the scan can become dependencies. In particular a reference cannot
 * cause a direct read from outside the project or from a directory link omitted by the scan. */
export async function readCustomerAssets(
  root: string,
  manifest: ProjectManifest,
  files: readonly SourceFile[],
): Promise<CustomerAssets> {
  const paths = new Set(files.map((f) => f.path.replaceAll('\\', '/')));
  const read = async (path: string): Promise<JsonObject> => {
    if (!paths.has(path) || PRIVATE.test(path)) return {};
    try {
      return object(JSON.parse((await readFile(join(root, path), 'utf8')).replace(/^\uFEFF/, '')));
    } catch {
      // An unreadable record never grants access to its neighbouring files.
      return {};
    }
  };

  const byLayer = new Map<string, string[]>();
  const base = new Set<string>();
  for (const layer of manifest.layers) {
    if (layer.kind === 'pointcloud' && layer.format === 'png-packed') {
      const path = assetPath(layer.src);
      if (path) byLayer.set(layer.id, cloudChunks(await read(path), path));
    }
    if (layer.kind === 'raster' && layer.format === 'kit-pyramid') {
      const path = assetPath(layer.src);
      if (path) byLayer.set(layer.id, rasterTiles(await read(path), paths));
    }
    if (layer.kind === 'pointcloud') {
      const path = `edits/pointcloud/${layer.id}.json`;
      if (!paths.has(path)) continue;
      const recipe = PointcloudCleanup.safeParse(await read(path));
      const noise = recipe.success && recipe.data.layerId === layer.id && recipe.data.noise;
      if (noise && noise.path === noiseCopyPath(layer.id, noise.runId))
        byLayer.set(layer.id, [...(byLayer.get(layer.id) ?? []), noise.path]);
    }
  }

  // Masks, surface patches and selections belong to findings even when the layer is left out.
  for (const issue of array((await read('issues.json')).issues)) {
    for (const value of array(object(issue).sightings)) {
      if (!object(object(value).geom).src) continue;
      const s = Sighting.safeParse(value);
      if (!s.success || !('geom' in s.data) || !('src' in s.data.geom)) continue;
      const path = assetPath(s.data.geom.src);
      if (!path) continue;
      base.add(path);
      if (s.data.geom.type === 'mask') for (const file of kitMaskSiblings(path)) base.add(file);
    }
  }
  for (const path of paths) {
    if (!/^(?:change|detections)\/[^/.][^/]*\.json$/.test(path)) continue;
    const expected = path.startsWith('change/') ? CHANGE_SCHEMA : DETECTIONS_SCHEMA;
    if ((await read(path)).schema === expected) base.add(path);
  }
  for (const report of ReportTypeId.options) {
    const dir = reportViewsDir(report);
    const path = `${dir}/frame.json`;
    const frame = ReportViewsFrame.safeParse(await read(path));
    if (!frame.success) continue;
    base.add(path);
    for (const view of frame.data.views) base.add(`${dir}/${view.file}`);
  }
  // A pipeline build, an imported kit and an older project can all name different
  // grid folders. Resolve the same placeholders as the volume worker, never a glob.
  const volumes = VolumesFile.safeParse(await read('volumes.json'));
  if (volumes.success) {
    const { grids, piles, captures } = volumes.data;
    const grid = (file: string) => {
      if (/\.js$/i.test(file)) base.add(file.replaceAll('\\', '/'));
    };
    for (const pile of piles)
      grid((grids?.piles ?? 'legacy/data/piles/{id}.js').replace('{id}', () => pile.id));
    for (const capture of captures)
      grid((grids?.dsm ?? 'legacy/data/dsm_{epoch}.js').replace('{epoch}', () => capture.epoch));
    grid(grids?.coarse ?? 'legacy/data/vol.js');
  }
  const catalogue = RfCatalogue.safeParse(await read(RF_CATALOGUE_PATH));
  if (catalogue.success) {
    for (const entry of catalogue.data.entries) {
      if (entry.kind === 'radio') continue;
      const patterns =
        entry.kind === 'antenna'
          ? entry.ports.flatMap((port) => port.patterns)
          : (entry.patterns ?? []);
      for (const pattern of patterns) base.add(`rf/${pattern.file}`);
    }
  }
  const tilesets = TilesetsFile.safeParse(await read('tilesets.json'));
  if (tilesets.success)
    for (const entry of tilesets.data.entries) await collectTileset(entry.src, paths, read, base);
  const designs = DesignsFile.safeParse(await read('survey/designs.json'));
  if (designs.success) {
    for (const design of designs.data.designs) {
      const dir = `survey/designs/${design.id}/`;
      base.add(dir + design.src);
      for (const layer of design.layers) {
        base.add(dir + layer.file);
        if (layer.glb) base.add(dir + layer.glb);
      }
    }
  }
  return { byLayer, base };
}

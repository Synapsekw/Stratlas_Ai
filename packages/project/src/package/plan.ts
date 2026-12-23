import type { AssetRef, Layer, ProjectManifest } from '@aio/schema';
import { assetPath, customerProjectFile, PRIVATE, walkFile, type CustomerAssets } from './customer';

/** A file of the source project, path relative to its root with forward slashes. */
export interface SourceFile {
  path: string;
  size: number;
  mtimeMs?: number;
}

export interface LayerShare {
  id: string;
  name: string;
  kind: Layer['kind'];
  /** Bytes only this layer brings (files shared with other layers are not counted). */
  bytes: number;
  files: number;
}

export interface PackagePlanResult {
  /** The manifest the package carries: excluded layers removed. */
  manifest: ProjectManifest;
  /** Project files to copy (the manifest and package header are written by the exporter). */
  members: SourceFile[];
  /** One share per layer that can be packaged: a retired `legacy` layer has none. */
  layers: LayerShare[];
  /** Files no layer owns: issues, thumbnail, report, issue masks, stockpile grids. */
  baseBytes: number;
  totalBytes: number;
  totalFiles: number;
  /** Excluded layer ids that exist in the manifest. */
  excluded: string[];
}

/** Never packaged: backups, temp files, import notes, other packages, OS litter. */
const SKIP = [
  /^manifest\.json$/,
  /^aio-package\.json$/,
  /^IMPORT-REPORT\.md$/i,
  // Which export folder a Flyability project was made for (hashed, local to this computer).
  /^flyability-source\.json$/,
  /\.(bak|tmp|part|partial|aio)$/i,
  // Copies kept aside by data fixes: `manifest.before-copc.json`, `video.before-1080/`, and
  // proxies being staged in `video.next-1080/`.
  /^[^/]+\.before-[^/]*\.json$/i,
  /^[^/]+\.(before|next)-[^/]+\//i,
  /(^|\/)(Thumbs\.db|desktop\.ini|\.DS_Store)$/i,
  // A 360 video being imported, or what an interrupted import left (`builder/walks.ts`): half a
  // playback copy, also under its final file name. Only a finished `walks/<id>/` travels.
  /^walks\/\.staging-[^/]*\//i,
  // A removed walk waits seven days here before it is deleted (`builder/walkRemove.ts`).
  /^\.trash\//i,
  // Engineering runs (`engineering/<run>/`): evidence images may hold ordinary photos and the AI
  // cache what was sent, so runs stay with the project (engineering model spec 5.6). The model
  // itself travels in `models/`.
  /^engineering\//i,
  // Coverage runs (`rf/runs/<run>/`): `run.json` and the composite grids travel; the per-sector
  // path-loss cache (any folder or file whose name starts `pathloss` or `path-loss`) is rebuilt
  // on demand, so it stays behind (RF coverage spec, founder answer 2).
  /^rf\/runs\/[^/]+\/(?:[^/]+\/)*path-?loss[^/]*(?:\/|$)/i,
  // The notes Ask AI keeps about this project (`ai/memory.json`, A3) steer its answers: they are
  // the person's own and stay with the project folder, never handed on in a package.
  /^ai\/memory\.json$/i,
  // Writer coordination is local, even in a working archive.
  /^jobs\/\.manifest\.(?:lock|sqlite(?:-journal|-wal|-shm)?)$/i,
];

/** What a built procedural model layer owns beside its GLB, per source model id. */
const MODEL_FILES = ['procmodel.json', 'georeference.json', 'components.json'];

/** Where importers put the delivered viewer until 11 Oct 2026, and the grids beside it. */
const RETIRED_DIR = 'legacy/';
const RETIRED_GRIDS = 'legacy/data/';

/** Inside a run folder only its records and reports travel (data-conventions section 21). */
const RUN_FILE = /^photogrammetry\/[^/]+\/(.+)$/;
const RUN_KEEP = /^(run\.json|gcp\.json|report\/.+)$/;
/** A folder prefix that is exactly a run folder, `photogrammetry/<run>/`. */
const RUN_DIR = /^photogrammetry\/[^/]+\/$/;
export function runFileTravels(path: string): boolean {
  const m = RUN_FILE.exec(path);
  return !m?.[1] || RUN_KEEP.test(m[1]);
}

const dirOf = (p: string) => {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
};

/**
 * Paths and folder prefixes a layer's files live under, and `kept`: folders inside those
 * prefixes that the layer does not own.
 */
function ownership(
  layer: Layer,
  readOnly: boolean,
): { files: string[]; prefixes: string[]; kept: string[] } {
  const files: string[] = [];
  const prefixes: string[] = [];
  const kept: string[] = [];
  const add = (ref: AssetRef | undefined) => {
    const p = assetPath(ref);
    if (p) files.push(p);
  };
  /** Index formats keep their chunks or tiles in the folder beside the index. */
  const folderOf = (ref: AssetRef) => {
    const p = assetPath(ref);
    if (!p) return;
    files.push(p);
    const d = dirOf(p);
    if (d) prefixes.push(`${d}/`);
  };
  switch (layer.kind) {
    case 'mesh':
      add(layer.src);
      // A built model layer also owns its model, georeference and component register, so they
      // leave with it; a draft preview owns only its GLB (the model stays for the built layer).
      if (layer.derived?.kind === 'model' && layer.derived.draft !== true)
        for (const id of layer.derived.source ?? [])
          for (const f of MODEL_FILES) files.push(`models/${id}.${f}`);
      break;
    case 'pointcloud':
      if (!readOnly && (layer.format === 'png-packed' || layer.format === 'potree2'))
        folderOf(layer.src);
      else add(layer.src);
      if (readOnly && layer.format === 'potree2') {
        const folder = dirOf(assetPath(layer.src) ?? '');
        if (folder) files.push(folder + '/octree.bin', folder + '/hierarchy.bin');
      }
      files.push('edits/pointcloud/' + layer.id + '.json');
      break;
    case 'raster': {
      if (!readOnly && layer.format === 'kit-pyramid') folderOf(layer.src);
      else add(layer.src);
      // The original can hold every PDF page. Deliver only the raster and the
      // records for this page, even when several sheets came from the same file.
      const path = assetPath(layer.src);
      if (readOnly && path && /^drawings\/[^/]+\/plan\.png$/.test(path)) {
        const dir = dirOf(path);
        files.push(`${dir}/placement.json`, `${dir}/parts.procmodel.json`);
      }
      break;
    }
    case 'vector':
    case 'flightline':
      add(layer.src);
      break;
    case 'video':
      add(layer.src);
      add(layer.poster);
      add(layer.flight.src);
      break;
    case 'walk': {
      // With its record under walks/<id>/ the walk owns that whole folder (path, orientation,
      // stills); a record kept elsewhere owns only the files the layer names.
      add(layer.record);
      add(layer.src);
      add(layer.poster);
      add(layer.path?.raw);
      add(layer.path?.orientation);
      add(layer.path?.orientationData);
      add(layer.path?.points);
      add(layer.flight?.src);
      const d = dirOf(assetPath(layer.record) ?? assetPath(layer.src) ?? '');
      if (d.startsWith('walks/') && !d.slice(6).includes('/')) prefixes.push(`${d}/`);
      break;
    }
    case 'photos':
    case 'panoramas':
      for (const item of layer.items) {
        const p = assetPath(item.src);
        if (!p) continue;
        files.push(p);
        const d = dirOf(p);
        const name = p.slice(d ? d.length + 1 : 0);
        if (/\.(?:jpe?g|png|webp)$/i.test(name))
          files.push((d ? d + '/' : '') + 'thumbs/' + name.replace(/\.[^.]+$/, '.jpg'));
        if (layer.kind === 'panoramas') {
          files.push('panoramas/panoramas.json');
          if (d.startsWith('panoramas/') && name === 'pano.jpg')
            files.push(d + '/thumb.jpg', d + '/stitch.json');
        } else {
          const stem = 'thermal/rasters/' + layer.id + '/';
          files.push(stem + item.id + '.f32', stem + item.id + '.json');
        }
      }
      if (layer.kind === 'photos') files.push('thermal/rasters/' + layer.id + '/index.json');
      break;
    case 'legacy': {
      // Retired: the viewer and its folder never travel. The grids beside a stockpile viewer
      // are what the volumes read, so they are not the layer's files.
      folderOf(layer.entry);
      const d = dirOf(assetPath(layer.entry) ?? '');
      if (layer.viewer === 'volumetric' && d) kept.push(`${d}/data/`);
      break;
    }
    case 'basemap':
      break;
  }
  return { files, prefixes, kept };
}

/**
 * Decide which files a package of `manifest` carries when the layers in `exclude` are left
 * out, and how many bytes each layer brings. A file shared by several layers (one flight file
 * for many clips) stays while any of them stays. Draft layers (`derived.draft`, a Model builder
 * preview nobody accepted) and retired `legacy` layers (the delivered viewer) are always left
 * out, and a `legacy` layer has no share. Customer packages carry supported project records,
 * selected layers and their dependencies. Only explicit working archives take other files.
 * `photogrammetry/<run>/` sends only its records
 * and reports (`run.json`, `gcp.json`, `report/`), never its work files, unless a layer owns them.
 * `engineering/` never travels. `rf/` travels (sectors, catalogue, runs), except each run's
 * per-sector path-loss cache. A built model layer owns `models/<id>.procmodel.json`,
 * `.georeference.json` and `.components.json`, so leaving the layer out leaves them out.
 */
export function planPackage(
  manifest: ProjectManifest,
  files: readonly SourceFile[],
  exclude: readonly string[],
  /** Project folders (or files) left out whole, e.g. a run's path-loss folder (`rfPathLossDirs`). */
  skipDirs: readonly string[] = [],
  { readOnly = true, assets }: { readOnly?: boolean; assets?: CustomerAssets } = {},
): PackagePlanResult {
  const ids = new Set(manifest.layers.map((l) => l.id));
  const drafts = manifest.layers.filter((l) => l.derived?.draft === true).map((l) => l.id);
  const retired = manifest.layers.filter((l) => l.kind === 'legacy').map((l) => l.id);
  const excluded = [...new Set([...exclude, ...drafts, ...retired])].filter((id) => ids.has(id));
  const out = new Set(excluded);

  const owned = manifest.layers.map((l) => ({ layer: l, ...ownership(l, readOnly) }));
  const exact = new Map<string, string[]>();
  for (const o of owned) {
    for (const f of new Set([...o.files, ...(assets?.byLayer.get(o.layer.id) ?? [])])) {
      const ids = exact.get(f);
      if (ids) ids.push(o.layer.id);
      else exact.set(f, [o.layer.id]);
    }
  }
  const folders = owned.filter((o) => o.prefixes.length > 0);
  const ownersOf = (path: string): string[] => {
    const set = new Set(exact.get(path) ?? []);
    for (const o of folders) {
      if (readOnly && o.layer.kind === 'walk' && !walkFile.test(path)) continue;
      if (o.kept.some((p) => path.startsWith(p))) continue;
      if (o.prefixes.some((p) => path.startsWith(p))) set.add(o.layer.id);
    }
    return [...set];
  };

  // A layer whose folder is the run folder itself (a pyramid beside its run.json) must not own
  // the run's work files; only an exact file or a folder deeper than the run folder counts.
  const ownedBeyondRun = (path: string): boolean =>
    exact.has(path) ||
    owned.some(
      (o) =>
        !o.kept.some((p) => path.startsWith(p)) &&
        o.prefixes.some((p) => !RUN_DIR.test(p) && path.startsWith(p)),
    );

  const shares = new Map<string, LayerShare>(
    manifest.layers
      .filter((l) => l.kind !== 'legacy')
      .map((l) => [l.id, { id: l.id, name: l.name, kind: l.kind, bytes: 0, files: 0 }]),
  );
  // A re-import writes a manifest without the retired layer and leaves the older viewer folder
  // on disk. No layer names it then, and it is not packed, except the grids a project with
  // volumes may still read from it.
  const orphanViewer = retired.length === 0;
  const hasVolumes = files.some((f) => f.path.replace(/\\/g, '/') === 'volumes.json');
  // Old stockpile viewers without a volumes record had two fixed grid names. Once
  // a record is available the project planner resolves its actual paths instead.
  const fallbackGrids = new Set<string>();
  if (!hasVolumes || !assets) {
    const grids = owned.flatMap((o) => o.kept);
    if (orphanViewer && hasVolumes) grids.push(RETIRED_GRIDS);
    for (const prefix of grids) {
      fallbackGrids.add(prefix + 'vol.js');
      fallbackGrids.add(prefix + 'model.js');
    }
  }
  // Walks from before the layer migration have no owner. A marker on an unowned walk
  // means its layer was removed on another replica, so it must not be brought back.
  const paths = new Set(files.map((f) => f.path.replaceAll('\\', '/')));
  const sideWalk = (path: string) => {
    if (!walkFile.test(path)) return false;
    const dir = path.slice(0, path.indexOf('/', 'walks/'.length));
    return (
      paths.has(dir + '/walk.json') &&
      paths.has(dir + '/playback.mp4') &&
      !paths.has(dir + '/.layer')
    );
  };
  const members: SourceFile[] = [];
  let baseBytes = 0;
  for (const f of files) {
    const path = f.path.replace(/\\/g, '/');
    if (SKIP.some((re) => re.test(path))) continue;
    if (readOnly && PRIVATE.test(path)) continue;
    if (skipDirs.some((d) => path === d || path.startsWith(`${d}/`))) continue;
    const owners = ownersOf(path);
    if (!runFileTravels(path) && !ownedBeyondRun(path)) continue;
    if (orphanViewer && owners.length === 0 && path.startsWith(RETIRED_DIR)) {
      if (!hasVolumes || !path.startsWith(RETIRED_GRIDS)) continue;
    }
    if (owners.length === 0) {
      if (
        readOnly &&
        !customerProjectFile(path) &&
        !assets?.base.has(path) &&
        !sideWalk(path) &&
        !fallbackGrids.has(path)
      )
        continue;
      baseBytes += f.size;
    }
    if (owners.length === 1) {
      const s = shares.get(owners[0] ?? '');
      if (s) {
        s.bytes += f.size;
        s.files++;
      }
    }
    if (owners.length > 0 && owners.every((id) => out.has(id))) continue;
    members.push({ ...f, path });
  }

  return {
    manifest: { ...manifest, layers: manifest.layers.filter((l) => !out.has(l.id)) },
    members,
    layers: [...shares.values()],
    baseBytes,
    totalBytes: members.reduce((n, m) => n + m.size, 0),
    totalFiles: members.length,
    excluded,
  };
}

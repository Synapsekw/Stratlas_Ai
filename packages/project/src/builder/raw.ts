import {
  correctPos,
  defaultUtcOffsetMin,
  fromWgs84,
  isKnownCrs,
  toWgs84,
  type HeightRule,
  type HeightSource,
} from '@aio/geo';
import type {
  AltitudeChoice,
  AltitudePlan,
  FlightHeights,
  ImportHeights,
  InspectorSelection,
  ImportItem,
  LensModel,
  Mat4,
  OrientationFile,
  PhotoRef,
  ProjectManifest,
  Vec3,
} from '@aio/schema';
import { DEFAULT_SPACE_ID, spaceForNewLayer, takenSpaceNames, uniqueSpaceName } from '@aio/schema';
import { open, copyFile, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { encodePng } from '../import/png';
import {
  altitudePlan,
  heightNote,
  importHeights,
  resolveHeights,
  type FileAltitudes,
} from './altitude';
import { captureForDate, slug, uniqueId, readManifestFile, updateManifestFile } from './create';
import {
  dxfSource,
  importDrawingFile,
  isDrawingFile,
  type ClaimedStems,
  type DrawingImages,
} from './drawings';
import { readPhotoMeta, type PhotoMeta } from './exif';
import { placeImportedGlb, readGlbJsonFromFile, type ImportedPlacement } from './glbGeoref';
import { removeHeightGrid, renameHeightGrid, writeHeightGrid } from './heightGrid';
import { mergeImport } from './importMerge';
import { modelTextures } from './modelTextures';
import { mtlDiffuseMaps } from './mtl';
import { readTiffHeaderFile } from './tiffFile';
import { objToGlb } from './obj';
import { findPix4dOffset, objPlacement, objShift } from './objPlacement';
import { photoAltitude, photoHeight, photoRef } from './photos';
import {
  decodeTiff,
  epsgFromPrj,
  parseWorldFile,
  rasterToRgba,
  tiffCorners,
  tiffGeoreferenced,
  type TiffCorners,
  type TiffImage,
} from './tiff';
import { CONFINED_SPACE_TEMPLATE } from './templates';
import {
  assetNameOf,
  findInspectorExports,
  inspectionIdsOf,
  SHALLOW_WALK,
} from './flyability/mission';
import { FLYABILITY_IMPORT_UI } from './flyability/flags';
import { findTwin, needsTwin, twinFix, type TwinCandidate } from './thermalTwin';
import { CANCELLED_BEFORE, importWalk, type WalkTools } from './walks';
import { NO_WALK_FILES, markWalkLayer, missingWalkLayers, walkLayerOf } from './walkLayers';
import { isStitched360, isWalkFile, proxyOwner } from './walkSource';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-03-03` as the app writes a day: `3 Mar 2026` (the same as the workspace's date tags). */
function dayLabel(day: string): string {
  const [y, m, d] = day.split('-');
  return `${String(Number(d))} ${MONTHS[Number(m) - 1] ?? ''} ${y ?? ''}`;
}

/** Review copies of photos. The app uses Electron's image codec; tools may use ffmpeg. */
export interface ImageOps extends DrawingImages {
  /** Write `dst` as a JPEG no larger than `maxPx` on its long side. */
  resizeJpeg(src: string, dst: string, maxPx: number): Promise<void>;
}

/**
 * The pipeline pack (stream B1): heavy conversions run there as jobs over `jobs:start`. Until it
 * is installed, `available()` is false and those files report `needs-pipeline`.
 */
export interface PipelineJobs {
  available(): Promise<boolean>;
  /** `waiting`: the job starts once the one before it has ended (one Inspector import at a time). */
  start(
    method: string,
    params: Record<string, unknown>,
  ): Promise<{ jobId: string } | { waiting: true }>;
}

/** Why an MP4 or MOV without its SRT, and not a stitched 360 export, is skipped. */
export const NO_SRT_MESSAGE =
  'No DJI SRT telemetry with the same name next to the video; a drone clip needs it to be placed. A 360 video must be a stitched equirectangular export, or use Add 360 video.';

export const NO_PIPELINE: PipelineJobs = {
  available: () => Promise.resolve(false),
  start: () => Promise.reject(new Error('The processing tools are not installed.')),
};

/** Video probing and SRT conversion (from `@aio/video/telemetry`, injected by the app). */
export interface VideoTools {
  probe(file: string): Promise<{
    width: number;
    height: number;
    codec: string;
    durationMs: number;
    frameTimesMs: number[];
  }>;
  flightFromSrt(
    srt: string,
    o: {
      epsg: number;
      origin: Vec3;
      utcOffsetMin: number;
      aspect: number;
      name: string;
      frameTimesMs: number[];
      /** Height rule (data-conventions section 3a). */
      heights: HeightRule;
    },
  ): {
    doc: { startUtcMs: number; lens: LensModel; samples: unknown[]; heights: FlightHeights };
    warnings: string[];
    timing: { withinOneFrame: boolean; maxErrorMs: number; frameMs: number };
    orientation: 'gimbal' | 'estimated';
    heightSource: HeightSource | 'mixed';
  };
  /** Altitudes and positions of every SRT frame (and the home point when logged), for the plan. */
  srtAltitudes(srt: string): FileAltitudes;
}

export interface ImportDeps {
  images: ImageOps;
  jobs: PipelineJobs;
  video?: VideoTools;
  /** JPEG poster of a video frame (ffmpeg); optional. */
  poster?: (video: string, atS: number, out: string) => Promise<void>;
  /**
   * Review proxy of a recording (`makeProxy`: 1920 px H.264 MP4, a keyframe every second). When
   * given, clips are proxied instead of copied, so the project stays small and codecs Chromium
   * cannot play (ProRes) need no pipeline pack. Writes `out` only when it succeeds.
   */
  proxy?: (src: string, out: string) => Promise<void>;
  /** Clock offset of the cameras from UTC in minutes; default from the project longitude. */
  utcOffsetMin?: number;
  /** How camera heights are made (data-conventions section 3a); default `auto`. */
  altitude?: AltitudeChoice;
  /**
   * Add drawing: every picture becomes a drawing (a JPEG is not a photo, a georeferenced TIFF not
   * an ortho). Without it PDF, PNG, WebP, SVG and TIFF without a georeference do.
   */
  drawings?: boolean;
  onProgress?: (done: number, total: number, file: string) => void;
  /**
   * 360 video (`walks.ts`): reading and stitching a 360 camera's own files. Without it they
   * report that this build cannot import them.
   */
  walk?: WalkTools;
  /** "Add 360 video": MP4 and MOV files are taken as stitched 360 video, not as drone clips. */
  as360?: boolean;
  /** Progress inside one long file (a 360 stitch), 0 to 1. */
  onFileProgress?: (file: string, fraction: number) => void;
  /**
   * Cancel for the import as a whole: once aborted, a running 360 stitch is stopped and removed,
   * files whose turn had not come are reported as skipped, and what was already imported is
   * saved as usual. A file other than a 360 video that is in hand is finished first.
   */
  signal?: AbortSignal;
  /**
   * Ask the person for a folder (main shows the system dialog). A Bentley BlocksExchange AT
   * export needs the folder of its photos; without this, or when the person cancels, the block is
   * skipped with `BENTLEY_NO_FOLDER`.
   */
  pickFolder?: (title: string) => Promise<string | null>;
  /**
   * The inspections chosen from a Flyability Inspector export folder among the paths. Without it
   * such a folder is answered "Choose the inspections to import." and nothing is queued.
   */
  inspector?: InspectorSelection;
  /** Test seam: treat export folders specially without a selection (default `FLYABILITY_IMPORT_UI`). */
  flyabilityUi?: boolean;
  /**
   * Hold these inspections of the project while their spaces are made ahead and their jobs are
   * started (the app's tidy keeps their spaces); the answer releases them.
   */
  holdInspections?: (root: string, inspections: readonly string[]) => Promise<() => void>;
  /** Why the installed processing tools cannot run `flyability.import` (too old), or null. */
  inspectorRefusal?: () => Promise<string | null>;
  /**
   * The space on screen (29 Nov 2026): every layer this import adds is put in it. Absent, `main`
   * or a space the project does not list: the layers name no space. An Inspector export ignores
   * it (each inspection has its own space); the layers its other queued jobs add are the app's to
   * file (it knows when a job ends).
   */
  space?: string;
  /**
   * The survey day Add data chose for a cloud (absolute path to `YYYY-MM-DD`, null = not dated).
   * A chosen day goes to the conversion as `surveyDate`; the job files the layer under it.
   */
  cloudDates?: Readonly<Record<string, string | null>>;
  /**
   * Save the thermal twin corrections of this import (`orientation.json`, main): called once,
   * after the manifest is saved, when a thermal `_R` photo without DJI XMP took its visual
   * twin's place. Without it the twins' view directions are still set on the items.
   */
  saveCorrections?: (fixes: readonly TwinPlacement[]) => Promise<void>;
  /**
   * The project's photo corrections (`orientation.json` photos, main), read once when a thermal
   * needs a twin: a twin already in the project is aimed at where it is drawn (its place with its
   * correction). Without it, or when it fails, those twins count at their imported place.
   */
  corrections?: () => Promise<Readonly<OrientationFile['photos']> | null>;
}

/** A thermal photo placed at its visual twin: the correction `offsetM` (local frame) to save. */
export interface TwinPlacement {
  layerId: string;
  photoId: string;
  offsetM: Vec3;
}

export interface ImportResult {
  manifest: ProjectManifest;
  items: ImportItem[];
  backup: string;
  /** The height rule applied, when any file got a camera height. */
  heights?: ImportHeights;
  /**
   * The survey dates this import added to the saved project (0 or 1 id): not a date another save
   * added meanwhile, nor one the day already had.
   */
  createdCaptures: string[];
}

const PHOTO = new Set(['.jpg', '.jpeg']);
const VIDEO = new Set(['.mp4', '.mov']);
const MESH = new Set(['.glb', '.obj']);
const RASTER = new Set(['.tif', '.tiff']);
/** Point clouds; `.zpc` is a Bentley export, a ZIP of LAS/LAZ tiles (15 Oct 2026). */
const CLOUD = new Set(['.las', '.laz', '.e57', '.ply', '.zpc']);
/** DXF plot plans (M8): imported by the `drawing.import` pipeline into `drawings/`. */
const DRAWING = new Set(['.dxf']);
/** Designs (M11 G6): LandXML (`.xml` only when it is LandXML) and 12da, by `design.import`. */
const DESIGN = new Set(['.landxml', '.12da']);
/** OPF projects (M10): imported by the `opf.import` pipeline (photos, cloud, ortho, DSM). */
const OPF = new Set(['.opf']);
/** Also read or reported by the builder: telemetry, material files, LandXML, DWG, 360 camera files. */
const EXTRA = new Set(['.srt', '.mtl', '.xml', '.dwg', '.insv', '.lrv']);
/** Codecs Chromium plays (sample entry fourcc). */
const PLAYABLE = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'vp09', 'av01']);
/**
 * GeoTIFFs above either limit (and every BigTIFF) are refused: no pipeline tiles a large raster
 * yet. Below them the file is decoded in memory and drawn as one image.
 */
const RASTER_BYTES = 300 * 1024 * 1024;
const RASTER_PIXELS = 12_000 * 12_000;
const RASTER_TOO_LARGE =
  'This GeoTIFF is too large to import yet (over 300 MB, over 12,000 x 12,000 pixels, or a BigTIFF). Reduce or split it in other software, then import the parts.';
const REVIEW_PX = 2560;
const THUMB_PX = 480;

export const INSPECTOR_CHOOSE = 'Choose the inspections to import.';
/** A folder none of whose exports holds a chosen inspection. */
export const INSPECTOR_NONE_CHOSEN = 'None of the chosen inspections is in this folder.';
/**
 * A dropped folder (`folder`) of an export another dropped folder already brings (`name`): one
 * import. The picker says the same (`fly.picker.sameExport`).
 */
export const inspectorSameExport = (folder: string, name: string): string =>
  `${folder} belongs to the same export as ${name}; it is imported once.`;
/** An Inspector import that starts when the one before it has ended. */
export const INSPECTOR_WAITING = 'Waits for the import before it, then converts.';

export const BENTLEY_NO_FOLDER =
  'No photos folder was chosen, so the Bentley block was not imported. Add the .xml again and choose the folder that holds its photos.';
export const UNSUPPORTED_XML =
  'Not a supported XML file: LandXML designs and Bentley BlocksExchange AT exports are read.';

const PIPELINE_MISSING =
  'Needs the processing tools to convert. Install them in Settings, Processing tools, then import this file again.';

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function readHead(file: string, bytes: number): Promise<Uint8Array> {
  const fh = await open(file, 'r');
  try {
    const b = new Uint8Array(bytes);
    const r = await fh.read(b, 0, bytes, 0);
    return b.subarray(0, r.bytesRead);
  } finally {
    await fh.close();
  }
}

/** A sibling file with another extension, any case (DJI writes .SRT next to .MP4). */
async function sibling(
  file: string,
  ext: string,
  given: readonly string[],
): Promise<string | null> {
  const stem = file.slice(0, -extname(file).length);
  const inList = given.find(
    (g) =>
      g.slice(0, -extname(g).length).toLowerCase() === stem.toLowerCase() &&
      extname(g).toLowerCase() === ext,
  );
  if (inList) return inList;
  for (const e of [ext, ext.toUpperCase()]) if (await exists(stem + e)) return stem + e;
  return null;
}

/** Project frame: local (x east, y up, z south) from project CRS (E, N, H). */
const toLocal = (m: ProjectManifest, p: Vec3): Vec3 => [
  p[0] - m.origin[0],
  p[2] - m.origin[2],
  0 - (p[1] - m.origin[1]),
];

/** What a local-frame project (a Flyability Inspector space) says to anything but an export. */
const LOCAL_ONLY_EXPORTS = 'Only Flyability Inspector exports can go into this project.';

function epsgOf(m: ProjectManifest): number {
  if ('local' in m.crs) throw new Error(LOCAL_ONLY_EXPORTS);
  if (!('epsg' in m.crs)) throw new Error('Raw import needs a project CRS given as an EPSG code.');
  return m.crs.epsg;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The survey day of an import: the most frequent of the days its files carry, a tie to the
 * earlier day; null when no file carries one.
 */
export function importDay(days: readonly string[]): string | null {
  const count = new Map<string, number>();
  for (const d of days) count.set(d, (count.get(d) ?? 0) + 1);
  let best: string | null = null;
  for (const [d, n] of count) {
    const top = best === null ? 0 : (count.get(best) ?? 0);
    if (best === null || n > top || (n === top && d < best)) best = d;
  }
  return best;
}

/** Whether the builder takes a file of this extension (lower case, with the dot). */
export function isImportableExtension(ext: string): boolean {
  return (
    PHOTO.has(ext) ||
    VIDEO.has(ext) ||
    MESH.has(ext) ||
    RASTER.has(ext) ||
    CLOUD.has(ext) ||
    DRAWING.has(ext) ||
    DESIGN.has(ext) ||
    OPF.has(ext) ||
    EXTRA.has(ext) ||
    isDrawingFile(ext, false)
  );
}

const layerIdTaken = (m: ProjectManifest) => (id: string) => m.layers.some((l) => l.id === id);

/**
 * Import raw files into a project package: photos (EXIF GPS, DJI gimbal, review copies), video
 * with its DJI SRT (to `aio.flight/1`), GLB and OBJ models, small GeoTIFF orthos and DSMs (a
 * larger one is refused with a message); point clouds, drawings and designs become
 * pipeline-pack jobs. The manifest is validated, backed up and
 * replaced once at the end. Each file reports its own outcome; one bad file never stops the rest.
 *
 * The manifest is read at the start and the import works on its own copy, so nothing waits behind
 * minutes of copying. At the end, in one turn among the saves of the project
 * (`updateManifestFile`), the manifest is read again and only what this import added is put onto
 * it (`mergeImport`: its new layers and survey dates, its photos onto the Photos layer as it is
 * by then, a datum picked at the import). What was saved meanwhile stays: a survey date renamed,
 * a dataset moved to another date, the layer a conversion job filed when it ended first (the jobs
 * this import starts are not waited for). The manifest handed back is the one saved; when nothing
 * was filed, nothing is saved and it is the project as it is by then (as it was at the start
 * when it cannot be read at that moment: an import that saves nothing does not fail for it).
 *
 * The matching processing pack takes the same lock around its final manifest update.
 * File copying and conversion stay outside that lock.
 */
interface PlannedInspectorJob {
  root: string;
  params: Record<string, unknown>;
  /** The inspections it imports (the import card row's `inspections`). */
  ids: string[];
}

/**
 * The `flyability.import` jobs of the chosen inspections: one per export that holds any, each with
 * its own inspections (the selection's space names left out) and, for an inspection that has no
 * space yet but a name for one, the space made for it now under that name. A name another listed
 * space of the project has, or a space made just before it here, is made distinct by the one rule
 * (`takenSpaceNames` and `uniqueSpaceName`: the export folder's name in brackets, then a number;
 * the picker and the pipeline hold the same rule, cases in
 * `flyability/__fixtures__/space-names.json`). The new spaces are saved in one write before the
 * first job starts, so no job is writing the manifest then.
 */
async function planInspectorJobs(
  root: string,
  paths: readonly string[],
  inspectorRoots: ReadonlyMap<string, readonly string[]>,
  selection: InspectorSelection,
  out: Map<string, PlannedInspectorJob[]>,
  hold: ImportDeps['holdInspections'] | undefined,
  held: InspectorHold,
  same: Map<string, string>,
): Promise<void> {
  const wanted = new Map(selection.inspections.map((i) => [i.id, i]));
  const named = new Map<string, string>();
  /** The asset name each named inspection's export carries, as the job writes it. */
  const assets = new Map<string, string>();
  /** The export folder's name of each named inspection: what tells two spaces of one name apart. */
  const folders = new Map<string, string>();
  const planned: { path: string; root: string; ids: string[] }[] = [];
  /** The exports planned so far, by real folder (case ignored on Windows): each is imported once. */
  const seen = new Map<string, string>();
  for (const path of paths) {
    for (const exp of inspectorRoots.get(path) ?? []) {
      const ids = (await inspectionIdsOf(exp)).filter((id) => wanted.has(id));
      if (ids.length === 0) continue;
      // the job reads the export by its real folder: through a junction it found no clouds
      const real = await realpath(exp).catch(() => exp);
      // two dropped folders can be one export (the export and a folder inside it, which is taken
      // as that export): one job, or two would write into one space at once
      const key = process.platform === 'win32' ? real.toLowerCase() : real;
      const first = seen.get(key);
      if (first !== undefined) {
        if (first !== path && !same.has(path)) same.set(path, first);
        continue;
      }
      seen.set(key, path);
      planned.push({ path, root: real, ids });
      let asset: string | null | undefined;
      for (const id of ids) {
        const name = wanted.get(id)?.space?.trim() ?? '';
        if (name === '') continue;
        named.set(id, name);
        folders.set(id, basename(exp));
        asset ??= await assetNameOf(exp);
        if (asset) assets.set(id, asset);
      }
    }
  }
  const spaceOf = new Map<string, string>();
  // held before the spaces are saved: no tidy of this project removes them before their jobs
  // are in the app's line
  // kept on `held` at once: the import lets go of it also when it fails further on
  held.release =
    named.size > 0 ? await hold?.(root, [...named.keys()]).catch(() => undefined) : undefined;
  if (named.size > 0) {
    // a failed write leaves the naming to the job (the inspection's own name)
    const saved = await updateManifestFile(root, (fresh) => {
      const spaces = [...(fresh.spaces ?? [])];
      const taken = new Set([...spaces.map((s) => s.id), ...fresh.layers.map((l) => l.id)]);
      // the one rule (`takenSpaceNames`): the listed spaces' names, then each name made here
      const names = takenSpaceNames(fresh);
      let added = false;
      for (const [id, name] of named) {
        if (spaces.some((s) => s.source?.kind === 'flyability' && s.source.inspectionId === id))
          continue;
        const sid = uniqueId(`fly-${id.slice(0, 8)}`, (x) => taken.has(x));
        const asset = assets.get(id);
        taken.add(sid);
        const unique = uniqueSpaceName(name, names, folders.get(id));
        names.push(unique);
        spaces.push({
          id: sid,
          name: unique,
          crs: { local: 'flyability' },
          origin: [0, 0, 0],
          source: {
            kind: 'flyability',
            inspectionId: id,
            ...(asset !== undefined ? { assetName: asset } : {}),
            // made ahead: removed again if its import never fills it
            pending: true,
          },
        });
        added = true;
      }
      return { manifest: added ? { ...fresh, spaces } : null };
    }).catch(() => null);
    for (const s of saved?.manifest.spaces ?? [])
      if (s.source?.kind === 'flyability' && named.has(s.source.inspectionId))
        spaceOf.set(s.source.inspectionId, s.id);
  }
  for (const p of planned) {
    const inspections = p.ids.map((id) => {
      const pick = wanted.get(id);
      return {
        id,
        ...(pick?.flights ? { flights: pick.flights } : {}),
        // the videos are brought unless the person left them out
        ...(pick?.videos === false ? { videos: false } : {}),
      };
    });
    const spaces = Object.fromEntries(
      p.ids.flatMap((id) => {
        const sid = spaceOf.get(id);
        return sid === undefined ? [] : [[id, sid] as const];
      }),
    );
    const list = out.get(p.path) ?? [];
    list.push({
      root: p.root,
      ids: p.ids,
      params: { inspections, ...(Object.keys(spaces).length > 0 ? { spaces } : {}) },
    });
    out.set(p.path, list);
  }
}

/**
 * The hold an import has on the spaces it made ahead for its Inspector jobs
 * (`ImportDeps.holdInspections`): `release` lets the app tidy them again.
 */
interface InspectorHold {
  release?: (() => void) | undefined;
}

export async function importRawFiles(
  root: string,
  paths: readonly string[],
  deps: ImportDeps,
): Promise<ImportResult> {
  const held: InspectorHold = {};
  try {
    return await importRaw(root, paths, deps, held);
  } finally {
    // also when the import failed after it held them: a hold never let go keeps the spaces from
    // every tidy and from Delete space until the app is started again. Letting go twice is fine.
    held.release?.();
  }
}

async function importRaw(
  root: string,
  paths: readonly string[],
  deps: ImportDeps,
  held: InspectorHold,
): Promise<ImportResult> {
  // the manifest as it was read, left untouched: what `m` holds beyond it is what this import added
  const atStart = await readManifestFile(root);
  const m = structuredClone(atStart);
  /** The space on screen, when the project lists it: every layer this import adds goes into it. */
  const space =
    deps.space !== undefined &&
    deps.space !== DEFAULT_SPACE_ID &&
    (atStart.spaces ?? []).some((sp) => sp.id === deps.space)
      ? deps.space
      : undefined;
  // no EPSG code (a local Flyability Inspector frame, or a WKT crs): only an export comes in
  const local = !('epsg' in m.crs);
  const epsg = 'epsg' in m.crs ? m.crs.epsg : 0;
  const utcOffsetMin = deps.utcOffsetMin ?? (local ? 0 : defaultUtcOffsetMin(m.origin, epsg));
  const heights = resolveHeights(m, deps.altitude);
  // absolute altitude is corrected by a datum: the project's, or one set at this import
  const datumDefined = m.verticalDatum !== undefined || heights.summary.from === 'datum';
  /** The item's height note when it did not use the rule's own altitude. */
  const offRule = (source: ImportItem['heightSource']) =>
    source && source !== heights.summary.source
      ? [heightNote(source, heights.rule, datumDefined)]
      : [];
  const items: ImportItem[] = [];
  const consumed = new Set<string>();
  const pipeline = await deps.jobs.available().catch(() => false);
  // drawings: the folder names this import gives out, and the pictures its models use
  const drawingStems: ClaimedStems = new Set();
  const textures = await modelTextures(paths);
  const total = paths.length;
  let done = 0;
  const tick = (file: string) => {
    done++;
    deps.onProgress?.(done, total, file);
  };

  /** The days the files of this import carry, and the layers it pushes (filed under the day). */
  const days: string[] = [];
  const created = new Set<string>();
  const newPhotos: PhotoRef[] = [];
  const photoRows: ImportItem[] = [];
  /** Each new photo's file name and metadata, for the thermal twin pass. */
  const photoFiles: { ref: PhotoRef; name: string; meta: PhotoMeta; row: ImportItem }[] = [];
  const photoLayers = () => m.layers.flatMap((l) => (l.kind === 'photos' ? [l] : []));
  /** Import a drawing and remember the layers it made. */
  const drawingIn = async (file: string): Promise<ImportItem> => {
    const known = new Set(m.layers.map((l) => l.id));
    const item = await importDrawingFile(root, m, file, deps.images, drawingStems);
    for (const l of m.layers) if (!known.has(l.id)) created.add(l.id);
    return item;
  };
  const addDay = (day: string | undefined) => {
    if (day && DAY.test(day)) days.push(day);
  };

  const job = async (
    file: string,
    kind: ImportItem['kind'],
    method: string,
    params: Record<string, unknown>,
    extra: Partial<ImportItem> = {},
  ) => {
    const name = basename(file);
    if (!pipeline) {
      items.push({
        file: name,
        kind,
        status: 'needs-pipeline',
        message: PIPELINE_MISSING,
        ...extra,
      });
      return;
    }
    try {
      const r = await deps.jobs.start(method, {
        projectRoot: root,
        src: file,
        ...(local ? {} : { epsg }),
        origin: m.origin,
        ...params,
      });
      items.push(
        'jobId' in r
          ? {
              file: name,
              kind,
              status: 'queued',
              jobId: r.jobId,
              message: 'Converting with the processing tools.',
              ...extra,
            }
          : { file: name, kind, status: 'queued', message: INSPECTOR_WAITING, ...extra },
      );
    } catch (e) {
      items.push({
        file: name,
        kind,
        status: 'error',
        message: String(e instanceof Error ? e.message : e),
        ...extra,
      });
    }
  };

  /** 360 video is kept in `walks/`, beside the manifest: these items never change it. */
  const walkItems = new Set<ImportItem>();
  /**
   * The 360 videos to stitch, each with its row in `items` (in the order the files were given).
   * A stitch takes minutes and saves nothing in the manifest, so it runs after the manifest save:
   * the photos and models of the same drop are in the project before the first stitch begins.
   */
  const stitches: { file: string; item: ImportItem }[] = [];
  /** File a 360 video's row; true when it is stitched later (its progress tick comes then). */
  const walk = (file: string): boolean => {
    const name = basename(file);
    const item: ImportItem = { file: name, kind: 'video', status: 'skipped' };
    walkItems.add(item);
    items.push(item);
    const clip = proxyOwner(
      name,
      paths.filter((p) => p !== file && dirname(p) === dirname(file)).map((p) => basename(p)),
    );
    if (clip) {
      item.message = `The camera's low resolution copy of ${clip}, which is imported in full.`;
      return false;
    }
    if (!deps.walk) {
      item.status = 'error';
      item.message = '360 video import is not available in this build.';
      return false;
    }
    stitches.push({ file, item });
    return true;
  };
  /** The backup of the last save that listed a walk as a layer; '' when none did. */
  let walkBackup = '';
  const stitchWalks = async (tools: WalkTools) => {
    for (const { file, item } of stitches) {
      const name = basename(file);
      try {
        const r = await importWalk(root, file, {
          tools,
          onProgress: (f) => deps.onFileProgress?.(name, f),
          ...(deps.signal ? { signal: deps.signal } : {}),
        });
        item.status = r.ok ? 'imported' : r.status;
        item.message = r.message;
        if (r.ok) {
          // the walk becomes a layer at once, in its own turn (the stitch took minutes)
          try {
            const filed = await updateManifestFile(root, (fresh) => {
              const added = missingWalkLayers([r.walk], fresh, () => NO_WALK_FILES).map((l) => {
                const into = spaceForNewLayer(fresh, space, l);
                return into !== undefined ? { ...l, space: into } : l;
              });
              return {
                manifest:
                  added.length > 0 ? { ...fresh, layers: [...fresh.layers, ...added] } : null,
                id: added[0]?.id ?? walkLayerOf(fresh.layers, r.walk.id)?.id,
              };
            });
            if (filed.id !== undefined) {
              item.layerId = filed.id;
              // a layer now: never added again by the open-time migration once removed
              await markWalkLayer(root, r.walk.id);
            }
            if (filed.backup) walkBackup = filed.backup;
          } catch (e) {
            item.message = `${r.message} It could not be listed as a layer now (${e instanceof Error ? e.message : String(e)}); it is added when the project is next opened.`;
          }
        }
      } catch (e) {
        item.status = 'error';
        item.message = e instanceof Error ? e.message : String(e);
      } finally {
        tick(name);
      }
    }
  };
  /** The manifest as it is by now, read in the project's turn; `fallback` when it cannot be read. */
  const manifestNow = (fallback: ProjectManifest) =>
    updateManifestFile(root, () => ({ manifest: null })).then(
      (r) => r.manifest,
      () => fallback,
    );

  /** An MP4 or MOV given without its SRT is read for a 360 picture: a stitched export is a walk. */
  const stitched360 = async (file: string): Promise<boolean> => {
    if (!deps.walk) return false;
    try {
      return isStitched360(basename(file), await deps.walk.tracks(file));
    } catch {
      // not an MP4 the track reader knows: the drone clip branch says why it is skipped
      return false;
    }
  };

  /**
   * The Flyability Inspector exports among the paths (a path may be an export, or a mission folder
   * holding several): folders, never imported file by file.
   */
  const inspectorRoots = new Map<string, string[]>();
  const inspectorOn = (deps.flyabilityUi ?? FLYABILITY_IMPORT_UI) || deps.inspector !== undefined;
  await Promise.all(
    (inspectorOn ? paths : []).map(async (p) => {
      // only a folder can be an export
      if (
        !(await stat(p).then(
          (x) => x.isDirectory(),
          () => false,
        ))
      )
        return;
      // the folder or a child only: a deep walk is the picker's (a survey folder keeps its photos)
      const found = (await findInspectorExports(p, SHALLOW_WALK)).exports;
      if (found.length > 0) inspectorRoots.set(p, found);
    }),
  );
  /** Each chosen export with its own inspections and the space each one goes into. */
  const inspectorJobs = new Map<string, PlannedInspectorJob[]>();
  /** A dropped folder of an export another dropped folder brings: the path of that other one. */
  const sameExport = new Map<string, string>();
  // processing tools too old for the import: refused before any space is made
  const inspectorRefusal =
    deps.inspector && pipeline && inspectorRoots.size > 0
      ? await (deps.inspectorRefusal?.() ?? null)
      : null;
  if (
    deps.inspector &&
    pipeline &&
    inspectorRefusal === null &&
    !deps.signal?.aborted &&
    inspectorRoots.size > 0
  )
    // `held.release` lets the app tidy this drop's new spaces again once its jobs are in its line
    await planInspectorJobs(
      root,
      paths,
      inspectorRoots,
      deps.inspector,
      inspectorJobs,
      deps.holdInspections,
      held,
      sameExport,
    );

  for (const file of paths) {
    const name = basename(file);
    const ext = extname(file).toLowerCase();
    let later = false;
    try {
      if (consumed.has(file)) continue;
      const exportRoots = inspectorRoots.get(file);
      if (exportRoots !== undefined) {
        if (deps.signal?.aborted) {
          items.push({
            file: name,
            kind: 'flyability',
            status: 'skipped',
            message: CANCELLED_BEFORE,
          });
        } else if (!deps.inspector) {
          items.push({
            file: name,
            kind: 'flyability',
            status: 'skipped',
            message: INSPECTOR_CHOOSE,
          });
        } else {
          if (inspectorRefusal !== null) {
            items.push({
              file: name,
              kind: 'flyability',
              status: 'error',
              message: inspectorRefusal,
            });
            continue;
          }
          const model =
            m.severityModels.find((x) => x.id === CONFINED_SPACE_TEMPLATE.id) ??
            CONFINED_SPACE_TEMPLATE.model;
          // without the processing tools nothing was planned: the export says so once
          const planned = pipeline
            ? (inspectorJobs.get(file) ?? [])
            : [{ root: exportRoots[0] ?? file, params: {}, ids: [] as string[] }];
          const sameAs = sameExport.get(file);
          if (planned.length === 0)
            items.push({
              file: name,
              kind: 'flyability',
              status: 'skipped',
              message:
                sameAs === undefined
                  ? INSPECTOR_NONE_CHOSEN
                  : inspectorSameExport(name, basename(sameAs)),
            });
          // one job per chamber, in folder order; the app runs them one at a time
          for (const p of planned)
            await job(
              p.root,
              'flyability',
              'flyability.import',
              { ...p.params, severityModel: model, catalogueId: 'confined-space' },
              p.ids.length > 0 ? { inspections: p.ids } : {},
            );
        }
        continue;
      }
      if (local) {
        items.push({
          file: name,
          kind: 'unknown',
          status: 'error',
          // a local frame takes only exports; a WKT crs needs an EPSG code like before
          message:
            'local' in m.crs
              ? LOCAL_ONLY_EXPORTS
              : 'Raw import needs a project CRS given as an EPSG code.',
        });
        continue;
      }
      const is360 =
        isWalkFile(name) ||
        (VIDEO.has(ext) &&
          (deps.as360 === true ||
            (!deps.signal?.aborted &&
              (await sibling(file, '.srt', paths)) === null &&
              (await stitched360(file)))));
      if (deps.signal?.aborted) {
        // cancelled: this file's turn had not come
        const item: ImportItem = {
          file: name,
          kind: is360 ? 'video' : 'unknown',
          status: 'skipped',
          message: CANCELLED_BEFORE,
        };
        if (is360) walkItems.add(item);
        items.push(item);
      } else if (is360) {
        later = walk(file);
      } else if (textures.has(file)) {
        // picked with its model: part of the model, not a sheet to look at
        items.push({
          file: name,
          kind: 'unknown',
          status: 'skipped',
          message: `A texture of the model ${textures.modelOf(file) ?? ''}, read with it. Not added as a drawing.`,
        });
      } else if (isDrawingFile(ext, deps.drawings === true)) {
        items.push(await drawingIn(file));
      } else if (PHOTO.has(ext)) {
        const meta = readPhotoMeta(await readHead(file, 512 * 1024));
        const id = uniqueId(
          slug(name.slice(0, -ext.length), 'photo'),
          (x) =>
            newPhotos.some((p) => p.id === x) ||
            photoLayers().some((l) => l.items.some((p) => p.id === x)),
        );
        const rel = `photos/${id}.jpg`;
        await mkdir(join(root, 'photos', 'thumbs'), { recursive: true });
        const long = Math.max(meta.width ?? 0, meta.height ?? 0);
        if (long > 0 && long <= REVIEW_PX) await copyFile(file, join(root, rel));
        else await deps.images.resizeJpeg(file, join(root, rel), REVIEW_PX);
        await deps.images.resizeJpeg(file, join(root, 'photos', 'thumbs', `${id}.jpg`), THUMB_PX);
        const frame = { epsg, origin: m.origin, utcOffsetMin, heights: heights.rule };
        const ref: PhotoRef = photoRef(id, rel, meta, frame);
        newPhotos.push(ref);
        addDay(meta.takenAt?.slice(0, 10));
        const heightSource = ref.pos ? photoHeight(meta, frame).source : undefined;
        const message = [
          ...(ref.pos
            ? ref.q
              ? []
              : ['Placed by GPS; no gimbal angles, so the view direction is unknown.']
            : ['No GPS position: listed in Inspect, not placed in the scene.']),
          ...offRule(heightSource),
        ].join(' ');
        const row: ImportItem = {
          file: name,
          kind: 'photo',
          status: 'imported',
          layerId: 'photos',
          ...(message ? { message } : {}),
          ...(heightSource ? { heightSource } : {}),
        };
        photoRows.push(row);
        photoFiles.push({ ref, name, meta, row });
        items.push(row);
      } else if (VIDEO.has(ext)) {
        const srt = await sibling(file, '.srt', paths);
        if (srt) consumed.add(srt);
        if (!srt) {
          items.push({
            file: name,
            kind: 'video',
            status: 'skipped',
            message: NO_SRT_MESSAGE,
          });
        } else if (!deps.video) {
          items.push({
            file: name,
            kind: 'video',
            status: 'error',
            message: 'Video import is not available in this build.',
          });
        } else {
          const info = await deps.video.probe(file);
          if (!PLAYABLE.has(info.codec) && !deps.proxy) {
            await job(file, 'video', 'video.transcode', { srt });
          } else {
            const base = slug(name.slice(0, -ext.length), 'clip');
            const id = uniqueId(`clip-${base}`, layerIdTaken(m));
            const fileId = id.slice(5);
            const aspect = info.width / info.height;
            const r = deps.video.flightFromSrt(await readFile(srt, 'utf8'), {
              epsg,
              origin: m.origin,
              utcOffsetMin,
              aspect,
              name: name.slice(0, -ext.length),
              frameTimesMs: info.frameTimesMs,
              heights: heights.rule,
            });
            await mkdir(join(root, 'video'), { recursive: true });
            await mkdir(join(root, 'flights'), { recursive: true });
            let vrel = `video/${fileId}${ext}`;
            let proxyNote: string | undefined;
            let proxied = false;
            if (deps.proxy) {
              try {
                await deps.proxy(file, join(root, `video/${fileId}.mp4`));
                vrel = `video/${fileId}.mp4`;
                proxied = true;
                proxyNote = 'Review copy at 1920 px (H.264); the original stays where it is.';
              } catch (e) {
                if (!PLAYABLE.has(info.codec)) throw e;
                proxyNote = `No review copy (${e instanceof Error ? e.message : String(e)}); the original was copied.`;
              }
            }
            if (!proxied) await copyFile(file, join(root, vrel));
            const frel = `flights/${fileId}.json`;
            await writeFile(
              join(root, frel),
              `${JSON.stringify({ schema: 'aio.flight/1', name: name.slice(0, -ext.length), ...r.doc })}\n`,
            );
            let poster: string | undefined;
            if (deps.poster) {
              try {
                await mkdir(join(root, 'posters'), { recursive: true });
                poster = `posters/${fileId}.jpg`;
                await deps.poster(
                  join(root, vrel),
                  Math.min(1, info.durationMs / 2000),
                  join(root, poster),
                );
              } catch {
                poster = undefined;
              }
            }
            const start = new Date(r.doc.startUtcMs + utcOffsetMin * 60_000).toISOString();
            m.layers.push({
              kind: 'video',
              id,
              name: `${name.slice(0, -ext.length)} · ${start.slice(11, 16)}`,
              visible: true,
              src: { path: vrel },
              flight: { src: { path: frel }, startUtcMs: r.doc.startUtcMs },
              lens: r.doc.lens,
              offsetMs: 0,
              ...(poster ? { poster: { path: poster } } : {}),
            });
            created.add(id);
            addDay(start.slice(0, 10));
            const timing = r.timing.withinOneFrame
              ? `SRT matches the video frames within ${r.timing.maxErrorMs.toFixed(1)} ms (one frame is ${r.timing.frameMs.toFixed(1)} ms).`
              : `SRT is off the video frames by up to ${r.timing.maxErrorMs.toFixed(0)} ms; check the time offset in Align.`;
            items.push({
              file: name,
              kind: 'video',
              status: 'imported',
              layerId: id,
              message: [
                timing,
                ...r.warnings,
                ...offRule(r.heightSource),
                ...(proxyNote ? [proxyNote] : []),
              ].join(' '),
              heightSource: r.heightSource,
            });
          }
        }
      } else if (ext === '.srt') {
        const video = paths.find(
          (p) =>
            VIDEO.has(extname(p).toLowerCase()) &&
            p.slice(0, -extname(p).length).toLowerCase() === file.slice(0, -4).toLowerCase(),
        );
        if (!video)
          items.push({
            file: name,
            kind: 'telemetry',
            status: 'skipped',
            message: 'Telemetry without its video; drop the MP4 and the SRT together.',
          });
      } else if (MESH.has(ext)) {
        const base = slug(name.slice(0, -ext.length), 'model');
        const id = uniqueId(`mesh-${base}`, layerIdTaken(m));
        const rel = `models/${id.slice(5)}.glb`;
        await mkdir(join(root, 'models'), { recursive: true });
        let message: string | undefined;
        let transform: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        let placedNote: string | null = null;
        let glbPlace: ImportedPlacement | null = null;
        if (ext === '.glb') {
          const head = await readHead(file, 4);
          if (new TextDecoder().decode(head) !== 'glTF') throw new Error('Not a GLB file.');
          await copyFile(file, join(root, rel));
          // the georeference in the stored copy, read from its JSON chunk only (vertices never
          // rewritten); a copy that cannot be read is not left behind
          try {
            glbPlace = placeImportedGlb(await readGlbJsonFromFile(join(root, rel)), {
              crs: m.crs,
              origin: m.origin,
            });
          } catch (e) {
            await rm(join(root, rel), { force: true });
            throw e;
          }
          transform = glbPlace.transform;
        } else {
          const text = await readFile(file, 'utf8');
          const mtlName = /^mtllib\s+(.+)$/m.exec(text)?.[1]?.trim();
          const dir = dirname(file);
          const mtlPath = mtlName ? join(dir, mtlName) : null;
          const mtl = mtlPath && (await exists(mtlPath)) ? await readFile(mtlPath, 'utf8') : null;
          const textures = new Map<string, Uint8Array | null>();
          if (mtl)
            for (const n of mtlDiffuseMaps(mtl)) {
              const p = join(dir, n);
              textures.set(n, (await exists(p)) ? new Uint8Array(await readFile(p)) : null);
            }
          const pix4d = await findPix4dOffset(file);
          const r = objToGlb(text, mtl, (n) => textures.get(n) ?? null, {
            shift: (b) => objShift(pix4d, b),
          });
          const placed = objPlacement({
            pix4d,
            bounds: r.bounds,
            shift: r.shift,
            origin: m.origin,
            epsg,
          });
          transform = placed.transform;
          placedNote = placed.note;
          await writeFile(join(root, rel), r.glb);
          message = [
            `${String(r.triangles)} triangles converted to GLB.`,
            ...placed.warnings,
            ...r.warnings,
          ].join(' ');
        }
        created.add(id);
        m.layers.push({
          kind: 'mesh',
          id,
          name: name.slice(0, -ext.length),
          visible: true,
          src: { path: rel },
          transform,
          ...(glbPlace?.georef ? { georef: glbPlace.georef } : {}),
          ...(glbPlace?.placement ? { placement: glbPlace.placement } : {}),
        });
        items.push({
          file: name,
          kind: 'mesh',
          status: 'imported',
          layerId: id,
          message: [
            message,
            placedNote ??
              (glbPlace
                ? glbPlace.message
                : 'Place it with Align, Georeference model. If it lies on its side, set its Up axis to Z there.'),
            placedNote ? 'Fine-tune it with Align, Georeference model.' : null,
          ]
            .filter(Boolean)
            .join(' '),
        });
      } else if (RASTER.has(ext)) {
        const size = (await stat(file)).size;
        // read where the file keeps its directory: at the start, or after the image data
        const head = await readTiffHeaderFile(file);
        // one band of 16 bits or more, or 32-bit numbers with a second band for their coverage
        const role =
          (head.samples === 1 && head.bits >= 16) || (head.samples === 2 && head.bits >= 32)
            ? 'dsm'
            : 'ortho';
        if (head.bigTiff || size > RASTER_BYTES || head.width * head.height > RASTER_PIXELS) {
          items.push({ file: name, kind: 'raster', status: 'error', message: RASTER_TOO_LARGE });
        } else {
          const t = decodeTiff(new Uint8Array(await readFile(file)));
          const stem = file.slice(0, -ext.length);
          const tfw = (await sibling(file, '.tfw', [])) ?? (await sibling(file, '.tifw', []));
          const prj = await sibling(file, '.prj', []);
          const world = tfw ? parseWorldFile(await readFile(tfw, 'utf8')) : undefined;
          // a scan with no position is a drawing, placed by hand
          if (!tiffGeoreferenced(t, world)) {
            items.push(await drawingIn(file));
            continue;
          }
          const declared =
            t.geo.epsg ?? (prj ? epsgFromPrj(await readFile(prj, 'utf8')) : undefined);
          let src = declared;
          const warn: string[] = [];
          if (src === undefined || !isKnownCrs(src)) {
            warn.push(
              src === undefined
                ? 'No CRS in the file; the project CRS is assumed.'
                : `EPSG:${String(src)} is not bundled; the project CRS is assumed.`,
            );
            src = epsg;
          }
          const c = tiffCorners(t, world);
          const proj = (p: [number, number]): Vec3 => {
            const q =
              src === epsg
                ? ([p[0], p[1], m.origin[2]] as Vec3)
                : fromWgs84(toWgs84([p[0], p[1], m.origin[2]], src), epsg);
            const l = toLocal(m, q);
            const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
            return [r6(l[0]), 0, r6(l[2])];
          };
          const img = rasterToRgba(t, role);
          const base = slug(basename(stem), 'raster');
          const id = uniqueId(`raster-${base}`, layerIdTaken(m));
          const rel = `rasters/${id.slice(7)}.png`;
          await mkdir(join(root, 'rasters'), { recursive: true });
          await writeFile(
            join(root, rel),
            encodePng({ width: img.width, height: img.height, channels: 4, data: img.data }),
          );
          let kept = '';
          if (role === 'dsm') {
            try {
              kept = await keepHeights(root, id, t, c, declared, epsg);
            } catch (e) {
              await rm(join(root, rel), { force: true });
              throw e;
            }
          }
          created.add(id);
          m.layers.push({
            kind: 'raster',
            id,
            name: basename(stem),
            visible: true,
            src: { path: rel },
            role,
            format: 'image',
            corners: { tl: proj(c.tl), tr: proj(c.tr), bl: proj(c.bl) },
          });
          const range = img.range
            ? ` Heights ${img.range[0].toFixed(1)} to ${img.range[1].toFixed(1)} m.`
            : '';
          items.push({
            file: name,
            kind: 'raster',
            status: 'imported',
            layerId: id,
            message: [
              `${role === 'dsm' ? 'DSM' : 'Ortho'} ${String(t.width)} x ${String(t.height)} px drawn as ${String(img.width)} x ${String(img.height)}.${range}`,
              ...(kept ? [kept] : []),
              ...warn,
            ].join(' '),
          });
        }
      } else if (CLOUD.has(ext)) {
        const surveyDate = deps.cloudDates?.[file];
        await job(file, 'pointcloud', 'pointcloud.toCopc', {
          out: `clouds/${slug(name.slice(0, -ext.length), 'cloud')}.copc.laz`,
          ...(surveyDate ? { surveyDate } : {}),
        });
      } else if (DRAWING.has(ext)) {
        // a picture drawing of the same name keeps its folder: the DXF then comes in from a copy
        // under a free name (`dxfSource`)
        const dxf = await dxfSource(root, m, file, drawingStems, pipeline);
        await job(file, 'drawing', 'drawing.import', dxf.copy ? { src: dxf.src } : {});
        const started = items[items.length - 1];
        if (started?.status === 'queued') {
          if (dxf.note) started.message = `${started.message ?? ''} ${dxf.note}`.trim();
        } else if (dxf.copy) await rm(dxf.copy, { force: true }).catch(() => undefined);
      } else if (OPF.has(ext)) {
        await job(file, 'opf', 'opf.import', {});
      } else if (DESIGN.has(ext)) {
        await job(file, 'design', 'design.import', {});
      } else if (ext === '.xml') {
        const head = new TextDecoder().decode(await readHead(file, 4096));
        if (head.includes('<LandXML')) await job(file, 'design', 'design.import', {});
        else if (head.includes('<BlocksExchange')) {
          // without the pipeline the block cannot be read, so the folder is not asked for
          const photos =
            pipeline && deps.pickFolder
              ? await deps.pickFolder(`Choose the photos folder of ${name}`)
              : null;
          if (!pipeline) await job(file, 'bentley', 'bentley.import', {});
          else if (photos) await job(file, 'bentley', 'bentley.import', { xml: file, photos });
          else
            items.push({
              file: name,
              kind: 'bentley',
              status: 'skipped',
              message: BENTLEY_NO_FOLDER,
            });
        } else
          items.push({ file: name, kind: 'unknown', status: 'skipped', message: UNSUPPORTED_XML });
      } else if (ext === '.dwg') {
        items.push({
          file: name,
          kind: 'drawing',
          status: 'skipped',
          message:
            'DWG is not supported. Save the drawing as DXF or PDF, or as a PNG picture, then import that.',
        });
      } else {
        items.push({
          file: name,
          kind: 'unknown',
          status: 'skipped',
          message: 'Not a file type the builder imports.',
        });
      }
    } catch (e) {
      const kind: ImportItem['kind'] = PHOTO.has(ext)
        ? 'photo'
        : VIDEO.has(ext)
          ? 'video'
          : MESH.has(ext)
            ? 'mesh'
            : RASTER.has(ext)
              ? 'raster'
              : CLOUD.has(ext)
                ? 'pointcloud'
                : DRAWING.has(ext)
                  ? 'drawing'
                  : OPF.has(ext)
                    ? 'opf'
                    : DESIGN.has(ext) || ext === '.xml'
                      ? 'design'
                      : 'unknown';
      items.push({
        file: name,
        // a picture that was coming in as a drawing fails as one
        kind: isDrawingFile(ext, deps.drawings === true) ? 'drawing' : kind,
        status: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      if (!later) tick(name);
    }
  }
  // a thermal photo without DJI metadata takes the place and view direction of its visual twin,
  // among this import's photos and the project's (photo position edit, 21 Oct 2026)
  const twinOffsets: { photoId: string; offsetM: Vec3 }[] = [];
  const thermals = photoFiles.filter((p) => needsTwin(p.name, p.meta));
  if (thermals.length > 0) {
    const candidate = (name: string, p: PhotoRef, needs: boolean): TwinCandidate => ({
      name,
      ...(p.takenAt !== undefined ? { takenAt: p.takenAt } : {}),
      ...(p.pos ? { pos: p.pos } : {}),
      ...(p.q ? { q: p.q } : {}),
      ...(needs ? { needsTwin: true } : {}),
    });
    // a project photo is aimed at where it is drawn (with its correction); a pinned one is drawn
    // at its pin, so it is never a twin (as in a re-read)
    const saved = (await deps.corrections?.().catch(() => null)) ?? {};
    const drawn = (layerId: string, p: PhotoRef): PhotoRef =>
      p.pos ? { ...p, pos: correctPos(p.pos, saved[layerId]?.[p.id]) } : p;
    const candidates: TwinCandidate[] = [
      ...photoFiles.map((p) => candidate(p.name, p.ref, needsTwin(p.name, p.meta))),
      ...atStart.layers.flatMap((l) =>
        l.kind === 'photos'
          ? l.items.filter((p) => !p.pin).map((p) => candidate(p.id, drawn(l.id, p), false))
          : [],
      ),
    ];
    for (const t of thermals) {
      const twin = findTwin(
        { name: t.name, ...(t.ref.takenAt !== undefined ? { takenAt: t.ref.takenAt } : {}) },
        candidates,
      );
      const fix = twin ? twinFix(t.ref, twin) : null;
      if (twin && fix) {
        if (fix.q) t.ref.q = fix.q;
        twinOffsets.push({ photoId: t.ref.id, offsetM: fix.offsetM });
        t.row.message = [
          `Thermal photo without position data: placed at its visual twin ${twin.name}.`,
          ...(fix.q ? [] : ['No gimbal angles, so the view direction is unknown.']),
        ].join(' ');
      } else if (t.meta.gps?.altWrapped || t.meta.gps?.altDropped) {
        t.row.message = [
          t.row.message,
          'Thermal photo without position data and no visual twin found: check its position.',
        ]
          .filter(Boolean)
          .join(' ');
      }
    }
  }
  // every chamber's job is started or in the app's line now, which holds its space from here
  held.release?.();
  held.release = undefined;
  // one import is one survey date: the day most files carry; every layer it made is filed under it
  const day = importDay(days);
  /** The date this import added to its copy, if it added one. */
  let madeDate: string | undefined;
  let captureId: string | undefined;
  if (day !== null) {
    const c = captureForDate(m, day);
    m.captures = c.manifest.captures;
    captureId = c.captureId;
    if (c.created) madeDate = c.captureId;
    m.layers = m.layers.map((l) => (created.has(l.id) ? { ...l, capture: c.captureId } : l));
  }
  // its photos are a layer of their own, never added to an earlier flight's, so the import card
  // can re-date them alone: `photos-<day>`, `photos-<day>-2` ... or `photos`, `photos-2` undated
  let photosLayerId: string | undefined;
  if (newPhotos.length > 0) {
    const base = day === null ? 'photos' : `photos-${day}`;
    const id = uniqueId(base, layerIdTaken(m));
    const n = id === base ? '' : ` ${id.slice(base.length + 1)}`;
    m.layers.push({
      kind: 'photos',
      id,
      name: `Photos${n}${day === null ? '' : `, ${dayLabel(day)}`}`,
      visible: true,
      items: newPhotos,
      ...(captureId !== undefined ? { capture: captureId } : {}),
    });
    for (const r of photoRows) r.layerId = id;
    photosLayerId = id;
  }
  if (space !== undefined) {
    // a layer with map coordinates stays outside a space with its own frame (`spaceForNewLayer`)
    const had = new Set(atStart.layers.map((l) => l.id));
    m.layers = m.layers.map((l) => {
      if (had.has(l.id) || l.space !== undefined) return l;
      const into = spaceForNewLayer(m, space, l);
      return into !== undefined ? { ...l, space: into } : l;
    });
  }
  const placed = items.filter((i) => i.status === 'imported' && i.heightSource);
  // a datum the person set at this import becomes the project's, so later imports agree
  if (heights.saveDatum && placed.some((i) => i.heightSource !== 'relative'))
    m.verticalDatum = heights.saveDatum;
  const summary = importHeights(heights, placed, datumDefined);
  // 360 video is filed beside the manifest (walks/) and listed as a layer by its own save after
  // its stitch, so it is not a change for the save below
  const changed = items.some((i) => i.status === 'imported' && !walkItems.has(i));
  if (!changed) {
    // Nothing was filed (only jobs, or only refusals), so nothing is saved. The manifest handed
    // back is the project as it is by now, read in its turn after the saves on their way. When
    // it cannot be read at this moment the import does not fail for it: the jobs are started
    // and their report must arrive, with the manifest as it was read at the start.
    if (deps.walk) await stitchWalks(deps.walk);
    const now = await manifestNow(atStart);
    return {
      manifest: now,
      items,
      backup: walkBackup,
      ...(summary ? { heights: summary } : {}),
      createdCaptures: [],
    };
  }
  // Only this takes the project's turn: read the manifest as it is now, put what this import
  // added onto it, save. The date it added is its own only when the project it saves onto had
  // none under that id (another save may have added the day's date meanwhile).
  const saved = await updateManifestFile(root, (fresh) => {
    const merged = mergeImport(atStart, m, fresh);
    return {
      ...merged,
      freshHad: fresh.captures.some((c) => c.id === madeDate),
      // the heights of a DSM are found by its layer id, so they follow it
      afterSave: async () => {
        for (const [from, to] of merged.renamed) await renameHeightGrid(root, from, to);
      },
    };
  });
  const createdCaptures =
    madeDate !== undefined &&
    !saved.freshHad &&
    saved.manifest.captures.some((c) => c.id === madeDate)
      ? [madeDate]
      : [];
  for (const i of items) {
    const id = i.layerId === undefined ? undefined : saved.renamed.get(i.layerId);
    if (id !== undefined) i.layerId = id;
  }
  // the twins' corrections name the photos layer as it was saved
  if (photosLayerId !== undefined && twinOffsets.length > 0 && deps.saveCorrections) {
    const layerId = saved.renamed.get(photosLayerId) ?? photosLayerId;
    try {
      await deps.saveCorrections(twinOffsets.map((t) => ({ layerId, ...t })));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      const placed = new Set(twinOffsets.map((t) => t.photoId));
      for (const t of thermals)
        if (placed.has(t.ref.id))
          t.row.message = `${t.row.message ?? ''} Its place at the twin was not saved (${why}).`;
    }
  }
  // the save above is not held up by a stitch; the manifest handed back is read again after it
  let manifest = saved.manifest;
  if (deps.walk && stitches.length > 0) {
    await stitchWalks(deps.walk);
    manifest = await manifestNow(manifest);
  }
  return {
    manifest,
    items,
    backup: saved.backup || walkBackup,
    ...(summary ? { heights: summary } : {}),
    createdCaptures,
  };
}

/**
 * Keep the heights of a DSM for the measuring jobs, and say in the import's report that they are
 * kept, or why not and what to do. The picture is placed either way.
 */
async function keepHeights(
  root: string,
  id: string,
  t: TiffImage,
  corners: TiffCorners,
  /** The CRS the file names; none: the project's is assumed, as for the picture. */
  declared: number | undefined,
  epsg: number,
): Promise<string> {
  const not = (why: string) =>
    `Its heights were not kept, so it cannot be used for volumes or surface change: ${why}, then import it again.`;
  if (declared !== undefined && declared !== epsg && !isKnownCrs(declared)) {
    await removeHeightGrid(root, id);
    return not(
      `EPSG:${String(declared)} cannot be converted here. Export it in the project CRS, EPSG:${String(epsg)}`,
    );
  }
  const r = await writeHeightGrid(root, id, t, corners, declared ?? epsg, epsg);
  if (!r.ok) return not(r.reason);
  const { resampled, res, scale } = r.grid;
  return [
    'Its heights are kept for volumes and surface change',
    resampled ? `, on square north-up cells of ${String(Number(res.toFixed(4)))} m` : '',
    scale > 0.02 ? `, in steps of ${String(scale)} m because they span a large range` : '',
    '.',
  ].join('');
}

/**
 * What the files of an import carry for camera heights (`builder:altitudePlan`): photos with GPS
 * (their XMP and EXIF altitudes) and videos with their SRT. Files it cannot read are left out;
 * the import reports them.
 */
export async function planRawAltitudes(
  root: string,
  paths: readonly string[],
  deps: { video?: VideoTools },
): Promise<AltitudePlan> {
  const m = await readManifestFile(root);
  // a local frame has no EPSG code and no heights to plan
  if ('local' in m.crs)
    return {
      files: 0,
      absolute: 0,
      relative: 0,
      datum: m.verticalDatum ?? null,
      recommended: 'absolute',
      takeoff: null,
      takeoffAbsAlt: null,
    };
  const files: FileAltitudes[] = [];
  for (const file of paths) {
    const ext = extname(file).toLowerCase();
    try {
      if (PHOTO.has(ext)) {
        const meta = readPhotoMeta(await readHead(file, 512 * 1024));
        const lat = meta.dji?.lat ?? meta.gps?.lat;
        const lon = meta.dji?.lon ?? meta.gps?.lon;
        if (lat === undefined || lon === undefined) continue;
        files.push({ readings: [{ ...photoAltitude(meta), lat, lon }] });
      } else if (VIDEO.has(ext) && deps.video) {
        const srt = await sibling(file, '.srt', paths);
        if (srt) files.push(deps.video.srtAltitudes(await readFile(srt, 'utf8')));
      }
    } catch {
      // unreadable: the import itself reports it
    }
  }
  return altitudePlan(m, epsgOf(m), files);
}

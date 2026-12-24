import type { AssetRef } from '@aio/schema';

/** Match the workspace's URL for either kind of asset. */
export function assetPath(ref: AssetRef | undefined): string | null {
  if (!ref) return null;
  return 'hash' in ref
    ? `assets/sha256/${ref.hash}`
    : ref.path.replaceAll('\\', '/').replace(/^\.\//, '');
}

/** Local state stays private even if a layer or an index happens to name it. */
export const PRIVATE =
  /^(?:(?:ai|journal|jobs|team|packs|report\/revisions)\/|(?:identity|team|package-origin)\.json$|imports\/flyability\/[^/]+\/videos\.json$)/i;

/**
 * Files the player reads independently of the manifest's layers. Match each supported
 * record or output layout, never a whole project directory. See data-conventions §§2-40.
 */
const PROJECT_FILES = [
  /^(?:issues|orientation|road|volumes|tilesets)\.json$/,
  /^thumbnail\.jpg$/,
  /^report\/(?:[^/]+\.(?:pdf|csv)|(?:narrative|template|volumetric)\.json)$/i,
  /^edits\/boundaries\.json$/,
  /^road\/(?:centreline|pci-units)\.geojson$/,
  /^inspection\/issues-map\.json$/,
  /^photogrammetry\/[^/]+\/(?:run|gcp|report\/(?:accuracy|align|products))\.json$/,
  /^survey\/(?:settings|calibration|measurements|templates|designs|overlays|cleanups|qa\/[^/]+)\.json$/,
  /^survey\/geodesy\/(?:site-transform\.json|(?:site-grid|geoid-site)\.f64)$/,
  /^survey\/surfaces\/[^/]+\/(?:tiles\.json|\d+\/\d+_\d+\.bin)$/,
  /^survey\/overlays\/[^/]+\/(?:contours\.geojson|tiles\.json|\d+\/\d+_\d+\.(?:png|webp))$/,
  /^survey\/hydro\/[^/]+\/(?:run\.json|(?:max-)?depth(?:-view)?\.(?:json|png)|frames\/\d+(?:-view)?\.(?:json|png)|(?:outline|streams|path|catchments)\.geojson|outline\.dxf|hydrograph\.csv)$/,
  /^survey\/haul\/[^/]+\/(?:run\.json|haul\.geojson)$/,
  /^telecom\/(?:antennas\.json|crops\/[^/]+\.jpg|history\/[^/]+\.json)$/,
  /^thermal\/thermal\.json$/,
  /^rf\/(?:sectors(?:\.origins)?|catalogue)\.json$/,
  /^rf\/runs\/[^/]+\/(?:run\.json|(?:rsrp|best(?:-server)?|overlap)\.tif)$/,
];

export const walkFile =
  /^walks\/[^/]+\/(?:walk\.json|playback\.mp4|poster\.jpg|raw-path\.json|orientation\.(?:json|bin)|pose\.json|process\.json|imu\.bin|sparse\.ply|stills\/[^/]+\.jpg|stabilized\.mp4|\.layer)$/;

export interface CustomerAssets {
  /** Paths read through a layer's index (which may be shared or in a different folder). */
  byLayer: Map<string, string[]>;
  /** Paths read through independent records such as issues.json. */
  base: Set<string>;
}

export function customerProjectFile(path: string): boolean {
  return PROJECT_FILES.some((pattern) => pattern.test(path));
}

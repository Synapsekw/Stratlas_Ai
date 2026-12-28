/**
 * Messages between the renderer and the survey engine worker (M11 G4): the G2 TypeScript executor
 * (`@aio/survey` `compareItems` over `projectResolver`) runs off the UI thread; a run is cancelled
 * when its polygon is edited. Shared by `engineServe.ts` (the worker side) and `engineClient.ts`.
 */
import type {
  CaptureLineUpTurn,
  ComparisonItem,
  ComparisonResult,
  DesignEntry,
  HeightTiles,
  SurfaceRef,
} from '@aio/schema';
import type { Ring, SiteContext, ToleranceShare } from '@aio/survey';

/** What the worker resolves surfaces against: one open project. */
export interface EngineContext {
  /** `aio://project/<id>/`, the base the project's files are fetched from. */
  base: string;
  surfaces: HeightTiles[];
  /** Capture ids in date order. */
  captures: string[];
  designs: DesignEntry[];
  site: SiteContext;
  /** The line-up each survey date has now, `[eastM, northM]` (dates without one are absent). */
  shifts?: Record<string, [number, number]>;
  /** The turn beside each date's line-up (its `lineUpTurn`; dates without one are absent). */
  turns?: Record<string, CaptureLineUpTurn>;
  /** Each survey date's day (its `date`), to name a date in a message. */
  dates?: Record<string, string>;
}

/** The difference of one item on a coarse grid for heat maps (row 0 south). */
export interface HeatGrid {
  item: string;
  /** West and south edges of cell (0, 0), project CRS metres. */
  x0: number;
  y0: number;
  cellM: number;
  nx: number;
  ny: number;
  /** dz per cell, NaN outside the polygon or without data. */
  dz: Float32Array;
  /** The surface side's height per cell (for the 3D heat map), NaN without data. */
  z: Float32Array;
}

export interface RunRequest {
  ring: [number, number][];
  items: ComparisonItem[];
  /** The survey the measurement is viewed on (resolves `current` and `previous`). */
  capture?: string;
  /** Also return heat grids of at most this many cells a side (0: none). */
  heat?: number;
  /** The tolerance of a design item without its own `deadbandM` (the site's default), metres. */
  toleranceM?: number;
  /**
   * The other piles' outlines on the date run (`CompareOptions.neighbours`): an edge this ring
   * shares with one is left out of its perimeter base.
   */
  neighbours?: Ring[];
}

/** The in-tolerance share of a design item's area (compliance to design, DSN-3). */
export interface ItemShare {
  item: string;
  toleranceM: number;
  share: ToleranceShare;
}

export interface RunReply {
  results: ComparisonResult[];
  heat: HeatGrid[];
  /** One per item with a design side that was computed on a grid. */
  shares: ItemShare[];
  ms: number;
}

export interface SiteRequest {
  from: SurfaceRef;
  to: SurfaceRef;
  cellM: number;
  ring?: [number, number][];
  /**
   * Leave out cells whose height change is smaller than this, metres (the Cut & fill tab's
   * "Ignore under"); absent or 0 counts every cell.
   */
  deadbandM?: number;
  /**
   * Also return the difference as a heat grid of at most this many cells a side, with the To
   * surface's heights under it (Show, Cut & fill on the stage); absent or 0: none.
   */
  heat?: number;
}

/**
 * One item run once per survey date (volumetric parity W4, `compareSeries`): each capture as
 * `current`, the date before it as `previous`. Only items with a `current` side (`seriesApplies`).
 */
export interface SeriesRequest {
  ring: Ring;
  item: ComparisonItem;
  captures: string[];
  /**
   * The survey a survey-scoped measurement's ring is stored for (its ring shift); absent for a
   * site-wide ring. Not the date the item is run on: that is each of `captures`.
   */
  scope?: string;
  /**
   * The other piles' outlines on the date run (`CompareOptions.neighbours`): an edge this ring
   * shares with one is left out of its perimeter base.
   */
  neighbours?: Ring[];
}

/** An item run with each of `SPREAD_BASES` in place of its `from` base (W3, `baseSpread`). */
export interface SpreadRequest {
  ring: Ring;
  item: ComparisonItem;
  /** The survey the measurement is viewed on (resolves `current` and `previous`). */
  capture?: string;
  /**
   * The other piles' outlines on the date run (`CompareOptions.neighbours`): an edge this ring
   * shares with one is left out of its perimeter base.
   */
  neighbours?: Ring[];
}

export type EngineRequest =
  | { kind: 'context'; context: EngineContext }
  | { kind: 'run'; id: number; req: RunRequest }
  | { kind: 'fingerprints'; id: number; req: RunRequest }
  | { kind: 'series'; id: number; req: SeriesRequest }
  /** The fingerprint a series would give each date now (nothing computed), in `captures` order. */
  | { kind: 'seriesFingerprints'; id: number; req: SeriesRequest }
  | { kind: 'spread'; id: number; req: SpreadRequest }
  | { kind: 'site'; id: number; req: SiteRequest }
  | { kind: 'cancel'; id: number };

export type EngineReply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string; cancelled?: boolean };

/** The part of a Worker or MessagePort both ends use. */
export interface EnginePort {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent) => void) | null;
  /**
   * A Worker reports an uncaught error in it, or a script that did not load, here; a message that
   * could not be read arrives as `onmessageerror`. Either way a request may never be answered.
   */
  onerror?: ((ev: ErrorEvent) => void) | null;
  onmessageerror?: ((ev: MessageEvent) => void) | null;
}

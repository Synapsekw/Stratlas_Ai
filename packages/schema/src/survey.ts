import { z } from 'zod';
import { AccuracySource, HexColor, Id, IsoTime, ProjectPath, Sha256Hex, Vec3 } from './common';
import { CaptureLineUpTurn } from './dateShift';
import { Crs } from './manifest';
import { DesignId } from './designs';
import { SiteVerticalDatum } from './geodesy';

/**
 * Surveying (M11): site settings, units, saved measurements, templates, the surface comparison
 * engine's inputs and results, prepared height tiles, overlays, terrain cleanups and QA. Every file
 * lives in `<project>/survey/` (or userData), which 0.10 builds never read; no layer kind, raster
 * role, `ProjectType` or `Settings` field is added (data-conventions sections 25 to 30).
 *
 * SI inside, units at the edges: every stored value is metres, square metres, cubic metres,
 * kilograms and tonnes per cubic metre, float64. Coordinates are (E, N, Z) in the project CRS
 * (manifest `crs`), metres, never the local render frame.
 */

export const SURVEY_SETTINGS_FILE = 'survey/settings.json';
export const MEASUREMENTS_FILE = 'survey/measurements.json';
export const SURVEY_TEMPLATES_FILE = 'survey/templates.json';
export const SURFACES_DIR = 'survey/surfaces';
export const OVERLAYS_FILE = 'survey/overlays.json';
export const OVERLAYS_DIR = 'survey/overlays';
export const TERRAIN_EDITS_FILE = 'survey/cleanups.json';
export const QA_DIR = 'survey/qa';
/** userData files (not `Settings` fields, so settings saved by 0.11 stay what 0.10 reads). */
export const SURVEY_DEFAULTS_USERDATA = 'survey-defaults.json';
export const SURVEY_TEMPLATES_USERDATA = 'survey-templates.json';

/** File-name-safe ids for measurements, templates, surfaces, overlays and edits. */
export const SurveyId = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/, 'An id is letters, digits, dot, dash or _.');

/** A point in the project CRS: (E, N, Z), metres. */
export const SitePoint = Vec3;
/** A planar point (E, N). */
export const SitePoint2 = z.tuple([z.number(), z.number()]);

// ---------------------------------------------------------------- units (G1)

/** `ft` is the international foot (0.3048 m); `us-ft` the US survey foot (1200/3937 m). */
export const DistanceUnit = z.enum([
  'mm',
  'cm',
  'm',
  'km',
  'ft',
  'us-ft',
  'in',
  'yd',
  'mi',
  'us-mi',
]);
export const AreaUnit = z.enum(['m2', 'ha', 'km2', 'ft2', 'us-ft2', 'yd2', 'acre', 'mi2']);
export const VolumeUnit = z.enum(['m3', 'L', 'ft3', 'yd3', 'us-gal', 'acre-ft']);
export const DensityUnit = z.enum(['kg/m3', 't/m3', 'lb/ft3', 'lb/yd3', 'ston/yd3']);
export const MassUnit = z.enum(['kg', 't', 'ston', 'lb']);
/** Grade style: percent, degrees, ratio 1:n (rise to run) or n:1 (run to rise). */
export const GradeStyle = z.enum(['percent', 'degrees', 'ratio-1-n', 'ratio-n-1']);

export const SurveyUnits = z
  .object({
    distance: DistanceUnit,
    area: AreaUnit,
    volume: VolumeUnit,
    density: DensityUnit,
    mass: MassUnit,
    grade: GradeStyle,
  })
  .strict();

/** Decimal places per quantity. */
export const SurveyPrecision = z
  .object({
    coordinate: z.number().int().min(0).max(6),
    distance: z.number().int().min(0).max(6),
    area: z.number().int().min(0).max(6),
    volume: z.number().int().min(0).max(6),
    grade: z.number().int().min(0).max(6),
  })
  .strict();

export const CoordinateOrder = z.enum(['NEZ', 'ENZ']);

// ---------------------------------------------------------------- materials, QA, heat maps

export const IndustrySet = z.enum(['construction', 'mining', 'landfill']);

/** A density that applies from one survey date until the next entry's date. */
export const MaterialDensityEntry = z.looseObject({
  fromCapture: SurveyId,
  tPerM3: z.number().positive().max(30),
});
export type MaterialDensityEntry = z.infer<typeof MaterialDensityEntry>;

/** A site material (G4): density and swell factors used by the calculators at display time. */
export const SiteMaterial = z.looseObject({
  id: SurveyId,
  name: z.string().min(1).max(120),
  code: z.string().max(40).optional(),
  /**
   * The current density. With a `densityHistory` it is written as the newest entry's value, so
   * older builds show the current density for every date.
   */
  densityTPerM3: z.number().positive().max(30).optional(),
  /** `#rrggbb`; absent: the palette colour for the material's place in the list. */
  colour: HexColor.optional(),
  /** Densities by survey date: each applies from its capture until the next entry. */
  densityHistory: z
    .array(MaterialDensityEntry)
    .max(100)
    .refine((entries) => new Set(entries.map((e) => e.fromCapture)).size === entries.length, {
      message: 'Each survey date has one density.',
    })
    .optional(),
  /** Volume factors relative to bank (in situ) volume. */
  swell: z
    .looseObject({
      loose: z.number().positive().max(5),
      compacted: z.number().positive().max(5),
    })
    .optional(),
});

export const QaLevel = z.enum(['strict', 'moderate', 'lenient', 'off']);

/** A heat map stop: a dz (or height, or slope) value and its colour. */
export const HeatmapStop = z.object({ value: z.number(), color: HexColor }).strict();

export const HeatmapStyle = z.looseObject({
  /** Ascending; default -1, -0.1, 0.1, 1 m. */
  stops: z.array(HeatmapStop).min(2).max(16),
  stepped: z.boolean(),
  inverted: z.boolean().optional(),
});

/**
 * How angles and bearings are written. Absent on every older file; `DEFAULT_ANGLES` is today's
 * look.
 */
export const AngleSettings = z.looseObject({
  /** Angles as decimal degrees or degrees, minutes, seconds. */
  angle: z.enum(['deg', 'dms']),
  /** Bearings as degrees, minutes, seconds or decimal degrees. */
  bearing: z.enum(['dms', 'deg']),
  /** Decimal places (of the second for dms). */
  precision: z.number().int().min(0).max(4),
});
export type AngleSettings = z.infer<typeof AngleSettings>;
export const DEFAULT_ANGLES: AngleSettings = { angle: 'deg', bearing: 'dms', precision: 2 };

/**
 * `<project>/survey/settings.json` (`aio.survey-settings/1`): how the site is shown and exported.
 * The manifest `crs` stays what the data is stored in. Changing anything here that a result was
 * computed with marks that result stale (its `fingerprint`).
 */
export const SurveySettings = z.looseObject({
  schema: z.literal('aio.survey-settings/1'),
  /** Display and export CRS; absent: the manifest `crs`. */
  crs: Crs.optional(),
  verticalDatum: SiteVerticalDatum,
  /** The applied calibration (`survey/calibration.json` id); absent: none. */
  calibration: Id.optional(),
  /** Distances shown as grid (default) or ground (scaled by the combined factor). */
  distances: z.enum(['grid', 'ground']),
  units: SurveyUnits,
  order: CoordinateOrder,
  precision: SurveyPrecision,
  /** Thousands separator style for numbers; default from the unit system. */
  locale: z.enum(['metric', 'imperial']).optional(),
  templateSets: z.array(IndustrySet).max(3),
  materials: z.array(SiteMaterial).max(500),
  qa: z.looseObject({
    level: QaLevel,
    /** RMSE threshold override, metres (defaults 0.05, 0.10, 0.20 by level). */
    rmseM: z.number().positive().max(10).optional(),
  }),
  heatmap: HeatmapStyle,
  /** Angle and bearing display. Absent on every older file: `DEFAULT_ANGLES`. */
  angles: AngleSettings.optional(),
  /** Default deadband for new comparisons, metres. */
  deadbandM: z.number().nonnegative().max(10).optional(),
  /**
   * The design surface layer the site picked for each template role (`DesignPickRef.role`, G9):
   * asked once when a template that compares to a design is first used, then reused.
   */
  designRoles: z
    .record(DesignId, z.object({ design: DesignId, layer: DesignId }).strict())
    .optional(),
});

/** Metric defaults for a site without `survey/settings.json` (G1 derives units from the CRS). */
export const defaultSurveySettings = (): SurveySettings => ({
  schema: 'aio.survey-settings/1',
  verticalDatum: { kind: 'project' },
  distances: 'grid',
  units: { distance: 'm', area: 'm2', volume: 'm3', density: 't/m3', mass: 't', grade: 'percent' },
  order: 'NEZ',
  precision: { coordinate: 3, distance: 3, area: 2, volume: 1, grade: 1 },
  templateSets: [],
  materials: [],
  qa: { level: 'off' },
  heatmap: {
    stops: [
      { value: -1, color: '#b2182b' },
      { value: -0.1, color: '#f4a582' },
      { value: 0.1, color: '#92c5de' },
      { value: 1, color: '#2166ac' },
    ],
    stepped: false,
  },
});

/** userData `survey-defaults.json` (`aio.survey-defaults/1`): defaults for new sites. */
export const SurveyDefaults = z.looseObject({
  schema: z.literal('aio.survey-defaults/1'),
  units: SurveyUnits.optional(),
  order: CoordinateOrder.optional(),
  precision: SurveyPrecision.optional(),
  templateSets: z.array(IndustrySet).max(3).optional(),
});

// ---------------------------------------------------------------- surfaces and bases (G2)

/**
 * One side of a comparison (data-conventions section 26). Surfaces: `survey` (a capture's DSM, DTM
 * or a prepared or cleaned surface), `current` and `previous` (resolved through the capture index
 * when computed; the result records which), `design` (a design TIN with its vertical offset).
 * Bases (`BaseSpec`): `reference` levels, `smart` (Delaunay TIN of the perimeter), `fit-plane`,
 * `perimeter-mean`, and `custom` (a TIN of the polygon's vertices with heights a person edits).
 * A base is sampled on the other side of its item, which must then be a surface (a stockpile is
 * `from: smart, to: current`); an item with a base on both sides is refused.
 */
export const SurveySurfaceRef = z
  .object({
    kind: z.literal('survey'),
    /** A prepared surface in `survey/surfaces/<surface>/`. */
    surface: SurveyId,
    capture: Id.optional(),
  })
  .strict();
export const CurrentSurfaceRef = z.object({ kind: z.literal('current') }).strict();
export const PreviousSurfaceRef = z.object({ kind: z.literal('previous') }).strict();
export const DesignSurfaceRef = z
  .object({ kind: z.literal('design'), design: DesignId, layer: DesignId })
  .strict();

export const ReferenceMode = z.enum([
  'level',
  'perimeter-max',
  'perimeter-min',
  'interior-max',
  'interior-min',
]);
export const ReferenceBase = z
  .object({
    kind: z.literal('reference'),
    mode: ReferenceMode,
    /** The typed level for `level`, metres in the site's vertical datum. */
    levelM: z.number().optional(),
  })
  .strict()
  .refine((b) => b.mode !== 'level' || b.levelM !== undefined, 'A typed level needs levelM.');
export const SmartBase = z.object({ kind: z.literal('smart') }).strict();
export const FitPlaneBase = z.object({ kind: z.literal('fit-plane') }).strict();
export const PerimeterMeanBase = z.object({ kind: z.literal('perimeter-mean') }).strict();
/** A custom base vertex: absolute elevation, or an offset from the item's surface at the vertex. */
export const CustomBaseVertex = z
  .object({
    e: z.number(),
    n: z.number(),
    z: z.number().optional(),
    offsetM: z.number().optional(),
  })
  .strict()
  .refine((v) => (v.z === undefined) !== (v.offsetM === undefined), 'Give z or offsetM, not both.');
export const CustomBase = z
  .object({ kind: z.literal('custom'), vertices: z.array(CustomBaseVertex).min(3).max(10_000) })
  .strict();

export const BaseSpec = z.union([
  ReferenceBase,
  SmartBase,
  FitPlaneBase,
  PerimeterMeanBase,
  CustomBase,
]);
export const SurfaceRef = z.union([
  SurveySurfaceRef,
  CurrentSurfaceRef,
  PreviousSurfaceRef,
  DesignSurfaceRef,
  BaseSpec,
]);

/**
 * One comparison of a polygon: `dz = To - From`; fill where `dz > 0`, cut where `dz < 0`.
 * Coverage-weighted cells at the polygon edge; the deadband removes cells with `|dz| < deadbandM`
 * only when `useDeadband` is on.
 */
const SURFACE_KINDS: readonly string[] = ['survey', 'current', 'previous', 'design'];
/** True for a surface side (`survey`, `current`, `previous`, `design`); false for a base. */
export const isSurfaceSide = (ref: { kind: string }): boolean => SURFACE_KINDS.includes(ref.kind);
const BASE_BOTH_SIDES = 'At least one side must be a surface: a base is sampled on the other side.';

export const ComparisonItem = z
  .looseObject({
    id: SurveyId,
    label: z.string().max(120).optional(),
    from: SurfaceRef,
    to: SurfaceRef,
    deadbandM: z.number().nonnegative().max(10).optional(),
    useDeadband: z.boolean(),
    /** Grid cell, metres; default the finer prepared surface's. */
    cellM: z.number().min(0.01).max(100).optional(),
  })
  .refine((i) => isSurfaceSide(i.from) || isSurfaceSide(i.to), BASE_BOTH_SIDES);

/** The engine that produced a result: the TypeScript worker or the Python reference core. */
export const SurveyEngine = z.enum(['ts', 'py']);

export const ComparisonStatus = z.enum(['ok', 'partial', 'refused', 'stale']);

/**
 * The volume uncertainty of a result. Absent on every older file; the volumetric parity wave 6
 * (W6) fills it, wave 1 never writes it.
 */
export const VolumeUncertainty = z.looseObject({
  plusMinusM3: z.number().nonnegative(),
  sigmaM: z.number().nonnegative().max(10),
  source: AccuracySource,
});
export type VolumeUncertainty = z.infer<typeof VolumeUncertainty>;

/**
 * A kit figure carried over unchanged. `pile` is the kit pile's id. `base` is the kit base's id
 * (this build writes a `VolumeBaseId`): open, its name resolved at display, so a base a later
 * build adds never makes this one refuse the file. Absent on every older file.
 */
export const CarriedResult = z.looseObject({
  from: z.literal('kit'),
  base: z.string().min(1).max(40),
  pile: Id,
  epoch: z.string().min(1).max(200),
});
export type CarriedResult = z.infer<typeof CarriedResult>;

/**
 * Whether the two surveys of a comparison agree in height over the ground that did not change
 * (later minus earlier, over all the ground both cover, not only inside the polygon): `level`,
 * at different heights (`offset`), leaning (`lean`) or bent (`bent`) against each other, or too
 * little common ground to say (`unknown`, no figures). It never changes the volumes; the app warns
 * beside them.
 */
export const SurfaceHeights = z.looseObject({
  state: z.enum(['level', 'offset', 'lean', 'bent', 'unknown']),
  /** The median height difference over that ground, metres. */
  offsetM: z.number().optional(),
  /** Its lowest and highest across the site (5th and 95th percentile), metres. */
  lowM: z.number().optional(),
  highM: z.number().optional(),
  /** Of a plane only (absent for `bent`). */
  slopeMPer100M: z.number().nonnegative().optional(),
  /** The share of the compared cells that are that ground, 0 to 1. */
  share: z.number().min(0).max(1).optional(),
});
export type SurfaceHeights = z.infer<typeof SurfaceHeights>;

/** A comparison result; never shown as current when its `fingerprint` no longer matches. */
export const ComparisonResult = z.looseObject({
  item: SurveyId,
  status: ComparisonStatus,
  /** Why it is partial or refused ("23% outside the survey"). */
  reason: z.string().max(300).optional(),
  cutM3: z.number().nonnegative(),
  fillM3: z.number().nonnegative(),
  /** fill - cut. */
  netM3: z.number(),
  /** fill + cut. */
  totalM3: z.number().nonnegative(),
  areaM2: z.number().nonnegative(),
  areaCutM2: z.number().nonnegative(),
  areaFillM2: z.number().nonnegative(),
  areaUnchangedM2: z.number().nonnegative(),
  uncoveredM2: z.number().nonnegative(),
  fromLabel: z.string().max(200),
  toLabel: z.string().max(200),
  /** The captures `current` and `previous` resolved to. */
  fromCapture: Id.optional(),
  toCapture: Id.optional(),
  deadbandM: z.number().nonnegative(),
  usedDeadband: z.boolean(),
  /** 0 for the exact TIN to TIN path. */
  cellM: z.number().nonnegative(),
  engine: SurveyEngine,
  /** Hash of every input: surface hashes, design offset, base, deadband, calibration, geoid. */
  fingerprint: z.string().min(1).max(200),
  computedAt: IsoTime,
  /** A kit figure carried over unchanged (fingerprint `kit:<pile>:<epoch>:<base>`). Absent on every older file. */
  carried: CarriedResult.optional(),
  /** Absent on every older file; W6 fills it, wave 1 never writes it. */
  uncertainty: VolumeUncertainty.optional(),
  /**
   * Peak height, metres: the greatest height of the surface above its base inside the polygon,
   * on the base the volume uses (0 when the surface sits wholly below it). Only a surface against
   * a base has one; absent between two surfaces, on a refused result and on every older file.
   */
  peakM: z.number().nonnegative().optional(),
  /**
   * How the two surveys agree in height, on a result between two survey surfaces only. Absent on
   * every older file, on a refused result and on one worked out by the Python core: not checked.
   */
  heights: SurfaceHeights.optional(),
});

/**
 * The results of a `survey.compare` run in items mode (`survey/compare/<job>.json`, or `out`):
 * one result per stored item, applied to the measurements by the app. A draft until applied.
 */
export const SurveyCompareFile = z.looseObject({
  schema: z.literal('aio.survey-compare/1'),
  pipeline: z.literal('survey.compare'),
  jobId: z.string().min(1).max(200),
  computedAt: IsoTime,
  results: z.array(z.looseObject({ measurement: SurveyId, result: ComparisonResult })).max(5000),
});

// ---------------------------------------------------------------- prepared surfaces

export const PreparedSurfaceSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('dsm'), layer: Id }).strict(),
  z.object({ kind: z.literal('dtm'), layer: Id }).strict(),
  z.object({ kind: z.literal('cloud'), layer: Id }).strict(),
  z.object({ kind: z.literal('design'), design: DesignId, layer: DesignId }).strict(),
  /** A derived surface (cleanup or crop) of another prepared surface. */
  z.object({ kind: z.literal('derived'), of: SurveyId, edits: z.array(SurveyId) }).strict(),
  /**
   * The old stockpile kit's DSM grid of one survey (`volumes.json` epoch), converted by the app
   * (no `survey.prepare` job; never in `SurveyPrepareParams`): heights as the kit's volumes read
   * them, absolute in the project CRS.
   */
  z.object({ kind: z.literal('kit-dsm'), epoch: Id }).strict(),
]);

/**
 * `survey/surfaces/<id>/tiles.json` (`aio.height-tiles/1`), written by `survey.prepare`: 256 by
 * 256 float32 heights relative to a per-tile float64 base (`<level>/<col>_<row>.bin`, deflate),
 * a nodata bit mask per tile, and a display pyramid. Re-prepared only when `fingerprint` changes.
 */
export const HeightTiles = z.looseObject({
  schema: z.literal('aio.height-tiles/1'),
  id: SurveyId,
  name: z.string().min(1).max(200),
  source: PreparedSurfaceSource,
  capture: Id.optional(),
  crs: Crs,
  cellM: z.number().positive(),
  tileSize: z.literal(256),
  /** Lower-left corner of tile (0, 0) at level 0, project CRS metres. */
  originE: z.number(),
  originN: z.number(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  levels: z.number().int().min(1).max(20),
  /** Min E, min N, min Z, max E, max N, max Z. */
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]),
  /** Tiles that exist at level 0, as `col_row` (absent tiles are all nodata). */
  tiles: z.array(z.string().regex(/^\d+_\d+$/)).max(1_000_000),
  sourceSha256: Sha256Hex.optional(),
  /** The date's line-up the surface was prepared with (absent: none). Its cells sit that far over. */
  dateShiftM: z.object({ eastM: z.number(), northM: z.number() }).strict().optional(),
  /**
   * The turn and scale of that line-up, beside `dateShiftM` (absent: none). Its cells sit turned
   * about the pivot as well as shifted.
   */
  dateTurn: CaptureLineUpTurn.optional(),
  fingerprint: z.string().min(1).max(200),
  preparedAt: IsoTime,
});

// ---------------------------------------------------------------- measurements and templates (G3)

export const MeasurementFamily = z.enum(['point', 'line', 'polygon', 'markup']);

/** Every typed tool; a template picks one. */
export const MeasurementTool = z.enum([
  // point
  'elevation',
  'elevation-difference',
  'elevation-history',
  'annotation',
  // line
  'distance',
  'grade',
  'vertex-table',
  'berm-check',
  'section',
  'azimuth',
  'antenna-tilt',
  'clearance',
  'surface-offset',
  // polygon
  'area',
  'volume',
  // markup
  'freehand',
]);

export const MeasurementScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('site') }).strict(),
  z.object({ kind: z.literal('survey'), capture: Id }).strict(),
]);

/**
 * The layer a measurement was measured, or last re-measured, on. Loose: a field a later version
 * adds is kept, never a reason to refuse the whole file.
 */
export const MeasurementSource = z.looseObject({ layer: Id });

/** What a vertex was picked on: the 3D model or the ground (height map). */
export const PickedOn = z.enum(['model', 'ground']);

export const MeasurementStyle = z.looseObject({
  color: HexColor,
  fill: HexColor.optional(),
  fillOpacity: z.number().min(0).max(1).optional(),
  borderWidth: z.number().min(0).max(20).optional(),
  labelSize: z.number().min(6).max(48).optional(),
  labelOnlyWhenSelected: z.boolean().optional(),
  showPropertyName: z.boolean().optional(),
});

export const CustomField = z.looseObject({
  id: SurveyId,
  name: z.string().min(1).max(80),
  type: z.enum(['text', 'number', 'dropdown']),
  options: z.array(z.string().min(1).max(80)).max(100).optional(),
});

/** Per-measurement unit overrides; absent keys use the site units. */
export const UnitsOverride = SurveyUnits.partial();

/** A result a recompute replaced, kept for the record. Absent on every older file. */
export const PreviousResult = z.looseObject({
  netM3: z.number(),
  totalM3: z.number().nonnegative(),
  label: z.string().max(200),
  replacedAt: IsoTime,
});
export type PreviousResult = z.infer<typeof PreviousResult>;

/**
 * The app replaced the stockpile kit's figures of this measurement with its own calculation at
 * `changedAt`: each replaced figure (`netM3` on the kit base `base`, on a grid of `cellM`) by item
 * and survey date. Without `acceptedAt` it waits for a person's review; accepting it records who,
 * when and the figure of each date then (`acceptedM3`). Loose, absent on every older file.
 */
export const MethodReview = z.looseObject({
  from: z.literal('kit'),
  changedAt: IsoTime,
  rows: z
    .array(
      z.looseObject({
        item: SurveyId,
        /** Empty when the date of the old figure is not known. */
        capture: z.union([Id, z.literal('')]),
        netM3: z.number(),
        base: z.string().min(1).max(200),
        cellM: z.number().nonnegative(),
        acceptedM3: z.number().optional(),
      }),
    )
    .max(1000),
  acceptedAt: IsoTime.optional(),
  acceptedBy: z.string().max(200).optional(),
});
export type MethodReview = z.infer<typeof MethodReview>;

/** The measurement came from a kit pile; `pile` is its id. Absent on every older file. */
export const MeasurementOrigin = z.looseObject({
  kind: z.literal('kit-pile'),
  pile: Id,
});
export type MeasurementOrigin = z.infer<typeof MeasurementOrigin>;

/**
 * The outline a measurement has on one survey date (`capture`), when it differs from `points`:
 * a kit pile's toe line per epoch. A series run uses the date's own outline and falls back to
 * `points`. Loose, absent on every older file.
 */
export const MeasurementOutline = z.looseObject({
  capture: Id,
  points: z.array(SitePoint).min(3).max(100_000),
});
export type MeasurementOutline = z.infer<typeof MeasurementOutline>;

/** At most one outline per capture. */
const MeasurementOutlines = z
  .array(MeasurementOutline)
  .max(1000)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const o of list) {
      if (seen.has(o.capture))
        ctx.addIssue({ code: 'custom', message: `Two outlines for capture "${o.capture}"` });
      seen.add(o.capture);
    }
  });

export const SurveyMeasurement = z.looseObject({
  id: SurveyId,
  family: MeasurementFamily,
  tool: MeasurementTool,
  template: SurveyId.optional(),
  label: z.string().min(1).max(200),
  folder: z.string().max(200).optional(),
  scope: MeasurementScope,
  /** The layer it was measured, or last re-measured, on. Absent on older files. */
  source: MeasurementSource.optional(),
  /**
   * The space it was made in (29 Nov 2026), set when it is saved; its points are in that space's
   * frame. Absent on every older file: such a measurement is in `main` (`spaceOfMeasurement`).
   */
  space: Id.optional(),
  /** Pick kind per vertex, same length as `points`; a bad one is dropped on read. */
  pickedOn: z.array(PickedOn).max(100_000).optional(),
  /** Vertices (E, N, Z) in the project CRS; a polygon is closed implicitly. */
  points: z.array(SitePoint).min(1).max(100_000),
  style: MeasurementStyle.optional(),
  units: UnitsOverride.optional(),
  description: z.string().max(4000).optional(),
  /** Custom field values by field id. */
  fields: z.record(z.string(), z.union([z.string().max(1000), z.number()])).optional(),
  material: SurveyId.optional(),
  items: z.array(ComparisonItem).max(20),
  results: z.array(ComparisonResult).max(20),
  /** Kit pile (by its id) this was converted from. Absent on every older file. */
  origin: MeasurementOrigin.optional(),
  /** Results over time, one per survey date. Absent on every older file. */
  series: z.array(ComparisonResult).max(1000).optional(),
  /** Results a recompute replaced. Absent on every older file. */
  previousResults: z.array(PreviousResult).max(20).optional(),
  /** Its move from the kit's calculation to the app's, for a person to accept. */
  methodReview: MethodReview.optional(),
  /** Outlines per survey date, one per capture; `points` is used on any other date. */
  outlines: MeasurementOutlines.optional(),
  createdAt: IsoTime,
  createdBy: z.string().max(200).optional(),
  updatedAt: IsoTime.optional(),
});

/**
 * Drops a `pickedOn` that is not an array of `model` or `ground` with one entry per point, from
 * each measurement that has one, with a warning naming it. A bad `pickedOn` never fails the file.
 */
export function dropUnreadablePickedOn(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const list = (raw as { measurements?: unknown }).measurements;
  if (!Array.isArray(list)) return raw;
  const dropped: string[] = [];
  const measurements = list.map((m: unknown) => {
    if (typeof m !== 'object' || m === null || !('pickedOn' in m)) return m;
    const { pickedOn, points } = m as { pickedOn: unknown; points?: unknown };
    const ok =
      Array.isArray(pickedOn) &&
      Array.isArray(points) &&
      pickedOn.length === points.length &&
      pickedOn.every((k) => k === 'model' || k === 'ground');
    if (ok) return m;
    const rest: Record<string, unknown> = { ...(m as Record<string, unknown>) };
    delete rest.pickedOn;
    const id = (m as { id?: unknown }).id;
    dropped.push(typeof id === 'string' ? id : '?');
    console.warn(
      `Measurement "${typeof id === 'string' ? id : '?'}": pickedOn dropped (it must have one model or ground entry per point).`,
    );
    return rest;
  });
  return dropped.length > 0 ? { ...raw, measurements } : raw;
}

/** `<project>/survey/measurements.json` (`aio.measurements/1`), written atomically with `.bak`. */
const MeasurementsFileStrict = z
  .looseObject({
    schema: z.literal('aio.measurements/1'),
    measurements: z.array(SurveyMeasurement).max(20_000),
    /** Ids of the kit piles already converted, so none converts twice. Absent on every older file. */
    kitPilesConverted: z.array(Id).max(5000).optional(),
    /**
     * Ids of converted kit piles whose all-zero heights were set from the kit DSM or the prepared
     * surface, so the one-time repair never runs twice. Absent on every older file.
     */
    kitHeightsRepaired: z.array(Id).max(5000).optional(),
    /**
     * Ids of the measurements converted from kit piles before per-date outlines existed that got
     * their outlines from `volumes.json` once, so the fill never runs twice. Absent on every older
     * file.
     */
    kitOutlinesAdded: z.array(SurveyId).max(5000).optional(),
  })
  .superRefine((f, ctx) => {
    const seen = new Set<string>();
    for (const m of f.measurements) {
      if (seen.has(m.id))
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate measurement "${m.id}"`,
          path: ['measurements'],
        });
      seen.add(m.id);
    }
  });

/**
 * Tolerant on read (a bad `pickedOn` is dropped). Typed as the strict schema so request types
 * derived from it keep the object input type; the preprocess only widens it to unknown.
 * At runtime it is a preprocess pipe: `.shape`, `.extend`, `.pick` and such typecheck but throw.
 */
export const MeasurementsFile = z.preprocess(
  dropUnreadablePickedOn,
  MeasurementsFileStrict,
) as unknown as typeof MeasurementsFileStrict;

export const emptyMeasurements = (): MeasurementsFile => ({
  schema: 'aio.measurements/1',
  measurements: [],
});

/**
 * The design side of a template's comparison preset before the site has picked a layer for it
 * (G9's industry sets): a `role` (`og`, `subgrade`, `final-cap`) and the words the picker shows as
 * a hint. Only templates hold one: when a template is used, the site's pick for the role
 * (`SurveySettings.designRoles`), or the layer the person picks then, replaces it with a
 * `DesignSurfaceRef`, so a measurement's items never name a design that is not there.
 */
export const DesignPickRef = z
  .object({
    kind: z.literal('design-pick'),
    role: DesignId,
    hint: z.string().min(1).max(120),
  })
  .strict();
/** A side of a template's comparison preset: a `SurfaceRef`, or a design layer still to pick. */
export const PresetSurfaceRef = z.union([SurfaceRef, DesignPickRef]);
/** True for a preset's surface side, a design layer still to pick included. */
export const isPresetSurfaceSide = (ref: { kind: string }): boolean =>
  ref.kind === 'design-pick' || isSurfaceSide(ref);

/** A comparison preset in a template: an item without its id (one is made when used). */
export const ComparisonPreset = z
  .looseObject({
    label: z.string().max(120).optional(),
    from: PresetSurfaceRef,
    to: PresetSurfaceRef,
    deadbandM: z.number().nonnegative().max(10).optional(),
    useDeadband: z.boolean(),
  })
  .refine((i) => isPresetSurfaceSide(i.from) || isPresetSurfaceSide(i.to), BASE_BOTH_SIDES);

export const SurveyTemplate = z.looseObject({
  id: SurveyId,
  name: z.string().min(1).max(120),
  family: MeasurementFamily,
  tool: MeasurementTool,
  description: z.string().max(2000).optional(),
  /** Result rows in display order (`cut`, `fill`, `net`, `total`, `area`, `length`, ...). */
  items: z.array(z.string().min(1).max(40)).max(40),
  fields: z.array(CustomField).max(50),
  comparisons: z.array(ComparisonPreset).max(10),
  style: MeasurementStyle.optional(),
  bookmarked: z.boolean().optional(),
  /** The industry set it came from (G9), when it was not made by a person. */
  set: IndustrySet.optional(),
});

/** `survey/templates.json` and userData `survey-templates.json` (`aio.survey-templates/1`). */
export const SurveyTemplatesFile = z.looseObject({
  schema: z.literal('aio.survey-templates/1'),
  templates: z.array(SurveyTemplate).max(1000),
});

export const emptySurveyTemplates = (): SurveyTemplatesFile => ({
  schema: 'aio.survey-templates/1',
  templates: [],
});

// ---------------------------------------------------------------- sections (G5)

export const SectionSpec = z.looseObject({
  /** The section line (E, N), two or more points. */
  line: z.array(SitePoint2).min(2).max(10_000),
  surfaces: z
    .array(z.union([SurveySurfaceRef, CurrentSurfaceRef, PreviousSurfaceRef, DesignSurfaceRef]))
    .min(1)
    .max(20),
  /** Sample step, metres; default half the finest cell. */
  stepM: z.number().positive().max(100).optional(),
  /** Vertical exaggeration 1 to 20. */
  exaggeration: z.number().min(1).max(20).optional(),
});

/** One surface's profile: chainage and elevation pairs, `null` where the surface has no data. */
export const SectionProfile = z.looseObject({
  surface: z.string().max(200),
  label: z.string().max(200),
  chainage: z.array(z.number()),
  z: z.array(z.number().nullable()),
});

// ---------------------------------------------------------------- overlays, cleanups and QA (G5, G8)

export const OverlayKind = z.enum(['contours', 'slope', 'elevation', 'relief']);

export const SurveyOverlay = z.looseObject({
  id: SurveyId,
  name: z.string().min(1).max(200),
  kind: OverlayKind,
  /** A prepared surface, or the difference of a comparison. */
  source: z.union([
    z.object({ surface: SurveyId }).strict(),
    z.object({ comparison: z.object({ from: SurfaceRef, to: SurfaceRef }).strict() }).strict(),
  ]),
  /** Kind-specific options (intervals, stops, sun angles). */
  options: z.record(z.string(), z.unknown()),
  /** The overlay's files, `survey/overlays/<id>/`. */
  dir: ProjectPath,
  visible: z.boolean(),
  fingerprint: z.string().min(1).max(200),
  createdAt: IsoTime,
});

/** `survey/overlays.json` (`aio.survey-overlays/1`). */
export const SurveyOverlaysFile = z.looseObject({
  schema: z.literal('aio.survey-overlays/1'),
  overlays: z.array(SurveyOverlay).max(500),
});

export const TerrainEdit = z.looseObject({
  id: SurveyId,
  kind: z.enum(['cleanup', 'crop']),
  /** The prepared surface it applies to. */
  surface: SurveyId,
  ring: z.array(SitePoint2).min(3).max(100_000),
  /** Cleanup interpolation from the boundary. */
  method: z.enum(['tin', 'thin-plate']).optional(),
  enabled: z.boolean(),
  label: z.string().max(200).optional(),
  createdAt: IsoTime,
});

/** `survey/cleanups.json` (`aio.terrain-edits/1`); outputs are `survey/surfaces/<capture>-clean/`. */
export const TerrainEditsFile = z.looseObject({
  schema: z.literal('aio.terrain-edits/1'),
  edits: z.array(TerrainEdit).max(2000),
});

export const QaStatus = z.enum(['pass', 'fail', 'hold', 'released', 'unchecked']);

/** `survey/qa/<capture>.json` (`aio.survey-qa/1`). A failed check holds the survey; a person releases it. */
export const SurveyQa = z.looseObject({
  schema: z.literal('aio.survey-qa/1'),
  capture: Id,
  level: QaLevel,
  status: QaStatus,
  checkpoints: z
    .looseObject({
      count: z.number().int().nonnegative(),
      rmseM: z.number().nonnegative(),
      meanM: z.number(),
      maxAbsM: z.number().nonnegative(),
      /** Per point: name, dz (surface minus surveyed), metres; null where the surface has no data. */
      points: z
        .array(z.object({ name: z.string().max(120), dz: z.number().nullable() }).strict())
        .max(10_000),
    })
    .optional(),
  previous: z
    .looseObject({
      capture: Id,
      thresholdM: z.number().positive(),
      changedShare: z.number().min(0).max(1),
    })
    .optional(),
  hold: z
    .object({ at: IsoTime, reason: z.string().max(500) })
    .strict()
    .optional(),
  release: z
    .object({ at: IsoTime, by: z.string().max(200).optional(), note: z.string().min(1).max(2000) })
    .strict()
    .optional(),
  checkedAt: IsoTime,
});

export type SurveyId = z.infer<typeof SurveyId>;
export type SitePoint = z.infer<typeof SitePoint>;
export type SitePoint2 = z.infer<typeof SitePoint2>;
export type DistanceUnit = z.infer<typeof DistanceUnit>;
export type AreaUnit = z.infer<typeof AreaUnit>;
export type VolumeUnit = z.infer<typeof VolumeUnit>;
export type DensityUnit = z.infer<typeof DensityUnit>;
export type MassUnit = z.infer<typeof MassUnit>;
export type GradeStyle = z.infer<typeof GradeStyle>;
export type SurveyUnits = z.infer<typeof SurveyUnits>;
export type SurveyPrecision = z.infer<typeof SurveyPrecision>;
export type CoordinateOrder = z.infer<typeof CoordinateOrder>;
export type IndustrySet = z.infer<typeof IndustrySet>;
export type SiteMaterial = z.infer<typeof SiteMaterial>;
export type QaLevel = z.infer<typeof QaLevel>;
export type HeatmapStop = z.infer<typeof HeatmapStop>;
export type HeatmapStyle = z.infer<typeof HeatmapStyle>;
export type SurveySettings = z.infer<typeof SurveySettings>;
export type SurveyDefaults = z.infer<typeof SurveyDefaults>;
export type ReferenceMode = z.infer<typeof ReferenceMode>;
export type CustomBaseVertex = z.infer<typeof CustomBaseVertex>;
export type BaseSpec = z.infer<typeof BaseSpec>;
export type SurfaceRef = z.infer<typeof SurfaceRef>;
export type DesignPickRef = z.infer<typeof DesignPickRef>;
export type PresetSurfaceRef = z.infer<typeof PresetSurfaceRef>;
export type ComparisonItem = z.infer<typeof ComparisonItem>;
export type SurveyEngine = z.infer<typeof SurveyEngine>;
export type ComparisonStatus = z.infer<typeof ComparisonStatus>;
export type ComparisonResult = z.infer<typeof ComparisonResult>;
export type SurveyCompareFile = z.infer<typeof SurveyCompareFile>;
export type PreparedSurfaceSource = z.infer<typeof PreparedSurfaceSource>;
export type HeightTiles = z.infer<typeof HeightTiles>;
export type MeasurementFamily = z.infer<typeof MeasurementFamily>;
export type MeasurementTool = z.infer<typeof MeasurementTool>;
export type MeasurementScope = z.infer<typeof MeasurementScope>;
export type MeasurementSource = z.infer<typeof MeasurementSource>;
export type PickedOn = z.infer<typeof PickedOn>;
export type MeasurementStyle = z.infer<typeof MeasurementStyle>;
export type CustomField = z.infer<typeof CustomField>;
export type UnitsOverride = z.infer<typeof UnitsOverride>;
export type SurveyMeasurement = z.infer<typeof SurveyMeasurement>;
export type MeasurementsFile = z.infer<typeof MeasurementsFile>;
export type ComparisonPreset = z.infer<typeof ComparisonPreset>;
export type SurveyTemplate = z.infer<typeof SurveyTemplate>;
export type SurveyTemplatesFile = z.infer<typeof SurveyTemplatesFile>;
export type SectionSpec = z.infer<typeof SectionSpec>;
export type SectionProfile = z.infer<typeof SectionProfile>;
export type OverlayKind = z.infer<typeof OverlayKind>;
export type SurveyOverlay = z.infer<typeof SurveyOverlay>;
export type SurveyOverlaysFile = z.infer<typeof SurveyOverlaysFile>;
export type TerrainEdit = z.infer<typeof TerrainEdit>;
export type TerrainEditsFile = z.infer<typeof TerrainEditsFile>;
export type QaStatus = z.infer<typeof QaStatus>;
export type SurveyQa = z.infer<typeof SurveyQa>;

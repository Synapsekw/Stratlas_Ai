import { z } from 'zod';
import { AssetRef, HexColor, Id, IsoTime, Mat4, Quat, Vec3 } from './common';
import { Georef, Placement } from './georef';
import { PanoCov, PanoStitchState } from './panoStitch';
import { WalkCalibration, WalkPathRefs } from './walks';

export const LensModel = z.discriminatedUnion('model', [
  z.object({
    model: z.literal('pinhole'),
    hfovDeg: z.number().gt(0).lt(180),
    aspect: z.number().positive(),
    /**
     * Principal point and distortion of a calibrated camera (Bentley import, 15 Oct 2026), all
     * optional and read by nothing yet: `cx`, `cy` in pixels from the image's top-left corner;
     * `k1`, `k2`, `k3`, `p1`, `p2` in the OpenCV convention on normalised coordinates.
     */
    cx: z.number().optional(),
    cy: z.number().optional(),
    k1: z.number().optional(),
    k2: z.number().optional(),
    k3: z.number().optional(),
    p1: z.number().optional(),
    p2: z.number().optional(),
  }),
  z.object({
    model: z.literal('ftheta'),
    hfovDeg: z.number().gt(0).lte(360),
    aspect: z.number().positive(),
    k: z.array(z.number()).optional(),
  }),
]);

/**
 * Orientation bias of a video clip's camera against its flight log, in degrees, applied in the
 * camera frame after the logged orientation: `q = qLog * Ry(yaw) * Rx(pitch) * Rz(roll)` (three.js
 * camera axes: +X image right, +Y image up, looking down -Z). Positive pitch tilts the view up,
 * positive yaw turns it left, positive roll turns the camera counterclockwise about its view axis.
 * It soaks up gimbal and IMU errors of the log (calibrated against the model, BLD-3).
 */
export const CameraOrientation = z.object({
  yawDeg: z.number().min(-180).max(180),
  pitchDeg: z.number().min(-90).max(90),
  rollDeg: z.number().min(-180).max(180),
});

/** One drone pose. `t` is milliseconds since flight start; position in the project local frame. */
export const PoseSample = z.object({
  t: z.number().nonnegative(),
  pos: Vec3,
  q: Quat,
  gimbal: z.object({ pitch: z.number(), yaw: z.number(), roll: z.number() }).optional(),
});

export const FlightRef = z.object({ src: AssetRef, startUtcMs: z.number().int() });

export const AssetTag = z.object({
  node: z.string(),
  tag: z.string(),
  area: z.string().optional(),
});

/**
 * A place the person pinned on the site for a photo or a 360 (pinned media). The writer sets the
 * item's `pos` to `ground` plus `eyeM` up, a photo's `q` (level camera) or a 360's `headingDeg`
 * from `headingDeg`, and keeps the GPS place it replaced in `gps`. Not strict: a field a later
 * build adds does not refuse the item.
 */
export const MediaPin = z.object({
  /** The clicked surface point, in project-local metres. */
  ground: Vec3,
  /** Camera height above `ground`, metres. */
  eyeM: z.number().min(0).max(10).default(1.6),
  /** Compass heading of the view, degrees clockwise from grid north. */
  headingDeg: z.number().min(0).lt(360).optional(),
  /** The GPS place the pin replaced; Remove pin puts it back. */
  gps: z.object({ pos: Vec3, q: Quat.optional() }).optional(),
});

export const PhotoRef = z.object({
  id: Id,
  src: AssetRef,
  takenAt: IsoTime.optional(),
  pos: Vec3.optional(),
  q: Quat.optional(),
  lens: LensModel.optional(),
  pin: MediaPin.optional(),
  /**
   * True on the picture of a thermal camera that an import brought beside the ordinary picture of
   * the same view (29 Nov 2026): the third picture of a Flyability Inspector snapshot. It decides
   * the caption "Thermal"; it says nothing about temperatures in the file (the thermal analysis
   * finds those itself). Absent on every other photo and on a project imported before the field,
   * where the id ending in `-thermal` is read instead (`isThermalPhoto` in @aio/project).
   */
  thermal: z.boolean().optional(),
});

export const PanoRef = z.object({
  id: Id,
  src: AssetRef,
  /** Absent: a 360 with no GPS that is not placed yet ("Not placed"). */
  pos: Vec3.optional(),
  pin: MediaPin.optional(),
  headingDeg: z.number().default(0),
  /** Display name, "Pano 1, 2 ..." in capture order (drone panoramas). */
  name: z.string().min(1).max(120).optional(),
  /** ISO time of the sphere's first frame. */
  capturedAt: IsoTime.optional(),
  /** A stitched sphere's run; absent for a ready-made panorama. */
  stitch: PanoStitchState.optional(),
  /** The part of the sphere the image shows; absent: from the image size (or panoramas.json). */
  cov: PanoCov.optional(),
});

/**
 * Provenance of a layer Stratlas computed from other layers (M8): a change heat map, change
 * polygons, a cloud-to-cloud distance cloud or a deviation model (`change`), or a model built from
 * a procedural model (`model`), or a cleaned copy of a point cloud (`cleanup`: `source` is the
 * cleaned layer, `runId` the save job). For `change` and `model`, builds that do not know the field
 * show the layer as an ordinary one; a `cleanup` copy is refused by builds before 0.16 (this enum
 * is strict), so a project holding one needs 0.16 or later.
 */
export const LayerDerived = z
  .object({
    kind: z.enum(['change', 'model', 'cleanup']),
    /** Capture ids of the earlier and later date (change layers). */
    from: Id.optional(),
    to: Id.optional(),
    /** The change set (`change/<id>.json`) the layer belongs to. */
    changeId: Id.optional(),
    /** Pipeline job or in-app run that wrote it. */
    runId: z.string().min(1).max(128).optional(),
    /** Layers (or, for `model`, procedural models) it was computed from. */
    source: z.array(Id).optional(),
    /** A preview nobody accepted yet (model builder draft): left out of reports and packages. */
    draft: z.boolean().optional(),
  })
  .strict();

/**
 * One float scalar per point carried by a point cloud as a LAS 1.4 extra-bytes dimension (M8:
 * cloud-to-cloud distance, `dim: 'Distance'`, metres). `diverging` draws a symmetric ramp around 0.
 */
export const PointcloudScalar = z
  .object({
    dim: z.string().min(1).max(32),
    label: z.string().min(1),
    unit: z.string().max(16),
    range: z
      .tuple([z.number(), z.number()])
      .refine((r) => r[0] <= r[1], { message: 'A scalar range is [min, max].' }),
    diverging: z.boolean(),
  })
  .strict();

const base = {
  id: Id,
  name: z.string().min(1),
  visible: z.boolean().default(true),
  /**
   * The capture (survey date) the layer belongs to (M8). Wins over the naming rules of
   * data-conventions section 13; absent means "work it out from the names".
   */
  capture: Id.optional(),
  /** Set on layers Stratlas computed (change results, built models). */
  derived: LayerDerived.optional(),
  /** The space the layer is in (data-conventions section 40); absent means `main`. */
  space: Id.optional(),
};

const Opacity = z.number().min(0).max(1);

/**
 * How a `vector` layer draws on the map (and draped on the 3D ground): any of line, fill,
 * circle and label, optionally coloured by a numeric feature property with step stops.
 */
export const VectorStyle = z.object({
  line: z
    .object({
      color: HexColor,
      width: z.number().positive().default(1.5),
      opacity: Opacity.optional(),
      dash: z.array(z.number().nonnegative()).optional(),
    })
    .optional(),
  fill: z.object({ color: HexColor, opacity: Opacity.default(0.3) }).optional(),
  circle: z.object({ color: HexColor, radius: z.number().positive().default(4) }).optional(),
  /** A feature property shown as text at points (and along lines). */
  label: z.object({ field: z.string().min(1), size: z.number().positive().optional() }).optional(),
  /** Step colour ramp: the colour of the last stop at or below the value of `field`. */
  colorBy: z
    .object({
      field: z.string().min(1),
      stops: z
        .array(z.tuple([z.number(), HexColor]))
        .min(1)
        .refine((s) => s.every((x, i) => i === 0 || x[0] > (s[i - 1]?.[0] ?? -Infinity)), {
          message: 'Colour stops must be in ascending order',
        }),
    })
    .optional(),
  minZoom: z.number().min(0).max(24).optional(),
});

export const Layer = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('mesh'),
    ...base,
    src: AssetRef,
    transform: Mat4,
    tags: z.array(AssetTag).optional(),
    /** Where the model sits on the ground (`aio.georef/1`); mesh layers only. */
    georef: Georef.optional(),
    /** Whether the model is placed, still needs placing or is provisional; mesh layers only. */
    placement: Placement.optional(),
  }),
  z.object({
    kind: z.literal('pointcloud'),
    ...base,
    src: AssetRef,
    format: z.enum(['copc', 'potree2', 'kit-packed', 'png-packed']),
    pointCount: z.number().int().nonnegative().optional(),
    /** An extra per-point scalar the viewer can colour by (M8 change: `Distance`). */
    scalar: PointcloudScalar.optional(),
    /** Metres added to the file's heights (Z); never written into the file. Absent means 0. */
    heightOffsetM: z.number().min(-2000).max(2000).optional(),
  }),
  z.object({
    kind: z.literal('basemap'),
    ...base,
    pack: z.string().min(1),
    style: z.enum(['dark', 'light']),
  }),
  z.object({
    kind: z.literal('raster'),
    ...base,
    src: AssetRef,
    role: z.enum(['ortho', 'dsm', 'plan']),
    format: z.enum(['cog', 'pmtiles', 'kit-pyramid', 'image']),
    /** Model-frame corners for plain images: top-left, top-right, bottom-left. */
    corners: z.object({ tl: Vec3, tr: Vec3, bl: Vec3 }).optional(),
  }),
  z.object({
    kind: z.literal('video'),
    ...base,
    src: AssetRef,
    flight: FlightRef,
    lens: LensModel,
    offsetMs: z.number().default(0),
    /** Camera orientation bias against the flight log (calibration); none means zero. */
    orientation: CameraOrientation.optional(),
    /**
     * Camera position correction against the flight log, metres in the local frame (x east, y up,
     * z south), added to every logged position of the clip (calibration). Soaks up a wrong
     * altitude datum (barometric height from a take-off point that is not plant grade) and GPS
     * bias; none means zero.
     */
    positionOffsetM: Vec3.optional(),
    poster: AssetRef.optional(),
  }),
  z.object({ kind: z.literal('photos'), ...base, items: z.array(PhotoRef) }),
  z.object({ kind: z.literal('panoramas'), ...base, items: z.array(PanoRef) }),
  z.object({
    kind: z.literal('vector'),
    ...base,
    /** A GeoJSON FeatureCollection in lon/lat (WGS84). */
    src: AssetRef,
    format: z.literal('geojson'),
    style: VectorStyle.optional(),
  }),
  /**
   * A 360 video walk (`walks/<id>/`, data-conventions section 32; founder, 12 Oct 2026). Id
   * `walk-<walk id>`. `record` is its `walk.json`, `src` the equirectangular playback copy.
   * `path` appears once `walk.process` has run, `place` once it was placed, and `flight` (the
   * pose file, `aio.flight/1`) once a placement was saved. 0.10 and later keep it as an opaque
   * entry; 0.9 and older refuse the manifest.
   */
  z.object({
    kind: z.literal('walk'),
    ...base,
    record: AssetRef,
    src: AssetRef,
    poster: AssetRef.optional(),
    durationS: z.number().nonnegative(),
    path: WalkPathRefs.optional(),
    place: WalkCalibration.optional(),
    /**
     * Metres added to the walk's ground (its pins' heights) wherever it is drawn and in its pose
     * file; set by Drop to ground or typed in Properties. Absent means 0. On the layer, not in the
     * strict `place`, so an older build still reads the walk and drops only this field on save.
     */
    heightOffsetM: z.number().min(-2000).max(2000).optional(),
    flight: FlightRef.optional(),
  }),
  /**
   * The flight line of a confined-space drone flight (section 40): `src` is its pose file
   * (`aio.flight/1`), `flight` the Inspector flight id, `bootStartS` the flight's first sample
   * in seconds since boot (pose `t` runs in ms from it).
   */
  z.object({
    kind: z.literal('flightline'),
    ...base,
    src: AssetRef,
    flight: z.string().min(1),
    bootStartS: z.number().nonnegative(),
    color: HexColor.optional(),
  }),
  /**
   * Retired (11 Oct 2026): the delivered viewer is no longer shown. Kept so manifests and
   * packages written before then still parse; importers no longer write it.
   */
  z.object({
    kind: z.literal('legacy'),
    ...base,
    viewer: z.enum(['aik', 'volumetric', 'road', 'twin']),
    entry: AssetRef,
  }),
]);

export type LensModel = z.infer<typeof LensModel>;
export type CameraOrientation = z.infer<typeof CameraOrientation>;
export type PoseSample = z.infer<typeof PoseSample>;
export type FlightRef = z.infer<typeof FlightRef>;
export type MediaPin = z.infer<typeof MediaPin>;
export type MediaPinInput = z.input<typeof MediaPin>;
export type PhotoRef = z.infer<typeof PhotoRef>;
export type PanoRef = z.infer<typeof PanoRef>;
export type VectorStyle = z.infer<typeof VectorStyle>;
export type LayerDerived = z.infer<typeof LayerDerived>;
export type PointcloudScalar = z.infer<typeof PointcloudScalar>;
export type Layer = z.infer<typeof Layer>;
export type LayerKind = Layer['kind'];
export type WalkLayer = Extract<Layer, { kind: 'walk' }>;

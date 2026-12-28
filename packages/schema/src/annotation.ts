import { z } from 'zod';
import { AssetRef, Id, IsoTime, Vec2, Vec3, err, ok, type Result } from './common';
import { FieldValue } from './aiRequest';
import type { SeverityModel } from './severity';

// 2D geometry in image pixels (review-copy grid for photos, frame pixels for video).
export const Box = z.object({
  type: z.literal('box'),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
});
export const RotBox = z.object({
  type: z.literal('rotbox'),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  angleDeg: z.number(),
});
export const Polygon = z.object({ type: z.literal('polygon'), points: z.array(Vec2).min(3) });
export const Point2 = z.object({ type: z.literal('point'), x: z.number(), y: z.number() });
export const MaskRef = z.object({ type: z.literal('mask'), src: AssetRef });
export const ImageGeom = z.discriminatedUnion('type', [Box, RotBox, Polygon, Point2, MaskRef]);
export const FrameGeom = z.discriminatedUnion('type', [Box, Polygon]);

// 3D geometry in the project local frame (metres).
export const SurfacePoint = z.object({
  type: z.literal('spoint'),
  p: Vec3,
  n: Vec3,
  face: z.number().int().optional(),
});
export const SurfacePolyline = z.object({
  type: z.literal('spolyline'),
  points: z.array(Vec3).min(2),
});
export const SurfacePolygon = z.object({
  type: z.literal('spolygon'),
  points: z.array(Vec3).min(3),
});
export const SurfacePatch = z.object({
  type: z.literal('spatch'),
  src: AssetRef,
  center: Vec3.optional(),
});
export const MeshGeom = z.discriminatedUnion('type', [
  SurfacePoint,
  SurfacePolyline,
  SurfacePolygon,
  SurfacePatch,
]);

export const Point3 = z.object({ type: z.literal('point3'), p: Vec3 });
export const Box3 = z.object({ type: z.literal('box3'), min: Vec3, max: Vec3 });
export const Polygon3 = z.object({
  type: z.literal('polygon3'),
  points: z.array(Vec3).min(3),
  height: z.number().optional(),
});
export const PointSelection = z.object({
  type: z.literal('selection'),
  src: AssetRef,
  count: z.number().int().positive(),
  /** The octree depth the selection was cut at, so a later recut knows it is partial. */
  lod: z.number().int().nonnegative().optional(),
});
export const CloudGeom = z.discriminatedUnion('type', [Point3, Box3, Polygon3, PointSelection]);

export const SphericalPolygon = z.object({
  type: z.literal('sphpolygon'),
  /** [yawDeg, pitchDeg] pairs. */
  points: z.array(Vec2).min(3),
});

export const VideoKeyframe = z.object({ t: z.number().nonnegative(), geom: FrameGeom });

/**
 * The image or video sighting of the same issue that a 3D sighting was projected from (its
 * index in `sightings`): a placed area, or the automatic crossview pin (a mesh `spoint` with
 * `from`). Hand-placed sightings never carry it.
 */
export const ProjectedFrom = z.object({ sighting: z.number().int().nonnegative() }).strict();

export const Sighting = z.discriminatedUnion('on', [
  z.object({ on: z.literal('mesh'), layer: Id, geom: MeshGeom, from: ProjectedFrom.optional() }),
  z.object({
    on: z.literal('image'),
    layer: Id,
    photo: Id,
    geom: ImageGeom,
    /** Imported picture linked for evidence. Its compatibility box is not a defect outline. */
    evidenceOnly: z.literal(true).optional(),
    /** A user-drawn box on an imported image, distinct from old image-sized links. */
    drawn: z.literal(true).optional(),
    /** Inspector's text for this precise point, independent of the POI description. */
    inspectorLabel: z.string().optional(),
  }),
  z.object({
    on: z.literal('video'),
    layer: Id,
    track: z
      .array(VideoKeyframe)
      .min(1)
      .superRefine((track, ctx) => {
        for (let i = 1; i < track.length; i++) {
          const prev = track[i - 1];
          const cur = track[i];
          if (prev && cur && cur.t <= prev.t) {
            ctx.addIssue({
              code: 'custom',
              message: 'Video track keyframes must be in time order',
              path: [i, 't'],
            });
          }
        }
      }),
    range: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional(),
  }),
  z.object({
    on: z.literal('pointcloud'),
    layer: Id,
    geom: CloudGeom,
    from: ProjectedFrom.optional(),
  }),
  z.object({ on: z.literal('map'), layer: Id, geojson: z.record(z.string(), z.unknown()) }),
  z.object({ on: z.literal('pano'), layer: Id, pano: Id, geom: SphericalPolygon }),
]);

export const Measurement = z.object({
  kind: z.enum(['distance', 'height', 'area', 'angle']),
  value: z.number(),
  unit: z.enum(['m', 'm2', 'deg']),
});

export const IssueStatus = z.enum(['draft', 'reviewed', 'approved', 'closed']);

/** What an imported Flyability Inspector point of interest says about a finding. */
export const ExternalFinding = z.object({
  source: z.literal('flyability'),
  poi: z.string().min(1),
  snapshots: z.array(z.string().min(1)).min(1),
  flight: z.string().optional(),
  capturedAt: IsoTime.optional(),
  wallDistanceM: z.number().nullable(),
  hitDistanceM: z.number().nullable(),
  locationCheck: z.enum(['agrees', 'disagrees', 'no-hit', 'unchecked', 'moved']),
  /** Retained evidence differs from the latest import and needs another location review. */
  locationSourceChanged: z.boolean().optional(),
  locationSourceFingerprint: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  /** First imported location before a manual correction. Null means the scan had no hit.
   * Absent on untouched findings and on older manual edits whose origin is not known. */
  originalLocation: z
    .object({
      layer: Id,
      p: Vec3,
      locationCheck: z.enum(['agrees', 'disagrees', 'unchecked', 'no-hit']),
      hitDistanceM: z.number().nullable(),
    })
    .nullable()
    .optional(),
  /**
   * The moment of the flight's video the finding was taken at (29 Nov 2026): the video layer of
   * the flight's main camera and the second in it. Absent when no video of the flight was
   * imported, and on every finding of an older import.
   */
  video: z.object({ layer: Id, t: z.number().nonnegative() }).optional(),
});

/** Inspector review is separate from the imported observation and formal approval. */
export const InspectionReviewKind = z.enum([
  'draft',
  'unrated',
  'missing-photo',
  'unplaced',
  'unchecked',
  'conflict',
  'moved',
  'video',
]);
export const InspectionReviewDecision = z.object({
  kind: InspectionReviewKind,
  outcome: z.enum(['verified', 'deferred']),
  reason: z.string().trim().min(1).max(1000),
  subject: z.string().min(1).max(512),
  at: IsoTime,
});
/** Local maintenance references and optional scene view, tied to the pin it was saved for. */
export const InspectionLocator = z.object({
  component: z.string().trim().max(160).optional(),
  landmark: z.string().trim().max(160).optional(),
  station: z.string().trim().max(160).optional(),
  view: z
    .object({
      eye: Vec3,
      target: Vec3,
      position: Vec3,
      layer: Id,
      fov: z.number().positive().lt(180).optional(),
    })
    .refine(
      ({ eye, target }) =>
        Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]) > 1e-6,
      'The camera must face a target.',
    )
    .optional(),
});
export type InspectionLocator = z.infer<typeof InspectionLocator>;

export const InspectionReview = z
  .object({
    /** A POI without a decision is an observation, even when Inspector supplied a grade. */
    classification: z.enum(['reference', 'observation', 'confirmed']).optional(),
    confirmationSource: z.enum(['inspector', 'quadrion']).optional(),
    locator: InspectionLocator.optional(),
    /** Ordered, lead first. An absent list uses the source snapshot and its variants. */
    photos: z
      .array(z.object({ layer: Id, photo: Id }))
      .min(1)
      .max(12)
      .refine(
        (rows) => new Set(rows.map((p) => JSON.stringify([p.layer, p.photo]))).size === rows.length,
        'Select each photo only once.',
      )
      .optional(),
    action: z.string().max(2000).optional(),
    measurementId: Id.regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/).optional(),
    /** Explicit photographic context for the saved geometry. Never inferred from the lead photo. */
    measurementPhoto: z.object({ layer: Id, photo: Id }).optional(),
    decisions: z
      .array(InspectionReviewDecision)
      .max(8)
      .refine(
        (rows) => new Set(rows.map((d) => d.kind)).size === rows.length,
        'Keep one decision per review kind.',
      )
      .optional(),
  })
  .refine(
    (review) => !review.measurementPhoto || !!review.measurementId,
    'A measurement picture needs a linked measurement.',
  );
export type InspectionReviewKind = z.infer<typeof InspectionReviewKind>;
export type InspectionReviewDecision = z.infer<typeof InspectionReviewDecision>;
export type InspectionReview = z.infer<typeof InspectionReview>;

export const Issue = z.object({
  id: Id,
  code: z.string().regex(/^[A-Z]{1,3}\d{2,4}$/, 'Issue code must look like F01 or D012'),
  classId: Id,
  severityModelId: Id,
  severity: z.union([z.number().int(), z.literal('uncertain')]),
  status: IssueStatus,
  title: z.string().min(1),
  note: z.string(),
  author: z.string().min(1),
  createdAt: IsoTime,
  updatedAt: IsoTime,
  sightings: z.array(Sighting).min(1),
  measurements: z.array(Measurement).optional(),
  source: z.enum(['human', 'agent', 'import']),
  // ---- change across dates (M8); all optional ----
  /** The capture (survey date) the issue was seen on; absent: from its sightings' layers. */
  capture: Id.optional(),
  /** The same defect on several dates shares a track id (written when a person confirms a match). */
  track: Id.optional(),
  /**
   * The capture on which a person confirmed the defect gone. Change detection only proposes
   * "resolved"; the status becomes `closed` with this field only after a person confirms.
   */
  resolvedIn: Id.optional(),
  /** Values a custom analytics request read (29 Oct 2026); absent on older issues. */
  fields: z.array(FieldValue).max(14).optional(),
  /** The Flyability Inspector point this finding was imported from; absent otherwise. */
  external: ExternalFinding.optional(),
  inspectionReview: InspectionReview.optional(),
  /**
   * The space the issue belongs to (29 Nov 2026), written by an import and when an issue is made
   * in a space. Read only when none of the sightings' layers is left (`spaceOfIssue`); absent on
   * older issues, which follow their layers.
   */
  space: Id.optional(),
});

export type ImageGeom = z.infer<typeof ImageGeom>;
export type FrameGeom = z.infer<typeof FrameGeom>;
export type MeshGeom = z.infer<typeof MeshGeom>;
export type CloudGeom = z.infer<typeof CloudGeom>;
export type Sighting = z.infer<typeof Sighting>;
export type IssueStatus = z.infer<typeof IssueStatus>;
export type ExternalFinding = z.infer<typeof ExternalFinding>;
export type Issue = z.infer<typeof Issue>;

/**
 * The sightings `keep` says yes to, with every `from` pointing at the same sighting in the new
 * order; a `from` whose sighting went is dropped.
 */
export function keepSightings(
  sightings: readonly Sighting[],
  keep: (s: Sighting, i: number) => boolean,
): Sighting[] {
  const moved = new Map<number, number>();
  const kept: Sighting[] = [];
  sightings.forEach((s, i) => {
    if (!keep(s, i)) return;
    moved.set(i, kept.length);
    kept.push(s);
  });
  return kept.map((s) => {
    if (s.on !== 'mesh' && s.on !== 'pointcloud') return s;
    const f = s.from;
    if (!f) return s;
    const to = moved.get(f.sighting);
    if (to !== undefined) return { ...s, from: { sighting: to } };
    const copy = { ...s };
    delete copy.from;
    return copy;
  });
}

/**
 * Older Inspector imports used the image extent as the photo link. Some of these
 * rectangles were dragged, or nudged by a few pixels at the bottom-right handle.
 * Only test imported frames against the decoded image, never the thumbnail size.
 */
export function isInspectorFrame(geom: ImageGeom, width: number, height: number): boolean {
  if (geom.type !== 'box' || width <= 0 || height <= 0) return false;
  if (geom.w === width && geom.h === height) return true;
  return (
    geom.x === 0 &&
    geom.y === 0 &&
    (geom.w > width || geom.h > height) &&
    Math.abs(geom.w - width) <= width * 0.002 &&
    Math.abs(geom.h - height) <= height * 0.002
  );
}

/** Check an issue's severity against the severity model it names. */
export function validateIssueAgainstModel(issue: Issue, model: SeverityModel): Result<Issue> {
  if (issue.severity === 'uncertain') {
    return model.uncertain
      ? ok(issue)
      : err(`Issue ${issue.code}: severity uncertain is not in model "${model.name}"`);
  }
  const found = model.levels.some((l) => l.value === issue.severity);
  return found
    ? ok(issue)
    : err(`Issue ${issue.code}: severity ${issue.severity} is not in model "${model.name}"`);
}

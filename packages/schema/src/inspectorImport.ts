import { z } from 'zod';
import { Id, IsoTime } from './common';

const Count = z.number().int().nonnegative();

/**
 * Where the smaller copy of a flight video stands: `waiting` (not made yet), `ready` (it plays),
 * `failed` (it could not be made), `gone` (the original is no longer where the export was),
 * `space` (refused: the project's drive has too little free room).
 */
export const InspectorVideoState = z.enum(['waiting', 'ready', 'failed', 'gone', 'space']);
export type InspectorVideoState = z.infer<typeof InspectorVideoState>;

/**
 * What one import of a Flyability Inspector inspection brought into its space and what it left
 * out (29 Nov 2026). `flyability.import` writes it on the space (`Space.source.summary`) when it
 * ends, and a later import of the same inspection replaces it. The picker counts the same things
 * before the import (`InspectorScan`), so the two can be compared.
 */
export const InspectorImportSummary = z.object({
  /** When the import ended. */
  at: IsoTime,
  /** Point clouds: one per flight that has one, and the merged one (0 or 1). */
  clouds: z.object({ flights: Count, merged: Count }),
  flightLines: Count,
  /** The flights read, in the export's order, with their date and duration when it has them. */
  flights: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string(),
        startedAt: IsoTime.optional(),
        durationS: z.number().nonnegative().optional(),
      }),
    )
    .max(1000)
    .optional(),
  /**
   * The findings the space holds after the import: `unrated` have no severity from the export,
   * `unplaced` have no point on the point cloud, `differ` are those whose location check says
   * `disagrees`: the point cloud lies nearer than the drone's own distance reading. The other
   * findings are not thereby checked (a shorter or missing reading proves nothing), so no count
   * here says how many agree.
   */
  findings: z.object({ total: Count, unrated: Count, unplaced: Count, differ: Count }),
  /** The pictures brought, by kind: the original, the annotated one and the thermal original. */
  pictures: z.object({ original: Count, annotated: Count, thermal: Count }),
  /**
   * The flight videos brought: main camera and thermal items, the size of the files they were
   * read from, and the flights whose video was not found. Absent: the import brought no video
   * (an older pack, or the person left them out).
   */
  videos: z
    .object({
      main: Count,
      thermal: Count,
      bytes: Count,
      missing: Count,
      /**
       * The smaller copy of each item (29 Nov 2026, decision F4), written by the import as
       * `waiting` and then by `flyability.videos` as each copy ends. `layer` is the id of the
       * video layer the copy becomes; the layer is in the manifest only once the copy is
       * `ready`. Absent on a summary of an older pack.
       */
      copies: z
        .array(
          z.object({
            flight: z.string().min(1),
            kind: z.enum(['main', 'thermal']),
            layer: Id,
            state: InspectorVideoState,
          }),
        )
        .max(2000)
        .optional(),
      /**
       * The import left the videos out, but copies an earlier import made still stand (30 Nov
       * 2026): `copies` then lists only those kept, all `ready`, each with its layer.
       */
      leftOut: z.boolean().optional(),
    })
    .optional(),
  /** What the export holds for this inspection and the import did not bring, by count. */
  leftOut: z.object({
    /**
     * Points of interest no snapshot names. A point of interest names its asset, not an
     * inspection, so this is a count of the EXPORT: the same number on every space of one export,
     * shown once and never added up across them.
     */
    poisWithoutSnapshot: Count,
    /** The picture as the inspector adjusted it: it repeats the original. */
    adjustedPictures: Count,
    /** The extra camera frame of a snapshot: it repeats the original. */
    cameraFrames: Count,
    thumbnails: Count,
    /** Snapshots without a usable camera pose: their findings have no place. */
    invalidPoses: Count,
  }),
});
export type InspectorImportSummary = z.infer<typeof InspectorImportSummary>;

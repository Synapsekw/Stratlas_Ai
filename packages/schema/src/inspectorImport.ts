import { z } from 'zod';
import { IsoTime } from './common';

const Count = z.number().int().nonnegative();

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
   * `unplaced` have no point on the point cloud, `differ` are those whose point lies at another
   * distance than the drone's own reading.
   */
  findings: z.object({ total: Count, unrated: Count, unplaced: Count, differ: Count }),
  /** The pictures brought, by kind: the original, the annotated one and the thermal original. */
  pictures: z.object({ original: Count, annotated: Count, thermal: Count }),
  /**
   * The flight videos brought: main camera and thermal items, the size of the files they were
   * read from, and the flights whose video was not found. Absent: the import brought no video
   * (an older pack, or the person left them out).
   */
  videos: z.object({ main: Count, thermal: Count, bytes: Count, missing: Count }).optional(),
  /** What the export holds for this inspection and the import did not bring, by count. */
  leftOut: z.object({
    /** Points of interest no snapshot names. */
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

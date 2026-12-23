import type { InspectionPhoto, ReportRow } from '@aio/project/export';
import {
  MEASUREMENTS_FILE,
  MeasurementsFile,
  type Issue,
  type ProjectManifest,
  type SurveyMeasurement,
} from '@aio/schema';
import { assetUrl } from '@aio/workspace';
import { videoMoment } from '../flyability/videoAt';
import { inspectionFiles, probeInspectionVideo } from '../inspectionReview/availability';
import { linkedMeasurementText } from '../inspectionReview/measurement';
import { prepareInspection } from './reviewPrint';

/** Fit the whole camera frame, including edge annotations, without stretching portrait photos. */
async function fullPhoto(projectId: string, pick: InspectionPhoto): Promise<string | null> {
  if (!pick.item) return null;
  const response = await fetch(assetUrl(projectId, pick.item.src));
  if (!response.ok) return null;
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1100 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.82);
    });
    return blob ? URL.createObjectURL(blob) : null;
  } finally {
    bitmap.close();
  }
}

async function readMeasurements(projectId: string): Promise<SurveyMeasurement[]> {
  try {
    const response = await fetch(assetUrl(projectId, { path: MEASUREMENTS_FILE }));
    if (!response.ok) return [];
    const file = MeasurementsFile.safeParse(await response.json());
    return file.success ? file.data.measurements : [];
  } catch {
    return [];
  }
}

/** Probe the report's scope once. A missing file or measurement remains visible in print. */
export async function inspectionLoader(
  projectId: string,
  manifest: ProjectManifest,
  issues: readonly Issue[],
  saved?: readonly SurveyMeasurement[],
) {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const files = await inspectionFiles(projectId, manifest, issues);
  const measurements =
    saved ??
    (issues.some((i) => i.inspectionReview?.measurementId)
      ? await readMeasurements(projectId)
      : []);
  return async (row: ReportRow) => {
    const issue = byId.get(row.id);
    if (!issue || !row.inspectionPhotos) return undefined;
    const videoAvailable = issue.external?.video
      ? !files.unavailableVideos.has(issue.id)
      : videoMoment(manifest, issue, null)?.state === 'nomoment' &&
        (await probeInspectionVideo(projectId, manifest, issue));
    return prepareInspection(manifest, issue, row, {
      photo: (pick) => fullPhoto(projectId, pick),
      missingPhotos: files.missingPhotos.has(issue.id),
      videoAvailable,
      measurement: linkedMeasurementText(issue, manifest, measurements),
    });
  };
}

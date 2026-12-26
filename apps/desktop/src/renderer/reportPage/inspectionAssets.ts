import { photoMarkColor } from '@aio/annotate/photo';
import { verifiedIssues, type InspectionPhoto, type ReportRow } from '@aio/project/export';
import {
  DEFAULT_SPACE_ID,
  isLocalSpace,
  MEASUREMENTS_FILE,
  SURVEY_SETTINGS_FILE,
  SurveySettings,
  MeasurementsFile,
  type Issue,
  type ProjectManifest,
  type SurveyMeasurement,
} from '@aio/schema';
import { assetUrl } from '@aio/workspace';
import { videoMoment } from '../flyability/videoAt';
import { inspectionFiles, probeInspectionVideo } from '../inspectionReview/availability';
import { linkedMeasurementText } from '../inspectionReview/measurement';
import { noViewLine, wantedIds } from './layout';
import { deliveryScope, issuedMeasurements } from './delivery';
import { prepareInspection, type InspectionViews } from './reviewPrint';
import { drawInspectionMarks, inspectionOutlines } from './photoMarks';
import type { Snapshotter } from './snapshots';

/** Fit the whole camera frame, including edge annotations, without stretching portrait photos. */
async function fullPhoto(
  projectId: string,
  pick: InspectionPhoto,
  issue: Issue,
  color: string,
): Promise<string | null> {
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
    const outlines = inspectionOutlines(issue, pick, bitmap.width, bitmap.height);
    drawInspectionMarks(
      g,
      outlines,
      bitmap.width,
      bitmap.height,
      photoMarkColor(issue.severity, color),
    );
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.82);
    });
    return blob ? URL.createObjectURL(blob) : null;
  } finally {
    bitmap.close();
  }
}

/** Validate against the whole saved revision before reducing either the issue or measurement list. */
export async function loadPrintScope(
  projectId: string,
  params: URLSearchParams,
  manifest: ProjectManifest,
  saved: Issue[],
) {
  const issues = await verifiedIssues(saved, wantedIds(params), params.get('revision'));
  const linked = params.has('delivery')
    ? issuedMeasurements(
        manifest,
        issues,
        issues.some((i) => i.inspectionReview?.measurementId)
          ? await readMeasurements(projectId)
          : [],
      )
    : undefined;
  return { ...deliveryScope(params, manifest, issues, linked), linked };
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

async function readDisplaySettings(projectId: string) {
  try {
    const response = await fetch(assetUrl(projectId, { path: SURVEY_SETTINGS_FILE }));
    if (!response.ok) return undefined;
    const parsed = SurveySettings.safeParse(await response.json());
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

type Locator = Pick<Snapshotter, 'locate'>;

/** A failed drawing never takes the finding's photos and assessment out of the report. */
async function locationViews(
  manifest: ProjectManifest,
  issue: Issue,
  row: ReportRow,
  snap: Locator | null,
): Promise<InspectionViews> {
  const empty = { overview: null, detail: null, mode: 'none', path: false } as const;
  if (!snap?.locate) {
    const unavailable = noViewLine(manifest, row.space ?? DEFAULT_SPACE_ID);
    return unavailable ? { ...empty, unavailable } : empty;
  }
  try {
    const v = await snap.locate(issue, row.position, row.severityColor);
    const detail =
      row.position && v.detail && v.mode !== 'none' ? URL.createObjectURL(v.detail) : null;
    return {
      overview: v.overview ? URL.createObjectURL(v.overview) : null,
      detail,
      mode: detail ? v.mode : 'none',
      path: !!v.overview && v.path,
    };
  } catch (error) {
    console.warn(`Report: location views of ${row.code}`, error);
    return empty;
  }
}

/** Probe the report's scope once. A missing file or measurement remains visible in print. */
export async function inspectionLoader(
  projectId: string,
  manifest: ProjectManifest,
  issues: readonly Issue[],
  saved?: readonly SurveyMeasurement[],
  checked?: Awaited<ReturnType<typeof inspectionFiles>>,
) {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const files = checked ?? (await inspectionFiles(projectId, manifest, issues));
  const measurements =
    saved ??
    (issues.some((i) => i.inspectionReview?.measurementId)
      ? await readMeasurements(projectId)
      : []);
  const settings = measurements.length ? await readDisplaySettings(projectId) : undefined;
  return async (row: ReportRow, snap: Locator | null = null) => {
    const issue = byId.get(row.id);
    if (!issue || !row.inspectionPhotos) return undefined;
    const videoAvailable = issue.external?.video
      ? !files.unavailableVideos.has(issue.id)
      : videoMoment(manifest, issue, null)?.state === 'nomoment' &&
        (await probeInspectionVideo(projectId, manifest, issue));
    const print = await prepareInspection(manifest, issue, row, {
      photo: (pick) => fullPhoto(projectId, pick, issue, row.severityColor),
      missingPhotos: files.missingPhotos.has(issue.id),
      videoAvailable,
      measurement: linkedMeasurementText(issue, manifest, measurements, settings),
    });
    if (issue.external && isLocalSpace(manifest, row.space ?? DEFAULT_SPACE_ID))
      print.views = await locationViews(manifest, issue, row, snap);
    return print;
  };
}

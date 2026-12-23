import {
  defaultSurveySettings,
  spaceOfIssue,
  spaceOfLayer,
  spaceOfMeasurement,
  type Issue,
  type ProjectManifest,
  type SurveyMeasurement,
} from '@aio/schema';
import { effectiveUnits, formatRow, primaryRow } from '@aio/survey';

export function measurementBelongs(
  measurement: SurveyMeasurement,
  issue: Issue,
  manifest: ProjectManifest,
): boolean {
  const space = spaceOfIssue(manifest, issue);
  if (spaceOfMeasurement(measurement, manifest) !== space) return false;
  if (!measurement.source) return true;
  const layer = manifest.layers.find((l) => l.id === measurement.source?.layer);
  return !!layer && spaceOfLayer(layer, manifest) === space;
}

/** The same 3D length, area or other primary readout as the drawing tool. */
export function measurementText(measurement: SurveyMeasurement): string {
  const row = primaryRow(measurement, { localAxes: true });
  if (row?.value == null || !Number.isFinite(row.value)) return measurement.label;
  const { units, precision } = defaultSurveySettings();
  return (
    measurement.label +
    ' · ' +
    row.label +
    ' ' +
    formatRow(row, effectiveUnits(units, measurement.units), precision)
  );
}

export function linkedMeasurementText(
  issue: Issue,
  manifest: ProjectManifest,
  measurements: readonly SurveyMeasurement[],
): string | null {
  const id = issue.inspectionReview?.measurementId;
  const found = id && measurements.find((m) => m.id === id);
  return found && measurementBelongs(found, issue, manifest) ? measurementText(found) : null;
}

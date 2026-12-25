import {
  defaultSurveySettings,
  spaceOfIssue,
  spaceOfLayer,
  spaceOfMeasurement,
  type Issue,
  type ProjectManifest,
  type SurveyMeasurement,
  type SurveySettings,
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
export function measurementText(
  measurement: SurveyMeasurement,
  settings: SurveySettings = defaultSurveySettings(),
): string {
  const row = primaryRow(measurement, { localAxes: true });
  if (row?.value == null || !Number.isFinite(row.value)) return measurement.label;
  const { units, precision, locale, angles } = settings;
  return (
    measurement.label +
    ' · ' +
    row.label +
    ' ' +
    formatRow(row, effectiveUnits(units, measurement.units), precision, locale, angles)
  );
}

export function linkedMeasurementText(
  issue: Issue,
  manifest: ProjectManifest,
  measurements: readonly SurveyMeasurement[],
  settings?: SurveySettings,
): string | null {
  const id = issue.inspectionReview?.measurementId;
  if (!id) return null;
  const found = measurements.filter((m) => m.id === id && measurementBelongs(m, issue, manifest));
  return found.length === 1 && found[0] ? measurementText(found[0], settings) : null;
}

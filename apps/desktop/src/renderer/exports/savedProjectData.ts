import { changeStore } from '@aio/change';
import type { Res } from '../bridge';
import {
  captureMeasurementSave,
  flushMeasurementSave,
  verifyMeasurementSave,
} from './savedMeasurements';

/** The request is fixed before a native dialog or any asynchronous save. */
export function captureProjectData(projectId: string) {
  const changes = changeStore.getState().captureSaveRevision(projectId);
  if (!changes.ok) return changes;
  return {
    ok: true as const,
    value: { measurements: captureMeasurementSave(projectId), changes: changes.value },
  };
}
export type ProjectDataRevision = Extract<
  ReturnType<typeof captureProjectData>,
  { ok: true }
>['value'];

export function verifyProjectData(token: ProjectDataRevision): string | null {
  const measurement = verifyMeasurementSave(token.measurements);
  if (measurement) return measurement;
  const changes = changeStore.getState().verifySaved(token.changes);
  return changes.ok ? null : changes.error;
}

export async function flushProjectData(token: ProjectDataRevision): Promise<
  Res<{
    measurementRevision: string;
    changeRevisions: { path: string; revision: string }[];
  }>
> {
  const measurements = await flushMeasurementSave(token.measurements);
  if (!measurements.ok) return measurements;
  const changes = await changeStore.getState().flushSaves(token.changes);
  if (!changes.ok) return changes;
  const changeRevisions = [...changes.revisions];
  const error = verifyProjectData(token);
  return error
    ? { ok: false, error }
    : { ok: true, value: { measurementRevision: measurements.value, changeRevisions } };
}

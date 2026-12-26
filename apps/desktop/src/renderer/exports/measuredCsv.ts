/**
 * Save a CSV of the measurements' figures as they are on screen (volume and tonnes over time).
 * The figures and densities it prints must be the saved ones, so it goes through the same check
 * as every other measured output: a failed or unfinished save of the measurements or the site
 * materials refuses the file, and so does an edit made while the save dialog was open.
 */
import { workspace } from '@aio/workspace';
import { bridge } from '../shell';
import {
  captureMeasurementSave,
  flushMeasurementSave,
  verifyMeasurementSave,
} from './savedMeasurements';

/** The path written, or null when the person cancels; throws a sentence when it was not saved. */
export async function saveMeasuredCsv(defaultName: string, data: string): Promise<string | null> {
  const project = workspace.getState().project;
  if (!project) throw new Error('No project is open.');
  const token = captureMeasurementSave(project.id);
  const refused = verifyMeasurementSave(token);
  if (refused !== null) throw new Error(refused);
  const asked = await bridge.call('dialog:savePath', {
    defaultName,
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (!asked.ok) throw new Error(asked.error);
  if (asked.value.error) throw new Error(asked.value.error);
  const outPath = asked.value.path;
  if (!outPath) return null;
  const saved = await flushMeasurementSave(token);
  if (!saved.ok) throw new Error(saved.error);
  const r = await bridge.call('dialog:saveFile', {
    defaultName,
    data,
    outPath,
    measurementSource: { projectId: project.id, revision: saved.value },
  });
  if (!r.ok) throw new Error(r.error);
  if (r.value.error) throw new Error(r.value.error);
  return r.value.path;
}

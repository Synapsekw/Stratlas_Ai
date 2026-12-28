import type { IpcResponse } from '@aio/schema';
import type { Res } from '../../bridge';
import { bridge } from '../../shell';
import {
  captureMeasurementSave,
  flushMeasurementSave,
  verifyMeasurementSave,
} from '../../exports/savedMeasurements';

/**
 * A preview never turns measurement editing into Autosave: a person's unsaved edits refuse. Only
 * figures the app worked out itself are saved on the way. That save changes the measurements'
 * state, which asks for a new preview: `wanted` stops this one before its (long) model request.
 */
export async function savedVolumetricModel(
  projectId: string,
  compareWith: string | null,
  wanted: () => boolean = () => true,
): Promise<Res<IpcResponse<'report:volumetricModel'>>> {
  const token = captureMeasurementSave(projectId);
  const saved = await flushMeasurementSave(token, false);
  if (!saved.ok) return saved;
  if (!wanted()) return { ok: false, error: 'A newer preview replaced this one.' };
  const result = await bridge.call('report:volumetricModel', {
    projectId,
    measurementRevision: saved.value,
    ...(compareWith !== null ? { compareWith } : {}),
  });
  const changed = verifyMeasurementSave(token);
  return changed ? { ok: false, error: changed } : result;
}

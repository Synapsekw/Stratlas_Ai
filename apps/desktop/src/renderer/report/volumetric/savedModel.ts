import type { IpcResponse } from '@aio/schema';
import type { Res } from '../../bridge';
import { bridge } from '../../shell';
import {
  captureMeasurementSave,
  flushMeasurementSave,
  verifyMeasurementSave,
} from '../../exports/savedMeasurements';

/** A preview never turns measurement editing into Autosave. It waits for Save or refuses. */
export async function savedVolumetricModel(
  projectId: string,
  compareWith: string | null,
): Promise<Res<IpcResponse<'report:volumetricModel'>>> {
  const token = captureMeasurementSave(projectId);
  const saved = await flushMeasurementSave(token, false);
  if (!saved.ok) return saved;
  const result = await bridge.call('report:volumetricModel', {
    projectId,
    measurementRevision: saved.value,
    ...(compareWith !== null ? { compareWith } : {}),
  });
  const changed = verifyMeasurementSave(token);
  return changed ? { ok: false, error: changed } : result;
}

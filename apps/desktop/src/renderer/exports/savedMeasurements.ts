import { MeasurementsFile } from '@aio/schema';
import { workspace } from '@aio/workspace';
import type { Res } from '../bridge';
import { bridge } from '../shell';
import { isDirty, measureStore, saveMeasurements, writesSettled } from '../survey/measureStore';
import { materialsSaveGeneration, materialsSaveProblem } from '../survey/volumes/materialsSave';

const changed = 'The project or measurements changed. Check the measurements and export again.';

/** The measurements without what the app works out itself (`setComputedResults`, the dates). */
const inputsOnly = (file: MeasurementsFile): string =>
  JSON.stringify({
    ...file,
    measurements: file.measurements.map((m) => ({ ...m, results: null, series: null })),
  });

/**
 * Whether a person's edits wait for Save. Figures that arrive while a save is in flight differ
 * from the file that save wrote, so `isDirty` alone would take them for an edit.
 */
export function hasPersonEdits(state: Parameters<typeof isDirty>[0]): boolean {
  return (
    isDirty(state) &&
    inputsOnly(state.file) !== inputsOnly(JSON.parse(state.savedText) as MeasurementsFile)
  );
}

function measurementEvidence(file: MeasurementsFile): string {
  const parsed = MeasurementsFile.parse(file);
  // Loading an old file may add an unwritten empty conversion marker; it changes no measurement.
  if (parsed.kitPilesConverted?.length === 0) delete parsed.kitPilesConverted;
  return JSON.stringify(parsed);
}

/** Capture before opening a dialog or awaiting any other store's writes. */
export function captureMeasurementSave(projectId: string) {
  const project = workspace.getState().project;
  const state = measureStore.getState();
  const loaded = state.projectId === projectId;
  return {
    projectId,
    project,
    loaded,
    file: loaded ? state.file : null,
    stateProject: state.projectId,
    // tonnes come from the site materials, saved in a file of their own
    settings: loaded ? state.settings : null,
    materials: materialsSaveGeneration(projectId),
  };
}
export type MeasurementSaveRevision = ReturnType<typeof captureMeasurementSave>;

export function verifyMeasurementSave(token: MeasurementSaveRevision): string | null {
  const state = measureStore.getState();
  const materials = materialsSaveProblem(token.projectId);
  if (materials !== null) return materials;
  if (
    workspace.getState().project !== token.project ||
    token.project?.id !== token.projectId ||
    state.projectId !== token.stateProject ||
    token.materials !== materialsSaveGeneration(token.projectId) ||
    (token.loaded && (state.file !== token.file || state.settings !== token.settings))
  )
    return changed;
  if (token.loaded && state.status !== 'ready')
    return 'Measurements are not ready. Wait for them to load successfully and export again.';
  return null;
}

/**
 * Save the requested editor revision, then verify the file actually read from disk. With
 * `persistEdits` off a person's unsaved edits refuse; figures the app worked out are still saved,
 * and a read-only project is read as it is on disk.
 */
export async function flushMeasurementSave(
  token: MeasurementSaveRevision,
  persistEdits = true,
): Promise<Res<string>> {
  const fail = (error: string): Res<string> => ({ ok: false, error });
  try {
    let problem = verifyMeasurementSave(token);
    if (problem) return fail(problem);
    await writesSettled(token.projectId);
    problem = verifyMeasurementSave(token);
    if (problem) return fail(problem);
    const state = measureStore.getState();
    const unwritten = token.loaded && (isDirty(state) || state.resultsUnwritten);
    if (unwritten && (persistEdits || !state.readOnly)) {
      if (!persistEdits && hasPersonEdits(state))
        return fail('Save the measurements before previewing the report.');
      if (state.readOnly || !(await saveMeasurements()))
        return fail(
          `Could not save measurements. ${measureStore.getState().message ?? 'Save them and try again.'}`,
        );
    }
    problem = verifyMeasurementSave(token);
    if (problem) return fail(problem);
    const read = await bridge.call('survey:readMeasurements', {
      projectId: token.projectId,
      verificationOnly: true,
    });
    if (!read.ok) return fail(read.error);
    if (!read.value.ok) return fail(read.value.error);
    problem = verifyMeasurementSave(token);
    if (problem) return fail(problem);
    if (
      token.file &&
      !state.readOnly &&
      measurementEvidence(read.value.file) !== measurementEvidence(token.file)
    )
      return fail(
        'The saved measurements differ from the requested measurements. Save and export again.',
      );
    if (!read.value.revision)
      return fail('The saved measurement revision could not be verified. Try again.');
    return { ok: true, value: read.value.revision };
  } catch (error) {
    return fail(
      `Could not save measurements: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

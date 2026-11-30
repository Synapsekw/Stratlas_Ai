import { takenSpaceNames, type InspectorMission, type InspectorScan } from '@aio/schema';
import { t, toast } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { builder } from '../builder/state';
import { bridge } from '../shell';
import {
  flatScan,
  folderName,
  initialChoice,
  mergeMissions,
  missionOfScan,
  missionRequest,
  toggleChamber,
  toggleFlight,
  toggleInspection,
  toggleVideos,
  type Choice,
  type PickerMission,
} from './pickerModel';

export { isInspectorUiOn } from './flag';

interface PickerState {
  /**
   * The folder being chosen from (an export or a folder of exports; the first of several dropped
   * together); null while closed.
   */
  path: string | null;
  /** The folders are being read: the picker is open and says so, with nothing to tick yet. */
  reading: boolean;
  /** Every export found; null when the picker was opened on one bare scan (tests). */
  mission?: PickerMission | null;
  /** All the exports' inspections as one scan (the per-inspection ticks). */
  scan: InspectorScan | null;
  choice: Choice | null;
  /** The names of the spaces the project already has: a new space gets none of them. */
  taken: readonly string[];
}

const CLOSED: PickerState = {
  path: null,
  reading: false,
  mission: null,
  scan: null,
  choice: null,
  taken: [],
};

/** The mission the picker shows: the one scanned, or the bare scan as a mission of one. */
export function pickerMission(
  s: Pick<PickerState, 'path' | 'mission' | 'scan'>,
): PickerMission | null {
  if (s.mission) return s.mission;
  return s.path !== null && s.scan ? missionOfScan(s.path, s.scan) : null;
}

export const picker = createStore<PickerState>(() => CLOSED);
export const usePicker = <T>(select: (s: PickerState) => T): T => useStore(picker, select);

/** The latest request wins: a scan that comes back after a newer open or a close is dropped. */
let ticket = 0;

/** One folder however it was written, so the same folder dropped twice is read once. */
const sameFolder = (p: string) =>
  p
    .replace(/[\\/]+/g, '/')
    .replace(/\/$/, '')
    .toLowerCase();

/**
 * Read the folder, or every folder of several dropped together, for exports and open ONE picker
 * on all that was found. The picker opens at once and says it is reading; a large export takes a
 * while. A folder with no export says so in the picker with a hint (among several: it is listed
 * as skipped). A read that fails says so: alone it closes the picker, among several the rest is
 * still offered and the notice names the folders that could not be read. Exports without any
 * inspection say so in a notice.
 */
export async function openInspectorPicker(from: string | readonly string[]): Promise<void> {
  const seen = new Set<string>();
  const paths = (typeof from === 'string' ? [from] : from).filter((p) => {
    const key = sameFolder(p);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const first = paths[0];
  if (first === undefined) return;
  const mine = ++ticket;
  const project = workspace.getState().project;
  // the names a new space must differ from, by the one rule of the import (`takenSpaceNames`)
  const taken = project ? takenSpaceNames(project.manifest) : [];
  picker.setState({ ...CLOSED, path: first, reading: true });
  const found: { path: string; mission: InspectorMission }[] = [];
  const failed: { path: string; detail: string }[] = [];
  // one after the other: the folders often sit on one slow drive
  for (const path of paths) {
    let detail: string;
    try {
      const r = await bridge.call('builder:inspectorScan', {
        projectId: project?.id ?? null,
        path,
      });
      if (mine !== ticket) return;
      if (r.ok && r.value.ok) {
        found.push({ path, mission: r.value.mission });
        continue;
      }
      detail = !r.ok ? r.error : r.value.ok ? '' : r.value.error;
    } catch (e) {
      if (mine !== ticket) return;
      detail = e instanceof Error ? e.message : String(e);
    }
    failed.push({ path, detail });
  }
  if (failed.length > 0) {
    // alone: the reason main gave; among several: which folders, then the first reason
    const detail =
      paths.length === 1
        ? (failed[0]?.detail ?? '')
        : [failed.map((f) => folderName(f.path)).join(', '), failed[0]?.detail ?? '']
            .filter((x) => x !== '')
            .join(': ');
    toast(t('fly.picker.scanFailed'), {
      tone: 'error',
      ...(detail ? { detail } : {}),
      testId: 'inspector-scan-failed',
    });
  }
  if (found.length === 0) {
    picker.setState(CLOSED);
    return;
  }
  const mission = mergeMissions(found);
  const scan = flatScan(mission);
  if (mission.exports.length > 0 && scan.inspections.length === 0) {
    picker.setState(CLOSED);
    toast(t('fly.picker.none'), { tone: 'warn', testId: 'inspector-none' });
    return;
  }
  picker.setState({
    path: first,
    reading: false,
    mission,
    scan,
    choice: initialChoice(scan),
    taken,
  });
}

/**
 * Inspector exports dropped into an open project without a choice (`builder/state.ts` hands over
 * every one of them, in drop order): one picker lists them all, each as a space named after its
 * folder, as a folder of exports is listed. None is left for a second drop.
 */
export async function openDroppedExports(paths: readonly string[]): Promise<void> {
  await openInspectorPicker(paths);
}

export function closeInspectorPicker(): void {
  ticket++;
  picker.setState(CLOSED);
}

export function toggleInspectionTick(id: string): void {
  const { scan, choice } = picker.getState();
  if (scan && choice) picker.setState({ choice: toggleInspection(choice, scan, id) });
}

/** An export's tick: all its inspections on, or off. */
export function toggleChamberTick(path: string): void {
  const s = picker.getState();
  const e = pickerMission(s)?.exports.find((x) => x.path === path);
  if (e && s.choice) picker.setState({ choice: toggleChamber(s.choice, e.scan) });
}

export function toggleFlightTick(inspectionId: string, flightId: string): void {
  const { scan, choice } = picker.getState();
  if (scan && choice)
    picker.setState({ choice: toggleFlight(choice, scan, inspectionId, flightId) });
}

/** The flight videos of an inspection: brought, or left out. */
export function toggleVideosTick(inspectionId: string): void {
  const { choice } = picker.getState();
  if (choice) picker.setState({ choice: toggleVideos(choice, inspectionId) });
}

/** Send the choice to the import and close the picker; the import runs and reports as any other. */
export async function confirmInspectorPicker(): Promise<void> {
  const state = picker.getState();
  const mission = pickerMission(state);
  if (state.reading || !mission || !state.choice) return;
  const request = missionRequest(state.choice, mission, state.taken);
  if (request === null) return;
  closeInspectorPicker();
  try {
    // the ticked exports' own folders: each becomes its own job, one after the other
    await builder.getState().importFiles(request.paths, undefined, {
      inspector: request.inspector,
    });
  } catch (e) {
    toast(t('fly.picker.importFailed'), {
      tone: 'error',
      detail: e instanceof Error ? e.message : String(e),
      testId: 'inspector-import-failed',
    });
  }
}

import { getActiveScene } from '@aio/engine';
import { normaliseSamples } from '@aio/geo';
import { isLocalFrame, isLocalSpace, spaceOfIssue } from '@aio/schema';
import type { Issue, Layer, PoseSample, ProjectManifest, Sighting, Vec2 } from '@aio/schema';
import { assetUrl, workspace } from '@aio/workspace';
import { useSyncExternalStore } from 'react';
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { CameraSources } from './crossview/camera';
import { createDeriver } from './crossview/derive';
import { shiftOfManifest, sightingInDateFrame } from './model/dateFrame';
import { createIssueEditor, type EditorState, type IssueEditor } from './model/editor';
import { createIssueSaver, ipcWriteIssues } from './model/persist';
import { issueCameraTarget, type IssueCameraContext } from './model/issueCamera';

// ---- cross-view caches (filled by the viewers) ----

const flights = new Map<string, readonly PoseSample[]>();
const sizes = new Map<string, Vec2>();
const sizeKey = (layer: string, photo: string | null) => `${layer}\u0000${photo ?? ''}`;

/** Seam for the video stream: hand over the flight poses of a video layer once loaded. */
export function setFlightPoses(layerId: string, samples: readonly PoseSample[]): void {
  flights.set(layerId, samples);
}

export function getFlightPoses(layerId: string): readonly PoseSample[] | null {
  return flights.get(layerId) ?? null;
}

/** Fetch `aio.flight/1` poses for a video layer (once) when nobody has provided them. */
export async function loadFlightPoses(
  projectId: string,
  layer: Extract<Layer, { kind: 'video' }>,
): Promise<readonly PoseSample[] | null> {
  const known = flights.get(layer.id);
  if (known) return known;
  try {
    const res = await fetch(assetUrl(projectId, layer.flight.src));
    if (!res.ok) return null;
    const json = (await res.json()) as { samples?: PoseSample[] };
    if (!Array.isArray(json.samples)) return null;
    const samples = normaliseSamples(json.samples);
    flights.set(layer.id, samples);
    return samples;
  } catch {
    return null;
  }
}

/** Remember the pixel size of a photo (or a video frame when `photoId` is null). */
export function rememberImageSize(layerId: string, photoId: string | null, size: Vec2): void {
  sizes.set(sizeKey(layerId, photoId), size);
}

/** The pixel size remembered for a photo (or a video frame when `photoId` is null). */
export function imageSizeOf(layerId: string, photoId: string | null): Vec2 | null {
  return sizes.get(sizeKey(layerId, photoId)) ?? null;
}

/** Cameras of the open project's photos and frames, for projecting their shapes. */
export const cameraSources: CameraSources = {
  layers: () => workspace.getState().project?.manifest.layers ?? [],
  flight: getFlightPoses,
  imageSize: imageSizeOf,
  orientation: () => workspace.getState().orientation,
  shiftOf: (layerId) => shiftOfManifest(workspace.getState().project?.manifest)(layerId),
};

// ---- the app-wide issue editor ----

export const issueSaver = createIssueSaver({ write: ipcWriteIssues, delayMs: 600 });

/** Read-only while the open project is a customer package (player mode): no tools, no edits. */
const readOnlyStore = createStore<{ readOnly: boolean }>()(() => ({ readOnly: false }));

/** The shell switches this on when a read-only package opens and off when it closes. */
export function setAnnotateReadOnly(on: boolean): void {
  readOnlyStore.setState({ readOnly: on });
  if (on) annotateUi.setState({ pending: null, meshTool: null, attachToSelected: false });
}

export function isAnnotateReadOnly(): boolean {
  return readOnlyStore.getState().readOnly;
}

export function useAnnotateReadOnly(): boolean {
  return useStore(readOnlyStore, (s) => s.readOnly);
}

/**
 * M9 integration: who the names on issues are. Issue chips and the register show initials (the
 * team's, else derived from the name) with the name as tooltip; under a team approval policy the
 * status buttons leave approving to the Approvals panel.
 */
export interface AnnotationPeople {
  /** Display name to initials (members of the open project and this person). */
  initials: Readonly<Record<string, string>>;
  /** The open project has a team approval policy: approving goes through approvals. */
  teamPolicy: boolean;
}

const peopleStore = createStore<AnnotationPeople>()(() => ({ initials: {}, teamPolicy: false }));

export function setAnnotationPeople(people: AnnotationPeople): void {
  peopleStore.setState(people);
}

/** Initials from a name: first letters of the first and last words (any script), up to 2. */
export function initialsFromName(name: string): string {
  const words = name
    .trim()
    .split(/[\s._-]+/u)
    .map((w) => /\p{L}/u.exec(w)?.[0] ?? '')
    .filter(Boolean);
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  return picked.join('').toLocaleUpperCase() || '?';
}

/** The initials shown for an author name. */
export function useAuthorInitials(): (name: string) => string {
  const map = useStore(peopleStore, (s) => s.initials);
  return (name: string) => map[name] ?? initialsFromName(name);
}

export function useTeamPolicy(): boolean {
  return useStore(peopleStore, (s) => s.teamPolicy);
}

/** Actions the app adds to the issue list's right-click menu (it owns what they do). */
export interface IssueListActions {
  /** "Place on model...": the ids of the issues right-clicked (the checked ones, else one). */
  placeOnModel?: (ids: readonly string[]) => void;
  /** Opens the app's own menu for the right-clicked issues; when set it replaces the built-in one. */
  issueMenu?: (at: { x: number; y: number }, ids: readonly string[], clicked: string) => void;
}

const listActions = createStore<IssueListActions>()(() => ({}));

/** Set the issue list actions; returns a function that removes them. */
export function setIssueListActions(actions: IssueListActions): () => void {
  listActions.setState(actions, true);
  return () => {
    if (listActions.getState() === actions) listActions.setState({}, true);
  };
}

/** The issue list actions set now (outside React). */
export function getIssueListActions(): IssueListActions {
  return listActions.getState();
}

export function useIssueListActions(): IssueListActions {
  return useStore(listActions, (s) => s);
}

let author = 'user';
/** Name written into new issues and the audit trail (the shell sets it from Settings). */
export function setAnnotationAuthor(name: string): void {
  author = name.trim() || 'user';
}

export const issueEditor: IssueEditor = createIssueEditor({
  store: workspace,
  saver: issueSaver,
  author: () => author,
  readOnly: isAnnotateReadOnly,
  derive: createDeriver({
    ...cameraSources,
    scene: () => getActiveScene(),
    isLocalLayer: (id) => {
      const m = workspace.getState().project?.manifest;
      const layer = m?.layers.find((l) => l.id === id);
      return !!m && !!layer && isLocalFrame(m, layer);
    },
  }),
});

export function useIssueEditorState(): EditorState {
  return useSyncExternalStore(
    (l) => issueEditor.subscribe(l),
    () => issueEditor.state,
    () => issueEditor.state,
  );
}

type CameraContextReader = (issue: Issue) => IssueCameraContext | null;
let readCameraContext: CameraContextReader | undefined;

/** The desktop owns the active space and the photo currently shown beside the scene. */
export function setIssueCameraContext(read: CameraContextReader): () => void {
  readCameraContext = read;
  return () => {
    if (readCameraContext === read) readCameraContext = undefined;
  };
}

/** Select an issue everywhere and fly the 3D view to its best sighting in this space. */
export function focusIssue(issue: Issue): void {
  const ws = workspace.getState();
  const m = ws.project?.manifest;
  if (!m) return;
  const spaceId = spaceOfIssue(m, issue);
  const context = readCameraContext ? readCameraContext(issue) : { spaceId };
  if (context?.spaceId !== spaceId) return;
  const target = issueCameraTarget(m, issue, ws.orientation, context);
  ws.select({ kind: 'issue', id: issue.id });
  if (target) ws.flyTo(target);
  else if (!isLocalSpace(m, spaceId))
    ws.flyTo({ kind: 'selection', selection: { kind: 'issue', id: issue.id } });
}

// ---- annotation UI state shared by the viewers ----

export type ImageTool = 'select' | 'box' | 'rotbox' | 'polygon' | 'point';
export type MeshTool = 'point' | 'polyline' | 'polygon';

export interface PendingSighting {
  sighting: Sighting;
  /** Client-pixel position for the class and severity popover. */
  at?: { x: number; y: number };
}

export interface AnnotateUiState {
  imageTool: ImageTool;
  meshTool: MeshTool | null;
  pending: PendingSighting | null;
  /** When true, new sightings join the selected issue instead of creating one. */
  attachToSelected: boolean;
  lastClassId: string | null;
  lastSeverity: Issue['severity'] | null;
}

export const annotateUi = createStore<AnnotateUiState>()(() => ({
  imageTool: 'select',
  meshTool: null,
  pending: null,
  attachToSelected: false,
  lastClassId: null,
  lastSeverity: null,
}));

export function useAnnotateUi<T>(selector: (s: AnnotateUiState) => T): T {
  return useStore(annotateUi, selector);
}

export type PhotoRotateAnswer =
  { ok: true; issues: Issue[]; manifest?: ProjectManifest } | { ok: false; error: string };

type PhotoRotator = (layerId: string, photoId: string) => Promise<PhotoRotateAnswer>;

let photoRotator: PhotoRotator | null = null;

/** The desktop app registers the call that turns a photo on disk. Null outside the app. */
export function setPhotoRotator(fn: PhotoRotator | null): void {
  photoRotator = fn;
}

export async function rotatePhoto(layerId: string, photoId: string): Promise<PhotoRotateAnswer> {
  if (!photoRotator) return { ok: false, error: 'Rotate is not available.' };
  const { project, openSeq } = workspace.getState();
  if (!project) return { ok: false, error: 'No project is open.' };
  const result = await photoRotator(layerId, photoId);
  const current = workspace.getState();
  if (current.openSeq !== openSeq || current.project?.id !== project.id) {
    return {
      ok: false,
      error:
        'The project changed while the photo was turning. Reopen it to see the saved rotation.',
    };
  }
  if (result.ok) {
    if (result.manifest) current.replaceManifest(result.manifest);
    workspace.setState((state) =>
      state.openSeq === openSeq && state.project?.id === project.id
        ? { issues: result.issues }
        : {},
    );
  }
  return result;
}

/**
 * A tool finished a shape. Attach it to the selected issue (when that mode is on) or open the
 * class and severity picker for a new issue. A shape picked on a lined-up date is kept in the
 * date's own frame (its shift taken off), so it moves with the date.
 */
export function beginSighting(picked: Sighting, at?: { x: number; y: number }): void {
  if (isAnnotateReadOnly()) return;
  const ws = workspace.getState();
  const sighting = sightingInDateFrame(picked, ws.project?.manifest);
  const sel = ws.selection;
  if (annotateUi.getState().attachToSelected && sel?.kind === 'issue') {
    issueEditor.addSighting(sel.id, sighting);
    return;
  }
  annotateUi.setState({ pending: at ? { sighting, at } : { sighting } });
}

export function cancelSighting(): void {
  annotateUi.setState({ pending: null });
}

/** Create the issue for the pending sighting and select it. */
export function confirmSighting(classId: string, severity: Issue['severity']): string | null {
  const pending = annotateUi.getState().pending;
  if (!pending) return null;
  const r = issueEditor.create({ sighting: pending.sighting, classId, severity });
  if (!r.ok) return r.error;
  annotateUi.setState({ pending: null, lastClassId: classId, lastSeverity: severity });
  workspace.getState().select({ kind: 'issue', id: r.value.id });
  return null;
}

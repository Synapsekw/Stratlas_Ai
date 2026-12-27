/**
 * Evidence beside the 3D view: an issue picked in the 3D scene (its pin, its code label, or a row
 * of a count badge's list) also turns the stage to Split with the 3D view on one side and the
 * issue's photo on the other (the Photos pane, stepping through the issue's photos, its boxes
 * and masks drawn). Without a photo the Video pane opens at the sighting time; with nothing to
 * look at, only the card opens. The layout the person had is kept: closing the evidence (the x in
 * the pane, or Esc) puts the stage mode and the split sides back.
 *
 * On by default; the card has a switch to turn it off, remembered on this machine.
 */
import { issueCameraTarget, setIssueCameraContext, type IssueCameraContext } from '@aio/annotate';
import { isLocalSpace, spaceOfIssue, type Issue } from '@aio/schema';
import { activeSpace, activeSpaceNow } from '../spaces/activeSpace';
import { outsideHeld } from '../spaces/outsideHeld';
import { isShortcut } from '@aio/ui';
import { workspace, type OpenProject } from '@aio/workspace';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { shell } from '../shell';
import type { StageMode } from '../store';
import { paneOptions, resolveSplit, type SplitPref } from '../workspace/splitModel';
import { stagePrefs } from '../workspace/stagePrefs';
import {
  evidenceKind,
  evidenceStart,
  issueEvidence,
  photoEvidence,
  splitWithEvidence,
  type EvidenceKind,
} from './model';
import { lightbox } from './state';

export interface EvidenceOpen {
  projectId: string;
  spaceId: string;
  issueId: string;
  kind: EvidenceKind;
  /** Index into the issue's photos. */
  index: number;
  /** The layout before the evidence opened (split absent: the default sides). */
  restore: { mode: StageMode; split: SplitPref | undefined };
}

const KEY = 'stratlas.evidenceSplit';

function readEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export const evidence = createStore<{ enabled: boolean; open: EvidenceOpen | null }>(() => ({
  enabled: readEnabled(),
  open: null,
}));

export function useEvidence<T>(
  selector: (s: { enabled: boolean; open: EvidenceOpen | null }) => T,
): T {
  return useStore(evidence, selector);
}

export function setEvidenceEnabled(on: boolean): void {
  evidence.setState({ enabled: on });
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // blocked storage: the choice holds for this run only
  }
}

/** Only a photo still open on this finding, in this project and room, can steer the view. */
export function issueCameraContext(
  project: OpenProject,
  issue: Issue,
  spaceId: string,
  open: EvidenceOpen | null,
): IssueCameraContext {
  if (
    open?.kind !== 'photo' ||
    open.projectId !== project.id ||
    open.spaceId !== spaceId ||
    open.issueId !== issue.id
  )
    return { spaceId };
  const photos = photoEvidence(issueEvidence(project.manifest, issue, spaceId));
  return { spaceId, photo: photos[Math.min(open.index, photos.length - 1)] };
}

/** F and the matching tool refocus a local finding without reselecting it or reopening evidence. */
export function flyToSceneSelection(): void {
  const ws = workspace.getState();
  const { project, selection } = ws;
  if (!selection) return;
  const spaceId = activeSpaceNow();
  if (
    selection.kind !== 'issue' ||
    !project ||
    !spaceId ||
    !isLocalSpace(project.manifest, spaceId)
  ) {
    ws.flyTo({ kind: 'selection', selection });
    return;
  }
  const issue = ws.issues.find((i) => i.id === selection.id);
  if (!issue) return;
  const context = issueCameraContext(project, issue, spaceId, evidence.getState().open);
  const target = issueCameraTarget(project.manifest, issue, ws.orientation, context);
  if (target) ws.flyTo(target);
}

/** Open (or move) the evidence of an issue beside the 3D view. Returns false when it has none. */
export function openEvidence(issueId: string, refocus = true): boolean {
  const ws = workspace.getState();
  const project = ws.project;
  const issue = ws.issues.find((i) => i.id === issueId);
  if (!project || !issue) return false;
  const spaceId = activeSpaceNow();
  if (spaceId === null || spaceId !== spaceOfIssue(project.manifest, issue)) return false;
  const list = issueEvidence(project.manifest, issue, spaceId);
  const kind = evidenceKind(project.manifest, issue, list);
  const open = evidence.getState().open;
  if (!kind) {
    if (open) closeEvidence();
    return false;
  }
  const sh = shell.getState();
  const saved = stagePrefs.getState().byProject[project.id]?.split;
  const restore =
    open?.projectId === project.id ? open.restore : { mode: sh.stageMode, split: saved };
  const sides = resolveSplit(saved, paneOptions(project.manifest.layers, 1));
  // two survey dates side by side (compare): the evidence replaces the comparison
  const compared = saved !== undefined && saved.left === saved.right;
  const target = issueCameraTarget(project.manifest, issue, ws.orientation, { spaceId });
  const source = target?.inspection;
  const index = source
    ? photoEvidence(list).findIndex((e) => e.layer === source.layer && e.photo === source.photo)
    : -1;
  stagePrefs.getState().update(project.id, { split: splitWithEvidence(sides, kind, compared) });
  evidence.setState({
    open: {
      projectId: project.id,
      spaceId,
      issueId,
      kind,
      index: index < 0 ? evidenceStart(project.manifest, issue, list) : index,
      restore,
    },
  });
  if (sh.stageMode !== 'split') sh.setStageMode('split');
  if (kind === 'video') {
    const clip = list.find((e) => e.kind === 'video');
    if (clip?.src) {
      ws.setActiveClip(clip.layer);
      ws.setTime(clip.atMs);
    }
  }
  if (refocus && target) ws.flyTo(target);
  return true;
}

/** Put the stage back as it was before the evidence opened. */
export function closeEvidence(restoreMode = true): void {
  const open = evidence.getState().open;
  if (!open) return;
  evidence.setState({ open: null });
  stagePrefs.getState().update(open.projectId, { split: open.restore.split });
  if (restoreMode && shell.getState().stageMode !== open.restore.mode)
    shell.getState().setStageMode(open.restore.mode);
}

/** The person chose the split sides themselves: their choice stands, nothing is put back. */
export function dropEvidence(): void {
  if (evidence.getState().open) evidence.setState({ open: null });
}

export function stepEvidence(dir: 1 | -1, count: number): void {
  const open = evidence.getState().open;
  if (!open || count < 2) return;
  evidence.setState({ open: { ...open, index: (open.index + dir + count) % count } });
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/**
 * Esc closes the evidence; leaving the split or the project drops it (the sides go back).
 * Returns an unsubscribe function.
 */
export function startEvidenceSplit(): () => void {
  const stopCamera = setIssueCameraContext((issue) => {
    const project = workspace.getState().project;
    const spaceId = activeSpaceNow();
    return project && spaceId
      ? issueCameraContext(project, issue, spaceId, evidence.getState().open)
      : null;
  });
  const onKey = (e: KeyboardEvent) => {
    if (!isShortcut('scene.escape', e) || e.defaultPrevented || isTyping(e.target)) return;
    if (!evidence.getState().open || lightbox.getState().state) return;
    if (shell.getState().screen !== 'scene' || shell.getState().scanFocus) return;
    e.preventDefault();
    closeEvidence();
  };
  window.addEventListener('keydown', onKey);
  const stopShell = shell.subscribe((s, prev) => {
    if (s.stageMode !== prev.stageMode && s.stageMode !== 'split') closeEvidence(false);
    // The register can change the selection while Scene is parked. Returning does
    // not fire another selection event. Keep the photo index for the same issue
    // and leave any camera request made by the caller (e.g. Show view) intact.
    if (s.screen !== 'scene' || prev.screen === 'scene') return;
    const open = evidence.getState().open;
    if (!open) return;
    const { selection } = workspace.getState();
    if (selection?.kind === 'issue' && selection.id === open.issueId) return;
    if (selection?.kind !== 'issue' || !openEvidence(selection.id, false)) closeEvidence();
  });
  const checkSpace = () => {
    const open = evidence.getState().open;
    const ws = workspace.getState();
    const project = ws.project;
    if (!open || project?.id !== open.projectId) return;
    const issue = ws.issues.find((i) => i.id === open.issueId);
    const room = activeSpaceNow();
    if (!issue || spaceOfIssue(project.manifest, issue) !== room) {
      closeEvidence();
      if (ws.selection?.kind === 'issue' && ws.selection.id === open.issueId) ws.select(null);
      return;
    }
    if (room !== open.spaceId) {
      closeEvidence();
      return;
    }
    const list = issueEvidence(project.manifest, issue, room);
    if (
      !list.some((e) => e.kind === open.kind && (e.kind !== 'video' || e.layer === ws.activeClip))
    )
      closeEvidence();
  };
  const stopSpace = activeSpace().subscribe(checkSpace);
  const stopOutside = outsideHeld.subscribe(checkSpace);
  const stopWs = workspace.subscribe((s, prev) => {
    if (s.project === prev.project && s.issues === prev.issues && s.activeClip === prev.activeClip)
      return;
    if (evidence.getState().open?.projectId !== s.project?.id) closeEvidence(false);
    else checkSpace();
  });
  return () => {
    stopCamera();
    window.removeEventListener('keydown', onKey);
    stopShell();
    stopWs();
    stopSpace();
    stopOutside();
  };
}

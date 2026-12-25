/**
 * App state around the issue card: when it opens, and the full-size photo viewer (lightbox).
 *
 * Every place that picks an issue (a pin or count badge in 3D, a map marker, a timeline mark, a
 * register row, a detection's issue link) selects it in the workspace; this module turns a newly
 * selected issue into "open the card": the right panel unfolds and its context switches to the
 * selection. Arrow-key stepping through a list (the register, the road defects) keeps that list
 * on screen, so the keyboard does not lose its place.
 */
import type { Selection, Workspace } from '@aio/workspace';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { lightboxReducer, type LightboxAction, type LightboxState } from './model';

/** Keys that move through a list without opening what they land on. */
const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'j', 'k']);

export function isListNavKey(key: string): boolean {
  return NAV_KEYS.has(key);
}

/**
 * Should a selection change open the card? Only for a newly selected issue, and not while the
 * keyboard steps through an issue list.
 */
export function opensCard(
  prev: Selection | null,
  next: Selection | null,
  steppingList: boolean,
): boolean {
  if (next?.kind !== 'issue') return false;
  if (prev?.kind === 'issue' && prev.id === next.id) return false;
  return !steppingList;
}

/** Bumped each time the card should come to the front (panels switch to their selection tab). */
export const cardFocus = createStore<{ seq: number; id: string | null }>(() => ({
  seq: 0,
  id: null,
}));

export function useCardFocusSeq(): number {
  return useStore(cardFocus, (s) => s.seq);
}

export interface CardOpen {
  id: string;
  /** Picked in the 3D view, including keyboard confirmation in the pin list. */
  fromScene: boolean;
}

/**
 * Watch the selection and open the card for each newly picked issue (`onOpen`: unfold the right
 * panel, and open the evidence beside the 3D view when it was picked there). Returns an
 * unsubscribe function.
 */
export function startCardFocus(
  ws: StoreApi<Workspace>,
  onOpen: (open: CardOpen) => void,
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  let stepping = false;
  let scenePick: 'chooser' | 'scene' | null = null;
  const within = (t: EventTarget | null, selector: string) =>
    (t as { closest?: (s: string) => unknown } | null)?.closest?.(selector) != null;
  const onKey = (e: Event) => {
    const key = (e as KeyboardEvent).key;
    stepping = isListNavKey(key) && within(e.target, '[data-issue-list]');
    scenePick =
      (key === 'Enter' || key === ' ') && within(e.target, '.ann-cluster-list') ? 'chooser' : null;
  };
  const onPointer = (e: Event) => {
    stepping = false;
    scenePick = within(e.target, '.ann-cluster-list')
      ? 'chooser'
      : within(e.target, '.pane-3d')
        ? 'scene'
        : null;
  };
  target.addEventListener('keydown', onKey, true);
  target.addEventListener('pointerdown', onPointer, true);
  const unsub = ws.subscribe((s, prev) => {
    if (s.selection === prev.selection) return;
    if (s.selection?.kind !== 'issue') return;
    // A chooser confirmation also opens evidence for the already highlighted pin.
    const pick = scenePick;
    scenePick = null;
    if (pick !== 'chooser' && !opensCard(prev.selection, s.selection, stepping)) return;
    const id = s.selection.id;
    cardFocus.setState((c) => ({ seq: c.seq + 1, id }));
    onOpen({ id, fromScene: pick !== null });
  });
  return () => {
    unsub();
    target.removeEventListener('keydown', onKey, true);
    target.removeEventListener('pointerdown', onPointer, true);
  };
}

// ---- lightbox ----

export const lightbox = createStore<{ state: LightboxState | null }>(() => ({ state: null }));

/** Where focus returns when the lightbox closes. */
let opener: HTMLElement | null = null;

export function useLightbox(): LightboxState | null {
  return useStore(lightbox, (s) => s.state);
}

export function lightboxDispatch(a: LightboxAction): void {
  if (a.type === 'open') {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  lightbox.setState((s) => ({ state: lightboxReducer(s.state, a) }));
  if (a.type === 'close') {
    const back = opener;
    opener = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }
}

export function openLightbox(issueId: string, index: number, spaceId?: string): void {
  lightboxDispatch({ type: 'open', issueId, index, ...(spaceId !== undefined && { spaceId }) });
}

// ---- issue edit state ----

/**
 * Open edit forms, one token per card instance. "Editing" means an edit form is open: not focus
 * (clicking the viewport would blur it with text unsaved) and not dirty text (not reported). While
 * any form is open the workbench never takes the front from the issue.
 */
export const issueEdit = createStore<{ open: readonly string[] }>(() => ({ open: [] }));

/** Report an open edit form for `token`; call the returned function when it closes. */
export function beginIssueEdit(token: string): () => void {
  issueEdit.setState((s) => ({ open: [...s.open, token] }));
  return () => {
    issueEdit.setState((s) => {
      const at = s.open.indexOf(token);
      return at < 0 ? s : { open: s.open.filter((_, i) => i !== at) };
    });
  };
}

export function clearIssueEditing(): void {
  issueEdit.setState({ open: [] });
}

export function isIssueEditing(): boolean {
  return issueEdit.getState().open.length > 0;
}

export function useIssueEditing(): boolean {
  return useStore(issueEdit, (s) => s.open.length > 0);
}

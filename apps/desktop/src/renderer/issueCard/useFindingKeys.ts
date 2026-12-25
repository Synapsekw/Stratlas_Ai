import { matchShortcut } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { useEffect, type RefObject } from 'react';
import { isTyping } from '../keys';
import { shell } from '../shell';
import { spaceBusy } from '../spaces/switchGuard';
import { isIssueEditing } from './state';
import type { CardPlace } from './IssueCard';

// The grid has its own J/K behaviour. Only the card's own previous and next buttons
// let you keep stepping after a click. Other focused controls keep their keys.
function ownsKeys(target: EventTarget | null): boolean {
  if (isTyping(target)) return true;
  if (!(target instanceof Element)) return false;
  if (target.closest('.ic-h button[aria-keyshortcuts]')) return false;
  return !!target.closest(
    'button, a[href], summary, video, [data-video-window], .vwin, [data-issue-list], ' +
      '[role="button"], [role="toolbar"], [role="checkbox"], [role="switch"], [role="separator"], ' +
      '[role="tree"], [role="grid"], [role="listbox"], [role="slider"], [role="tablist"], [role="combobox"]',
  );
}

/** Follow the open card's order and camera action, after focused widgets have had their turn. */
export function useFindingKeys(
  place: CardPlace,
  issueId: string,
  body: RefObject<HTMLElement | null>,
  step: ((dir: 1 | -1) => void) | null,
): void {
  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing) return;
      const action = matchShortcut('finding', e);
      if (!action || ownsKeys(e.target)) return;
      const sh = shell.getState();
      if (sh.screen !== place || sh.paletteOpen) return;
      // A folded sidebar can still be mounted while its drawer shows the same card.
      const panel = body.current;
      if (!panel || panel.closest('[inert], [hidden], [aria-hidden="true"]')) return;
      if ('checkVisibility' in panel && !panel.checkVisibility()) return;
      const selection = workspace.getState().selection;
      if (selection?.kind !== 'issue' || selection.id !== issueId) return;
      if (spaceBusy() || isIssueEditing()) return;
      // Video annotation takes K for a keyframe even when focus has left its window.
      if (
        document.querySelector(
          '[aria-modal="true"], dialog[open], [role="dialog"]:not([aria-modal="false"]), ' +
            '[role="alertdialog"], [role="menu"], .surface-pop, .ann-video [aria-pressed="true"]',
        )
      )
        return;
      e.preventDefault();
      step(action === 'finding.next' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [place, issueId, body, step]);
}

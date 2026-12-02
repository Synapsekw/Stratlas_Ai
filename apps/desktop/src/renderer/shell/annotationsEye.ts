import { pinDisplay, usePinDisplay, type PinDisplayState } from '@aio/annotate';
import type { AnnotationRow, AnnotationsEye } from '@aio/ui';

const BOTH: Readonly<Record<AnnotationRow, true>> = { issues: true, drafts: true };

/**
 * The eyes of the sidebar's Annotations rows and heading. They are no layers, so the layer eyes
 * cannot hide them: the Issues row switches the issue pins that are no drafts, the Drafts row the
 * drafts, the heading both (`pinDisplay.hiddenStatus`, remembered on this computer). With the pins
 * off (the pins tool, its key, Hide pins) both rows read hidden.
 */
export function annotationsHidden(
  d: Pick<PinDisplayState, 'filter' | 'hiddenStatus'>,
): Partial<Record<AnnotationRow, true>> {
  return d.filter === 'off' ? BOTH : d.hiddenStatus;
}

/** Show or hide these rows' issues in 3D. */
export function setAnnotationsShown(
  rows: readonly AnnotationRow[],
  visible: boolean,
  display: typeof pinDisplay = pinDisplay,
): void {
  display.getState().setStatusShown(rows, visible);
}

/** What the dataset tree needs for the Annotations eyes. */
export function useAnnotationsEye(): AnnotationsEye {
  const filter = usePinDisplay((s) => s.filter);
  const hiddenStatus = usePinDisplay((s) => s.hiddenStatus);
  const hidden = annotationsHidden({ filter, hiddenStatus });
  return {
    hidden,
    onSet: (rows, visible) => {
      setAnnotationsShown(rows, visible);
    },
  };
}

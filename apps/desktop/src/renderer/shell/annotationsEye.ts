import { pinDisplay, usePinDisplay } from '@aio/annotate';

/**
 * The eye of the sidebar's Annotations group and of its Issues and Drafts rows. They are no
 * layers, so the layer eyes cannot hide them; this is the issue pins' switch (the same one as the
 * pins tool, its key and the group's Hide pins): off hides every issue pin, area and code label in
 * 3D, on brings back the filter that last showed them.
 */
export function setIssuePinsShown(shown: boolean, display: typeof pinDisplay = pinDisplay): void {
  const s = display.getState();
  if ((s.filter !== 'off') !== shown) s.togglePins();
}

/** What the dataset tree needs for that eye: whether the pins show, and the switch. */
export function useAnnotationsEye(): { shown: boolean; onToggle: (visible: boolean) => void } {
  const shown = usePinDisplay((s) => s.filter !== 'off');
  return {
    shown,
    onToggle: (visible) => {
      setIssuePinsShown(visible);
    },
  };
}

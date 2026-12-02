import { createPinDisplay } from '@aio/annotate';
import { describe, expect, it } from 'vitest';
import { annotationsHidden, setAnnotationsShown } from './annotationsEye';

describe('the Annotations eyes switch drafts and the other issues apart', () => {
  it('each row hides its own kind; the heading both; the rows read hidden with the pins off', () => {
    const display = createPinDisplay(null);
    setAnnotationsShown(['drafts'], false, display);
    expect(annotationsHidden(display.getState())).toEqual({ drafts: true });
    setAnnotationsShown(['issues'], false, display);
    expect(annotationsHidden(display.getState())).toEqual({ issues: true, drafts: true });
    setAnnotationsShown(['issues', 'drafts'], true, display);
    expect(annotationsHidden(display.getState())).toEqual({});
    display.getState().togglePins();
    expect(annotationsHidden(display.getState())).toEqual({ issues: true, drafts: true });
  });

  it('showing the drafts while the pins are off brings back the drafts alone', () => {
    const display = createPinDisplay(null);
    display.getState().setFilter(2);
    display.getState().togglePins();
    setAnnotationsShown(['drafts'], true, display);
    expect(display.getState().filter).toBe(2);
    expect(annotationsHidden(display.getState())).toEqual({ issues: true });
  });
});

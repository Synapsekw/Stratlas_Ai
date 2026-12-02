import { createPinDisplay } from '@aio/annotate';
import { describe, expect, it } from 'vitest';
import { setIssuePinsShown } from './annotationsEye';

describe('the Annotations eye switches the issue pins', () => {
  it('off hides the pins, on brings back the filter that last showed them', () => {
    const display = createPinDisplay(null);
    display.getState().setFilter(2);
    setIssuePinsShown(false, display);
    expect(display.getState().filter).toBe('off');
    setIssuePinsShown(true, display);
    expect(display.getState().filter).toBe(2);
  });

  it('asking for the state already there changes nothing', () => {
    const display = createPinDisplay(null);
    setIssuePinsShown(true, display);
    expect(display.getState().filter).toBe('all');
    setIssuePinsShown(false, display);
    setIssuePinsShown(false, display);
    expect(display.getState().filter).toBe('off');
  });
});

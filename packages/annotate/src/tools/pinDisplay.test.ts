import { describe, expect, it } from 'vitest';
import { createPinDisplay, statusPasses, togglePinFilter } from './pinDisplay';

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
  };
}

describe('pin display settings', () => {
  it('keeps scanned-wall occlusion opt-in and remembers an explicit choice', () => {
    const storage = memory();
    const display = createPinDisplay(storage);
    expect(display.getState().hideBehindScans).toBe(false);
    display.getState().setHideBehindScans(true);
    expect(createPinDisplay(storage).getState().hideBehindScans).toBe(true);
    display.getState().setHideBehindScans(false);
    expect(createPinDisplay(storage).getState().hideBehindScans).toBe(false);
  });

  it('starts with every pin and no heat map', () => {
    expect(createPinDisplay(null).getState()).toMatchObject({ filter: 'all', heat: false });
  });

  it('remembers the filter and the heat map across sessions', () => {
    const store = memory();
    const a = createPinDisplay(store);
    a.getState().setFilter(2);
    a.getState().setHeat(true);
    expect(createPinDisplay(store).getState()).toMatchObject({ filter: 2, heat: true });
    a.getState().setFilter('off');
    expect(createPinDisplay(store).getState().filter).toBe('off');
  });

  it('turns the pins off and back on to the last filter in one step', () => {
    expect(togglePinFilter('all', 'all')).toBe('off');
    expect(togglePinFilter('off', 2)).toBe(2);
    const store = memory();
    const d = createPinDisplay(store);
    d.getState().setFilter(2);
    d.getState().togglePins();
    expect(d.getState().filter).toBe('off');
    d.getState().togglePins();
    expect(d.getState().filter).toBe(2);
    // the popover and the toggle share one setting: Off in the popover, then the toggle
    d.getState().setFilter('all');
    d.getState().setFilter('off');
    d.getState().togglePins();
    expect(d.getState().filter).toBe('all');
    // the filter to return to is remembered with the pins off
    d.getState().setFilter(3);
    d.getState().togglePins();
    const again = createPinDisplay(store);
    expect(again.getState()).toMatchObject({ filter: 'off', lastOn: 3 });
    again.getState().togglePins();
    expect(again.getState().filter).toBe(3);
  });

  it('hides drafts and the other issues apart, remembered on this computer', () => {
    const store = memory();
    const d = createPinDisplay(store);
    expect(d.getState().hiddenStatus).toEqual({});
    d.getState().setStatusShown(['drafts'], false);
    expect(d.getState().hiddenStatus).toEqual({ drafts: true });
    expect(statusPasses('draft', d.getState().hiddenStatus)).toBe(false);
    expect(statusPasses('reviewed', d.getState().hiddenStatus)).toBe(true);
    expect(createPinDisplay(store).getState().hiddenStatus).toEqual({ drafts: true });
    d.getState().setStatusShown(['issues', 'drafts'], false);
    expect(d.getState().hiddenStatus).toEqual({ issues: true, drafts: true });
    expect(statusPasses('approved', d.getState().hiddenStatus)).toBe(false);
    d.getState().setStatusShown(['issues', 'drafts'], true);
    expect(d.getState().hiddenStatus).toEqual({});
  });

  it('showing one kind while the pins are off turns them on for that kind alone', () => {
    const d = createPinDisplay(null);
    d.getState().setFilter(2);
    d.getState().togglePins();
    d.getState().setStatusShown(['drafts'], true);
    expect(d.getState().filter).toBe(2);
    expect(d.getState().hiddenStatus).toEqual({ issues: true });
    // with the pins off, showing both brings both back
    d.getState().setFilter('off');
    d.getState().setStatusShown(['issues', 'drafts'], true);
    expect(d.getState().filter).toBe(2);
    expect(d.getState().hiddenStatus).toEqual({});
  });

  it('survives storage that throws', () => {
    const bad = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const d = createPinDisplay(bad);
    d.getState().setHeat(true);
    expect(d.getState().heat).toBe(true);
  });
});

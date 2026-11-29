import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock('./activeSpace', () => ({ setActiveSpace: h.set }));

import { setSpaceBusyProbe, setSpaceWorkEnder, spaceBusy, switchSpace } from './switchGuard';

beforeEach(() => {
  h.set.mockClear();
  setSpaceBusyProbe(null);
  setSpaceWorkEnder(null);
});

describe('the guard of every space switch', () => {
  it('with nothing in progress the space switches', () => {
    expect(spaceBusy()).toBeNull();
    expect(switchSpace('p1', 's-a')).toBe(true);
    expect(h.set).toHaveBeenCalledWith('p1', 's-a');
  });

  it('while work is in progress the space stays, unless the person asked for the switch', () => {
    setSpaceBusyProbe(() => 'measure');
    expect(spaceBusy()).toBe('measure');
    expect(switchSpace('p1', 's-a')).toBe(false);
    expect(h.set).not.toHaveBeenCalled();
    expect(switchSpace('p1', 's-a', { force: true })).toBe(true);
    expect(h.set).toHaveBeenCalledWith('p1', 's-a');
  });

  it('a switch the person asked for ends the work first, and only when there is some', () => {
    const order: string[] = [];
    h.set.mockImplementation(() => order.push('switch'));
    setSpaceWorkEnder((busy) => order.push(`end ${busy}`));
    expect(switchSpace('p1', 's-a', { force: true })).toBe(true);
    expect(order).toEqual(['switch']);
    setSpaceBusyProbe(() => 'move-point');
    expect(switchSpace('p1', 's-b')).toBe(false);
    expect(order).toEqual(['switch']);
    expect(switchSpace('p1', 's-b', { force: true })).toBe(true);
    expect(order).toEqual(['switch', 'end move-point', 'switch']);
  });
});

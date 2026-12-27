import type { AskItem } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { checkQuestion, checkView, compareFinds, readCheck } from './askCheck';

const item = (box: AskItem['box'], label = 'car'): AskItem => ({
  box,
  label,
  note: '',
  fields: [],
});
const PHOTO = { width: 4000, height: 3000 };

describe('the second look', () => {
  it('crops around the find, inside the photo, with room for a tiny one', () => {
    expect(checkView([0, 0, 0.01, 0.01], PHOTO)).toEqual({ x: 0, y: 0, width: 200, height: 200 });
    const big = checkView([0.8, 0.4, 1, 0.6], PHOTO);
    expect(big.width).toBeGreaterThan(800);
    expect(big.x + big.width).toBeLessThanOrEqual(PHOTO.width);
  });

  it('asks about the words typed and reads yes, no or neither', () => {
    expect(checkQuestion('find all the cars ', 'van')).toContain('"find all the cars"');
    // the longest request an ask takes still leaves room for the question
    const long = checkQuestion('x'.repeat(2000), 'y'.repeat(300));
    expect(long.length).toBeLessThanOrEqual(2000);
    expect(long).toMatch(/yes or no\.$/);
    expect(readCheck('Yes, a car.')).toBe(true);
    expect(readCheck('**No**. It is a shed.')).toBe(false);
    expect(readCheck('<think>yes</think> no')).toBe(false);
    expect(readCheck('It is unclear.')).toBeNull();
    expect(readCheck('')).toBeNull();
  });
});

describe('compareFinds', () => {
  it('counts the shared finds and lists what each side has alone', () => {
    const a = item([0.1, 0.1, 0.2, 0.2]);
    const b = item([0.5, 0.5, 0.6, 0.6]);
    const a2 = item([0.11, 0.1, 0.21, 0.2]);
    const c = item([0.8, 0.8, 0.9, 0.9], 'van');
    expect(compareFinds([a, b], [a2, c])).toEqual({ both: 1, missed: [c], extra: [b] });
  });

  it('uses each find once, the closest pair first', () => {
    const own = item([0.1, 0.1, 0.2, 0.2]);
    const near = item([0.12, 0.1, 0.22, 0.2]);
    const r = compareFinds([own], [near, { ...own }]);
    expect(r).toEqual({ both: 1, missed: [near], extra: [] });
  });
});

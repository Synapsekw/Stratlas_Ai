import { describe, expect, it } from 'vitest';
import { sampleItems } from './sample';

describe('sampleItems', () => {
  it('spreads the picks over the list and never repeats one', () => {
    const list = Array.from({ length: 20 }, (_, n) => n);
    expect(sampleItems(list, 3)).toEqual([3, 10, 16]);
    for (let n = 4; n < 20; n++) expect(new Set(sampleItems(list.slice(0, n), 3)).size).toBe(3);
  });
  it('is the whole list when it is short', () => {
    expect(sampleItems([1, 2], 3)).toEqual([1, 2]);
    expect(sampleItems([], 3)).toEqual([]);
  });
});

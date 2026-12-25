import { describe, expect, it } from 'vitest';
import { MeasurementTool } from './survey';

describe('confined-space measurement tools', () => {
  it('accepts a saved surface offset without changing the distance tool', () => {
    expect(MeasurementTool.safeParse('surface-offset').success).toBe(true);
    expect(MeasurementTool.parse('distance')).toBe('distance');
  });
});

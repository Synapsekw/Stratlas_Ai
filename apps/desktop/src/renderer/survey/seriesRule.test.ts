import type { ComparisonItem, ComparisonResult, SurveyMeasurement } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { datesToRun } from './seriesRule';

const m = (from: ComparisonItem['from'], over: Partial<ComparisonResult> = {}) =>
  ({
    items: [{ id: 'a', from, to: { kind: 'current' }, useDeadband: false }],
    results: [],
    series: [{ item: 'a', toCapture: 'c1', status: 'ok', fingerprint: 'fp', ...over }],
  }) as unknown as SurveyMeasurement;

describe('the dates to work out', () => {
  it('takes a figure between two surveys saved before their heights were checked, once', () => {
    expect(datesToRun(m({ kind: 'previous' }), 'a', ['c1'], ['fp'])).toEqual(['c1']);
    const checked = m({ kind: 'previous' }, { heights: { state: 'lean' } });
    expect(datesToRun(checked, 'a', ['c1'], ['fp'])).toEqual([]);
  });

  it('leaves a current figure on a base alone', () => {
    expect(datesToRun(m({ kind: 'smart' }), 'a', ['c1'], ['fp'])).toEqual([]);
  });
});

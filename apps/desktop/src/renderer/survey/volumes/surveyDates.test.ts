import { describe, expect, it } from 'vitest';
import { captureDateOf, captureInFocus, figuresElsewhere, weighRows } from './surveyDates';

const dateOf = captureDateOf([
  { id: 'd1', date: '2020-12-31' },
  { id: 'd2', date: '2021-01-10' },
]);

describe('weighRows', () => {
  it('weighs each date at the density on that date, an older-build density from its date on', () => {
    const rows = [
      { capture: 'd1', valueM3: 100, tonnes: null },
      { capture: 'd2', valueM3: 200, tonnes: null },
      { capture: 'd3', valueM3: null, tonnes: null },
    ];
    const agg = {
      id: 'agg',
      name: 'Aggregate',
      // densityTPerM3 saved alone after the history: an edit from the newest entry's date on
      densityTPerM3: 2,
      densityHistory: [
        { fromCapture: 'd1', tPerM3: 1.5 },
        { fromCapture: 'd2', tPerM3: 1.6 },
      ],
    };
    expect(weighRows(rows, agg, dateOf).map((r) => r.tonnes)).toEqual([150, 400, null]);
    expect(weighRows(rows, null, dateOf).map((r) => r.tonnes)).toEqual([null, null, null]);
  });
});

describe('figuresElsewhere', () => {
  const captures = [
    { id: 'd3', date: '2021-01-29', label: 'Late' },
    { id: 'd1', date: '2020-12-31', label: 'First' },
    { id: 'd2', date: '2021-01-15', label: 'Second' },
  ];

  it('is null on the date in focus, the latest one when none is', () => {
    expect(captureInFocus(null, { captures })).toBe('d3');
    expect(figuresElsewhere('d2', 'd2', captures)).toBeNull();
    expect(figuresElsewhere('d3', null, captures)).toBeNull();
    expect(figuresElsewhere('d3', 'gone', captures)).toBeNull();
  });

  it('is null without a figure, or for a date the project does not list', () => {
    expect(figuresElsewhere(null, 'd3', captures)).toBeNull();
    expect(figuresElsewhere('gone', 'd3', captures)).toBeNull();
  });

  it('names both dates, with the year only when they differ in it', () => {
    expect(figuresElsewhere('d2', 'd3', captures)).toEqual({
      capture: 'd3',
      figures: '15 Jan',
      focus: '29 Jan',
    });
    expect(figuresElsewhere('d1', 'd3', captures)).toEqual({
      capture: 'd3',
      figures: '31 Dec 2020',
      focus: '29 Jan 2021',
    });
  });

  it('names two surveys of one day, or an undated one, by their labels', () => {
    const day = [
      { id: 'a', date: '2021-01-15', label: 'Morning' },
      { id: 'b', date: '2021-01-15', label: 'Evening' },
      { id: 'c', date: '', label: 'Undated' },
    ];
    expect(figuresElsewhere('a', 'b', day)).toMatchObject({ figures: 'Morning', focus: 'Evening' });
    expect(figuresElsewhere('a', 'c', day)).toMatchObject({ focus: 'Undated' });
  });
});

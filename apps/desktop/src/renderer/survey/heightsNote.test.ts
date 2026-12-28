import { describe, expect, it } from 'vitest';
import { heightsNote, heightsText } from './heightsNote';

const units = { distance: 'm' as const };

describe('the note on the heights of two surveys', () => {
  it('says nothing of surveys that agree or were never compared', () => {
    expect(heightsNote(undefined, units)).toBeNull();
    expect(heightsNote({ state: 'level', offsetM: 0.01 }, units)).toBeNull();
  });

  it('says how far a survey stands off, and which way', () => {
    const up = heightsNote({ state: 'offset', offsetM: 0.4 }, units);
    expect(up?.tone).toBe('warn');
    expect(up?.text).toContain('0.40 m higher than the earlier one over unchanged ground');
    expect(heightsNote({ state: 'offset', offsetM: -0.4 }, units)?.text).toContain('0.40 m lower');
  });

  it('a lean gives its slope, a bend none, both that the volumes may be wrong', () => {
    const span = { lowM: -2, highM: 1.5 };
    const lean = heightsNote({ state: 'lean', ...span, slopeMPer100M: 1.7 }, units)?.text;
    expect(lean).toContain('-2.00 m to +1.50 m across the site, 1.7 m per 100 m');
    const bent = heightsNote({ state: 'bent', ...span }, units)?.text;
    expect(bent).toContain('bends against');
    expect(bent).not.toContain('per 100');
    for (const text of [lean, bent]) expect(text).toContain('may be wrong');
  });

  it('is quieter when the heights could not be compared', () => {
    expect(heightsNote({ state: 'unknown' }, units)).toEqual({
      tone: 'muted',
      text: 'The heights of these two surveys could not be checked against each other.',
    });
  });

  it('has nothing for a refused figure', () => {
    const heights = { state: 'lean' as const };
    expect(heightsText({ status: 'refused', heights }, units)).toBe('');
    expect(heightsText({ status: 'ok', heights }, units)).not.toBe('');
  });
});

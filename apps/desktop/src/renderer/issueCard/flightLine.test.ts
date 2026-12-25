import { describe, expect, it } from 'vitest';
import { captureTime, flightLine, locationNote } from './flightLine';

describe('flightLine', () => {
  it('labels stale readings as original and never claims agreement after the source changed', () => {
    const location = {
      locationCheck: 'agrees',
      wallDistanceM: 3,
      hitDistanceM: 3.1,
      locationSourceChanged: true,
    } as const;
    expect(locationNote({ location })).toMatch(/changed.*Original.*3\.00 m/i);
    expect(locationNote({ location })).not.toMatch(/distances agree/i);
    expect(locationNote({ location: { ...location, locationCheck: 'moved' } })).toMatch(
      /Moved by hand.*changed.*Original/i,
    );
  });

  it('carries the card location check into print, respecting older sensor readings', () => {
    const location = { locationCheck: 'disagrees', hitDistanceM: 2, wallDistanceM: 3 } as const;
    expect(locationNote({ location })).toContain('does not match');
    expect(locationNote({ location })).toContain('Wall distance 3.00 m, point cloud 2.00 m away');
    expect(
      locationNote({ location: { ...location, locationCheck: 'agrees', hitDistanceM: 3.01 } }),
    ).toMatch(/3\.00 m.*3\.01 m.*distances agree/i);
    expect(
      locationNote({ location: { ...location, locationCheck: 'unchecked', hitDistanceM: 6 } }),
    ).toMatch(/3\.00 m.*6\.00 m.*unverified/i);
    expect(locationNote({ location: { ...location, locationCheck: 'moved' } })).toMatch(
      /Moved by hand.*Original.*3\.00 m/,
    );
    expect(
      locationNote({ location: { ...location, locationCheck: 'no-hit', hitDistanceM: null } }),
    ).toMatch(/No point cloud.*3\.00 m/);
    expect(locationNote({ location: { ...location, hitDistanceM: 6 } })).not.toContain(
      'does not match',
    );
    expect(locationNote({ location: { ...location, locationCheck: 'moved' } })).toContain(
      'Moved by hand',
    );
    expect(locationNote({})).toBeNull();
  });
  it('says the flight and when the finding was taken, in UTC', () => {
    expect(captureTime('2026-11-01T08:15:30Z')).toBe('1 Nov 2026, 08:15:30 UTC');
    expect(flightLine({ name: 'Shell course 2', capturedAt: '2026-11-01T08:15:30Z' })).toBe(
      'Flight Shell course 2, 1 Nov 2026, 08:15:30 UTC',
    );
    // a time written with an offset is the same moment, said in UTC
    expect(captureTime('2026-11-01T11:15:30+03:00')).toBe('1 Nov 2026, 08:15:30 UTC');
  });

  it('does not say Flight twice', () => {
    expect(flightLine({ name: 'Flight 3', capturedAt: null })).toBe('Flight 3');
    expect(flightLine({ name: 'flight-ab', capturedAt: null })).toBe('Flight flight-ab');
  });

  it('gives the time alone, or nothing', () => {
    expect(flightLine({ name: '', capturedAt: '2026-11-01T08:15:30Z' })).toBe(
      'Taken 1 Nov 2026, 08:15:30 UTC',
    );
    expect(flightLine({ name: '', capturedAt: null })).toBeNull();
    expect(flightLine(null)).toBeNull();
  });
});

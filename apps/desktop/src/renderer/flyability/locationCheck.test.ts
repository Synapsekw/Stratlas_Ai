import type { ExternalFinding } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { locationLine } from './locationCheck';

const ext = (o: Partial<ExternalFinding>): ExternalFinding => ({
  source: 'flyability',
  poi: 'p',
  snapshots: ['s'],
  wallDistanceM: 3.14,
  hitDistanceM: 3.2,
  locationCheck: 'agrees',
  ...o,
});

const metres = (m: number) => `${m.toFixed(1)} m`;
const feet = (m: number) => `${(m / 0.3048).toFixed(1)} ft`;

describe('locationLine', () => {
  it('warns that an older reading belongs to a different import, including on a moved pin', () => {
    expect(locationLine(ext({ locationSourceChanged: true }), metres)).toMatchObject({
      text: 'fly.check.sourceChanged',
      tone: 'warn',
    });
    expect(
      locationLine(ext({ locationSourceChanged: true, locationCheck: 'moved' }), metres),
    ).toMatchObject({ text: 'fly.check.moved', note: 'fly.check.sourceChanged', tone: 'warn' });
  });

  it('an agreeing finding states the two distances, plain', () => {
    expect(locationLine(ext({}), metres)).toEqual({
      text: 'fly.check.distances',
      vars: { wall: '3.1 m', hit: '3.2 m' },
      tone: 'plain',
    });
  });

  it('the distances follow the unit setting', () => {
    expect(locationLine(ext({}), feet).vars).toEqual({ wall: '10.3 ft', hit: '10.5 ft' });
  });

  it('a reading shorter than the cloud point says why the two differ, without a warning', () => {
    const line = locationLine(
      ext({ locationCheck: 'unchecked', wallDistanceM: 1.5, hitDistanceM: 4.8 }),
      metres,
    );
    expect(line).toEqual({
      text: 'fly.check.distances',
      vars: { wall: '1.5 m', hit: '4.8 m' },
      tone: 'plain',
      note: 'fly.check.differs',
    });
  });

  it('an older import that called a farther cloud point wrong reads the same plain way', () => {
    const line = locationLine(
      ext({ locationCheck: 'disagrees', wallDistanceM: 1.5, hitDistanceM: 4.8 }),
      metres,
    );
    expect(line.tone).toBe('plain');
    expect(line.note).toBe('fly.check.differs');
  });

  it('a cloud nearer than the reading states the distances and warns', () => {
    const line = locationLine(ext({ locationCheck: 'disagrees', hitDistanceM: 0.6 }), metres);
    expect(line).toEqual({
      text: 'fly.check.distances',
      vars: { wall: '3.1 m', hit: '0.6 m' },
      tone: 'warn',
      note: 'fly.check.disagrees',
    });
  });

  it('a disagreeing finding without both distances still warns', () => {
    expect(locationLine(ext({ locationCheck: 'disagrees', hitDistanceM: null }), metres)).toEqual({
      text: 'fly.check.disagrees',
      vars: {},
      tone: 'warn',
    });
  });

  it('no point on the cloud warns', () => {
    expect(locationLine(ext({ locationCheck: 'no-hit' }), metres)).toMatchObject({
      text: 'fly.check.noHit',
      tone: 'warn',
    });
  });

  it('the other states read plain', () => {
    expect(locationLine(ext({ locationCheck: 'unchecked', wallDistanceM: null }), metres)).toEqual({
      text: 'fly.check.unchecked',
      vars: {},
      tone: 'plain',
    });
    expect(locationLine(ext({ wallDistanceM: null }), metres).text).toBe('fly.check.unchecked');
    expect(locationLine(ext({ locationCheck: 'moved' }), metres).text).toBe('fly.check.moved');
  });

  it('"no reading" is said only when the drone recorded no wall distance', () => {
    // a reading without a point on the cloud is not "no reading": the cloud was not found there
    const line = locationLine(ext({ locationCheck: 'unchecked', hitDistanceM: null }), metres);
    expect(line).toEqual({ text: 'fly.check.noHit', vars: {}, tone: 'warn' });
  });
});

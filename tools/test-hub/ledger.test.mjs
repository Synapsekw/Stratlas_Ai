import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  accountFor,
  addRun,
  addVerdict,
  anotherBuild,
  latestAnswers,
  ledgerRun,
  markFixed,
  mergeSteps,
  openFixes,
  settleFixes,
  standingAnswers,
} from './ledger.mjs';
import { FORMATS, validateLedger } from './schema.mjs';

const fixture = (name) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/${name}.json`, import.meta.url))));

const empty = () => ({
  format: FORMATS.ledger,
  section: 'sample-rooms',
  runs: [],
  verdicts: [],
  fixes: [],
});

/** A run as the results file holds it: the private fields are there on purpose. */
const run = (stamp, steps, extra = {}) => ({
  id: `sample-rooms-${stamp.replaceAll(/[-:]/g, '').replace('Z', '')}`,
  section: 'sample-rooms',
  build: 'fbe83c150',
  app: '0.32.0',
  pack: '0.36.0',
  startedAt: stamp,
  scope: 'mine',
  verdict: null,
  approvedAt: null,
  steps: Object.fromEntries(
    Object.entries(steps).map(([id, [s, t]]) => [
      id,
      { s, c: s === 'pass' ? '' : 'A private note.', t, rev: '0123456789ab', assets: ['asset-9'] },
    ]),
  ),
  ...extra,
});

const first = () =>
  run('2026-11-29T10:15:00Z', {
    'sr-setup-build': ['pass', '2026-11-29T10:16:00Z'],
    'sr-import-one': ['fail', '2026-11-29T10:20:00Z'],
    'sr-import-again': ['skip', '2026-11-29T10:21:00Z'],
  });
const later = (result = 'pass') =>
  run(
    '2026-11-30T09:00:00Z',
    { 'sr-import-one': [result, '2026-11-30T09:05:00Z'] },
    { build: '0a1b2c3d4' },
  );
const record = (ledger, entry, at = '2026-11-30T12:00:00Z') => addRun(ledger, ledgerRun(entry, at));
const sound = (ledger) => {
  expect(validateLedger(ledger)).toEqual([]);
  return ledger;
};

describe('ledgerRun', () => {
  it('keeps the answer, its time and its text hash, and nothing a person typed', () => {
    const entry = first();
    entry.steps['sr-setup-build'].a = 'A private answer.';
    const made = ledgerRun(entry, '2026-11-29T11:00:00Z');
    expect(made).toEqual({
      id: 'sample-rooms-20261129T101500',
      granularity: 'step',
      scope: 'mine',
      build: 'fbe83c150',
      app: '0.32.0',
      pack: '0.36.0',
      startedAt: '2026-11-29T10:15:00Z',
      recordedAt: '2026-11-29T11:00:00Z',
      steps: {
        'sr-setup-build': { s: 'pass', t: '2026-11-29T10:16:00Z', rev: '0123456789ab' },
        'sr-import-one': { s: 'fail', t: '2026-11-29T10:20:00Z', rev: '0123456789ab' },
        'sr-import-again': { s: 'skip', t: '2026-11-29T10:21:00Z', rev: '0123456789ab' },
      },
    });
    expect(JSON.stringify(made)).not.toMatch(/private|asset/i);
  });

  it('leaves out the steps the caller does not know, and orders the rest by time', () => {
    const entry = run('2026-11-29T10:15:00Z', {
      'sr-b': ['pass', '2026-11-29T10:30:00Z'],
      'sr-gone': ['pass', '2026-11-29T10:20:00Z'],
      'sr-a': ['pass', '2026-11-29T10:16:00Z'],
    });
    const made = ledgerRun(entry, '2026-11-29T11:00:00Z', (id) => id !== 'sr-gone');
    expect(Object.keys(made.steps)).toEqual(['sr-a', 'sr-b']);
  });
});

describe('addRun', () => {
  it('adds a run to a ledger that stays valid, without changing the one it was given', () => {
    const before = empty();
    const after = sound(record(before, first()));
    expect(before.runs).toEqual([]);
    expect(after.runs.map((r) => r.id)).toEqual(['sample-rooms-20261129T101500']);
  });

  it('changes nothing when the same run is recorded again later', () => {
    const once = record(empty(), first(), '2026-11-29T11:00:00Z');
    const twice = record(once, first(), '2026-12-05T08:00:00Z');
    expect(twice).toEqual(once);
  });

  it('takes the later answer of a step, keeps the others, and says when it was recorded', () => {
    const once = record(empty(), first(), '2026-11-29T11:00:00Z');
    const more = run('2026-11-29T10:15:00Z', {
      'sr-import-again': ['pass', '2026-11-29T10:40:00Z'],
      'sr-setup-build': ['fail', '2026-11-29T10:00:00Z'],
    });
    const merged = sound(record(once, more, '2026-11-29T12:00:00Z'));
    expect(merged.runs).toHaveLength(1);
    expect(merged.runs[0].recordedAt).toBe('2026-11-29T12:00:00Z');
    expect(merged.runs[0].steps['sr-import-again'].s).toBe('pass');
    expect(merged.runs[0].steps['sr-setup-build'].s).toBe('pass');
    expect(merged.runs[0].steps['sr-import-one'].s).toBe('fail');
  });

  it('keeps the runs in the order they were started', () => {
    const ledger = record(record(empty(), later()), first());
    expect(ledger.runs.map((r) => r.startedAt)).toEqual([
      '2026-11-29T10:15:00Z',
      '2026-11-30T09:00:00Z',
    ]);
  });
});

describe('fix items', () => {
  it('opens one item for a failed step, with the build and the run it failed on', () => {
    const ledger = sound(record(empty(), first()));
    expect(ledger.fixes).toEqual([
      {
        step: 'sr-import-one',
        openedOn: '2026-11-29',
        build: 'fbe83c150',
        run: 'sample-rooms-20261129T101500',
        fixedIn: null,
        closedOn: null,
        closedBy: null,
      },
    ]);
  });

  it('opens it once: not again for the same run, nor for a second fail while it is open', () => {
    let ledger = record(record(empty(), first()), first());
    ledger = sound(record(ledger, later('fail')));
    expect(ledger.fixes).toHaveLength(1);
    expect(ledger.fixes[0].run).toBe('sample-rooms-20261129T101500');
  });

  it('closes the item on a later pass of that step, and names the run that passed', () => {
    const ledger = sound(record(record(empty(), first()), later()));
    expect(ledger.fixes).toHaveLength(1);
    expect(ledger.fixes[0]).toMatchObject({
      closedOn: '2026-11-30',
      closedBy: 'sample-rooms-20261130T090000',
    });
    expect(openFixes(ledger)).toEqual([]);
  });

  it('closes it the same way when the passing run was recorded first', () => {
    const ledger = sound(record(record(empty(), later()), first()));
    expect(ledger.fixes[0].closedBy).toBe('sample-rooms-20261130T090000');
  });

  it('does not close on a pass that came before the fail, or on a skip', () => {
    const earlier = run('2026-11-28T08:00:00Z', {
      'sr-import-one': ['pass', '2026-11-28T08:05:00Z'],
    });
    const skipped = later('skip');
    const ledger = sound(record(record(record(empty(), first()), earlier), skipped));
    expect(openFixes(ledger).map((f) => f.step)).toEqual(['sr-import-one']);
  });

  it('keeps a closed item closed and opens a new one when the step fails again', () => {
    let ledger = record(record(empty(), first()), later());
    const again = run('2026-12-02T09:00:00Z', {
      'sr-import-one': ['fail', '2026-12-02T09:05:00Z'],
    });
    ledger = sound(record(ledger, again));
    expect(ledger.fixes.map((f) => [f.run, f.closedOn])).toEqual([
      ['sample-rooms-20261129T101500', '2026-11-30'],
      ['sample-rooms-20261202T090000', null],
    ]);
    expect(record(ledger, first())).toEqual(ledger);
  });

  it('keeps the item open when the step passes on the build it failed on', () => {
    const once = record(empty(), first());
    // the same run, corrected: the fix cannot be in the build he is looking at
    const corrected = run('2026-11-29T10:15:00Z', {
      'sr-import-one': ['pass', '2026-11-29T10:50:00Z'],
    });
    const same = sound(record(once, corrected));
    expect(same.runs[0].steps['sr-import-one'].s).toBe('pass');
    expect(openFixes(same).map((item) => item.step)).toEqual(['sr-import-one']);
    // another run on that build does not close it either
    const again = run('2026-11-29T15:00:00Z', {
      'sr-import-one': ['pass', '2026-11-29T15:05:00Z'],
    });
    expect(openFixes(sound(record(same, again)))).toHaveLength(1);
    // the pass on a build with a later commit does
    const closed = sound(record(record(same, again), later()));
    expect(closed.fixes).toEqual([
      expect.objectContaining({
        build: 'fbe83c150',
        closedOn: '2026-11-30',
        closedBy: 'sample-rooms-20261130T090000',
      }),
    ]);
  });

  it('asks the caller which build is later, when the caller can ask git', () => {
    const once = record(empty(), first());
    const sideways = (ledger) => addRun(ledger, ledgerRun(later(), 'x'), () => false);
    expect(openFixes(sideways(once))).toHaveLength(1);
    const asked = [];
    addRun(once, ledgerRun(later(), '2026-11-30T12:00:00Z'), (failed, passed) => {
      asked.push([failed, passed]);
      return true;
    });
    expect(asked).toEqual([['fbe83c150', '0a1b2c3d4']]);
    expect(anotherBuild('fbe83c150', 'fbe83c1')).toBe(false);
    expect(anotherBuild('fbe83c150', '0a1b2c3d4')).toBe(true);
  });

  it('notes the fixing commit on the open item only, and a later run keeps it', () => {
    let ledger = markFixed(record(empty(), first()), 'sr-import-one', '9f8e7d6c5');
    expect(ledger.fixes[0].fixedIn).toBe('9f8e7d6c5');
    expect(markFixed(ledger, 'sr-setup-build', '9f8e7d6c5')).toEqual(ledger);
    ledger = sound(record(ledger, later()));
    expect(ledger.fixes[0]).toMatchObject({ fixedIn: '9f8e7d6c5', closedOn: '2026-11-30' });
    expect(markFixed(ledger, 'sr-import-one', '111111111')).toEqual(ledger);
  });

  it('closes only by a pass the build rule accepts: the fixer cannot close his own item', () => {
    const ledger = markFixed(record(empty(), first()), 'sr-import-one', '9f8e7d6c5');
    // naming the fix closes nothing, and neither does recording the failing run again
    expect(openFixes(ledger)).toHaveLength(1);
    expect(openFixes(record(ledger, first()))).toHaveLength(1);
    // a later run that does not pass the step leaves it open, whatever the rule says
    const yes = () => true;
    for (const result of ['fail', 'skip'])
      expect(openFixes(addRun(ledger, ledgerRun(later(result), 'x'), yes))).toHaveLength(1);
    // a pass reaches the rule, with the item and the fix it names; the rule decides
    const asked = [];
    const rule = (answer) => (failed, passed, item) => {
      asked.push([failed, passed, item.step, item.fixedIn]);
      return answer;
    };
    const refused = addRun(ledger, ledgerRun(later(), '2026-11-30T12:00:00Z'), rule(false));
    expect(openFixes(refused)).toHaveLength(1);
    expect(refused.fixes[0]).toMatchObject({ fixedIn: '9f8e7d6c5', closedOn: null });
    const closed = sound(addRun(ledger, ledgerRun(later(), '2026-11-30T12:00:00Z'), rule(true)));
    expect(openFixes(closed)).toEqual([]);
    expect(closed.fixes[0]).toMatchObject({ fixedIn: '9f8e7d6c5', closedOn: '2026-11-30' });
    expect(asked).toEqual([
      ['fbe83c150', '0a1b2c3d4', 'sr-import-one', '9f8e7d6c5'],
      ['fbe83c150', '0a1b2c3d4', 'sr-import-one', '9f8e7d6c5'],
    ]);
  });

  it('leaves the fixture ledger as it is', () => {
    const ledger = fixture('ledger-valid');
    expect(settleFixes(ledger)).toEqual(ledger);
  });
});

describe('standingAnswers', () => {
  const perSection = () => ({
    ...empty(),
    runs: [
      {
        id: 'sample-rooms-20261128T000000',
        granularity: 'section',
        scope: 'all',
        build: 'fbe83c150',
        app: '0.32.0',
        pack: '0.36.0',
        startedAt: '2026-11-28T00:00:00Z',
        recordedAt: '2026-11-29T12:00:00Z',
        reconstructed: true,
        steps: {},
      },
    ],
    verdicts: [
      {
        outcome: 'approved',
        on: '2026-11-28',
        via: 'backfill',
        run: 'sample-rooms-20261128T000000',
        reconstructed: true,
        build: 'fbe83c150',
        app: '0.32.0',
        pack: '0.36.0',
        passed: ['sr-setup-build', 'sr-import-one'],
        skipped: ['sr-import-again'],
        notRun: ['sr-real-import'],
      },
    ],
  });

  it('takes from a verdict what no run answered, and nothing it left out', () => {
    const answers = standingAnswers(sound(perSection()));
    expect(latestAnswers(perSection()).size).toBe(0);
    expect(Object.fromEntries([...answers].map(([id, a]) => [id, a.s]))).toEqual({
      'sr-setup-build': 'pass',
      'sr-import-one': 'pass',
      'sr-import-again': 'skip',
    });
    expect(answers.get('sr-setup-build')).toEqual({
      s: 'pass',
      t: null,
      run: 'sample-rooms-20261128T000000',
    });
  });

  it('lets a later answer of a run outrank the verdict, a fail included', () => {
    const ledger = sound(record(perSection(), first()));
    const answers = standingAnswers(ledger);
    expect(answers.get('sr-import-one')).toMatchObject({ s: 'fail', t: '2026-11-29T10:20:00Z' });
    expect(answers.get('sr-import-again').t).toBe('2026-11-29T10:21:00Z');
    // up to a moment before those answers, the verdict is the last word
    const before = standingAnswers(ledger, { until: '2026-11-29T00:00:00Z' });
    expect(before.get('sr-import-one')).toMatchObject({ s: 'pass', t: null });
    // and the verdict of the run that is being approved is not its own source
    expect(standingAnswers(ledger, { except: 'sample-rooms-20261128T000000' }).size).toBe(3);
    expect(standingAnswers(perSection(), { except: 'sample-rooms-20261128T000000' }).size).toBe(0);
  });
});

describe('addVerdict', () => {
  const verdict = (extra = {}) => ({
    outcome: 'approved',
    on: '2026-11-30',
    via: 'chat',
    run: null,
    build: '0a1b2c3d4',
    app: '0.32.0',
    pack: '0.36.0',
    passed: ['sr-setup-build', 'sr-import-one'],
    skipped: [],
    notRun: ['sr-real-import'],
    ...extra,
  });

  it('adds a verdict once', () => {
    const once = sound(addVerdict(empty(), verdict()));
    expect(once.verdicts).toHaveLength(1);
    expect(addVerdict(once, verdict({ on: '2026-12-09' }))).toEqual(once);
  });

  it('replaces the verdict of the same build and source when its lists changed', () => {
    const once = addVerdict(empty(), verdict());
    const changed = verdict({ on: '2026-12-01', notRun: [], skipped: ['sr-real-import'] });
    const twice = sound(addVerdict(once, changed));
    expect(twice.verdicts).toEqual([changed]);
    expect(addVerdict(twice, verdict({ build: '5e6f7a8b9' })).verdicts).toHaveLength(2);
  });

  it('carries no field the format does not name', () => {
    const added = addVerdict(empty(), verdict({ note: 'A private note.' }));
    expect(JSON.stringify(added)).not.toContain('private');
    sound(added);
  });
});

describe('what a verdict accounts for', () => {
  const steps = [
    { id: 'sr-setup-build', kind: 'eye' },
    { id: 'sr-import-one', kind: 'recheck' },
    { id: 'sr-import-again', kind: 'recheck' },
    { id: 'sr-real-import', kind: 'data' },
  ];

  it('reads the last answer of every step across the runs', () => {
    const ledger = record(record(empty(), first()), later());
    const answers = latestAnswers(ledger);
    expect(answers.get('sr-import-one')).toMatchObject({
      s: 'pass',
      run: 'sample-rooms-20261130T090000',
    });
    expect(answers.get('sr-import-again').s).toBe('skip');
    expect(answers.has('sr-real-import')).toBe(false);
  });

  it('lists passed, skipped and never-run steps in working order, each step once', () => {
    const answers = new Map([
      ['sr-setup-build', { s: 'pass' }],
      ['sr-import-again', { s: 'skip' }],
    ]);
    expect(accountFor(steps, { answers })).toEqual({
      passed: ['sr-setup-build'],
      skipped: ['sr-import-again'],
      notRun: ['sr-import-one', 'sr-real-import'],
      failed: [],
    });
  });

  it('counts a proven step as passed when the run walked only his own steps', () => {
    const answers = new Map([['sr-setup-build', { s: 'pass' }]]);
    expect(accountFor(steps, { answers, proven: true })).toMatchObject({
      passed: ['sr-setup-build', 'sr-import-one', 'sr-import-again'],
      notRun: ['sr-real-import'],
    });
  });

  it('reports a failed step, unless it is named as not run', () => {
    const answers = new Map([['sr-import-one', { s: 'fail' }]]);
    expect(accountFor(steps, { answers }).failed).toEqual(['sr-import-one']);
    const named = accountFor(steps, { answers, notRun: ['sr-import-one'] });
    expect(named.failed).toEqual([]);
    expect(named.notRun).toContain('sr-import-one');
  });

  it('takes his word in chat: what he does not name as skipped or not run has passed', () => {
    const lists = accountFor(steps, {
      answers: new Map([['sr-import-again', { s: 'skip' }]]),
      rest: 'passed',
      notRun: ['sr-real-import'],
      skipped: ['sr-setup-build'],
    });
    expect(lists).toEqual({
      passed: ['sr-import-one'],
      skipped: ['sr-setup-build', 'sr-import-again'],
      notRun: ['sr-real-import'],
      failed: [],
    });
  });
});

describe('mergeSteps', () => {
  it('keeps the later answer of each step, whatever else the answer carries', () => {
    const merged = mergeSteps(
      {
        a: { s: 'fail', t: '2026-11-29T10:00:00Z', c: 'old' },
        b: { s: 'pass', t: '2026-11-29T09:00:00Z' },
      },
      { a: { s: 'pass', t: '2026-11-29T10:00:00.5Z', c: '' } },
    );
    expect(merged.a).toEqual({ s: 'pass', t: '2026-11-29T10:00:00.5Z', c: '' });
    expect(merged.b.s).toBe('pass');
  });
});

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readJson } from './files.mjs';
import {
  coveredFiles,
  coversOf,
  globToRegExp,
  lastKnown,
  parseFixLog,
  retestList,
  retestSources,
} from './retest.mjs';
import { OTHER_LINE_PASS, SAME_BUILD_PASS } from './logic.mjs';
import { RETEST_REASONS, allSteps } from './schema.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const fixture = (name) => readJson(join(here, '__fixtures__', `${name}.json`));
const section = fixture('section-valid');

/** Every step reads as it did when it was answered, unless a test says otherwise. */
const REVS = {
  'sr-setup-build': 'aaaaaaaaaaaa',
  'sr-setup-pack': 'bbbbbbbbbbbb',
  'sr-import-one': 'cccccccccccc',
  'sr-import-again': 'dddddddddddd',
  'sr-real-import': 'eeeeeeeeeeee',
};
const OLD = 'abc1234';
const RUN = 'sample-rooms-20261129T101500';

/** A ledger with one run of single answers: `{ '<step id>': 'pass' | 'fail' | 'skip' }`. */
function ledgerOf(answers, { scope = 'mine', revs = REVS, more = {} } = {}) {
  const steps = {};
  Object.entries(answers).forEach(([id, s], i) => {
    steps[id] = { s, t: `2026-11-29T10:${String(10 + i)}:00Z`, rev: revs[id] };
  });
  return {
    format: 'quadrion-test-ledger/1',
    section: section.id,
    runs: [
      {
        id: RUN,
        granularity: 'step',
        scope,
        build: OLD,
        app: '0.32.0',
        pack: '0.36.0',
        startedAt: '2026-11-29T10:15:00Z',
        recordedAt: '2026-11-29T11:00:00Z',
        steps,
      },
    ],
    verdicts: [],
    fixes: [],
    ...more,
  };
}
const openFix = (step, fixedIn = null) => ({
  step,
  openedOn: '2026-11-29',
  build: OLD,
  run: RUN,
  fixedIn,
  closedOn: null,
  closedBy: null,
});
const list = (o) => retestList({ section, revs: REVS, ...o });
const reasonsOf = (items, id) => items.find((item) => item.step === id)?.reasons;

describe('covers', () => {
  it('matches a folder pattern at any depth, and a single name in one folder', () => {
    expect(globToRegExp('apps/x/**').test('apps/x/a/b.ts')).toBe(true);
    expect(globToRegExp('apps/x/**').test('apps/xy/a.ts')).toBe(false);
    expect(globToRegExp('apps/**/*.test.ts').test('apps/a/b/c.test.ts')).toBe(true);
    expect(globToRegExp('apps/**/*.test.ts').test('apps/c.test.ts')).toBe(true);
    expect(globToRegExp('apps/*.ts').test('apps/a/b.ts')).toBe(false);
    expect(globToRegExp('apps/a?.ts').test('apps/ab.ts')).toBe(true);
  });

  it('takes a plain path as that file or everything below that folder', () => {
    expect(
      globToRegExp('apps/desktop/src/main/jobsStart.ts').test('apps/desktop/src/main/jobsStart.ts'),
    ).toBe(true);
    expect(globToRegExp('apps/desktop/src/main/').test('apps/desktop/src/main/jobs/pack.ts')).toBe(
      true,
    );
    expect(globToRegExp('apps/desktop/src/main').test('apps/desktop/src/mainly.ts')).toBe(false);
    expect(globToRegExp('a.b/c+d').test('axb/c+d')).toBe(false);
  });

  it('keeps the files under one of the paths, whatever the slashes', () => {
    expect(
      coveredFiles(['apps\\x\\a.ts', 'docs/a.md', 'apps/y/b.ts'], ['apps/x/**', 'docs/*.md']),
    ).toEqual(['apps\\x\\a.ts', 'docs/a.md']);
  });

  it('uses the narrowest list: the step, else the group, else the section', () => {
    const [setup, importGroup] = section.groups;
    expect(coversOf(section, setup, setup.steps[0])).toEqual(section.covers);
    expect(coversOf(section, importGroup, importGroup.steps[0])).toEqual(importGroup.covers);
    expect(coversOf(section, importGroup, importGroup.steps[1])).toEqual(
      importGroup.steps[1].covers,
    );
    expect(coversOf({}, {}, {})).toEqual([]);
  });
});

describe('what the ledger last says', () => {
  it('takes the later of two answers', () => {
    const ledger = ledgerOf({ 'sr-import-one': 'fail' });
    ledger.runs.push({
      ...ledger.runs[0],
      id: 'sample-rooms-20261130T080000',
      build: 'def5678',
      steps: { 'sr-import-one': { s: 'pass', t: '2026-11-30T08:01:00Z', rev: 'cccccccccccc' } },
    });
    expect(lastKnown(ledger).get('sr-import-one')).toMatchObject({ s: 'pass', build: 'def5678' });
  });

  it('counts a step a verdict passed, without a text hash, when the run holds no answer', () => {
    const known = lastKnown(fixture('ledger-valid'));
    // the later run answered these three; the verdict of the day before does not win
    expect(known.get('sr-import-one')).toMatchObject({ s: 'fail', build: 'fbe83c150' });
    expect(known.get('sr-import-again')).toMatchObject({ s: 'skip' });
    expect(known.has('sr-real-import')).toBe(false);
    const backfill = { ...fixture('ledger-valid') };
    backfill.runs = [backfill.runs[0]];
    const passed = lastKnown(backfill).get('sr-setup-build');
    expect(passed).toMatchObject({ s: 'pass', build: '112f7b456' });
    expect(passed.rev).toBeUndefined();
  });

  it('lets a later verdict in chat overrule an earlier fail', () => {
    const ledger = ledgerOf(
      { 'sr-import-one': 'fail' },
      {
        more: {
          verdicts: [
            {
              outcome: 'approved',
              on: '2026-11-30',
              via: 'chat',
              run: null,
              build: 'def5678',
              app: '0.32.0',
              pack: '0.36.0',
              passed: ['sr-import-one'],
              skipped: [],
              notRun: [],
            },
          ],
        },
      },
    );
    expect(lastKnown(ledger).get('sr-import-one')).toMatchObject({ s: 'pass', build: 'def5678' });
  });

  it('knows nothing without a ledger', () => {
    expect(lastKnown(null).size).toBe(0);
  });
});

describe('retestList', () => {
  it('lists nothing for a section nobody tested yet', () => {
    expect(list({ ledger: null })).toEqual([]);
    expect(list({ ledger: { ...ledgerOf({}), runs: [] } })).toEqual([]);
  });

  it('lists nothing when every answer still stands', () => {
    const all = Object.fromEntries(Object.keys(REVS).map((id) => [id, 'pass']));
    expect(list({ ledger: ledgerOf(all) })).toEqual([]);
  });

  it('failed: the last answer was a fail', () => {
    const items = list({ ledger: ledgerOf({ 'sr-import-one': 'fail' }) });
    expect(reasonsOf(items, 'sr-import-one')).toEqual([{ reason: 'failed' }]);
  });

  it('failed: an open fix item keeps the step due after a pass on the failing build', () => {
    // record.mjs closes an item only on a pass of a later build, so an open item whose step
    // passed last was passed on the build it failed on
    const ledger = ledgerOf(
      { 'sr-import-one': 'pass' },
      { more: { fixes: [openFix('sr-import-one')] } },
    );
    expect(reasonsOf(list({ ledger }), 'sr-import-one')).toEqual([
      { reason: 'failed', detail: SAME_BUILD_PASS },
    ]);
    const skipped = ledgerOf(
      { 'sr-import-one': 'skip' },
      { more: { fixes: [openFix('sr-import-one')] } },
    );
    expect(reasonsOf(list({ ledger: skipped }), 'sr-import-one')).toEqual([{ reason: 'failed' }]);
    // a pass on another build that the rule did not accept (it does not hold the named fix)
    const sideways = ledgerOf(
      { 'sr-import-one': 'pass' },
      { more: { fixes: [{ ...openFix('sr-import-one', 'eee8888aaaa'), build: 'fff9999' }] } },
    );
    expect(reasonsOf(list({ ledger: sideways }), 'sr-import-one')).toEqual([
      { reason: 'failed', detail: OTHER_LINE_PASS },
    ]);
    const closed = { ...openFix('sr-import-one'), closedOn: '2026-11-30', closedBy: RUN };
    const done = ledgerOf({ 'sr-import-one': 'pass' }, { more: { fixes: [closed] } });
    expect(reasonsOf(list({ ledger: done }), 'sr-import-one')).toBeUndefined();
  });

  it('lists nothing for an archived section, whatever its ledger says', () => {
    const ledger = ledgerOf(
      { 'sr-import-one': 'fail' },
      { more: { fixes: [openFix('sr-import-one')] } },
    );
    const archived = { ...section, state: 'archived', note: 'docs/sessions/a-note.md' };
    expect(retestList({ section: archived, revs: REVS, ledger })).toEqual([]);
  });

  it('orders a verdict against the answers as the page does: from the start of its day', () => {
    const ledger = ledgerOf({ 'sr-import-one': 'fail' });
    ledger.verdicts.push({
      outcome: 'approved',
      on: '2026-11-29',
      via: 'chat',
      run: null,
      build: OLD,
      app: '0.32.0',
      pack: '0.36.0',
      passed: ['sr-import-one'],
      skipped: [],
      notRun: [],
    });
    // the fail was given later on that day than the verdict counts from: it is the last word
    expect(lastKnown(ledger).get('sr-import-one').s).toBe('fail');
    expect(reasonsOf(list({ ledger }), 'sr-import-one')).toEqual([{ reason: 'failed' }]);
  });

  it('fix-landed: an open fix item with a fix commit on the build', () => {
    const ledger = ledgerOf(
      { 'sr-import-one': 'fail' },
      { more: { fixes: [openFix('sr-import-one')] } },
    );
    expect(reasonsOf(list({ ledger }), 'sr-import-one')).toEqual([{ reason: 'failed' }]);
    const items = list({ ledger, landed: { 'sr-import-one': ['abc1234', 'def5678'] } });
    expect(reasonsOf(items, 'sr-import-one')).toEqual([
      { reason: 'failed' },
      { reason: 'fix-landed', detail: 'abc1234, def5678' },
    ]);
  });

  it('fix-landed: not for an item a later pass closed', () => {
    const closed = { ...openFix('sr-import-one'), closedOn: '2026-11-30', closedBy: RUN };
    const ledger = ledgerOf({ 'sr-import-one': 'pass' }, { more: { fixes: [closed] } });
    const items = list({ ledger, landed: { 'sr-import-one': ['abc1234'] } });
    expect(reasonsOf(items, 'sr-import-one')).toBeUndefined();
  });

  it('text-changed: the step reads differently than when it was answered', () => {
    const ledger = ledgerOf({ 'sr-setup-build': 'pass', 'sr-setup-pack': 'skip' });
    const revs = { ...REVS, 'sr-setup-build': '000000000000', 'sr-setup-pack': '111111111111' };
    const items = retestList({ section, revs, ledger });
    expect(reasonsOf(items, 'sr-setup-build')).toEqual([{ reason: 'text-changed' }]);
    expect(reasonsOf(items, 'sr-setup-pack')).toEqual([{ reason: 'text-changed' }]);
  });

  it('text-changed: not when the answer was given to a wording the step lists in was', () => {
    const ledger = ledgerOf({ 'sr-setup-build': 'pass' });
    const answered = ledger.runs[0].steps['sr-setup-build'].rev;
    const revs = { ...REVS, 'sr-setup-build': '000000000000' };
    const reworded = structuredClone(section);
    reworded.groups[0].steps[0].was = [answered];
    expect(reasonsOf(retestList({ section: reworded, revs, ledger }), 'sr-setup-build')).toBe(
      undefined,
    );
    reworded.groups[0].steps[0].was = ['999999999999'];
    expect(reasonsOf(retestList({ section: reworded, revs, ledger }), 'sr-setup-build')).toEqual([
      { reason: 'text-changed' },
    ]);
  });

  it('code-changed: a file under the covers changed since the commit it was passed on', () => {
    const ledger = ledgerOf({
      'sr-setup-build': 'pass',
      'sr-import-one': 'pass',
      'sr-import-again': 'pass',
    });
    const asked = [];
    const changedSince = (build) => {
      asked.push(build);
      return [
        'apps/desktop/src/main/jobsStart.ts',
        'packages/project/src/builder/flyability/a.ts',
        'packages/project/src/builder/flyability/deep/b.ts',
        'docs/NORTH-STAR.md',
      ];
    };
    const items = list({ ledger, changedSince });
    expect(asked.every((build) => build === OLD)).toBe(true);
    // the section's covers: nothing of the renderer folder changed
    expect(reasonsOf(items, 'sr-setup-build')).toBeUndefined();
    // the group's covers
    expect(reasonsOf(items, 'sr-import-one')).toEqual([
      {
        reason: 'code-changed',
        detail: 'packages/project/src/builder/flyability/a.ts and 1 more',
      },
    ]);
    // the step's own covers
    expect(reasonsOf(items, 'sr-import-again')).toEqual([
      { reason: 'code-changed', detail: 'apps/desktop/src/main/jobsStart.ts' },
    ]);
  });

  it('code-changed: only a pass can go stale, and an unknown commit asks anyway', () => {
    const changed = () => ['packages/project/src/builder/flyability/a.ts'];
    const skipped = list({ ledger: ledgerOf({ 'sr-import-one': 'skip' }), changedSince: changed });
    expect(reasonsOf(skipped, 'sr-import-one')).toBeUndefined();
    const lost = list({ ledger: ledgerOf({ 'sr-import-one': 'pass' }), changedSince: () => null });
    expect(reasonsOf(lost, 'sr-import-one')).toEqual([
      { reason: 'code-changed', detail: `since ${OLD}, a commit this checkout does not have` },
    ]);
  });

  it('code-changed: counts from the build of a verdict recorded per section', () => {
    const ledger = fixture('ledger-valid');
    ledger.runs = [ledger.runs[0]];
    ledger.fixes = [];
    const items = list({
      ledger,
      changedSince: (build) =>
        build === '112f7b456' ? ['apps/desktop/src/main/jobsStart.ts'] : [],
    });
    expect(items).toEqual([
      {
        step: 'sr-import-again',
        reasons: [{ reason: 'code-changed', detail: 'apps/desktop/src/main/jobsStart.ts' }],
      },
      { step: 'sr-real-import', reasons: [{ reason: 'never-run' }] },
    ]);
  });

  it('never-run: his own steps of a tested section, and whatever a verdict left out', () => {
    // a run of his steps only: the two recheck steps were not his to walk
    const mine = list({ ledger: ledgerOf({ 'sr-setup-build': 'pass' }) });
    expect(mine.map((item) => item.step)).toEqual(['sr-setup-pack', 'sr-real-import']);
    expect(mine.every((item) => item.reasons[0].reason === 'never-run')).toBe(true);
    // a run of every step leaves the recheck steps owed too
    const all = list({ ledger: ledgerOf({ 'sr-setup-build': 'pass' }, { scope: 'all' }) });
    expect(all.map((item) => item.step)).toEqual([
      'sr-setup-pack',
      'sr-import-one',
      'sr-import-again',
      'sr-real-import',
    ]);
  });

  it('never-run: a recheck step a verdict lists as not run', () => {
    const ledger = fixture('ledger-valid');
    ledger.runs = [ledger.runs[0]];
    ledger.fixes = [];
    ledger.verdicts[0].passed = ['sr-setup-build', 'sr-setup-pack', 'sr-import-one'];
    ledger.verdicts[0].notRun = ['sr-import-again', 'sr-real-import'];
    expect(list({ ledger }).map((item) => item.step)).toEqual([
      'sr-import-again',
      'sr-real-import',
    ]);
  });

  it('keeps working order and uses only the five reasons', () => {
    const ledger = fixture('ledger-valid');
    const items = list({
      ledger,
      landed: { 'sr-import-one': ['abc1234'] },
      changedSince: () => ['apps/desktop/src/main/jobsStart.ts'],
    });
    const order = allSteps(section).map(({ step }) => step.id);
    const listed = items.map((item) => item.step);
    expect(listed).toEqual(order.filter((id) => listed.includes(id)));
    expect(reasonsOf(items, 'sr-import-one')).toEqual([
      { reason: 'failed' },
      { reason: 'fix-landed', detail: 'abc1234' },
      { reason: 'text-changed' },
    ]);
    for (const item of items)
      for (const { reason } of item.reasons) expect(RETEST_REASONS).toContain(reason);
  });
});

describe('what git knows', () => {
  const log = (...commits) => commits.map(([sha, body]) => `${sha}\x1f${body}\x1e\n`).join('');

  it('reads the steps a commit names from its trailer lines', () => {
    const text = log(
      [
        'aaa1111',
        'fix(spaces): the picker\n\nBody.\n\nTest-step: sr-import-one, sr-import-again\n',
      ],
      ['bbb2222', 'docs: mentions test-step: in prose only\n'],
      ['ccc3333', 'fix: other\r\n\r\ntest-step: sr-real-import\r\n'],
    );
    expect(parseFixLog(text)).toEqual([
      { sha: 'aaa1111', steps: ['sr-import-one', 'sr-import-again'] },
      { sha: 'ccc3333', steps: ['sr-real-import'] },
    ]);
    expect(parseFixLog('')).toEqual([]);
  });

  /** A git that knows the commits named, and a log per range. */
  function fakeGit({ diffs = {}, logs = {}, ancestors = [] }) {
    const calls = [];
    const git = (args) => {
      calls.push(args.join(' '));
      const last = args.at(-1);
      if (args[0] === 'diff' && Object.hasOwn(diffs, last)) return diffs[last];
      if (args[0] === 'log' && Object.hasOwn(logs, last)) return logs[last];
      if (args[0] === 'merge-base' && ancestors.includes(args[2])) return '';
      throw new Error(`git ${args.join(' ')} failed`);
    };
    git.calls = calls;
    return git;
  }

  it('lists the files changed since a commit, asked once, and null without it', () => {
    const git = fakeGit({ diffs: { 'abc1234..HEAD': 'a/b.ts\r\nc.md\n' } });
    const { changedSince } = retestSources(git);
    expect(changedSince('abc1234')).toEqual(['a/b.ts', 'c.md']);
    expect(changedSince('abc1234')).toEqual(['a/b.ts', 'c.md']);
    expect(changedSince('0000000')).toBeNull();
    expect(git.calls.filter((call) => call.startsWith('diff'))).toEqual([
      'diff --name-only abc1234..HEAD',
      'diff --name-only 0000000..HEAD',
    ]);
  });

  it('finds the fix commits after the failing build, for open items only', () => {
    const git = fakeGit({
      logs: {
        'abc1234..HEAD': log(
          ['fff9999', 'fix: again\n\nTest-step: sr-import-one\n'],
          ['eee8888', 'fix: first\n\nTest-step: sr-import-one\nTest-step: sr-setup-pack\n'],
        ),
      },
    });
    const closed = { ...openFix('sr-setup-pack'), closedOn: '2026-11-30', closedBy: RUN };
    const ledger = ledgerOf({}, { more: { fixes: [openFix('sr-import-one'), closed] } });
    expect(retestSources(git).landed(ledger)).toEqual({ 'sr-import-one': ['fff9999', 'eee8888'] });
    expect(retestSources(git).landed(null)).toEqual({});
  });

  it('counts the recorded fix commit once it is on the build, and only once', () => {
    const fixes = [openFix('sr-import-one', 'eee8888aaaa'), openFix('sr-import-again', '1234567')];
    const ledger = ledgerOf({}, { more: { fixes } });
    const git = fakeGit({
      ancestors: ['eee8888aaaa'],
      logs: { 'abc1234..HEAD': log(['eee8888', 'fix: it\n\nTest-step: sr-import-one\n']) },
    });
    // 1234567 is not on this build, and names no trailer: nothing landed for that step
    expect(retestSources(git).landed(ledger)).toEqual({ 'sr-import-one': ['eee8888aaaa'] });
  });

  it('searches the whole history when the failing build is not in this checkout', () => {
    const git = fakeGit({
      logs: { HEAD: log(['fff9999', 'fix: it\n\nTest-step: sr-import-one\n']) },
    });
    const ledger = ledgerOf({}, { more: { fixes: [openFix('sr-import-one')] } });
    expect(retestSources(git).landed(ledger)).toEqual({ 'sr-import-one': ['fff9999'] });
  });
});

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PUSHED,
  VERSION_FILES,
  appVersion,
  gatherFacts,
  packVersion,
  parseLog,
  tryGit,
  utcTime,
} from './facts.mjs';
import { buildStanding } from './logic.mjs';
import { validatePageModel } from './schema.mjs';

/** A git that answers from a table of `args joined by a space`, and fails on anything else. */
function fakeGit(answers) {
  const calls = [];
  const git = (args) => {
    const key = args.join(' ');
    calls.push(key);
    if (!Object.hasOwn(answers, key)) throw new Error(`git ${key} failed`);
    return answers[key];
  };
  git.calls = calls;
  return git;
}

const FILES = {
  [VERSION_FILES.app]: '{ "name": "@aio/desktop", "version": "0.32.0" }',
  [VERSION_FILES.pack]:
    '[project]\nname = "aio-pipelines"\nversion = "0.36.0"\n\n[tool.x]\nversion = "9.9.9"\n',
};
const read = (file) => FILES[file];

const GIT = {
  'rev-parse --short HEAD': 'fbe83c150',
  'show -s --format=%cI HEAD': '2026-11-29T12:30:00+04:00',
  'branch --show-current': 'main',
  [`rev-parse --short --verify --quiet ${PUSHED}`]: '3779e46c5',
  [`log --format=%h%x09%s ${PUSHED}..HEAD`]:
    'fbe83c150\tdocs(plans): a permanent test hub\n8e8c35e0a\tfeat(test-hub): the contract\n',
};

describe('the versions', () => {
  it('reads the app version from the desktop package', () => {
    expect(appVersion(FILES[VERSION_FILES.app])).toBe('0.32.0');
    expect(() => appVersion('{}')).toThrow(/no version/);
  });

  it('reads the processing tools version from the project table only', () => {
    expect(packVersion(FILES[VERSION_FILES.pack])).toBe('0.36.0');
    expect(packVersion('[build]\nversion = "1.0.0"\n[project]\nversion="0.4.2"\n')).toBe('0.4.2');
    expect(() => packVersion('[tool.x]\nversion = "1.0.0"\n')).toThrow(/no \[project\] version/);
  });

  it('reads the files the app and the pack build read', () => {
    expect(VERSION_FILES).toEqual({
      app: 'apps/desktop/package.json',
      pack: 'python/pyproject.toml',
    });
  });
});

describe('times and logs', () => {
  it('writes a commit time as UTC to the second', () => {
    expect(utcTime('2026-11-29T12:30:00+04:00')).toBe('2026-11-29T08:30:00Z');
    expect(() => utcTime('yesterday')).toThrow(/not a time/);
  });

  it('parses a log into commits, a tab in a subject kept', () => {
    expect(parseLog('abc1234\tfix: one\tand a tab\r\n\r\ndef5678\t\n')).toEqual([
      { sha: 'abc1234', subject: 'fix: one\tand a tab' },
      { sha: 'def5678', subject: '(no subject)' },
    ]);
    expect(parseLog('')).toEqual([]);
  });
});

describe('gatherFacts', () => {
  it('gathers the commit, the branch, the versions and what is not pushed', () => {
    expect(gatherFacts({ git: fakeGit(GIT), read })).toEqual({
      commit: 'fbe83c150',
      commitDate: '2026-11-29T08:30:00Z',
      branch: 'main',
      app: '0.32.0',
      pack: '0.36.0',
      unpushed: [
        { sha: 'fbe83c150', subject: 'docs(plans): a permanent test hub' },
        { sha: '8e8c35e0a', subject: 'feat(test-hub): the contract' },
      ],
      lastPushed: '3779e46c5',
    });
  });

  it('has nothing to compare with when the pushed main is not known', () => {
    const rest = Object.fromEntries(
      Object.entries(GIT).filter(([key]) => !key.startsWith('rev-parse --short --verify')),
    );
    const facts = gatherFacts({ git: fakeGit(rest), read });
    expect(facts.lastPushed).toBeNull();
    expect(facts.unpushed).toEqual([]);
  });

  it('names a checkout without a branch', () => {
    const facts = gatherFacts({ git: fakeGit({ ...GIT, 'branch --show-current': '' }), read });
    expect(facts.branch).toBe('detached');
  });

  it('reads a real checkout: its commit, its day, its branch and what the pushed main lacks', () => {
    // A checkout of its own, with dates and a pushed main this test sets, so every value is known
    // without asking git the question the code asks.
    const root = mkdtempSync(join(tmpdir(), 'test-hub-facts-'));
    try {
      const git = (args, date) =>
        execFileSync('git', ['-C', root, ...args], {
          encoding: 'utf8',
          windowsHide: true,
          env: date
            ? { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
            : process.env,
        }).trim();
      const as = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
      git(['init', '-q', '-b', 'main']);
      for (const [file, text] of Object.entries(FILES)) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), text);
      }
      git(['add', '.']);
      git([...as, 'commit', '-q', '-m', 'feat: the first'], '2026-11-28T10:00:00+04:00');
      const first = git(['log', '-1', '--format=%H']);
      writeFileSync(join(root, 'more.txt'), 'more');
      git(['add', '.']);
      git([...as, 'commit', '-q', '-m', 'fix: the second'], '2026-11-29T12:30:00+04:00');
      const second = git(['log', '-1', '--format=%H']);
      expect(second).not.toBe(first);

      // no pushed main yet
      const alone = gatherFacts({ root });
      expect(second.startsWith(alone.commit)).toBe(true);
      expect(alone.commit.length).toBeGreaterThanOrEqual(7);
      expect(alone).toMatchObject({
        commitDate: '2026-11-29T08:30:00Z',
        branch: 'main',
        app: '0.32.0',
        pack: '0.36.0',
        unpushed: [],
        lastPushed: null,
      });
      expect(buildStanding(alone).standing).toBe('unknown');

      // the pushed main is one commit behind
      git(['update-ref', 'refs/remotes/origin/main', first]);
      const ahead = gatherFacts({ root });
      expect(first.startsWith(ahead.lastPushed)).toBe(true);
      expect(ahead.unpushed).toEqual([{ sha: ahead.commit, subject: 'fix: the second' }]);
      expect(buildStanding(ahead)).toEqual({
        standing: 'ahead',
        label: 'On local main, not pushed',
        value: '1 commit',
      });
      const model = {
        format: 'quadrion-test-page/1',
        builtAt: '2026-11-29T12:00:00Z',
        private: false,
        facts: ahead,
        sections: [],
        flaky: [],
      };
      expect(validatePageModel(model)).toEqual([]);

      // the same commit on a feature branch is not "local main"
      git(['checkout', '-q', '-b', 'feat/thing']);
      expect(buildStanding(gatherFacts({ root }))).toEqual({
        standing: 'branch',
        label: 'Branch feat/thing, not on origin main',
        value: '1 commit',
      });

      // pushed: main and the pushed main are one commit
      git(['checkout', '-q', 'main']);
      git(['update-ref', 'refs/remotes/origin/main', second]);
      const pushed = gatherFacts({ root });
      expect(pushed.unpushed).toEqual([]);
      expect(buildStanding(pushed).label).toBe('On origin main');

      // a detached commit has no branch
      git(['checkout', '-q', '--detach', first]);
      const detached = gatherFacts({ root });
      expect(detached.branch).toBe('detached');
      expect(first.startsWith(detached.commit)).toBe(true);
      expect(buildStanding(detached).label).toBe('No branch (a detached commit)');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('what the overview says the build is', () => {
  const TWO = GIT[`log --format=%h%x09%s ${PUSHED}..HEAD`];
  /** The facts of a checkout whose git answers differ from the table above. */
  const factsOf = (answers) => gatherFacts({ git: fakeGit({ ...GIT, ...answers }), read });
  const pushedIs = (sha) => ({ [`rev-parse --short --verify --quiet ${PUSHED}`]: sha });
  const logIs = (log) => ({ [`log --format=%h%x09%s ${PUSHED}..HEAD`]: log });

  it('says "on local main, not pushed" only on main ahead of the pushed main', () => {
    expect(buildStanding(factsOf({}))).toEqual({
      standing: 'ahead',
      label: 'On local main, not pushed',
      value: '2 commits',
    });
    const one = buildStanding(factsOf(logIs('fbe83c150\tdocs(plans): a permanent test hub\n')));
    expect(one.value).toBe('1 commit');
  });

  it('says "on origin main" when main is the pushed commit', () => {
    expect(buildStanding(factsOf({ ...pushedIs('fbe83c150'), ...logIs('') }))).toEqual({
      standing: 'pushed',
      label: 'On origin main',
      value: 'pushed, nothing waits',
    });
    // one commit, written at two lengths
    const long = factsOf({ ...pushedIs('fbe83c150a1b2'), ...logIs('') });
    expect(buildStanding(long).standing).toBe('pushed');
  });

  it('names a feature branch and counts what it has beyond the pushed main', () => {
    const branch = { 'branch --show-current': 'feat/test-hub' };
    expect(buildStanding(factsOf(branch))).toEqual({
      standing: 'branch',
      label: 'Branch feat/test-hub, not on origin main',
      value: '2 commits',
    });
    expect(TWO.trim().split('\n')).toHaveLength(2);
    expect(buildStanding(factsOf({ ...branch, ...pushedIs('fbe83c150'), ...logIs('') }))).toEqual({
      standing: 'branch',
      label: 'Branch feat/test-hub',
      value: 'the same commit as origin main',
    });
    expect(buildStanding(factsOf({ ...branch, ...logIs('') }))).toEqual({
      standing: 'branch',
      label: 'Branch feat/test-hub',
      value: 'behind origin main',
    });
  });

  it('never calls a branch or a checkout without one "local main"', () => {
    for (const name of ['feat/test-hub', 'fix/main', 'maintenance', '']) {
      const { label } = buildStanding(factsOf({ 'branch --show-current': name }));
      expect(label).not.toMatch(/local main/i);
    }
    expect(buildStanding(factsOf({ 'branch --show-current': '' })).label).toBe(
      'No branch (a detached commit), not on origin main',
    );
  });

  it('says so when main lags the pushed main, and when there is no pushed main to compare', () => {
    expect(buildStanding(factsOf(logIs('')))).toEqual({
      standing: 'behind',
      label: 'On local main',
      value: 'behind origin main',
    });
    const rest = Object.fromEntries(
      Object.entries(GIT).filter(([key]) => !key.startsWith('rev-parse --short --verify')),
    );
    expect(buildStanding(gatherFacts({ git: fakeGit(rest), read }))).toEqual({
      standing: 'unknown',
      label: 'On local main',
      value: 'origin main is not known here',
    });
  });
});

describe('tryGit', () => {
  it('gives null when git fails', () => {
    expect(tryGit(fakeGit({}), ['rev-parse', 'nope'])).toBeNull();
    expect(tryGit(fakeGit({ status: 'clean' }), ['status'])).toBe('clean');
  });
});

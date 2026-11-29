// The page and the way back, joined: runs made by the page's own rules (logic.mjs) go through
// record.mjs, as a results file and as a store listing, and the ledger must hold every answer.
// The two were built apart; this is where their shapes have to agree.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { buildModel } from './build.mjs';
import { PATHS, readJson, readLedger } from './files.mjs';
import {
  activeRunId,
  carriedDocs,
  hubView,
  makeRunDoc,
  makeRunId,
  makeStepDoc,
  readResultsFile,
  sectionOf,
  soundRuns,
  stampOf,
  toResultsFile,
} from './logic.mjs';
import { laterBuild, record } from './record.mjs';
import { retestList } from './retest.mjs';
import { STORE, validateLedger, validateResultsFile } from './schema.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'test-hub-roundtrip-'));
const fixture = (name) => join(here, '__fixtures__', `${name}.json`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SECTION = { ...readJson(join(here, '__fixtures__', 'section-valid.json')), state: 'ready' };
const LABELS = {
  'fly.picker.import': 'Import',
  'fly.picker.scanning': 'Reading the export...',
  'fly.picker.imported': 'Already imported, will merge',
};
const BUILD_A = 'aaaaaaa01';
const BUILD_B = 'bbbbbbb02';
const NOTE = 'The picker stayed empty after the reading line.';

/** A made-up checkout with the sample section as handed over, and a private folder beside it. */
function place(name) {
  const root = join(dir, name, 'checkout');
  mkdirSync(join(root, PATHS.sections), { recursive: true });
  writeFileSync(join(root, PATHS.sections, 'sample-rooms.json'), JSON.stringify(SECTION));
  return { root, privateDir: join(dir, name, 'private') };
}

/** The page model of a build, with the ledger as the checkout holds it. */
function modelOf(commit, ledger = null) {
  const facts = {
    commit,
    commitDate: '2026-11-30T07:00:00Z',
    branch: 'main',
    app: '0.32.0',
    pack: '0.36.0',
    unpushed: [],
    lastPushed: null,
  };
  return buildModel({
    sections: [SECTION],
    ledgers: ledger ? { 'sample-rooms': ledger } : {},
    labels: LABELS,
    facts,
    builtAt: '2026-11-30T07:30:00Z',
  }).model;
}

/**
 * The page, as far as its rules go: it keeps the runs, takes an answer into the open run of its
 * build (or starts one), and approves the way page.html does.
 */
function page(model, runs = {}, scope = 'all') {
  const section = model.sections[0];
  const view = () => sectionOf(hubView(model, runs, { [section.id]: scope }), section.id);
  const run = (now) => {
    let id = activeRunId(runs, section.id, model.facts.commit);
    if (!id) {
      id = makeRunId(section, now);
      runs[id] = { ...makeRunDoc(section, model.facts, scope, now), steps: {} };
    }
    return id;
  };
  return {
    runs,
    view,
    answer(stepId, s, time, c = '') {
      const now = new Date(time);
      const item = view().steps.find((entry) => entry.step.id === stepId);
      runs[run(now)].steps[stepId] = makeStepDoc({ s, c }, item.step, now);
    },
    approve(time) {
      const now = new Date(time);
      const current = view();
      expect(current.approve).toBe('offered');
      const id = run(now);
      Object.assign(runs[id].steps, carriedDocs(current, id));
      Object.assign(runs[id], { scope, verdict: 'approved', approvedAt: stampOf(now) });
      return id;
    },
  };
}

/** The runs as the Artifact's store lists them, the way a session saves the listing. */
function listingOf(runs) {
  const collections = { [STORE.runs]: [] };
  for (const [id, { steps, ...data }] of Object.entries(runs)) {
    collections[STORE.runs].push({ id, data });
    collections[STORE.steps(id)] = Object.entries(steps).map(([step, doc]) => ({
      id: step,
      data: doc,
    }));
  }
  return { format: STORE.exportFormat, collections };
}

const rows = (run) =>
  Object.fromEntries(Object.entries(run.steps).map(([id, { s, t, rev }]) => [id, { s, t, rev }]));

describe('a run of the page, recorded', () => {
  it('belongs to one build, and every answer reaches the ledger as it was given', async () => {
    const { root, privateDir } = place('rows');
    const first = page(modelOf(BUILD_A));
    first.answer('sr-setup-build', 'pass', '2026-11-30T08:01:00Z');
    first.answer('sr-setup-pack', 'pass', '2026-11-30T08:02:00Z');
    first.answer('sr-import-one', 'fail', '2026-11-30T08:05:00Z', NOTE);
    first.answer('sr-real-import', 'skip', '2026-11-30T08:06:00Z', 'No own export today.');
    const [runA] = Object.keys(first.runs);
    expect(runA).toBe('sample-rooms-20261130T080100');

    const file = toResultsFile(first.runs, new Date('2026-11-30T08:10:00Z'));
    expect(validateResultsFile(file)).toEqual([]);
    const result = await record({ exported: file, privateDir, root, commits: () => [] });
    expect(result.problems).toEqual([]);
    const ledger = readLedger(root, 'sample-rooms');
    expect(validateLedger(ledger)).toEqual([]);
    expect(ledger.runs).toHaveLength(1);
    expect(ledger.runs[0]).toMatchObject({ id: runA, build: BUILD_A, scope: 'all' });
    expect(ledger.runs[0].steps).toEqual(rows(first.runs[runA]));
    expect(JSON.stringify(ledger)).not.toContain('picker');
    expect(ledger.fixes).toEqual([
      expect.objectContaining({ step: 'sr-import-one', build: BUILD_A, closedOn: null }),
    ]);

    // the next build is another run: the page does not add to the run of the first
    const second = page(modelOf(BUILD_B, ledger), structuredClone(first.runs));
    second.answer('sr-import-one', 'pass', '2026-11-30T12:00:00Z');
    expect(Object.keys(second.runs)).toEqual([runA, 'sample-rooms-20261130T120000']);
    expect(second.runs['sample-rooms-20261130T120000'].build).toBe(BUILD_B);
  });

  it('keeps a fix item open after a pass on the failing build, until a later build passes', async () => {
    const { root, privateDir } = place('same-build');
    const save = (runs, time) =>
      record({
        exported: toResultsFile(runs, new Date(time)),
        privateDir,
        root,
        commits: () => [],
      });
    const first = page(modelOf(BUILD_A));
    first.answer('sr-setup-build', 'pass', '2026-11-30T08:01:00Z');
    first.answer('sr-import-one', 'fail', '2026-11-30T08:05:00Z', NOTE);
    await save(first.runs, '2026-11-30T08:10:00Z');

    // he presses Works on the same build: the fix cannot be in it
    first.answer('sr-import-one', 'pass', '2026-11-30T08:20:00Z');
    expect(first.view().steps.find((i) => i.step.id === 'sr-import-one').status).toBe('pass');
    await save(first.runs, '2026-11-30T08:30:00Z');
    let ledger = readLedger(root, 'sample-rooms');
    expect(ledger.runs[0].steps['sr-import-one'].s).toBe('pass');
    expect(ledger.fixes).toEqual([expect.objectContaining({ closedOn: null, closedBy: null })]);

    // the build made from that ledger keeps the step due, and so does the page on that build
    const revs = Object.fromEntries(
      modelOf(BUILD_A).sections[0].groups.flatMap((g) => g.steps.map((s) => [s.id, s.rev])),
    );
    expect(retestList({ section: SECTION, revs, ledger }).map((item) => item.step)).toContain(
      'sr-import-one',
    );
    const stale = page(modelOf(BUILD_A, ledger), structuredClone(first.runs));
    expect(stale.view().steps.find((i) => i.step.id === 'sr-import-one').status).toBe('due');
    expect(stale.view().approve).not.toBe('offered');

    // on the next build the pass counts, and closes the item
    const second = page(modelOf(BUILD_B, ledger), structuredClone(first.runs));
    expect(second.view().steps.find((i) => i.step.id === 'sr-import-one').status).toBe('due');
    second.answer('sr-import-one', 'pass', '2026-11-30T12:00:00Z');
    expect(second.view().steps.find((i) => i.step.id === 'sr-import-one').status).toBe('pass');
    await save(second.runs, '2026-11-30T12:10:00Z');
    ledger = readLedger(root, 'sample-rooms');
    expect(ledger.fixes).toEqual([
      expect.objectContaining({
        build: BUILD_A,
        closedOn: '2026-11-30',
        closedBy: 'sample-rooms-20261130T120000',
      }),
    ]);
  });

  it('takes an approval with its carried answers, from the results file and from the store alike', async () => {
    const first = page(modelOf(BUILD_A));
    first.answer('sr-setup-build', 'pass', '2026-11-30T08:01:00Z');
    first.answer('sr-setup-pack', 'pass', '2026-11-30T08:02:00Z');
    first.answer('sr-import-one', 'fail', '2026-11-30T08:05:00Z', NOTE);
    first.answer('sr-real-import', 'skip', '2026-11-30T08:06:00Z', 'No own export today.');
    const [runA] = Object.keys(first.runs);

    const places = { file: place('approve-file'), store: place('approve-store') };
    for (const { root, privateDir } of Object.values(places))
      await record({
        exported: toResultsFile(first.runs, new Date('2026-11-30T08:10:00Z')),
        privateDir,
        root,
        commits: () => [],
      });
    const afterA = readLedger(places.file.root, 'sample-rooms');

    const second = page(modelOf(BUILD_B, afterA), structuredClone(first.runs));
    expect(second.view().approve).toBe('failed');
    second.answer('sr-import-one', 'pass', '2026-11-30T12:00:00Z');
    second.answer('sr-import-again', 'pass', '2026-11-30T12:01:00Z');
    const runB = second.approve('2026-11-30T12:05:00Z');

    // the approving run accounts for the answers that still stood, each with its own time
    const approved = second.runs[runB];
    expect(Object.keys(approved.steps).sort()).toEqual([
      'sr-import-again',
      'sr-import-one',
      'sr-real-import',
      'sr-setup-build',
      'sr-setup-pack',
    ]);
    expect(approved.steps['sr-setup-build'].t).toBe('2026-11-30T08:01:00Z');
    expect(approved.steps['sr-real-import']).toMatchObject({
      s: 'skip',
      c: 'No own export today.',
    });

    const exports = {
      file: toResultsFile(second.runs, new Date('2026-11-30T12:10:00Z')),
      store: listingOf(second.runs),
    };
    // what the page downloads reads back as the runs it held, and so does the store
    expect(readResultsFile(exports.file).runs).toEqual(second.runs);
    const stored = Object.entries(second.runs).map(([id, { steps, ...data }]) => ({
      id,
      data,
      steps: Object.entries(steps).map(([step, doc]) => ({ id: step, data: doc })),
    }));
    expect(soundRuns(stored)).toEqual({
      runs: second.runs,
      dropped: 0,
      unsound: { runs: [], steps: [] },
    });

    const ledgers = {};
    for (const [kind, { root, privateDir }] of Object.entries(places)) {
      const result = await record({
        exported: exports[kind],
        privateDir,
        root,
        now: new Date('2026-11-30T12:10:00Z'),
        commits: () => [],
      });
      expect(result.problems).toEqual([]);
      ledgers[kind] = readLedger(root, 'sample-rooms');
      expect(readJson(join(root, PATHS.sections, 'sample-rooms.json')).state).toBe('approved');
    }
    expect(ledgers.store).toEqual(ledgers.file);

    const ledger = ledgers.file;
    expect(validateLedger(ledger)).toEqual([]);
    expect(ledger.runs.map((run) => [run.id, run.build])).toEqual([
      [runA, BUILD_A],
      [runB, BUILD_B],
    ]);
    expect(ledger.runs[1].steps).toEqual(rows(approved));
    expect(ledger.verdicts).toEqual([
      {
        outcome: 'approved',
        on: '2026-11-30',
        via: 'page',
        run: runB,
        build: BUILD_B,
        app: '0.32.0',
        pack: '0.36.0',
        passed: ['sr-setup-build', 'sr-setup-pack', 'sr-import-one', 'sr-import-again'],
        skipped: ['sr-real-import'],
        notRun: [],
      },
    ]);
    expect(ledger.fixes).toEqual([expect.objectContaining({ closedBy: runB })]);
  });

  it('gives a skip carried from the ledger a reason, so the approving run holds the contract', async () => {
    const { root, privateDir } = place('carried-skip');
    const first = page(modelOf(BUILD_A));
    first.answer('sr-real-import', 'skip', '2026-11-30T08:06:00Z', 'No own export today.');
    const [runA] = Object.keys(first.runs);
    await record({
      exported: toResultsFile(first.runs, new Date('2026-11-30T08:10:00Z')),
      privateDir,
      root,
      commits: () => [],
    });
    // another browser: the store is empty, the skip is known from the ledger only (no note)
    const second = page(modelOf(BUILD_B, readLedger(root, 'sample-rooms')), {}, 'mine');
    second.answer('sr-setup-build', 'pass', '2026-11-30T12:00:00Z');
    second.answer('sr-setup-pack', 'pass', '2026-11-30T12:01:00Z');
    const runB = second.approve('2026-11-30T12:05:00Z');
    expect(second.runs[runB].steps['sr-real-import']).toMatchObject({
      s: 'skip',
      c: `Skipped in run ${runA}.`,
      t: '2026-11-30T08:06:00Z',
    });
    const file = toResultsFile(second.runs, new Date('2026-11-30T12:10:00Z'));
    expect(validateResultsFile(file)).toEqual([]);
    const result = await record({ exported: file, privateDir, root, commits: () => [] });
    expect(result.problems).toEqual([]);
  });

  it('counts the recheck steps a run of his own steps left out as proven, not as answered', async () => {
    const { root, privateDir } = place('mine');
    const mine = page(modelOf(BUILD_A), {}, 'mine');
    mine.answer('sr-setup-build', 'pass', '2026-11-30T08:01:00Z');
    mine.answer('sr-setup-pack', 'pass', '2026-11-30T08:02:00Z');
    mine.answer('sr-real-import', 'pass', '2026-11-30T08:03:00Z');
    const runId = mine.approve('2026-11-30T08:05:00Z');
    expect(Object.keys(mine.runs[runId].steps)).toEqual([
      'sr-setup-build',
      'sr-setup-pack',
      'sr-real-import',
    ]);
    const result = await record({
      exported: listingOf(mine.runs),
      privateDir,
      root,
      commits: () => [],
    });
    expect(result.problems).toEqual([]);
    const ledger = readLedger(root, 'sample-rooms');
    expect(Object.keys(ledger.runs[0].steps)).not.toContain('sr-import-one');
    expect(ledger.runs[0].scope).toBe('mine');
    expect(ledger.verdicts[0]).toMatchObject({
      run: runId,
      passed: [
        'sr-setup-build',
        'sr-setup-pack',
        'sr-import-one',
        'sr-import-again',
        'sr-real-import',
      ],
      skipped: [],
      notRun: [],
    });
  });

  it('leaves out a run of an archived section: history takes no answer', async () => {
    const { root, privateDir } = place('archived');
    const archived = { ...SECTION, state: 'archived', note: 'docs/sessions/2026-10-31-a-note.md' };
    writeFileSync(join(root, PATHS.sections, 'sample-rooms.json'), JSON.stringify(archived));
    const first = page(modelOf(BUILD_A));
    first.answer('sr-setup-build', 'pass', '2026-11-30T08:01:00Z');
    const result = await record({
      exported: toResultsFile(first.runs, new Date('2026-11-30T08:10:00Z')),
      privateDir,
      root,
      commits: () => [],
    });
    expect(result.problems).toEqual([
      'sample-rooms-20261130T080100 is of sample-rooms, which is archived history; left out.',
    ]);
    expect(result.written).toEqual([]);
    expect(readLedger(root, 'sample-rooms')).toBeNull();
  });
});

describe('which build is later', () => {
  /** A checkout of its own under the temporary folder, with `commit(name, body)` and `git`. */
  const checkout = (name) => {
    const root = join(dir, name);
    mkdirSync(root, { recursive: true });
    const git = (...args) =>
      execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
    git('init', '-q', '-b', 'main');
    const as = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
    const commit = (file, body = '') => {
      writeFileSync(join(root, `${file}.txt`), file);
      git('add', `${file}.txt`);
      git(...as, 'commit', '-q', '-m', file, ...(body ? ['-m', body] : []));
      return git('rev-parse', '--short=9', 'HEAD');
    };
    return { root, git, as, commit };
  };

  it('asks git: the passing build holds the failing one and a commit more', () => {
    const { root, git, commit } = checkout('git');
    const one = commit('one');
    const two = commit('two');
    git('checkout', '-q', '-b', 'side', one);
    const side = commit('side');
    const later = laterBuild(root);
    expect(later(one, two)).toBe(true);
    expect(later(one, one.slice(0, 7))).toBe(false);
    // a pass on an older build than the failing one closes nothing
    expect(later(two, one)).toBe(false);
    // a commit this checkout does not have: another build is all that can be said
    expect(later(one, '0123456789abcdef')).toBe(true);
    expect(laterBuild(join(dir, 'no-checkout'))(one, two)).toBe(true);
    // the failing build is not in the passing one at all (see the rebase below)
    expect(later(two, side)).toBe(true);
    // a dozen git commands: slow while the whole project runs beside it
  }, 60_000);

  it('closes an item whose failing build was rebased away, when the pass holds the fix', () => {
    // main: base, other. The feature branch fails on its build, is rebased onto main, gets its
    // fix, and lands; he passes the step on main. The failing commit is in no later build.
    const { root, git, as, commit } = checkout('git-rebase');
    const base = commit('base');
    git('checkout', '-q', '-b', 'feat');
    const failing = commit('feature');
    git('checkout', '-q', 'main');
    commit('other');
    git('checkout', '-q', 'feat');
    git(...as, 'rebase', '-q', 'main');
    const rebased = git('rev-parse', '--short=9', 'HEAD');
    const fix = commit('fix', 'Test-step: sr-import-one');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'feat');
    const passing = git('rev-parse', '--short=9', 'HEAD');
    git('checkout', '-q', '-b', 'elsewhere', base);
    const elsewhere = commit('elsewhere');
    expect(new Set([base, failing, rebased, fix, elsewhere]).size).toBe(5);
    expect(passing).toBe(fix);

    const later = laterBuild(root);
    expect(later(failing, passing, { fixedIn: null })).toBe(true);
    expect(later(failing, passing, { fixedIn: fix })).toBe(true);
    // the build after the rebase, before the fix: the named fix is not in it
    expect(later(failing, rebased, { fixedIn: fix })).toBe(false);
    // a fix that sits on another line than the passing build
    expect(later(failing, passing, { fixedIn: elsewhere })).toBe(false);
    // the very same build never closes, whatever is named
    expect(later(failing, failing, { fixedIn: fix })).toBe(false);
    // and an older build than the failing one does not either
    expect(later(failing, base, { fixedIn: null })).toBe(false);
  }, 60_000);

  it('records the pass after a rebase: the item closes and names the fix', async () => {
    const { root, git, as, commit } = checkout('git-rebase-record');
    commit('base');
    mkdirSync(join(root, PATHS.sections), { recursive: true });
    writeFileSync(
      join(root, PATHS.sections, 'sample-rooms.json'),
      JSON.stringify({ ...readJson(fixture('section-valid')), state: 'ready' }),
    );
    git('checkout', '-q', '-b', 'feat');
    const failing = commit('feature');
    git('checkout', '-q', 'main');
    commit('other');
    git('checkout', '-q', 'feat');
    git(...as, 'rebase', '-q', 'main');
    const fix = commit('fix', 'Test-step: sr-import-one');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'feat');

    const runOn = (build, stamp, s) => ({
      id: `sample-rooms-${stamp.replaceAll(/[-:]/g, '').replace('Z', '')}`,
      section: 'sample-rooms',
      build,
      app: '0.32.0',
      pack: '0.36.0',
      startedAt: stamp,
      scope: 'mine',
      verdict: null,
      approvedAt: null,
      steps: {
        'sr-import-one': {
          s,
          c: s === 'fail' ? 'A note.' : '',
          t: stamp.replace(':00:00Z', ':05:00Z'),
          rev: '0123456789ab',
          assets: [],
        },
      },
    });
    const privateDir = join(dir, 'git-rebase-private');
    const take = (run) =>
      record({
        exported: {
          format: 'quadrion-test-hub-results/1',
          savedAt: '2026-12-02T12:00:00Z',
          source: 'page',
          runs: [run],
        },
        privateDir,
        root,
      });
    await take(runOn(failing, '2026-12-01T09:00:00Z', 'fail'));
    expect(readLedger(root, 'sample-rooms').fixes).toMatchObject([
      { step: 'sr-import-one', build: failing, fixedIn: fix, closedOn: null },
    ]);
    // a pass on the failing build itself changes nothing
    await take(runOn(failing, '2026-12-01T15:00:00Z', 'pass'));
    expect(readLedger(root, 'sample-rooms').fixes[0].closedOn).toBe(null);
    await take(runOn(fix, '2026-12-02T09:00:00Z', 'pass'));
    expect(readLedger(root, 'sample-rooms').fixes).toMatchObject([
      {
        build: failing,
        fixedIn: fix,
        closedOn: '2026-12-02',
        closedBy: 'sample-rooms-20261202T090000',
      },
    ]);
  }, 60_000);
});

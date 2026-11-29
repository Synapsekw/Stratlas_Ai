import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import { afterAll, describe, expect, it } from 'vitest';
import { PATHS, readJson, readLedger, repoRoot } from './files.mjs';
import { approve, fixItemText, fromListing, record } from './record.mjs';
import { validateByFormat, validateLedger, validateResultsFile } from './schema.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const fixture = (name) => join(here, '__fixtures__', `${name}.json`);
const dir = mkdtempSync(join(tmpdir(), 'test-hub-record-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FIRST = 'sample-rooms-20261129T101500';
const LATER = 'sample-rooms-20261130T090000';
const NOTE = 'The picker stayed empty after the reading line.';
const sectionFile = (root) => join(root, PATHS.sections, 'sample-rooms.json');
const ledgerPath = (root) => join(root, PATHS.results, 'sample-rooms.json');

/**
 * A made-up checkout with a copy of the sample section, and a private folder beside it. Every
 * test works on these copies: no real section file is ever approved here.
 */
function place(name, state = 'ready') {
  const root = join(dir, name, 'checkout');
  mkdirSync(join(root, PATHS.sections), { recursive: true });
  writeFileSync(
    sectionFile(root),
    JSON.stringify({ ...readJson(fixture('section-valid')), state }),
  );
  return { root, privateDir: join(dir, name, 'private') };
}

/** Every file under a folder, as one text. */
function everything(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
    .join('\n');
}

const listing = () => readJson(fixture('record-listing'));
const laterListing = () => readJson(fixture('record-listing-later'));
const at = (time) => new Date(time);
const noCommits = () => [];

describe('fromListing', () => {
  it('turns the store into a results file the contract accepts', () => {
    const { results, problems } = fromListing(laterListing(), '2026-11-30T10:00:00Z');
    expect(problems).toEqual([]);
    expect(validateResultsFile(results)).toEqual([]);
    expect(results.source).toBe('store');
    expect(results.runs.map((run) => run.id)).toEqual([FIRST, LATER]);
    expect(results.runs[0].steps['sr-import-one'].c).toBe(NOTE);
  });

  it('gives the same runs as the results file the page saves', () => {
    const { results } = fromListing(listing(), '2026-11-29T11:00:00Z');
    expect(results.runs).toEqual(readJson(fixture('results-file')).runs);
  });

  it('names what is not part of the store, without quoting it', () => {
    const exported = listing();
    exported.collections['runs/sample-rooms-20260101T000000/steps'] = [
      { id: 'sr-setup-build', data: { c: 'A private note.' } },
    ];
    exported.collections.drafts = [{ id: 'x', data: { text: 'A private note.' } }];
    const { results, problems } = fromListing(exported, '2026-11-29T11:00:00Z');
    expect(results.runs).toHaveLength(1);
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).not.toContain('private');
  });

  it('refuses a listing without collections', () => {
    expect(() => fromListing({ format: 'artifact-db-export' }, '2026-11-29T11:00:00Z')).toThrow(
      /collections/,
    );
  });
});

describe('recording an export', () => {
  it('writes ledger rows without any note text, formatted as the repository wants', async () => {
    const { root, privateDir } = place('rows');
    const result = await record({
      exported: listing(),
      privateDir,
      root,
      now: at('2026-11-29T11:00:00Z'),
      commits: noCommits,
    });
    expect(result.problems).toEqual([]);
    expect(result.written).toEqual(['docs/testing/results/sample-rooms.json']);

    const ledger = readLedger(root, 'sample-rooms');
    expect(validateLedger(ledger)).toEqual([]);
    expect(ledger.runs).toHaveLength(1);
    expect(ledger.runs[0]).toMatchObject({
      id: FIRST,
      granularity: 'step',
      scope: 'mine',
      build: 'fbe83c150',
      recordedAt: '2026-11-29T11:00:00Z',
    });
    expect(ledger.runs[0].steps['sr-import-one']).toEqual({
      s: 'fail',
      t: '2026-11-29T10:20:00Z',
      rev: '23456789abcd',
    });
    expect(ledger.verdicts).toEqual([]);

    const text = readFileSync(ledgerPath(root), 'utf8');
    const options = await prettier.resolveConfig(fixture('ledger-valid'));
    expect(await prettier.check(text, { ...options, filepath: ledgerPath(root) })).toBe(true);
  });

  it('keeps the notes, the answers and the screenshot ids in the private folder only', async () => {
    const { root, privateDir } = place('notes');
    const result = await record({ exported: listing(), privateDir, root, commits: noCommits });
    const inRepo = everything(root);
    for (const secret of [NOTE, 'Waits for the step before it.', 'None differs.', 'asset-1'])
      expect(inRepo).not.toContain(secret);

    expect(result.privateFiles).toEqual([join(privateDir, 'runs', `${FIRST}.json`)]);
    const saved = readJson(result.privateFiles[0]);
    expect(validateByFormat(saved)).toEqual({ kind: 'results', issues: [] });
    expect(saved.runs[0].steps['sr-import-one']).toMatchObject({ c: NOTE, assets: ['asset-1'] });
    expect(saved.runs[0].steps['sr-real-import'].a).toBe('None differs.');
  });

  it('reads the results file the page saves to the same ledger as the store listing', async () => {
    const a = place('from-listing');
    const b = place('from-file');
    const now = at('2026-11-29T11:00:00Z');
    await record({ exported: listing(), ...a, now, commits: noCommits });
    await record({ exported: readJson(fixture('results-file')), ...b, now, commits: noCommits });
    expect(readLedger(b.root, 'sample-rooms')).toEqual(readLedger(a.root, 'sample-rooms'));
    expect(readJson(join(b.privateDir, 'runs', `${FIRST}.json`)).runs).toEqual(
      readJson(join(a.privateDir, 'runs', `${FIRST}.json`)).runs,
    );
  });

  it('opens one fix item per failed step and prints the line its fix commit carries', async () => {
    const { root, privateDir } = place('fix');
    const result = await record({ exported: listing(), privateDir, root, commits: noCommits });
    expect(readLedger(root, 'sample-rooms').fixes).toEqual([
      {
        step: 'sr-import-one',
        openedOn: '2026-11-29',
        build: 'fbe83c150',
        run: FIRST,
        fixedIn: null,
        closedOn: null,
        closedBy: null,
      },
    ]);
    expect(result.fixItems).toHaveLength(1);
    const { text } = result.fixItems[0];
    expect(text).toContain('Fix item: sr-import-one');
    expect(text).toContain('Import one export');
    expect(text).toContain('step 3');
    expect(text).toContain('build fbe83c150');
    expect(text).toMatch(/^\s+Test-step: sr-import-one$/m);
    expect(text).toContain(NOTE);
    expect(text).toContain('asset-1');
    expect(text).toContain('e2e ');
  });

  it('changes nothing when the same export is recorded a second time', async () => {
    const { root, privateDir } = place('twice');
    const options = { exported: listing(), privateDir, root, commits: noCommits };
    await record({ ...options, now: at('2026-11-29T11:00:00Z') });
    const ledger = readFileSync(ledgerPath(root), 'utf8');
    const notes = everything(privateDir);
    const section = readFileSync(sectionFile(root), 'utf8');

    const again = await record({ ...options, now: at('2026-12-03T08:00:00Z') });
    expect(again.written).toEqual([]);
    expect(again.privateFiles).toEqual([]);
    expect(again.fixItems).toHaveLength(1);
    expect(readFileSync(ledgerPath(root), 'utf8')).toBe(ledger);
    expect(everything(privateDir)).toBe(notes);
    expect(readFileSync(sectionFile(root), 'utf8')).toBe(section);

    const asFile = await record({
      ...options,
      exported: readJson(fixture('results-file')),
      now: at('2026-12-04T08:00:00Z'),
    });
    expect([asFile.written, asFile.privateFiles]).toEqual([[], []]);
  });

  it('notes the commit that names the step, and leaves the item open', async () => {
    const { root, privateDir } = place('fixed-in');
    const asked = [];
    const commits = (build) => {
      asked.push(build);
      return [
        { sha: 'c'.repeat(40), message: 'docs: a note\n\nNothing about a step.' },
        {
          sha: '9f8e7d6c5b4a39281706f5e4d3c2b1a098765432',
          message: 'fix: x\n\nTest-step: sr-import-one',
        },
        { sha: 'e'.repeat(40), message: 'fix: older\n\nTest-step: sr-import-one' },
      ];
    };
    const result = await record({ exported: listing(), privateDir, root, commits });
    expect(asked).toEqual(['fbe83c150']);
    const [item] = readLedger(root, 'sample-rooms').fixes;
    expect(item).toMatchObject({ fixedIn: '9f8e7d6c5', closedOn: null, closedBy: null });
    expect(result.fixItems[0].text).toContain('A fix landed in 9f8e7d6c5');
    expect(result.fixItems[0].text).toContain('Only a later pass');
  });

  it('closes the fix item on a later pass, and keeps the fixing commit on it', async () => {
    const { root, privateDir } = place('close');
    const fix = [
      { sha: '9f8e7d6c5b4a39281706f5e4d3c2b1a098765432', message: 'Test-step: sr-import-one' },
    ];
    await record({ exported: listing(), privateDir, root, commits: () => fix });
    const result = await record({ exported: laterListing(), privateDir, root, commits: noCommits });
    const ledger = readLedger(root, 'sample-rooms');
    expect(validateLedger(ledger)).toEqual([]);
    expect(ledger.fixes).toEqual([
      {
        step: 'sr-import-one',
        openedOn: '2026-11-29',
        build: 'fbe83c150',
        run: FIRST,
        fixedIn: '9f8e7d6c5',
        closedOn: '2026-11-30',
        closedBy: LATER,
      },
    ]);
    expect(result.fixItems).toEqual([]);
  });

  it('records the verdict of a run approved on the page and approves the section copy', async () => {
    const { root, privateDir } = place('verdict');
    const exported = laterListing();
    const answers = exported.collections[`runs/${FIRST}/steps`];
    exported.collections[`runs/${FIRST}/steps`] = answers.filter(
      (doc) => doc.id !== 'sr-real-import',
    );
    const result = await record({ exported, privateDir, root, commits: noCommits });
    expect(result.problems).toEqual([]);
    const verdict = {
      outcome: 'approved',
      on: '2026-11-30',
      via: 'page',
      run: LATER,
      build: '0a1b2c3d4',
      app: '0.32.0',
      pack: '0.36.0',
      passed: ['sr-setup-build', 'sr-setup-pack', 'sr-import-one', 'sr-import-again'],
      skipped: [],
      notRun: ['sr-real-import'],
    };
    expect(readLedger(root, 'sample-rooms').verdicts).toEqual([verdict]);
    expect(result.verdicts).toEqual([{ section: 'sample-rooms', ...verdict }]);
    expect(readJson(sectionFile(root)).state).toBe('approved');
    expect(result.written).toEqual([
      'docs/testing/results/sample-rooms.json',
      'docs/testing/sections/sample-rooms.json',
    ]);
    const text = readFileSync(sectionFile(root), 'utf8');
    const options = await prettier.resolveConfig(fixture('section-valid'));
    expect(await prettier.check(text, { ...options, filepath: sectionFile(root) })).toBe(true);

    const again = await record({ exported, privateDir, root, commits: noCommits });
    expect([again.written, again.privateFiles]).toEqual([[], []]);
  });

  it('counts a proven step as passed only when the run walked his own steps', async () => {
    const { root, privateDir } = place('scope');
    const exported = laterListing();
    exported.collections[`runs/${FIRST}/steps`] = [];
    exported.collections[`runs/${LATER}/steps`] = exported.collections[
      `runs/${LATER}/steps`
    ].filter((doc) => doc.id === 'sr-import-one');
    exported.collections.runs[1].data.scope = 'all';
    await record({ exported, privateDir, root, commits: noCommits });
    expect(readLedger(root, 'sample-rooms').verdicts[0]).toMatchObject({
      passed: ['sr-import-one'],
      notRun: ['sr-setup-build', 'sr-setup-pack', 'sr-import-again', 'sr-real-import'],
    });

    const mine = place('scope-mine');
    exported.collections.runs[1].data.scope = 'mine';
    await record({ exported, ...mine, commits: noCommits });
    expect(readLedger(mine.root, 'sample-rooms').verdicts[0]).toMatchObject({
      passed: ['sr-import-one', 'sr-import-again'],
      notRun: ['sr-setup-build', 'sr-setup-pack', 'sr-real-import'],
    });
  });

  it('does not record a verdict with a failed step in its run, or on a section still building', async () => {
    const failed = place('verdict-failed');
    const exported = laterListing();
    exported.collections[`runs/${LATER}/steps`][0].data = {
      ...exported.collections[`runs/${LATER}/steps`][0].data,
      s: 'fail',
    };
    const a = await record({ exported, ...failed, commits: noCommits });
    expect(a.problems.join('\n')).toMatch(/sr-import-one failed in it/);
    expect(readLedger(failed.root, 'sample-rooms').verdicts).toEqual([]);
    expect(readJson(sectionFile(failed.root)).state).toBe('ready');

    const building = place('verdict-building', 'building');
    const b = await record({ exported: laterListing(), ...building, commits: noCommits });
    expect(b.problems.join('\n')).toMatch(/still "building"/);
    expect(readLedger(building.root, 'sample-rooms').runs).toHaveLength(2);
    expect(readLedger(building.root, 'sample-rooms').verdicts).toEqual([]);
    expect(readJson(sectionFile(building.root)).state).toBe('building');
  });

  it('leaves out a run the contract refuses and records the others', async () => {
    const { root, privateDir } = place('invalid');
    const exported = laterListing();
    const fail = exported.collections[`runs/${FIRST}/steps`].find(
      (doc) => doc.id === 'sr-import-one',
    );
    fail.data.c = '';
    exported.collections[`runs/${LATER}/steps`][1].data.extra = 'A private note.';
    exported.collections.runs.push({
      id: 'sample-rooms-20261201T090000',
      data: { ...exported.collections.runs[0].data, startedAt: '2026-12-01T09:00:00Z' },
    });
    const result = await record({ exported, privateDir, root, commits: noCommits });
    expect(result.problems).toHaveLength(2);
    expect(result.problems[0]).toMatch(/101500 is not valid.*a fail needs a note/);
    expect(result.problems[1]).toMatch(/090000 is not valid.*extra/);
    expect(result.problems.join('\n')).not.toContain('private');
    expect(readLedger(root, 'sample-rooms').runs.map((run) => run.id)).toEqual([
      'sample-rooms-20261201T090000',
    ]);
    expect(everything(root)).not.toContain('private');
  });

  it('leaves out a run of a section without a file, and one whose id is not of its section', async () => {
    const { root, privateDir } = place('strangers');
    const exported = listing();
    const data = exported.collections.runs[0].data;
    exported.collections.runs.push(
      { id: 'other-rooms-20261129T101500', data: { ...data, section: 'other-rooms' } },
      { id: 'made-up-name-20261129T101500', data },
    );
    const result = await record({ exported, privateDir, root, commits: noCommits });
    expect(result.problems).toHaveLength(2);
    expect(result.problems[0]).toMatch(/other-rooms, which has no file/);
    expect(result.problems[1]).toMatch(/not a run id of the section sample-rooms/);
    expect(readLedger(root, 'sample-rooms').runs).toHaveLength(1);
    expect(existsSync(join(root, PATHS.results, 'other-rooms.json'))).toBe(false);
    expect(readdirSync(join(privateDir, 'runs'))).toEqual([`${FIRST}.json`]);
  });

  it('keeps a step id the section does not have out of the ledger, a retired one in', async () => {
    const { root, privateDir } = place('unknown-step');
    const exported = listing();
    const pass = exported.collections[`runs/${FIRST}/steps`][0].data;
    exported.collections[`runs/${FIRST}/steps`].push(
      { id: 'sr-made-up', data: pass },
      { id: 'sr-import-legacy', data: pass },
    );
    const result = await record({ exported, privateDir, root, commits: noCommits });
    expect(result.problems).toEqual([expect.stringMatching(/sr-made-up, which sample-rooms/)]);
    const steps = readLedger(root, 'sample-rooms').runs[0].steps;
    expect(Object.keys(steps)).toContain('sr-import-legacy');
    expect(Object.keys(steps)).not.toContain('sr-made-up');
  });

  it('refuses a private folder inside the checkout, inside this repository, or none', async () => {
    const { root } = place('inside');
    const options = { exported: listing(), root, commits: noCommits };
    await expect(record({ ...options, privateDir: join(root, 'private') })).rejects.toThrow(
      /inside the repository/,
    );
    await expect(
      record({ ...options, privateDir: join(repoRoot, 'tools', 'test-hub', 'dist') }),
    ).rejects.toThrow(/inside the repository/);
    await expect(record({ ...options, privateDir: null })).rejects.toThrow(/private folder/);
    expect(existsSync(join(root, 'private'))).toBe(false);
    expect(existsSync(join(root, PATHS.results))).toBe(false);
  });

  it('refuses a file that is neither a listing nor a results file', async () => {
    const { root, privateDir } = place('format');
    const options = { privateDir, root, commits: noCommits };
    await expect(record({ ...options, exported: { format: 'something-else' } })).rejects.toThrow(
      /neither a store listing/,
    );
    const broken = { ...readJson(fixture('results-file')), note: 'A private note.' };
    await expect(record({ ...options, exported: broken })).rejects.toThrow(/not valid/);
    expect(existsSync(join(root, PATHS.results))).toBe(false);
  });
});

describe('an approval on the page after a verdict recorded per section', () => {
  // The real telecom section: approved by a backfilled verdict that lists every step, with the
  // steps nobody ran as not run. He then passes those on the page, his own steps only, and
  // approves. The steps the first verdict passed must stay passed.
  const telecom = (name) => {
    const root = join(dir, name, 'checkout');
    for (const folder of [PATHS.sections, PATHS.results]) {
      mkdirSync(join(root, folder), { recursive: true });
      copyFileSync(join(repoRoot, folder, 'telecom.json'), join(root, folder, 'telecom.json'));
    }
    return { root, privateDir: join(dir, name, 'private') };
  };
  const RUN = 'telecom-20261201T090000';
  const pageRun = (ids, extra = {}) => ({
    format: 'quadrion-test-hub-results/1',
    savedAt: '2026-12-01T10:00:00Z',
    source: 'page',
    runs: [
      {
        id: RUN,
        section: 'telecom',
        build: '0a1b2c3d4',
        app: '0.32.0',
        pack: '0.36.0',
        startedAt: '2026-12-01T09:00:00Z',
        scope: 'mine',
        verdict: 'approved',
        approvedAt: '2026-12-01T09:30:00Z',
        steps: Object.fromEntries(
          ids.map((id, i) => [
            id,
            { s: 'pass', c: '', t: `2026-12-01T09:0${i + 1}:00Z`, rev: '0123456789ab', assets: [] },
          ]),
        ),
        ...extra,
      },
    ],
  });

  it('keeps what the earlier verdict passed, and adds what he ran since', async () => {
    const { root, privateDir } = telecom('after-backfill');
    const before = readLedger(root, 'telecom');
    const [backfill] = before.verdicts;
    expect(backfill.run && before.runs.find((run) => run.id === backfill.run).granularity).toBe(
      'section',
    );
    const owed = backfill.notRun;
    expect(owed.length).toBeGreaterThan(0);
    const all = readJson(join(root, PATHS.sections, 'telecom.json'))
      .groups.flatMap((group) => group.steps)
      .map((step) => step.id);

    const result = await record({ exported: pageRun(owed), privateDir, root, commits: noCommits });
    expect(result.problems).toEqual([]);
    const [verdict] = result.verdicts;
    expect(verdict).toMatchObject({ via: 'page', run: RUN, skipped: [], notRun: [] });
    expect(verdict.passed).toEqual(all);
    expect(validateLedger(readLedger(root, 'telecom'))).toEqual([]);
  });

  it('leaves a step the earlier verdict did not run as not run, and keeps its skips', async () => {
    const { root, privateDir } = telecom('after-backfill-partly');
    const file = join(root, PATHS.results, 'telecom.json');
    const ledger = readJson(file);
    const [backfill] = ledger.verdicts;
    const [first, ...rest] = backfill.notRun;
    const skipped = backfill.passed.pop();
    backfill.skipped.push(skipped);
    writeFileSync(file, JSON.stringify(ledger));

    const result = await record({
      exported: pageRun([first]),
      privateDir,
      root,
      commits: noCommits,
    });
    const [verdict] = result.verdicts;
    expect(verdict.notRun).toEqual(rest);
    expect(verdict.skipped).toEqual([skipped]);
    expect(verdict.passed).toContain(first);
    expect(verdict.passed).toHaveLength(backfill.passed.length + 1);
  });
});

describe('a verdict given in chat', () => {
  it('lists every step as passed, skipped or never run, and approves the section copy', async () => {
    const { root } = place('chat');
    const result = await approve({
      root,
      section: 'sample-rooms',
      build: '0a1b2c3d4',
      notRun: ['sr-real-import'],
      skipped: ['sr-import-again'],
      app: '0.32.0',
      pack: '0.36.0',
      now: at('2026-11-30T15:00:00Z'),
    });
    const verdict = {
      outcome: 'approved',
      on: '2026-11-30',
      via: 'chat',
      run: null,
      build: '0a1b2c3d4',
      app: '0.32.0',
      pack: '0.36.0',
      passed: ['sr-setup-build', 'sr-setup-pack', 'sr-import-one'],
      skipped: ['sr-import-again'],
      notRun: ['sr-real-import'],
    };
    const ledger = readLedger(root, 'sample-rooms');
    expect(validateLedger(ledger)).toEqual([]);
    expect(ledger.verdicts).toEqual([verdict]);
    expect(result.verdict).toEqual({ section: 'sample-rooms', ...verdict });
    expect(result.written).toEqual([
      'docs/testing/results/sample-rooms.json',
      'docs/testing/sections/sample-rooms.json',
    ]);
    expect(readJson(sectionFile(root)).state).toBe('approved');
  });

  it('changes nothing when it is recorded again', async () => {
    const { root } = place('chat-twice');
    const options = {
      root,
      section: 'sample-rooms',
      build: '0a1b2c3d4',
      app: '0.32.0',
      pack: '0.36.0',
    };
    await approve({ ...options, now: at('2026-11-30T15:00:00Z') });
    const ledger = readFileSync(ledgerPath(root), 'utf8');
    const again = await approve({ ...options, now: at('2026-12-05T15:00:00Z') });
    expect(again.written).toEqual([]);
    expect(again.verdict.on).toBe('2026-11-30');
    expect(readFileSync(ledgerPath(root), 'utf8')).toBe(ledger);
  });

  it("follows the ledger: a recorded skip stays a skip, and the versions are the run's", async () => {
    const { root, privateDir } = place('chat-ledger');
    const exported = listing();
    exported.collections[`runs/${FIRST}/steps`] = exported.collections[
      `runs/${FIRST}/steps`
    ].filter((doc) => doc.id !== 'sr-import-one');
    await record({ exported, privateDir, root, commits: noCommits });
    const { verdict } = await approve({ root, section: 'sample-rooms', build: 'fbe83c150a1' });
    expect(verdict).toMatchObject({
      app: '0.32.0',
      pack: '0.36.0',
      passed: ['sr-setup-build', 'sr-setup-pack', 'sr-import-one', 'sr-real-import'],
      skipped: ['sr-import-again'],
      notRun: [],
    });
  });

  it('does not approve over a step that failed last, unless it is named as not run', async () => {
    const { root, privateDir } = place('chat-failed');
    await record({ exported: listing(), privateDir, root, commits: noCommits });
    const options = { root, section: 'sample-rooms', build: 'fbe83c150' };
    await expect(approve(options)).rejects.toThrow(/sr-import-one failed last/);
    expect(readLedger(root, 'sample-rooms').verdicts).toEqual([]);
    expect(readJson(sectionFile(root)).state).toBe('ready');

    const { verdict } = await approve({ ...options, notRun: ['sr-import-one'] });
    expect(verdict.notRun).toEqual(['sr-import-one']);
    const ledger = readLedger(root, 'sample-rooms');
    expect(ledger.fixes[0].closedOn).toBe(null);
    expect(validateLedger(ledger)).toEqual([]);
  });

  it('does not approve over an open fix item whose step passed only on the failing build', async () => {
    const { root, privateDir } = place('chat-open-fix');
    await record({ exported: listing(), privateDir, root, commits: noCommits });
    // the same run, on the same build: he answers the failed step again, and it works now
    const again = listing();
    const answers = again.collections[`runs/${FIRST}/steps`];
    Object.assign(answers.find((doc) => doc.id === 'sr-import-one').data, {
      s: 'pass',
      c: '',
      t: '2026-11-29T11:00:00Z',
      assets: [],
    });
    await record({ exported: again, privateDir, root, commits: noCommits });
    const before = readFileSync(ledgerPath(root), 'utf8');
    expect(JSON.parse(before).fixes).toMatchObject([{ step: 'sr-import-one', closedOn: null }]);

    const options = { root, section: 'sample-rooms', build: 'fbe83c150' };
    const refusal = await approve(options).catch((error) => error.message);
    expect(refusal).toMatch(/sr-import-one \(failed on build fbe83c150\)/);
    expect(refusal).toMatch(/open fix item/);
    expect(refusal).toMatch(/--not-run/);
    expect(refusal).toMatch(/nothing was recorded/);
    // a later build by name does not help either: the ledger holds no pass on it
    await expect(approve({ ...options, build: '0a1b2c3d4' })).rejects.toThrow(/open fix item/);
    // nor does his word that it was skipped: the item is closed by a pass, or left as not run
    await expect(approve({ ...options, skipped: ['sr-import-one'] })).rejects.toThrow(
      /open fix item/,
    );
    expect(readFileSync(ledgerPath(root), 'utf8')).toBe(before);
    expect(readJson(sectionFile(root)).state).toBe('ready');

    const { verdict } = await approve({ ...options, notRun: ['sr-import-one'] });
    expect(verdict.notRun).toEqual(['sr-import-one']);
    expect(readLedger(root, 'sample-rooms').fixes[0].closedOn).toBe(null);
  });

  it('approves once the step passed on a later build and the item is closed', async () => {
    const { root, privateDir } = place('chat-closed-fix');
    await record({ exported: listing(), privateDir, root, commits: noCommits });
    await record({ exported: laterListing(), privateDir, root, commits: noCommits });
    expect(readLedger(root, 'sample-rooms').fixes[0].closedOn).toBe('2026-11-30');
    const { verdict } = await approve({ root, section: 'sample-rooms', build: '0a1b2c3d4' });
    expect(verdict.passed).toContain('sr-import-one');
  });

  it('refuses a section still building, an unknown section, an unknown step and no build', async () => {
    const building = place('chat-building', 'building');
    const versions = { app: '0.32.0', pack: '0.36.0' };
    const on = (root, extra = {}) =>
      approve({ root, section: 'sample-rooms', build: '0a1b2c3d4', ...versions, ...extra });
    await expect(on(building.root)).rejects.toThrow(/still "building"/);
    expect(readJson(sectionFile(building.root)).state).toBe('building');

    const { root } = place('chat-refused');
    await expect(on(root, { section: 'other-rooms' })).rejects.toThrow(/no section file/);
    await expect(on(root, { notRun: ['sr-made-up'] })).rejects.toThrow(/no step sr-made-up/);
    await expect(on(root, { build: undefined })).rejects.toThrow(/--build/);
    await expect(on(root, { build: 'main' })).rejects.toThrow(/--build/);
    await expect(on(root, { on: '30 Nov' })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(
      on(root, { notRun: ['sr-real-import'], skipped: ['sr-real-import'] }),
    ).rejects.toThrow(/both/);
    await expect(on(root, { app: undefined, pack: undefined })).rejects.toThrow(/--app/);
    expect(existsSync(ledgerPath(root))).toBe(false);
    expect(readJson(sectionFile(root)).state).toBe('ready');
  });

  it('reads the versions of the checkout when nothing else names them', async () => {
    const { root } = place('chat-versions');
    mkdirSync(join(root, 'apps', 'desktop'), { recursive: true });
    mkdirSync(join(root, 'python'), { recursive: true });
    writeFileSync(join(root, 'apps', 'desktop', 'package.json'), '{ "version": "0.33.1" }');
    writeFileSync(join(root, 'python', 'pyproject.toml'), '[project]\nversion = "0.37.0"\n');
    const { verdict } = await approve({ root, section: 'sample-rooms', build: '0a1b2c3d4' });
    expect(verdict).toMatchObject({ app: '0.33.1', pack: '0.37.0' });
  });
});

describe('fixItemText', () => {
  it('still reads when the step is gone from the section and nothing private is at hand', () => {
    const text = fixItemText({
      item: { step: 'sr-import-legacy', openedOn: '2026-11-29', build: 'fbe83c150', run: FIRST },
      section: readJson(fixture('section-valid')),
      answer: undefined,
    });
    expect(text).toContain('Fix item: sr-import-legacy');
    expect(text).toContain('Test-step: sr-import-legacy');
  });
});

describe('record.mjs, the command', () => {
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [join(here, 'record.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, QUADRION_TEST_HUB_PRIVATE: '', ...env },
    });
  /** The export copied out of the repository, as a session would hold it. */
  const exportIn = (name, from) => {
    const file = join(dir, name, 'export.json');
    copyFileSync(fixture(from), file);
    return file;
  };

  it('records a listing, prints the fix item, and says so when nothing is new', () => {
    const { root, privateDir } = place('cli');
    const file = exportIn('cli', 'record-listing');
    const first = run([file, '--private', privateDir, '--root', root]);
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('Wrote docs/testing/results/sample-rooms.json');
    expect(first.stdout).toContain('Fix item: sr-import-one');
    expect(first.stdout).toMatch(/^\s+Test-step: sr-import-one$/m);
    expect(validateLedger(readLedger(root, 'sample-rooms'))).toEqual([]);

    const second = run([file, '--root', root], { QUADRION_TEST_HUB_PRIVATE: privateDir });
    expect(second.status).toBe(0);
    expect(second.stdout).toContain('Nothing new');
    expect(second.stdout).toContain('Fix item: sr-import-one');
  });

  it('records the page verdict of a later listing and reports no open fix item', () => {
    const { root, privateDir } = place('cli-later');
    const file = exportIn('cli-later', 'record-listing-later');
    const result = run([file, '--private', privateDir, '--root', root]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Verdict: sample-rooms approved on 2026-11-30 (page)');
    expect(result.stdout).toContain('Never run (0): none');
    expect(result.stdout).toContain('No open fix item.');
    expect(readJson(sectionFile(root)).state).toBe('approved');
  });

  it('records a verdict given in chat with --approve', () => {
    const { root } = place('cli-approve');
    const args = ['--approve', 'sample-rooms', '--build', '0a1b2c3d4', '--root', root];
    const versions = ['--app', '0.32.0', '--pack', '0.36.0', '--on', '2026-11-30'];
    const result = run([...args, ...versions, '--not-run', 'sr-real-import,sr-import-again']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('approved on 2026-11-30 (chat), build 0a1b2c3d4');
    expect(result.stdout).toContain('Never run (2): sr-import-again, sr-real-import');
    expect(readLedger(root, 'sample-rooms').verdicts[0]).toMatchObject({ via: 'chat', run: null });
    expect(readJson(sectionFile(root)).state).toBe('approved');
  });

  it('refuses a private folder or an export inside a repository, and writes nothing', () => {
    const { root, privateDir } = place('cli-inside');
    const file = exportIn('cli-inside', 'record-listing');
    const inside = run([file, '--private', join(root, 'notes'), '--root', root]);
    expect(inside.status).toBe(1);
    expect(inside.stderr).toMatch(/inside the repository/);
    const fromRepo = run([fixture('record-listing'), '--private', privateDir, '--root', root]);
    expect(fromRepo.status).toBe(1);
    expect(fromRepo.stderr).toMatch(/inside the repository/);
    const none = run([file, '--root', root]);
    expect(none.status).toBe(1);
    expect(none.stderr).toMatch(/private folder/);
    expect(existsSync(join(root, PATHS.results))).toBe(false);
    expect(existsSync(privateDir)).toBe(false);
  });

  it('exits 1 on what it left out, and on a command it does not understand', () => {
    const { root, privateDir } = place('cli-problems', 'building');
    const file = exportIn('cli-problems', 'record-listing-later');
    const result = run([file, '--private', privateDir, '--root', root]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Left out: .*still "building"/);
    expect(run(['--root', root]).stderr).toMatch(/Usage/);
    expect(run(['--close', 'sr-import-one', '--root', root]).stderr).toMatch(/Unknown option/);
    expect(run(['--approve', '--root', root]).stderr).toMatch(/--approve needs a value/);
  });
});

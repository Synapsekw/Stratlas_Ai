import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  approvalIssues,
  checkRepo,
  commitStateOf,
  coversIssues,
  orderIssues,
  parseArgs,
  report,
  wasIssues,
} from './check.mjs';
import { sectionRevs } from './build.mjs';
import { loadCatalogue } from './catalogue.mjs';
import { VERSION_FILES } from './facts.mjs';
import { ledgerFile, PATHS, repoRoot } from './files.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '__fixtures__');
const fixture = (name) => JSON.parse(readFileSync(join(fixtures, `${name}.json`), 'utf8'));
const clone = (value) => structuredClone(value);
// The fixture needs one demo project; the section says which commit brought it.
const base = { ...fixture('check-section'), demos: { 'Two rooms': 'a2a59e64a' } };
/** Git as the checks see it unless a test brings its own: every commit is in the build. */
const inBuild = () => 'known';
const baseLedger = fixture('check-ledger');
/**
 * A test that starts git, or the command that asks git, through check.mjs: under a second on an
 * idle computer, several seconds under the full suite's load. Long enough for a loaded machine,
 * short enough that a git that hangs still fails the test.
 */
const GIT_TIMEOUT = 30_000;

// A small repository: one e2e spec, one unit test file, a label catalogue. Each check gets its
// own docs/testing in it.
const root = mkdtempSync(join(tmpdir(), 'test-hub-check-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const copy = (name, to) => {
  mkdirSync(dirname(join(root, to)), { recursive: true });
  cpSync(join(fixtures, name), join(root, to));
};
copy('check-e2e-spec.txt', 'apps/desktop/e2e/check-flow.spec.ts');
copy('check-unit-test.txt', 'packages/sample/src/rooms.test.ts');
copy('check-labels.txt', `${PATHS.catalogue}/rooms.ts`);

const write = (file, value) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(
    join(root, file),
    typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`,
  );
};
/** Lays out docs/testing afresh: sections by id (or `{ file, section }`), ledgers by section id. */
function layout(sections, ledgers = {}, extra = {}) {
  rmSync(join(root, 'docs'), { recursive: true, force: true });
  for (const entry of sections) {
    const { file, section } = entry.section ? entry : { file: `${entry.id}.json`, section: entry };
    write(`${PATHS.sections}/${file}`, section);
  }
  for (const [id, ledger] of Object.entries(ledgers)) write(ledgerFile(id), ledger);
  for (const [file, value] of Object.entries(extra)) write(file, value);
}
async function check(sections, ledgers, options = {}, extra = {}) {
  layout(sections, ledgers, extra);
  return checkRepo({ root, commitState: inBuild, ...options });
}
/** `level path code` per finding, sorted, so a list reads as a table. */
const lines = (result) => result.findings.map((f) => `${f.level} ${f.path} ${f.code}`).sort();

/** The fixture with one change. */
const changed = (change) => {
  const section = clone(base);
  change(section);
  return section;
};
const step = (section, id) => section.groups.flatMap((g) => g.steps).find((s) => s.id === id);
/** A section without any demo project: nothing in it is asked of git (the command's tests). */
const noDemos = (section) => {
  const out = clone(section);
  delete out.demos;
  for (const s of out.groups.flatMap((g) => g.steps))
    s.needs = s.needs.filter((need) => !Object.hasOwn(need, 'demo'));
  return out;
};
/** Another sound section that shares nothing with the fixture. */
const other = (state = 'approved') => {
  const section = changed((s) => Object.assign(s, { id: 'other-rooms', prefix: 'or', order: 92 }));
  section.state = state;
  section.retired = ['or-import-legacy'];
  for (const s of section.groups.flatMap((g) => g.steps)) {
    s.id = s.id.replace(/^ck-/, 'or-');
    s.after = s.after.map((id) => id.replace(/^ck-/, 'or-'));
  }
  return section;
};
const otherLedger = () => {
  const ledger = JSON.parse(
    JSON.stringify(baseLedger).replaceAll('check-rooms', 'other-rooms').replaceAll('"ck-', '"or-'),
  );
  return ledger;
};

describe('a sound section', () => {
  it('passes as ready with nothing to report', async () => {
    const result = await check([base]);
    expect(result.findings).toEqual([]);
    expect(result.sections).toEqual([
      {
        file: 'docs/testing/sections/check-rooms.json',
        id: 'check-rooms',
        state: 'ready',
        strict: true,
        steps: 6,
      },
    ]);
  });

  it('passes as approved with a verdict that accounts for every step', async () => {
    const result = await check([changed((s) => (s.state = 'approved'))], {
      'check-rooms': baseLedger,
    });
    expect(result.findings).toEqual([]);
  });

  it('passes when there is no section at all, and none of the folders', async () => {
    rmSync(join(root, 'docs'), { recursive: true, force: true });
    const result = await checkRepo({ root });
    expect(result).toEqual({ findings: [], errors: [], warnings: [], sections: [] });
    expect(report(result).join('\n')).toContain('No section files');
  });
});

describe('shape and identity, an error in every state', () => {
  it('reports the issues of the contract with the file, and stops there for that section', async () => {
    const section = changed((s) => {
      s.state = 'building';
      s.groups[0].steps[0].kind = 'auto';
      s.groups[1].phase = 'setup-again';
    });
    const result = await check([section]);
    expect(lines(result)).toEqual([
      'error groups[0].steps[0].kind enum',
      'error groups[1].phase unknown-phase',
    ]);
    expect(result.errors[0].file).toBe('docs/testing/sections/check-rooms.json');
    expect(result.sections[0]).toMatchObject({ strict: false, steps: 0 });
  });

  it('reports a file that is not JSON', async () => {
    const result = await check([base], {}, {}, { [`${PATHS.sections}/torn.json`]: '{ "id": ' });
    expect(lines(result)).toEqual(['error (file) unreadable']);
    expect(result.errors[0].file).toBe('docs/testing/sections/torn.json');
  });

  it('reports a section whose id is not its file name', async () => {
    const result = await check([{ file: 'rooms.json', section: base }]);
    expect(lines(result)).toEqual(['error id file-name']);
    expect(result.errors[0].message).toContain('check-rooms.json');
  });

  it('reports an order, a prefix and a step id that two sections share', async () => {
    const twin = other('ready');
    twin.order = base.order;
    twin.prefix = base.prefix;
    for (const s of twin.groups.flatMap((g) => g.steps)) {
      s.id = s.id.replace(/^or-/, 'ck-twin-');
      s.after = s.after.map((id) => id.replace(/^or-/, 'ck-twin-'));
    }
    twin.groups[2].steps[0].id = 'ck-view-room';
    const result = await check([base, twin]);
    expect(lines(result)).toEqual([
      'error groups[2].steps[0].id duplicate-id',
      'error order duplicate-order',
      'error prefix duplicate-prefix',
    ]);
    expect(result.errors.every((f) => f.file.endsWith('other-rooms.json'))).toBe(true);
    expect(result.errors.every((f) => !f.message.startsWith('other-rooms'))).toBe(true);
  });

  it('reports a ledger that is broken or belongs to another section, in every state', async () => {
    const noted = clone(baseLedger);
    noted.runs[0].note = 'A note has no place here.';
    let result = await check([changed((s) => (s.state = 'building'))], { 'check-rooms': noted });
    expect(lines(result)).toEqual(['error runs[0].note unknown-field']);
    expect(result.errors[0].file).toBe('docs/testing/results/check-rooms.json');

    result = await check([base], { 'check-rooms': otherLedger() });
    expect(lines(result)).toEqual(['error section ledger-section']);
  });

  it('reports a broken occasional failures file', async () => {
    const result = await check(
      [base],
      {},
      {},
      {
        [PATHS.flaky]: { format: 'quadrion-test-flaky/1', items: [{ spec: 'a.spec.ts' }] },
      },
    );
    expect(result.errors.map((f) => `${f.file} ${f.code}`)).toEqual([
      'docs/testing/known-flaky.json required',
      'docs/testing/known-flaky.json required',
      'docs/testing/known-flaky.json required',
    ]);
  });
});

describe('order, an error in every state', () => {
  const building = (change) =>
    changed((s) => {
      s.state = 'building';
      change(s);
    });

  it('reports a phase out of order, naming both phases', async () => {
    const section = building((s) => {
      s.groups[2].phase = 'setup';
    });
    const result = await check([section]);
    expect(lines(result)).toEqual(['error groups[2].phase phase-order']);
    expect(result.errors[0].message).toMatch(/"setup" comes before "import"/);
  });

  it('lets two groups share a phase', async () => {
    const section = building((s) => {
      s.groups[2].phase = 'import';
    });
    expect((await check([section])).findings).toEqual([]);
  });

  it('reports a section that does not start with a setup group', async () => {
    const section = building((s) => {
      s.groups[0].phase = 'import';
    });
    expect(lines(await check([section]))).toEqual(['error groups[0].phase setup-first']);
  });

  it('reports a first step that does not compare the build', async () => {
    const section = building((s) => {
      const [build, pack] = s.groups[0].steps;
      build.after = ['ck-setup-pack'];
      pack.after = [];
      s.groups[0].steps = [pack, build];
    });
    const result = await check([section]);
    expect(lines(result)).toEqual(['error groups[0].steps[0] setup-build']);
    expect(result.errors[0].step).toBe('ck-setup-pack');
  });

  it('reports a setup group that never checks the processing tools version', async () => {
    const section = building((s) => {
      const pack = step(s, 'ck-setup-pack');
      pack.expect = 'The version is the newest.';
      pack.needs = [];
    });
    expect(lines(await check([section]))).toEqual(['error groups[0].steps setup-pack']);
  });

  it('takes a needed pack, or a printed {{pack}}, as the tools check', async () => {
    const needsOnly = building((s) => {
      step(s, 'ck-setup-pack').expect = 'The version is the newest.';
    });
    const printOnly = building((s) => {
      step(s, 'ck-setup-pack').needs = [];
    });
    expect((await check([needsOnly])).findings).toEqual([]);
    expect((await check([printOnly])).findings).toEqual([]);
  });

  it('reports a dependency on a later step, on itself, on a retired and on an unknown step', async () => {
    const section = building((s) => {
      step(s, 'ck-import-one').after = ['ck-import-again', 'ck-import-one'];
      step(s, 'ck-view-room').after = ['ck-import-legacy', 'ck-import-nowhere'];
    });
    const result = await check([section]);
    expect(lines(result)).toEqual([
      'error groups[1].steps[0].after[0] after-later',
      'error groups[1].steps[0].after[1] after-self',
      'error groups[2].steps[0].after[0] after-retired',
      'error groups[2].steps[0].after[1] after-unknown',
    ]);
    expect(result.errors[0].message).toBe(
      'groups[1].steps[0].after[0] (ck-import-one): "ck-import-again" is step 4 and this is ' +
        'step 3; a step depends only on earlier ones.',
    );
  });

  it('allows a dependency on a step of an approved section only', async () => {
    const section = building((s) => {
      step(s, 'ck-import-one').after = ['or-import-one', 'or-import-legacy'];
    });
    const approved = await check([section, other('approved')], { 'other-rooms': otherLedger() });
    expect(lines(approved)).toEqual(['error groups[1].steps[0].after[1] after-retired']);

    const ready = await check([section, other('ready')]);
    expect(lines(ready)).toEqual([
      'error groups[1].steps[0].after[0] after-unapproved',
      'error groups[1].steps[0].after[1] after-retired',
    ]);
    expect(ready.errors[0].message).toContain('other-rooms');
  });

  it('is a pure function of the section and the steps of the others', () => {
    const section = changed((s) => (s.groups[1].phase = 'edge'));
    expect(
      orderIssues(section, { steps: new Map(), retired: new Map() }).map((i) => i.code),
    ).toEqual(['phase-order']);
  });
});

/** The same defects in a `building` and in a `ready` section. */
async function bothStates(change) {
  const draft = await check([
    changed((s) => {
      s.state = 'building';
      change(s);
    }),
  ]);
  const handed = await check([changed(change)]);
  expect(lines(handed)).toEqual(lines(draft).map((line) => line.replace(/^warning/, 'error')));
  expect(draft.errors).toEqual([]);
  expect(handed.warnings).toEqual([]);
  return { draft, handed, table: lines(draft) };
}

describe('proofs: a warning while building, an error from ready', () => {
  it('reports a spec and a unit test file that are not there', async () => {
    const { table, handed } = await bothStates((s) => {
      step(s, 'ck-import-one').proof[0].spec = 'gone.spec.ts';
      step(s, 'ck-setup-pack').proof[0].file = 'packages/sample/src/gone.test.ts';
    });
    expect(table).toEqual([
      'warning groups[0].steps[1].proof[0] proof-file',
      'warning groups[1].steps[0].proof[0] proof-file',
    ]);
    expect(handed.errors[1].message).toBe(
      'groups[1].steps[0].proof[0] (ck-import-one): there is no file ' +
        'apps/desktop/e2e/gone.spec.ts.',
    );
  });

  it('reports a renamed test title, with the nearest title of the file', async () => {
    const { table, handed } = await bothStates((s) => {
      step(s, 'ck-import-again').proof[0].test = 'moving a finding point survives a re-import';
      step(s, 'ck-setup-pack').proof[0].test = 'refuses an import on old tools';
    });
    expect(table).toEqual([
      'warning groups[0].steps[1].proof[0] proof-test',
      'warning groups[1].steps[1].proof[0] proof-test',
    ]);
    expect(handed.errors[1].message).toContain(
      'The nearest is "moving a finding point survives a second import"',
    );
  });

  it('reports a cited test that is switched off', async () => {
    const { table } = await bothStates((s) => {
      step(s, 'ck-import-one').proof[0].test = 'a test that is switched off';
    });
    expect(table).toEqual(['warning groups[1].steps[0].proof[0] proof-test-skipped']);
  });

  it('reports a step without any proof', async () => {
    const { table } = await bothStates((s) => {
      step(s, 'ck-view-room').proof = [];
    });
    expect(table).toEqual(['warning groups[2].steps[0].proof proof-missing']);
  });

  it('reports a recheck step that no test or run drove', async () => {
    const { table } = await bothStates((s) => {
      step(s, 'ck-import-one').proof = [{ type: 'eye', why: 'It looks right.' }];
    });
    expect(table).toEqual(['warning groups[1].steps[0].proof proof-recheck']);
  });

  it('reports an eye and a data step that do not say why', async () => {
    const { table } = await bothStates((s) => {
      step(s, 'ck-setup-pack').proof.pop();
      step(s, 'ck-real-import').proof.pop();
    });
    expect(table).toEqual([
      'warning groups[0].steps[1].proof proof-eye',
      'warning groups[3].steps[0].proof proof-eye',
    ]);
  });

  it('reports an eye and a data step that nothing drove: the eye sentence is not a proof', async () => {
    const { table, handed } = await bothStates((s) => {
      step(s, 'ck-view-room').proof.shift();
      step(s, 'ck-real-import').proof.shift();
    });
    expect(table).toEqual([
      'warning groups[2].steps[0].proof proof-driven',
      'warning groups[3].steps[0].proof proof-driven',
    ]);
    expect(handed.errors[0].message).toContain('an "e2e", "unit" or "run" proof beside');
    // a planned proof drives nothing yet
    const planned = await bothStates((s) => {
      step(s, 'ck-view-room').proof[0] = { type: 'planned', task: 'T5', what: 'The view.' };
    });
    expect(planned.table).toEqual([
      'warning groups[2].steps[0].proof proof-driven',
      'warning groups[2].steps[0].proof[0] proof-planned',
    ]);
  });

  it('reports a real run that does not name the build it ran on', async () => {
    const { table, handed } = await bothStates((s) => {
      delete step(s, 'ck-import-again').proof[1].build;
      delete step(s, 'ck-real-import').proof[0].build;
    });
    expect(table).toEqual([
      'warning groups[1].steps[1].proof[1] proof-run-build',
      'warning groups[3].steps[0].proof[0] proof-run-build',
    ]);
    expect(handed.errors[0].message).toContain('2026-11-29');
  });

  it('only warns about those two on a section that is approved already', async () => {
    const section = changed((s) => {
      s.state = 'approved';
      step(s, 'ck-view-room').proof.shift();
      delete step(s, 'ck-real-import').proof[0].build;
      // what was an error before the rule stays one
      step(s, 'ck-import-one').proof = [{ type: 'eye', why: 'It looks right.' }];
    });
    const result = await check([section], { 'check-rooms': baseLedger });
    expect(lines(result)).toEqual([
      'error groups[1].steps[0].proof proof-recheck',
      'warning groups[2].steps[0].proof proof-driven',
      'warning groups[3].steps[0].proof[0] proof-run-build',
    ]);
    // at the gate of a draft both are errors
    const gated = await check(
      [changed((s) => Object.assign(s, { ...section, state: 'building' }))],
      {},
      { ready: ['check-rooms'] },
    );
    expect(gated.errors.map((f) => f.code).sort()).toEqual([
      'proof-driven',
      'proof-recheck',
      'proof-run-build',
    ]);
  });

  it('reports a planned proof, also next to a real one', async () => {
    const { table, draft } = await bothStates((s) => {
      step(s, 'ck-import-one').proof.push({ type: 'planned', task: 'T5', what: 'The list.' });
      step(s, 'ck-import-again').proof = [{ type: 'planned', task: 'T6', what: 'The mark.' }];
    });
    expect(table).toEqual([
      'warning groups[1].steps[0].proof[1] proof-planned',
      'warning groups[1].steps[1].proof proof-recheck',
      'warning groups[1].steps[1].proof[0] proof-planned',
    ]);
    expect(draft.warnings[0].message).toContain('task T5');
  });
});

describe('labels: a warning while building, an error from ready', () => {
  it('reports a key the catalogue no longer has, in each text field', async () => {
    const { table, handed } = await bothStates((s) => {
      const real = step(s, 'ck-real-import');
      real.where = 'On {{rooms.gone}}';
      real.do = 'Click {{rooms.gone}} and {{rooms.gone}}, then {{rooms.import}}.';
      real.expect = 'It reads {{rooms.lost}}, on {{pack}} and {{app}}.';
      real.asks = 'Does {{rooms.asked}} show?';
    });
    expect(table).toEqual([
      'warning groups[3].steps[0].asks label-key',
      'warning groups[3].steps[0].do label-key',
      'warning groups[3].steps[0].expect label-key',
      'warning groups[3].steps[0].where label-key',
    ]);
    expect(handed.errors.map((f) => f.message)).toContain(
      'groups[3].steps[0].where (ck-real-import): the catalogue has no label {{rooms.gone}}.',
    );
  });

  it('reports bold text that is neither a catalogue text nor one of the names', async () => {
    const { table, handed } = await bothStates((s) => {
      step(s, 'ck-view-room').where = 'The project **Two rooms**, under **Projects**';
      step(s, 'ck-setup-build').where = '**Settings** > **about**';
    });
    expect(table).toEqual([
      'warning groups[0].steps[0].where label-bold',
      'warning groups[2].steps[0].where label-bold',
    ]);
    expect(handed.errors[0].message).toContain('"about" in bold');
    expect(handed.errors[1].message).toContain('"Projects" in bold');
  });
});

describe('lists and was', () => {
  it('checks the labels of every item of a do or expect list', async () => {
    const { table } = await bothStates((s) => {
      const real = step(s, 'ck-real-import');
      real.do = ['Click {{rooms.import}}.', 'Then {{rooms.gone}}.'];
      real.expect = ['It reads **nothing known**.'];
    });
    expect(table).toEqual([
      'warning groups[3].steps[0].do label-key',
      'warning groups[3].steps[0].expect label-bold',
    ]);
  });

  it('warns on a was entry that is the hash the step has now, in every state', async () => {
    const revs = { 'ck-real-import': '0123456789ab' };
    const section = changed((s) => {
      step(s, 'ck-real-import').was = ['0123456789ab', 'abcdefabcdef'];
    });
    expect(wasIssues(section, revs)).toEqual([
      {
        path: 'groups[3].steps[0].was[0]',
        step: 'ck-real-import',
        code: 'was-current',
        text: '0123456789ab is the text hash of the step now, no earlier wording; drop it.',
      },
    ]);
    write(VERSION_FILES.app, '{ "version": "0.32.0" }');
    write(VERSION_FILES.pack, '[project]\nname = "aio-pipelines"\nversion = "0.36.0"\n');
    try {
      const labels = await loadCatalogue(root);
      const now = sectionRevs(base, { labels, app: '0.32.0', pack: '0.36.0' });
      const stale = changed((s) => {
        step(s, 'ck-real-import').was = [now['ck-real-import']];
      });
      const result = await check([stale]);
      expect(lines(result)).toContain('warning groups[3].steps[0].was[0] was-current');
    } finally {
      rmSync(join(root, VERSION_FILES.app), { force: true });
      rmSync(join(root, VERSION_FILES.pack), { force: true });
    }
  });
});

describe('approved', () => {
  const approved = () => changed((s) => (s.state = 'approved'));

  it('reports an approved section without a ledger', async () => {
    const result = await check([approved()]);
    expect(lines(result)).toEqual(['error state ledger-missing']);
    expect(result.errors[0].message).toContain('docs/testing/results/check-rooms.json');
  });

  it('reports an approved section whose ledger has no verdict', async () => {
    const ledger = clone(baseLedger);
    ledger.verdicts = [];
    expect(lines(await check([approved()], { 'check-rooms': ledger }))).toEqual([
      'error state verdict-missing',
    ]);
  });

  it('reports the steps no verdict accounts for, such as a step added after the approval', async () => {
    const section = approved();
    section.groups[2].steps.push({
      ...clone(step(section, 'ck-view-room')),
      id: 'ck-view-added',
      after: [],
    });
    const result = await check([section], { 'check-rooms': baseLedger });
    expect(lines(result)).toEqual(['error state verdict-steps']);
    expect(result.errors[0].message).toMatch(/"notRun": ck-view-added\. /);
    // and it says what to do about a step that was added
    expect(result.errors[0].message).toContain('set "state" back to "ready"');
    // which is what clears it: the section is handed over again, and the step waits for him
    section.state = 'ready';
    expect((await check([section], { 'check-rooms': baseLedger })).findings).toEqual([]);
  });

  it('is satisfied by any one verdict that accounts for every step', () => {
    const ledger = clone(baseLedger);
    const partial = { ...clone(ledger.verdicts[0]), passed: ['ck-setup-build'] };
    ledger.verdicts = [partial, ledger.verdicts[0], partial];
    expect(approvalIssues(approved(), ledger)).toEqual([]);
  });

  it('does not ask a ready section for a ledger, and applies the strict rules to an approved one', async () => {
    expect((await check([base])).findings).toEqual([]);
    const section = approved();
    step(section, 'ck-import-one').proof[0].test = 'a test that was renamed';
    const result = await check([section], { 'check-rooms': baseLedger });
    expect(lines(result)).toEqual(['error groups[1].steps[0].proof[0] proof-test']);
  });
});

describe('the hand-over gate', () => {
  const draft = () =>
    changed((s) => {
      s.state = 'building';
      step(s, 'ck-import-one').proof.push({ type: 'planned', task: 'T5', what: 'The list.' });
    });

  it('checks a building section by the strict rules when it is named ready', async () => {
    expect(lines(await check([draft()]))).toEqual([
      'warning groups[1].steps[0].proof[1] proof-planned',
    ]);
    const gated = await check([draft()], {}, { ready: ['check-rooms'] });
    expect(lines(gated)).toEqual(['error groups[1].steps[0].proof[1] proof-planned']);
    expect(gated.sections[0]).toMatchObject({ state: 'building', strict: true });
    expect(report(gated, ['check-rooms'])[0]).toBe(
      'FAIL  docs/testing/sections/check-rooms.json (building, checked as ready, 6 steps)',
    );
  });

  it('leaves the other building sections with warnings', async () => {
    const second = other('building');
    step(second, 'or-view-room').proof = [];
    const gated = await check([draft(), second], {}, { ready: ['check-rooms'] });
    expect(gated.findings.map((f) => `${f.level} ${f.section} ${f.code}`)).toEqual([
      'error check-rooms proof-planned',
      'warning other-rooms proof-missing',
    ]);
  });

  it('reports a section id that is not there', async () => {
    const gated = await check([base], {}, { ready: ['no-rooms'] });
    expect(lines(gated)).toEqual(['error --ready unknown-section']);
  });
});

describe('covers: a path that names no file of the checkout', () => {
  const tracked = ['apps/desktop/src/renderer/rooms/RoomList.tsx', 'packages/rooms/src/area.ts'];
  const withCovers = (state) =>
    changed((s) => {
      s.state = state;
      s.covers = ['packages/rooms/**', 'packages/room/**'];
      s.groups[1].covers = ['apps/desktop/src/renderer/rooms/*.tsx'];
      step(s, 'ck-import-one').covers = ['apps/desktop/src/renderer/rooms/RoomLst.tsx'];
    });

  it('lists every covers path that matches no tracked file, with its place and step', () => {
    const issues = coversIssues(withCovers('ready'), tracked);
    expect(issues.map((issue) => `${issue.path} ${issue.step} ${issue.code}`)).toEqual([
      'covers[1] null covers-unmatched',
      'groups[1].steps[0].covers[0] ck-import-one covers-unmatched',
    ]);
    expect(issues[0].text).toContain('packages/room/**');
    expect(issues[0].text).toMatch(/can never make the steps it covers due/);
  });

  it('finds nothing to say when every path matches, or when git cannot list the files', () => {
    const sound = withCovers('ready');
    sound.covers = ['packages/rooms/**'];
    delete step(sound, 'ck-import-one').covers;
    expect(coversIssues(sound, tracked)).toEqual([]);
    expect(coversIssues(withCovers('ready'), null)).toEqual([]);
  });

  it('is an error from ready, a warning while building', async () => {
    const strict = await check([withCovers('ready')], {}, { trackedFiles: tracked });
    expect(lines(strict)).toEqual([
      'error covers[1] covers-unmatched',
      'error groups[1].steps[0].covers[0] covers-unmatched',
    ]);
    const draft = await check([withCovers('building')], {}, { trackedFiles: tracked });
    expect(lines(draft)).toEqual([
      'warning covers[1] covers-unmatched',
      'warning groups[1].steps[0].covers[0] covers-unmatched',
    ]);
  });
});

describe('the commits in demos', () => {
  const HELD = 'a2a59e64a';
  const GONE = 'b3b59e64b';
  const SIDE = 'c4c59e64c';
  const withDemos = (state, demos) =>
    changed((s) => {
      s.state = state;
      s.demos = { ...base.demos, ...demos };
    });
  const stateOf = (states) => {
    const asked = [];
    const commitState = (sha) => {
      asked.push(sha);
      return states[sha] ?? 'missing';
    };
    commitState.asked = asked;
    return commitState;
  };

  it('passes when the build holds every commit a section names', async () => {
    const commitState = stateOf({ [HELD]: 'known' });
    const result = await check([withDemos('ready', {})], {}, { commitState });
    expect(result.findings).toEqual([]);
    expect(commitState.asked).toEqual([HELD]);
  });

  it('reports a commit git does not have: an error from ready, a warning on a draft', async () => {
    const commitState = stateOf({ [HELD]: 'known' });
    const demos = { 'Demo shaft': GONE };
    const ready = await check([withDemos('ready', demos)], {}, { commitState });
    expect(lines(ready)).toEqual(['error demos.Demo shaft demo-commit']);
    expect(ready.findings[0].message).toContain(`git has no commit ${GONE}`);
    expect(ready.findings[0].message).toContain('wait on every build');

    const approved = await check(
      [withDemos('approved', demos)],
      { 'check-rooms': baseLedger },
      { commitState },
    );
    expect(lines(approved)).toEqual(['error demos.Demo shaft demo-commit']);

    const draft = await check([withDemos('building', demos)], {}, { commitState });
    expect(lines(draft)).toEqual(['warning demos.Demo shaft demo-commit']);
    const gated = await check(
      [withDemos('building', demos)],
      {},
      { commitState, ready: ['check-rooms'] },
    );
    expect(lines(gated)).toEqual(['error demos.Demo shaft demo-commit']);
  });

  it('reports a commit that is in git and not in this build: existing is not enough', async () => {
    const commitState = stateOf({ [HELD]: 'known', [SIDE]: 'elsewhere' });
    const ready = await check([withDemos('ready', { 'Demo shaft': SIDE })], {}, { commitState });
    expect(lines(ready)).toEqual(['error demos.Demo shaft demo-commit']);
    expect(ready.findings[0].message).toContain(`${SIDE} is not in the history of this build`);
    const draft = await check([withDemos('building', { 'Demo shaft': SIDE })], {}, { commitState });
    expect(lines(draft)).toEqual(['warning demos.Demo shaft demo-commit']);
  });

  it('skips the commits with one warning where git cannot say, as in a shallow clone', async () => {
    const commitState = stateOf({ [HELD]: 'known', [GONE]: 'unknown', c5ae248bb: 'unknown' });
    const demos = { 'Demo shaft': GONE, 'Demo tank': 'c5ae248bb' };
    const result = await check(
      [withDemos('approved', demos)],
      { 'check-rooms': baseLedger },
      { commitState },
    );
    expect(lines(result)).toEqual(['warning demos demo-commit-unchecked']);
    expect(result.findings[0].message).toMatch(/shallow/);
    expect(result.findings[0].message).toContain(`${GONE}, c5ae248bb`);
    expect(result.errors).toEqual([]);
  });

  it('reports a demo a step needs that the section does not name in demos, in every state', async () => {
    const commitState = stateOf({ [HELD]: 'known' });
    const unnamed = (state) =>
      changed((s) => {
        s.state = state;
        delete s.demos;
      });
    for (const state of ['building', 'ready'])
      expect(lines(await check([unnamed(state)], {}, { commitState }))).toEqual([
        'error groups[2].steps[0].needs[0].demo demo-unknown',
      ]);
    const [finding] = (await check([unnamed('ready')], {}, { commitState })).findings;
    expect(finding.step).toBe('ck-view-room');
    expect(finding.message).toContain('"Two rooms"');
    // a key under another name does not count
    const misspelt = changed((s) => (s.demos = { 'Two Rooms': HELD }));
    expect(lines(await check([misspelt], {}, { commitState }))).toEqual([
      'error groups[2].steps[0].needs[0].demo demo-unknown',
    ]);
  });

  it('asks nothing of git for a section without demos, and nothing for an archived one', async () => {
    const commitState = stateOf({});
    const archived = withDemos('archived', { 'Two rooms': GONE });
    archived.note = 'docs/sessions/2026-11-01-a-note.md';
    expect((await check([noDemos(base)], {}, { commitState })).findings).toEqual([]);
    expect((await check([archived], {}, { commitState })).findings).toEqual([]);
    const unnamed = { ...archived };
    delete unnamed.demos;
    expect((await check([unnamed], {}, { commitState })).findings).toEqual([]);
    expect(commitState.asked).toEqual([]);
  });

  it('asks a checkout whether the build holds the commit, also in a shallow clone', () => {
    const repo = join(root, 'demo-git');
    mkdirSync(repo, { recursive: true });
    const gitIn =
      (folder) =>
      (...args) =>
        execFileSync('git', ['-C', folder, ...args], {
          encoding: 'utf8',
          windowsHide: true,
        }).trim();
    const git = gitIn(repo);
    git('init', '-q', '-b', 'main');
    const commit = (name) => {
      writeFileSync(join(repo, 'file.txt'), name);
      git('add', 'file.txt');
      git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', name);
      return git('rev-parse', '--short=9', 'HEAD');
    };
    const one = commit('one');
    git('checkout', '-q', '-b', 'side');
    const side = commit('side');
    git('checkout', '-q', 'main');
    const two = commit('two');

    const ask = commitStateOf(repo);
    expect(ask(one)).toBe('known');
    expect(ask(two)).toBe('known');
    // in git, on another branch: the build does not hold it
    expect(ask(side)).toBe('elsewhere');
    // a tree is in git, and is no commit
    expect(ask(git('rev-parse', 'HEAD^{tree}'))).toBe('missing');
    expect(ask('0123456789abcdef0123456789abcdef01234567')).toBe('missing');
    // (the temporary folder may itself lie inside somebody's checkout, so take one that is not there)
    expect(commitStateOf(join(root, 'no-such-folder'))(one)).toBe('unknown');

    // a shallow clone holds the last commit only: what it lacks is not judged
    const shallow = join(root, 'demo-git-shallow');
    execFileSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(repo).href, shallow], {
      encoding: 'utf8',
      windowsHide: true,
    });
    expect(gitIn(shallow)('rev-parse', '--is-shallow-repository')).toBe('true');
    const askShallow = commitStateOf(shallow);
    expect(askShallow(two)).toBe('known');
    expect(askShallow(one)).toBe('unknown');
    expect(askShallow(side)).toBe('unknown');
  }, 60_000);

  it(
    'holds the commits the real sections name, and every one of them names its demos',
    async () => {
      const result = await checkRepo();
      const codes = result.findings.map((f) => f.code);
      expect(codes).not.toContain('demo-commit');
      expect(codes).not.toContain('demo-unknown');
      const shallow =
        execFileSync('git', ['-C', repoRoot, 'rev-parse', '--is-shallow-repository'], {
          encoding: 'utf8',
        }).trim() === 'true';
      // where the history is whole every commit was really asked; a shallow clone says it skipped
      const named = result.sections.length > 0;
      expect(named).toBe(true);
      expect(codes.includes('demo-commit-unchecked')).toBe(shallow);
    },
    GIT_TIMEOUT,
  );
});

describe('a ledger without a section', () => {
  it('is reported, with the issues of its own shape', async () => {
    const result = await check([base], { 'check-rooms': baseLedger, 'gone-rooms': otherLedger() });
    expect(lines(result)).toEqual(['error (file) ledger-orphan']);
    expect(result.findings[0].file).toBe('docs/testing/results/gone-rooms.json');
    expect(result.findings[0].message).toContain('no section "gone-rooms"');

    const broken = { ...otherLedger(), fixes: 'none' };
    const both = await check([base], { 'gone-rooms': broken });
    expect(lines(both)).toEqual(['error (file) ledger-orphan', 'error fixes type']);
    expect(report(both).some((line) => line.includes('results/gone-rooms.json'))).toBe(true);
  });

  it('is not said of the ledger of an archived section', async () => {
    const archived = { ...other('archived'), note: 'docs/a.md' };
    const result = await check([base, archived], { 'other-rooms': otherLedger() });
    expect(result.findings).toEqual([]);
  });
});

describe('report', () => {
  it('lists each file with its findings as path, step, text and code, and counts at the end', async () => {
    const section = changed((s) => {
      s.state = 'building';
      step(s, 'ck-view-room').proof = [];
    });
    expect(report(await check([section, other('ready')]))).toEqual([
      'warn  docs/testing/sections/check-rooms.json (building, 6 steps)',
      '  warning  groups[2].steps[0].proof (ck-view-room): a step says what drove it before the hand-over. [proof-missing]',
      'ok    docs/testing/sections/other-rooms.json (ready, 6 steps)',
      '2 section(s): 0 error(s), 1 warning(s).',
    ]);
  });
});

describe('the command', () => {
  it('reads --ready, more than once, and --root', () => {
    expect(parseArgs([])).toEqual({ ready: [], root: repoRoot });
    expect(parseArgs(['--ready', 'a', '--root', root, '--ready', 'b'])).toEqual({
      ready: ['a', 'b'],
      root,
    });
    expect(() => parseArgs(['--ready'])).toThrow(/needs a value/);
    expect(() => parseArgs(['--ready', '--root'])).toThrow(/needs a value/);
    expect(() => parseArgs(['telecom'])).toThrow(/Unknown argument/);
  });

  const run = (...args) => {
    try {
      const out = execFileSync(
        process.execPath,
        [join(here, 'check.mjs'), '--root', root, ...args],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      return { status: 0, out };
    } catch (error) {
      return { status: error.status, out: `${error.stdout}${error.stderr}` };
    }
  };

  it(
    'exits 0 with warnings, 1 with an error, and 1 at the gate for a draft that is not ready',
    () => {
      // (the command asks the real git, and this folder is no checkout of the fixture's commits)
      layout([
        noDemos(
          changed((s) => {
            s.state = 'building';
            step(s, 'ck-import-one').proof[0].test = 'a test that was renamed';
          }),
        ),
      ]);
      const plain = run();
      expect(plain.status).toBe(0);
      expect(plain.out).toContain('warning  groups[1].steps[0].proof[0] (ck-import-one)');
      expect(plain.out).toContain('1 section(s): 0 error(s), 1 warning(s).');

      const gated = run('--ready', 'check-rooms');
      expect(gated.status).toBe(1);
      expect(gated.out).toContain('checked as ready');
      expect(gated.out).toContain('[proof-test]');

      expect(run('--ready').status).toBe(2);
    },
    GIT_TIMEOUT,
  );

  it(
    'exits 0 at the gate for a draft that is ready',
    () => {
      layout([noDemos(changed((s) => (s.state = 'building')))]);
      const gated = run('--ready', 'check-rooms');
      expect(gated.out).toContain('1 section(s): 0 error(s), 0 warning(s).');
      expect(gated.status).toBe(0);
    },
    GIT_TIMEOUT,
  );
});

describe('an archived section', () => {
  /** Testing that predates the hub: out of order, no proof, a label that is gone, no setup. */
  const archived = () =>
    changed((s) => {
      s.state = 'archived';
      s.note = 'docs/sessions/2026-10-31-1046-a-note.md';
      s.groups.reverse();
      for (const one of s.groups.flatMap((g) => g.steps)) {
        one.proof = [];
        one.after = [];
        one.expect = 'It reads {{rooms.gone}} and **No such label**.';
      }
    });

  it('is not checked for order, proofs, labels or a verdict', async () => {
    const result = await check([archived()]);
    expect(result.findings).toEqual([]);
    expect(result.sections[0]).toMatchObject({ state: 'archived', strict: false });
    expect(report(result)[0]).toBe(
      'ok    docs/testing/sections/check-rooms.json (archived, 6 steps)',
    );
  });

  it('fails on the same list in every state that is tested, and only warns on a draft', async () => {
    const as = (state) =>
      changed((s) => {
        Object.assign(s, archived(), { state });
        delete s.note;
      });
    const levels = async (state) => [
      ...new Set((await check([as(state)])).findings.map((f) => f.level)),
    ];
    expect(await levels('ready')).toEqual(['error']);
    expect((await check([as('building')])).warnings.length).toBeGreaterThan(0);
    const labels = async (state) =>
      (
        await check(
          [
            changed((s) => {
              s.state = state;
              step(s, 'ck-import-one').do = 'Choose {{rooms.gone}}.';
            }),
          ],
          state === 'approved' ? { 'check-rooms': baseLedger } : {},
        )
      ).findings.map((f) => `${f.level} ${f.code}`);
    expect(await labels('building')).toEqual(['warning label-key']);
    expect(await labels('ready')).toEqual(['error label-key']);
    expect(await labels('approved')).toEqual(['error label-key']);
  });

  it('still holds the contract: its shape, its ids, and the shape of its ledger', async () => {
    const broken = archived();
    delete broken.note;
    expect(lines(await check([broken]))).toEqual(['error note required']);
    const result = await check([archived()], {
      'check-rooms': { ...baseLedger, extra: 'A note.' },
    });
    expect(lines(result)).toEqual(['error extra unknown-field']);
    const twice = await check([
      archived(),
      { ...other('archived'), order: base.order, note: 'docs/a.md' },
    ]);
    expect(lines(twice)).toEqual(['error order duplicate-order']);
  });

  it('may have no step and no ledger, is never handed over, and is nothing a step can wait for', async () => {
    expect((await check([{ ...archived(), groups: [] }])).findings).toEqual([]);
    const gated = await check([archived()], {}, { ready: ['check-rooms'] });
    expect(lines(gated)).toEqual(['error --ready archived']);
    const old = { ...other('archived'), note: 'docs/a.md' };
    const waits = changed((s) => step(s, 'ck-import-one').after.push('or-view-room'));
    const result = await check([waits, old]);
    expect(lines(result)).toEqual(['error groups[1].steps[0].after[1] after-unapproved']);
  });
});

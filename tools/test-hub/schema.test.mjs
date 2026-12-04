import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUILD_TOKENS,
  DERIVED_STATES,
  EMBED,
  FIX_TRAILER,
  FORMATS,
  PHASES,
  PROOF_TYPES,
  RESULTS,
  RETEST_REASONS,
  SECTION_STATES,
  STEP_KINDS,
  STORE,
  allSteps,
  boldTexts,
  flatText,
  mapText,
  sameWording,
  textItems,
  fixTrailerSteps,
  newRunId,
  phaseIndex,
  renderText,
  templateKeys,
  validateByFormat,
  validateFlaky,
  validateLedger,
  validatePageModel,
  validateResultsFile,
  validateRunDoc,
  validateSection,
  validateSectionSet,
  validateStepDoc,
  sameCommit,
  verdictTime,
} from './schema.mjs';

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8'));
const clone = (value) => structuredClone(value);
/** `path code` per issue, sorted, so a list reads as a table. */
const lines = (issues) => issues.map((i) => `${i.path} ${i.code}`).sort();

describe('the fixed lists', () => {
  it('has nine phases in working order, own data last', () => {
    expect(PHASES).toEqual([
      'setup',
      'import',
      'confirm',
      'view',
      'work',
      'tools',
      'report',
      'edge',
      'own-data',
    ]);
    expect(phaseIndex('setup')).toBe(0);
    expect(phaseIndex('own-data')).toBe(8);
    expect(phaseIndex('cleanup')).toBe(-1);
  });

  it('names the kinds, proofs, states, results and retest reasons', () => {
    expect(STEP_KINDS).toEqual(['eye', 'data', 'recheck']);
    expect(PROOF_TYPES).toEqual(['e2e', 'unit', 'run', 'eye', 'planned']);
    expect(SECTION_STATES).toEqual(['building', 'ready', 'approved', 'archived']);
    expect(RESULTS).toEqual(['pass', 'fail', 'skip']);
    expect(DERIVED_STATES).toEqual(['not-ready', 'ready', 'in-test', 'fixes-needed', 'approved']);
    expect(RETEST_REASONS).toEqual([
      'failed',
      'fix-landed',
      'text-changed',
      'code-changed',
      'never-run',
    ]);
    expect(BUILD_TOKENS).toEqual(['pack', 'app']);
  });

  it('is frozen, so no task can change a list by accident', () => {
    for (const list of [PHASES, STEP_KINDS, PROOF_TYPES, SECTION_STATES, RESULTS])
      expect(Object.isFrozen(list)).toBe(true);
    expect(Object.isFrozen(FORMATS)).toBe(true);
  });
});

describe('validateSection', () => {
  const valid = fixture('section-valid');

  it('accepts the valid section fixture', () => {
    expect(validateSection(valid)).toEqual([]);
  });

  it('reports every defect of the broken fixture with its path', () => {
    expect(lines(validateSection(fixture('section-broken')))).toEqual(
      [
        'format literal',
        'id format',
        'title empty',
        'order range',
        'state enum',
        'plan type',
        'covers type',
        'data.x format',
        'data.Y empty',
        'surprise unknown-field',
        'groups[0].steps[0].kind enum',
        'groups[0].steps[0].where empty',
        'groups[0].steps[0].do type',
        'groups[0].steps[0].expect token',
        'groups[0].steps[0].asks empty',
        'groups[0].steps[0].names type',
        'groups[0].steps[0].needs[0].data format',
        'groups[0].steps[0].needs[1].pack format',
        'groups[0].steps[0].needs[2].demo empty',
        'groups[0].steps[0].needs[3] one-of',
        'groups[0].steps[0].needs[4] one-of',
        'groups[0].steps[0].after[0] format',
        'groups[0].steps[0].covers[0] empty',
        'groups[0].steps[0].extra unknown-field',
        'groups[0].steps[0].proof[0].test required',
        'groups[0].steps[0].proof[1].file empty',
        'groups[0].steps[0].proof[2].on format',
        'groups[0].steps[0].proof[3].why required',
        'groups[0].steps[0].proof[4].more unknown-field',
        'groups[0].steps[0].proof[5].type enum',
        'groups[0].steps[0].proof[6] type',
        'groups[0].steps[1].id duplicate-id',
        'groups[0].steps[2].id retired-reused',
        'groups[0].steps[3].id prefix',
        'groups[0].steps[3].proof required',
        'groups[1].id duplicate-id',
        'groups[1].phase unknown-phase',
        'groups[1].steps empty',
        'groups[2] type',
        'retired[1] duplicate-id',
        'retired[2] format',
      ].sort(),
    );
  });

  it('gives every issue a message that names the path', () => {
    for (const issue of validateSection(fixture('section-broken'))) {
      expect(issue.message).toContain(issue.path);
      expect(issue.message.length).toBeGreaterThan(issue.path.length + 3);
    }
  });

  it('reports each missing required field of a section, a group and a step', () => {
    const cases = [
      [[], ['format', 'id', 'prefix', 'title', 'order', 'state', 'groups', 'retired']],
      [
        ['groups', 1],
        ['id', 'phase', 'title', 'steps'],
      ],
      [
        ['groups', 1, 'steps', 0],
        ['id', 'title', 'kind', 'where', 'do', 'expect', 'needs', 'after', 'proof'],
      ],
    ];
    for (const [at, fields] of cases) {
      const prefix = at
        .map((part) => (typeof part === 'number' ? `[${part}]` : `.${part}`))
        .join('')
        .replace(/^\./, '');
      for (const field of fields) {
        const section = clone(valid);
        const holder = at.reduce((node, part) => node[part], section);
        Reflect.deleteProperty(holder, field);
        const path = prefix ? `${prefix}.${field}` : field;
        expect(lines(validateSection(section)), path).toContain(`${path} required`);
      }
    }
  });

  it('lets the optional fields go', () => {
    const section = clone(valid);
    for (const field of ['plan', 'covers', 'data']) Reflect.deleteProperty(section, field);
    for (const step of allSteps(section).map((entry) => entry.step)) {
      delete step.asks;
      delete step.names;
      delete step.covers;
      step.needs = step.needs.filter((need) => !('data' in need));
    }
    expect(validateSection(section)).toEqual([]);
  });

  it('rejects a prefix that is not a short lower-case word', () => {
    for (const prefix of ['', 'S', 's', 'toolongprefix', 'a-b', 7]) {
      const codes = lines(validateSection({ ...clone(valid), prefix }));
      expect(
        codes.some((line) => line.startsWith('prefix ')),
        String(prefix),
      ).toBe(true);
    }
  });

  it('rejects an unknown phase and names the nine', () => {
    const section = clone(valid);
    section.groups[1].phase = 'cleanup';
    const [issue] = validateSection(section);
    expect(issue).toMatchObject({ path: 'groups[1].phase', code: 'unknown-phase' });
    expect(issue.message).toContain('own-data');
  });

  it('reports a step id used twice across groups, on the second use', () => {
    const section = clone(valid);
    section.groups[2].steps[0].id = 'sr-setup-pack';
    expect(lines(validateSection(section))).toEqual(['groups[2].steps[0].id duplicate-id']);
  });

  it('reports a retired id that is used again', () => {
    const section = clone(valid);
    section.retired.push('sr-import-one');
    expect(lines(validateSection(section))).toEqual(['groups[1].steps[0].id retired-reused']);
  });

  it('reports a data letter no entry of data explains', () => {
    const section = clone(valid);
    delete section.data.R;
    expect(lines(validateSection(section))).toEqual([
      'groups[2].steps[0].needs[0].data unknown-letter',
    ]);
  });

  it('reports a broken label token in each text field', () => {
    for (const field of ['where', 'do', 'expect', 'asks']) {
      for (const bad of ['{{ }}', '{{a b}}', 'open {{fly.picker', 'close fly.picker}}']) {
        const section = clone(valid);
        section.groups[0].steps[0][field] = `Text ${bad} text`;
        expect(lines(validateSection(section)), `${field}: ${bad}`).toEqual([
          `groups[0].steps[0].${field} token`,
        ]);
      }
    }
  });

  it('answers a value that is no object with one issue at the root', () => {
    for (const value of [null, [], 'x', 3])
      expect(validateSection(value)).toMatchObject([{ path: '(root)', code: 'type' }]);
  });

  it('takes do and expect as a list of short texts, each item checked as a text', () => {
    const section = clone(valid);
    const step = section.groups[0].steps[0];
    step.do = ['Open {{fly.picker.import}}.', 'Click it.'];
    step.expect = ['It opens.'];
    expect(validateSection(section)).toEqual([]);
    step.do = [];
    step.expect = ['Fine', '', 'open {{fly.picker', 3];
    expect(lines(validateSection(section))).toEqual([
      'groups[0].steps[0].do empty',
      'groups[0].steps[0].expect[1] empty',
      'groups[0].steps[0].expect[2] token',
      'groups[0].steps[0].expect[3] type',
    ]);
    step.do = 'One text.';
    step.expect = 'One text.';
    step.where = ['A list'];
    step.asks = ['A list'];
    expect(lines(validateSection(section))).toEqual([
      'groups[0].steps[0].asks type',
      'groups[0].steps[0].where type',
    ]);
  });

  it('takes was as a list of earlier text hashes, each once', () => {
    const section = clone(valid);
    const step = section.groups[0].steps[0];
    step.was = ['0123456789ab', 'abcdef012345'];
    expect(validateSection(section)).toEqual([]);
    step.was = ['0123456789ab', 'nothex', '0123456789ab'];
    expect(lines(validateSection(section))).toEqual([
      'groups[0].steps[0].was[1] format',
      'groups[0].steps[0].was[2] duplicate-rev',
    ]);
    step.was = [];
    expect(lines(validateSection(section))).toEqual(['groups[0].steps[0].was empty']);
  });
});

describe('step texts', () => {
  it('reads one text or a list the same way', () => {
    expect(textItems('One')).toEqual(['One']);
    expect(textItems(['One', 'Two'])).toEqual(['One', 'Two']);
    expect(flatText(['One', 'Two'])).toBe(['One', 'Two'].join(String.fromCharCode(10)));
    expect(flatText('One')).toBe('One');
    expect(mapText(['a', 'b'], (t) => t.toUpperCase())).toEqual(['A', 'B']);
    expect(mapText('a', (t) => t.toUpperCase())).toBe('A');
  });

  it('takes an answer to the current wording or to one listed in was', () => {
    expect(sameWording('aaaaaaaaaaaa', 'aaaaaaaaaaaa')).toBe(true);
    expect(sameWording(undefined, 'aaaaaaaaaaaa')).toBe(true);
    expect(sameWording('bbbbbbbbbbbb', 'aaaaaaaaaaaa')).toBe(false);
    expect(sameWording('bbbbbbbbbbbb', 'aaaaaaaaaaaa', ['bbbbbbbbbbbb'])).toBe(true);
    expect(sameWording('cccccccccccc', 'aaaaaaaaaaaa', ['bbbbbbbbbbbb'])).toBe(false);
  });
});

describe('validateSectionSet', () => {
  const valid = fixture('section-valid');
  const other = () => {
    const section = clone(valid);
    section.id = 'other-rooms';
    section.prefix = 'or';
    section.order = 91;
    section.retired = [];
    for (const { step } of allSteps(section)) {
      step.id = step.id.replace(/^sr-/, 'or-');
      step.after = step.after.map((id) => id.replace(/^sr-/, 'or-'));
    }
    return section;
  };

  it('accepts sections that share nothing', () => {
    expect(validateSectionSet([valid, other()])).toEqual([]);
  });

  it('reports a section id, a prefix and an order used twice, by section', () => {
    const twin = other();
    twin.id = valid.id;
    twin.prefix = valid.prefix;
    twin.order = valid.order;
    const issues = validateSectionSet([valid, twin]);
    expect(issues.map((i) => `${i.section} ${i.path} ${i.code}`).sort()).toEqual(
      expect.arrayContaining([
        'sample-rooms id duplicate-id',
        'sample-rooms order duplicate-order',
        'sample-rooms prefix duplicate-prefix',
      ]),
    );
  });

  it('reports a step id of one section that another retired', () => {
    const twin = other();
    twin.retired = ['sr-import-one'];
    expect(validateSectionSet([twin, valid])).toMatchObject([
      { section: 'sample-rooms', path: 'groups[1].steps[0].id', code: 'retired-reused' },
    ]);
  });
});

describe('allSteps', () => {
  it('walks the steps in working order with number, group and path', () => {
    const steps = allSteps(fixture('section-valid'));
    expect(steps.map((entry) => entry.step.id)).toEqual([
      'sr-setup-build',
      'sr-setup-pack',
      'sr-import-one',
      'sr-import-again',
      'sr-real-import',
    ]);
    expect(steps.map((entry) => entry.n)).toEqual([1, 2, 3, 4, 5]);
    expect(steps[3]).toMatchObject({ path: 'groups[1].steps[1]', group: { id: 'import' } });
  });
});

describe('label tokens', () => {
  it('lists the keys and the bold texts of a text', () => {
    const text = 'Open **Settings** > {{settings.page.tools}}, then {{tools.choose}} for {{pack}}.';
    expect(templateKeys(text)).toEqual(['settings.page.tools', 'tools.choose', 'pack']);
    expect(boldTexts(text)).toEqual(['Settings']);
    expect(templateKeys('No label here')).toEqual([]);
  });

  it('prints labels in bold and the versions plain', () => {
    const labels = { 'fly.picker.import': 'Import' };
    expect(
      renderText('Click {{fly.picker.import}} on {{pack}} and {{app}}.', {
        labels,
        pack: '0.36.0',
        app: '0.32.0',
      }),
    ).toBe('Click **Import** on 0.36.0 and 0.32.0.');
  });

  it('throws on a key the catalogue does not have, naming it', () => {
    expect(() => renderText('{{gone.key}}', { labels: {}, pack: '1.0.0', app: '1.0.0' })).toThrow(
      /gone\.key/,
    );
  });
});

describe('validateLedger', () => {
  const valid = fixture('ledger-valid');

  it('accepts the valid ledger fixture', () => {
    expect(validateLedger(valid)).toEqual([]);
  });

  it('has no room for free text: a note on a step, a run or a fix is an unknown field', () => {
    const ledger = clone(valid);
    ledger.runs[1].steps['sr-import-one'].c = 'A note';
    ledger.runs[1].note = 'A note';
    ledger.fixes[0].note = 'A note';
    ledger.verdicts[0].comment = 'A note';
    expect(lines(validateLedger(ledger))).toEqual([
      'fixes[0].note unknown-field',
      'runs[1].note unknown-field',
      'runs[1].steps.sr-import-one.c unknown-field',
      'verdicts[0].comment unknown-field',
    ]);
  });

  it('reports wrong values with their path', () => {
    const ledger = clone(valid);
    ledger.format = 'x';
    ledger.runs[0].build = 'not a commit';
    ledger.runs[0].granularity = 'group';
    ledger.runs[1].id = 'Run 1';
    ledger.runs[1].steps['sr-setup-build'].s = 'ok';
    ledger.runs[1].steps['Bad Id'] = { s: 'pass', t: '2026-11-29T10:16:00Z' };
    ledger.verdicts[0].on = 'yesterday';
    ledger.verdicts[0].via = 'mail';
    ledger.fixes[0].fixedIn = 'soon';
    expect(lines(validateLedger(ledger))).toEqual(
      [
        'format literal',
        'runs[0].build format',
        'runs[0].granularity enum',
        'runs[1].id format',
        'runs[1].steps.Bad Id format',
        'runs[1].steps.sr-setup-build.s enum',
        'verdicts[0].on format',
        'verdicts[0].via enum',
        'fixes[0].fixedIn format',
        'fixes[0].run unknown-run',
      ].sort(),
    );
  });

  it('reports a run id used twice and a verdict or fix on a run that is not there', () => {
    const ledger = clone(valid);
    ledger.runs[1].id = ledger.runs[0].id;
    expect(lines(validateLedger(ledger))).toEqual([
      'fixes[0].run unknown-run',
      'runs[1].id duplicate-id',
    ]);
  });

  it('reports a step a verdict counts twice, and two open fix items for one step', () => {
    const ledger = clone(valid);
    ledger.verdicts[0].skipped = ['sr-setup-build'];
    ledger.fixes.push(clone(ledger.fixes[0]));
    expect(lines(validateLedger(ledger))).toEqual([
      'fixes[1].step duplicate-open-fix',
      'verdicts[0].skipped[0] duplicate-id',
    ]);
  });

  it('wants a verdict taken from notes, and its run, to say that they are reconstructed', () => {
    expect(valid.verdicts[0]).toMatchObject({ via: 'backfill', reconstructed: true });
    const run = valid.runs.findIndex((entry) => entry.id === valid.verdicts[0].run);
    expect(valid.runs[run].reconstructed).toBe(true);

    const silent = clone(valid);
    delete silent.verdicts[0].reconstructed;
    delete silent.runs[run].reconstructed;
    expect(lines(validateLedger(silent))).toEqual([
      `runs[${run}].reconstructed required`,
      'verdicts[0].reconstructed required',
    ]);
    const denied = clone(valid);
    denied.verdicts[0].reconstructed = false;
    expect(lines(validateLedger(denied))).toEqual(['verdicts[0].reconstructed required']);
    // a flag, not a place for words
    const worded = clone(valid);
    worded.verdicts[0].reconstructed = 'from the note of 28 Nov';
    worded.runs[run].reconstructed = 'yes';
    expect(lines(validateLedger(worded))).toEqual([
      `runs[${run}].reconstructed required`,
      `runs[${run}].reconstructed type`,
      'verdicts[0].reconstructed required',
      'verdicts[0].reconstructed type',
    ]);
    // what a page or his word in chat recorded is not reconstructed
    const live = clone(valid);
    live.verdicts[0].via = 'page';
    expect(lines(validateLedger(live))).toEqual(['verdicts[0].reconstructed unexpected']);
  });

  it('allows a verdict given in chat without a run', () => {
    const ledger = clone(valid);
    ledger.verdicts[0].run = null;
    ledger.verdicts[0].via = 'chat';
    delete ledger.verdicts[0].reconstructed;
    expect(validateLedger(ledger)).toEqual([]);
  });
});

describe('the store', () => {
  const results = fixture('results-file');
  const run = results.runs[0];
  /** The run document alone: a results file adds the id and the steps to it. */
  const runDocOf = (entry) =>
    Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'id' && key !== 'steps'));

  it('lays the keys out as runs/<run id> and runs/<run id>/steps/<step id>', () => {
    expect(STORE.runs).toBe('runs');
    expect(STORE.steps('sample-rooms-20261129T101500')).toBe(
      'runs/sample-rooms-20261129T101500/steps',
    );
    expect(STORE.parseSteps('runs/sample-rooms-20261129T101500/steps')).toBe(
      'sample-rooms-20261129T101500',
    );
    expect(STORE.parseSteps('runs')).toBe(null);
    expect(STORE.exportFormat).toBe('artifact-db-export');
  });

  it('makes a run id from the section and the start time', () => {
    expect(newRunId('sample-rooms', new Date('2026-11-29T10:15:00.250Z'))).toBe(
      'sample-rooms-20261129T101500',
    );
  });

  it('accepts the documents of the results fixture', () => {
    const { steps } = run;
    const runDoc = runDocOf(run);
    expect(validateRunDoc(runDoc)).toEqual([]);
    for (const doc of Object.values(steps)) expect(validateStepDoc(doc)).toEqual([]);
    expect(validateResultsFile(results)).toEqual([]);
  });

  it('wants a note on a fail and a reason on a skip, and none on a pass', () => {
    const doc = (s, c) => ({ s, c, t: '2026-11-29T10:16:00Z', rev: '0123456789ab', assets: [] });
    expect(lines(validateStepDoc(doc('fail', '')))).toEqual(['c note-required']);
    expect(lines(validateStepDoc(doc('skip', '  ')))).toEqual(['c note-required']);
    expect(validateStepDoc(doc('pass', ''))).toEqual([]);
    expect(validateStepDoc(doc('fail', 'It stayed empty.'))).toEqual([]);
  });

  it('wants the approval time exactly when the run is approved', () => {
    const runDoc = runDocOf(run);
    expect(lines(validateRunDoc({ ...runDoc, verdict: 'approved' }))).toEqual([
      'approvedAt required',
    ]);
    expect(lines(validateRunDoc({ ...runDoc, approvedAt: '2026-11-29T12:00:00Z' }))).toEqual([
      'approvedAt unexpected',
    ]);
    expect(
      validateRunDoc({ ...runDoc, verdict: 'approved', approvedAt: '2026-11-29T12:00:00Z' }),
    ).toEqual([]);
  });

  it('reports a broken results file with paths into the run and the step', () => {
    const file = clone(results);
    file.source = 'mail';
    file.runs[0].scope = 'some';
    file.runs[0].steps['sr-import-one'].c = '';
    file.runs[0].steps['sr-setup-build'].rev = 'short';
    expect(lines(validateResultsFile(file))).toEqual(
      [
        'source enum',
        'runs[0].scope enum',
        'runs[0].steps.sr-import-one.c note-required',
        'runs[0].steps.sr-setup-build.rev format',
      ].sort(),
    );
  });
});

describe('validateFlaky', () => {
  it('accepts the fixture and reports a row without its test', () => {
    const flaky = fixture('known-flaky');
    expect(validateFlaky(flaky)).toEqual([]);
    delete flaky.items[0].test;
    flaky.items[0].lastSeen = 'last week';
    expect(lines(validateFlaky(flaky))).toEqual([
      'items[0].lastSeen format',
      'items[0].test required',
    ]);
  });
});

describe('validatePageModel', () => {
  const valid = fixture('page-model');

  it('accepts the page model fixture', () => {
    expect(validatePageModel(valid)).toEqual([]);
  });

  it('carries every step of the section fixture, numbered, with a text hash', () => {
    const steps = valid.sections[0].groups.flatMap((group) => group.steps);
    expect(steps.map((step) => step.id)).toEqual(
      allSteps(fixture('section-valid')).map((entry) => entry.step.id),
    );
    expect(steps.map((step) => step.n)).toEqual([1, 2, 3, 4, 5]);
    for (const step of steps) expect(step.rev).toMatch(/^[0-9a-f]{12}$/);
  });

  it('holds no label token: the build printed them all', () => {
    expect(JSON.stringify(valid)).not.toContain('{{');
  });

  it('reports wrong values with their path', () => {
    const model = clone(valid);
    model.facts.commit = 'HEAD';
    model.facts.unpushed = [{ sha: 'abc1234' }];
    model.private = 'no';
    model.sections[0].groups[0].steps[0].rev = '';
    model.sections[0].groups[0].steps[0].where = 'See {{settings.page.tools}}';
    model.sections[0].groups[1].steps[0].needs[0] = { data: 'X' };
    model.sections[0].retest[0].reasons[0].reason = 'mood';
    model.sections[0].ledger.runs[0].note = 'A note';
    expect(lines(validatePageModel(model))).toEqual(
      [
        'facts.commit format',
        'facts.unpushed[0].subject required',
        'private type',
        'sections[0].groups[0].steps[0].rev format',
        'sections[0].groups[0].steps[0].where token',
        'sections[0].groups[1].steps[0].needs[0].data unknown-field',
        'sections[0].groups[1].steps[0].needs[0].type required',
        'sections[0].groups[1].steps[0].needs[0].value required',
        'sections[0].groups[1].steps[0].needs[0].text required',
        'sections[0].retest[0].reasons[0].reason enum',
        'sections[0].ledger.runs[0].note unknown-field',
      ].sort(),
    );
  });

  it('allows a section without a ledger yet', () => {
    const model = clone(valid);
    model.sections[0].ledger = null;
    expect(validatePageModel(model)).toEqual([]);
  });
});

describe('the fix trailer', () => {
  it('reads the step ids a fix commit names in its body', () => {
    expect(FIX_TRAILER).toBe('Test-step');
    const body = [
      'fix(flyability): the picker lists what arrives',
      '',
      'The list was built before the scan ended.',
      '',
      'Test-step: sr-import-one',
      'test-step: sr-import-again, sr-real-import',
      'Co-Authored-By: Someone <someone@example.com>',
    ].join('\n');
    expect(fixTrailerSteps(body)).toEqual(['sr-import-one', 'sr-import-again', 'sr-real-import']);
  });

  it('ignores a mention in running text and a word that is no step id', () => {
    expect(fixTrailerSteps('See Test-step: sr-import-one in the plan.')).toEqual([]);
    expect(fixTrailerSteps('Test-step: Everything')).toEqual([]);
    expect(fixTrailerSteps('')).toEqual([]);
  });
});

describe('the embed marks', () => {
  it('names the places of page.html the build fills, each a distinct text', () => {
    expect(EMBED).toEqual({
      model: '__TEST_HUB_MODEL__',
      logic: '/*__TEST_HUB_LOGIC__*/',
      fonts: '/*__TEST_HUB_FONTS__*/',
      modelElementId: 'test-hub-model',
    });
    expect(Object.isFrozen(EMBED)).toBe(true);
  });
});

describe('validateByFormat', () => {
  it('picks the validator from the format field', () => {
    expect(validateByFormat(fixture('section-valid'))).toEqual({ kind: 'section', issues: [] });
    expect(validateByFormat(fixture('ledger-valid'))).toEqual({ kind: 'ledger', issues: [] });
    expect(validateByFormat(fixture('results-file'))).toEqual({ kind: 'results', issues: [] });
    expect(validateByFormat(fixture('known-flaky'))).toEqual({ kind: 'flaky', issues: [] });
    expect(validateByFormat(fixture('page-model'))).toEqual({ kind: 'page', issues: [] });
    expect(validateByFormat(fixture('section-broken')).kind).toBe(null);
    expect(validateByFormat({ format: 'other/1' })).toMatchObject({
      kind: null,
      issues: [{ path: 'format', code: 'literal' }],
    });
  });
});

describe('an archived section', () => {
  const archived = () => ({
    ...clone(fixture('section-valid')),
    state: 'archived',
    note: 'docs/sessions/2026-10-31-1046-a-note.md',
  });

  it('is a section that names the note which records its testing', () => {
    expect(validateSection(archived())).toEqual([]);
    const without = archived();
    delete without.note;
    expect(lines(validateSection(without))).toEqual(['note required']);
  });

  it('may have no steps at all, which no other section may', () => {
    expect(validateSection({ ...archived(), groups: [] })).toEqual([]);
    expect(lines(validateSection({ ...clone(fixture('section-valid')), groups: [] }))).toEqual([
      'groups empty',
    ]);
  });

  it('takes a path of a document as its note, never a sentence', () => {
    for (const note of ['Approved with four conditions.', 'docs/x.txt', '../docs/a.md', ''])
      expect(lines(validateSection({ ...archived(), note }))).toEqual(['note format']);
    expect(
      lines(validateSection({ ...clone(fixture('section-valid')), note: 'docs/a.md' })),
    ).toEqual(['note unexpected']);
  });
});

describe('the demo projects of a section', () => {
  it('name the commit that introduced each demo', () => {
    const section = { ...clone(fixture('section-valid')), demos: { 'Demo tower': '4ea2c11' } };
    expect(validateSection(section)).toEqual([]);
    section.demos['Demo tower'] = 'last week';
    expect(lines(validateSection(section))).toEqual(['demos.Demo tower format']);
  });

  it('show on a need of the page model as its build and whether this build lacks it', () => {
    const model = clone(fixture('page-model'));
    const step = model.sections[0].groups[0].steps[0];
    step.needs.push({
      type: 'demo',
      value: 'Demo tower',
      text: 'The demo project **Demo tower**.',
      since: '4ea2c11',
      missing: true,
    });
    expect(validatePageModel(model)).toEqual([]);
  });
});

describe('the time of a verdict', () => {
  const ledger = { runs: [{ id: 'a-20261128T090000', startedAt: '2026-11-28T09:00:00Z' }] };
  it('is the start of its run, else the start of its day', () => {
    expect(verdictTime({ on: '2026-11-28', run: 'a-20261128T090000' }, ledger)).toBe(
      '2026-11-28T09:00:00Z',
    );
    expect(verdictTime({ on: '2026-11-28', run: null }, ledger)).toBe('2026-11-28T00:00:00Z');
    expect(verdictTime({ on: '2026-11-28', run: 'a-20261101T000000' }, null)).toBe(
      '2026-11-28T00:00:00Z',
    );
  });

  it('commit ids of different lengths name one commit', () => {
    expect(sameCommit('fbe83c150', 'fbe83c1')).toBe(true);
    expect(sameCommit('fbe83c1', 'fbe83c150')).toBe(true);
    expect(sameCommit('fbe83c150', '112f7b456')).toBe(false);
    expect(sameCommit(undefined, 'fbe83c1')).toBe(false);
  });
});

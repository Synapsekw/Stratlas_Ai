import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCOPE,
  REASON_LABELS,
  STATE_LABELS,
  STATUS_MARKS,
  STEP_STATUSES,
  groupsOf,
  activeRunId,
  answerProblem,
  answersOf,
  approvalOf,
  blockerOf,
  carriedDocs,
  changedList,
  dayText,
  historyLines,
  hubView,
  inScope,
  makeRunDoc,
  makeRunId,
  makeStepDoc,
  markParts,
  mergeRuns,
  nextOpen,
  proofText,
  readResultsFile,
  reconcile,
  resumeAt,
  retestList,
  SAME_BUILD_PASS,
  draftFor,
  staleAgainst,
  earlierTesting,
  missingDemo,
  runKey,
  sectionOf,
  soundRuns,
  stampOf,
  stepIndex,
  stepKey,
  toResultsFile,
  waitingList,
} from './logic.mjs';
import {
  DERIVED_STATES,
  RETEST_REASONS,
  validatePageModel,
  validateResultsFile,
  validateRunDoc,
  validateStepDoc,
} from './schema.mjs';

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8'));
const source = (name) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');

/** Three sections: `sample-yard` approved, `sample-chambers` ready, `sample-mast` a draft. */
const MODEL = fixture('logic-page-model.json');
/** The contract's own page model: one section with a ledger that holds a fail. */
const H0_RAW = fixture('page-model.json');
/** The same with the ledger's text hashes set to those of the steps, as a real build has them. */
const H0_MODEL = structuredClone(H0_RAW);
for (const section of H0_MODEL.sections)
  for (const recorded of section.ledger.runs)
    for (const [id, item] of Object.entries(recorded.steps))
      item.rev = section.groups.flatMap((g) => g.steps).find((s) => s.id === id).rev;
const COMMIT = MODEL.facts.commit;
const CHAMBERS = MODEL.sections[1];
const stepOf = (id) => stepIndex(MODEL).get(id).step;

let clock = 0;
/** An answer document, each a minute after the one before unless a time is given. */
const doc = (stepId, s, extra = {}) => ({
  s,
  c: s === 'pass' ? '' : 'Seen on the test PC.',
  t: `2026-11-30T09:${String(clock++ % 60).padStart(2, '0')}:00Z`,
  rev: stepOf(stepId).rev,
  assets: [],
  ...extra,
});
/** One run of a section with these answers: `{ '<step id>': 'pass' | StepDoc }`. */
const run = (section, answers, extra = {}) => ({
  section,
  build: COMMIT,
  app: '0.32.0',
  pack: '0.36.0',
  startedAt: '2026-11-30T08:00:00Z',
  scope: 'mine',
  verdict: null,
  approvedAt: null,
  steps: Object.fromEntries(
    Object.entries(answers).map(([id, a]) => [id, typeof a === 'string' ? doc(id, a) : a]),
  ),
  ...extra,
});
const RUN = 'sample-chambers-20261130T080000';
const chambers = (answers, scope, extra) =>
  sectionOf(
    hubView(MODEL, { [RUN]: run('sample-chambers', answers, extra) }, { 'sample-chambers': scope }),
    'sample-chambers',
  );
const statuses = (view) => Object.fromEntries(view.steps.map((i) => [i.step.id, i.status]));
/** The six steps of the ready section that need his eye or his data. */
const MINE = [
  'sc-setup-build',
  'sc-setup-pack',
  'sc-confirm-summary',
  'sc-view-look',
  'sc-report-register',
  'sc-real-import',
];
const allPass = (ids) => Object.fromEntries(ids.map((id) => [id, 'pass']));

describe('the fixtures', () => {
  it('the three-section page model holds the contract', () => {
    expect(validatePageModel(MODEL)).toEqual([]);
  });
});

describe('inlined into the page', () => {
  const strip = (text) => text.replace(/^import .*$/gm, '').replace(/^export /gm, '');

  it('imports from ./schema.mjs only, each import on one line', () => {
    const lines = source('logic.mjs')
      .split(/\r?\n/)
      .filter((line) => /^import\b/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/^import \{[^}]+\} from '\.\/schema\.mjs';$/);
    expect(source('logic.mjs')).not.toMatch(/\b(document|window|localStorage|process)\b\./);
  });

  it('exports one name at a time, as the build can read it', () => {
    const lines = source('logic.mjs')
      .split(/\r?\n/)
      .filter((line) => /^export\b/.test(line));
    expect(lines.length).toBeGreaterThan(20);
    for (const line of lines) expect(line).toMatch(/^export (const|function) [A-Za-z_]\w* ?[=(]/);
  });

  it('evaluates after schema.mjs in one script, with no name declared twice', () => {
    const joined = `${strip(source('schema.mjs'))}\n${strip(source('logic.mjs'))}`;
    expect(joined).not.toMatch(/^\s*(import|export)\s/m);
    const made = new Function(`${joined}\nreturn { hubView, validatePageModel, STORE };`)();
    expect(made.STORE.runs).toBe('runs');
    expect(made.hubView(MODEL, {}).sections).toHaveLength(3);
  });

  it('labels every derived state and every retest reason', () => {
    expect(Object.keys(STATE_LABELS)).toEqual([...DERIVED_STATES]);
    expect(Object.keys(REASON_LABELS)).toEqual([...RETEST_REASONS]);
  });
});

describe('the answer that counts', () => {
  it('is the later one across runs', () => {
    const runs = {
      'sample-chambers-20261130T080000': run('sample-chambers', {
        'sc-setup-build': doc('sc-setup-build', 'pass', { t: '2026-11-30T08:01:00Z' }),
      }),
      'sample-chambers-20261130T100000': run('sample-chambers', {
        'sc-setup-build': doc('sc-setup-build', 'fail', { t: '2026-11-30T10:01:00Z' }),
      }),
    };
    const answer = answersOf(CHAMBERS, runs).get('sc-setup-build');
    expect(answer).toMatchObject({ s: 'fail', run: 'sample-chambers-20261130T100000' });
  });

  it('takes a verdict of the ledger as answers, and a later recorded answer over it', () => {
    const answers = answersOf(H0_MODEL.sections[0], {});
    expect(answers.get('sr-setup-build')).toMatchObject({ s: 'pass', source: 'ledger' });
    expect(answers.get('sr-import-one')).toMatchObject({ s: 'fail', source: 'ledger' });
    expect(answers.get('sr-import-again').s).toBe('skip');
    expect(answers.has('sr-real-import')).toBe(false);

    const yard = answersOf(MODEL.sections[0], {});
    expect(yard.get('sy-work-pile')).toMatchObject({ s: 'pass', source: 'verdict', t: null });
    expect(yard.has('sy-real-totals')).toBe(false);
  });

  it('prefers the run in the store to its copy in the ledger, because it has the note', () => {
    const section = H0_MODEL.sections[0];
    const recorded = section.ledger.runs[1];
    const stored = {
      [recorded.id]: {
        section: section.id,
        build: recorded.build,
        app: recorded.app,
        pack: recorded.pack,
        startedAt: recorded.startedAt,
        scope: recorded.scope,
        verdict: null,
        approvedAt: null,
        steps: {
          'sr-import-one': {
            s: 'fail',
            c: 'The picker stayed empty.',
            t: recorded.steps['sr-import-one'].t,
            rev: '23456789abcd',
            assets: [],
          },
        },
      },
    };
    expect(answersOf(section, stored).get('sr-import-one')).toMatchObject({
      source: 'store',
      c: 'The picker stayed empty.',
    });
  });

  it('ignores the runs of other sections', () => {
    const runs = { [RUN]: run('sample-yard', { 'sc-setup-build': 'pass' }) };
    expect(answersOf(CHAMBERS, runs).size).toBe(0);
  });
});

describe('a failed step blocks its dependents', () => {
  it('through a chain, and names the failed step', () => {
    const view = chambers(
      {
        'sc-setup-build': 'pass',
        'sc-setup-pack': 'pass',
        'sc-confirm-summary': 'fail',
      },
      'all',
    );
    expect(statuses(view)).toEqual({
      'sc-setup-build': 'pass',
      'sc-setup-pack': 'pass',
      'sc-import-one': 'todo',
      'sc-confirm-summary': 'fail',
      'sc-view-look': 'blocked',
      'sc-view-switch': 'blocked',
      'sc-report-register': 'blocked',
      'sc-real-import': 'todo',
    });
    const far = view.steps.find((i) => i.step.id === 'sc-report-register');
    expect(far.blockedBy).toMatchObject({ id: 'sc-confirm-summary', n: 4 });
    expect(view.steps.find((i) => i.step.id === 'sc-real-import').blockedBy).toBeNull();
  });

  it('a skipped step does not block', () => {
    const view = chambers({ 'sc-confirm-summary': 'skip' }, 'all');
    expect(statuses(view)['sc-view-look']).toBe('todo');
    expect(view.counts.blocked).toBe(0);
  });

  it('a step answered before the fail keeps its answer', () => {
    const view = chambers({ 'sc-view-look': 'pass', 'sc-confirm-summary': 'fail' }, 'all');
    expect(statuses(view)['sc-view-look']).toBe('pass');
    expect(statuses(view)['sc-view-switch']).toBe('blocked');
  });

  it('comes back when the failed step passes', () => {
    const failed = { [RUN]: run('sample-chambers', { 'sc-confirm-summary': 'fail' }) };
    const scopes = { 'sample-chambers': 'all' };
    const before = sectionOf(hubView(MODEL, failed, scopes), 'sample-chambers');
    expect(before.counts.blocked).toBeGreaterThan(0);
    expect(statuses(before)['sc-view-look']).toBe('blocked');
    // the same step passes in a later run
    const passed = {
      ...failed,
      'sample-chambers-20261130T110000': run(
        'sample-chambers',
        { 'sc-confirm-summary': doc('sc-confirm-summary', 'pass', { t: '2026-11-30T11:05:00Z' }) },
        { startedAt: '2026-11-30T11:00:00Z' },
      ),
    };
    const after = sectionOf(hubView(MODEL, passed, scopes), 'sample-chambers');
    expect(statuses(after)['sc-confirm-summary']).toBe('pass');
    expect(after.counts.blocked).toBe(0);
    expect(statuses(after)['sc-view-look']).toBe('todo');
  });

  it('follows a dependency into another section, passes over unknown ids and survives a loop', () => {
    const model = structuredClone(MODEL);
    const index = stepIndex(model);
    index.get('sc-setup-build').step.after = ['sy-work-chart', 'zz-not-here'];
    index.get('sy-setup-build').step.after = ['sy-setup-pack'];
    const failed = new Map([['sy-work-chart', { s: 'fail' }]]);
    expect(blockerOf('sc-setup-pack', index, failed).step.id).toBe('sy-work-chart');
    expect(blockerOf('sy-setup-pack', index, new Map())).toBeNull();
    expect(blockerOf('zz-not-here', index, failed)).toBeNull();
  });
});

describe('the default scope (F3)', () => {
  it('is the steps that need his eye or his data', () => {
    expect(DEFAULT_SCOPE).toBe('mine');
    expect(inScope({ kind: 'eye' }, 'mine')).toBe(true);
    expect(inScope({ kind: 'data' }, 'mine')).toBe(true);
    expect(inScope({ kind: 'recheck' }, 'mine')).toBe(false);
    expect(inScope({ kind: 'recheck' }, 'all')).toBe(true);
  });

  it('shows the recheck steps as proven and does not ask for them', () => {
    const view = sectionOf(hubView(MODEL, {}), 'sample-chambers');
    expect(view.scope).toBe('mine');
    expect(view.steps.filter((i) => i.required).map((i) => i.step.id)).toEqual(MINE);
    expect(statuses(view)['sc-import-one']).toBe('proven');
    expect(view.counts).toMatchObject({ total: 8, required: 6, proven: 2, todo: 6, eye: 5 });
    expect(view.counts.data).toBe(1);
  });

  it('the switch to all asks for every step', () => {
    const view = chambers({}, 'all');
    expect(view.counts).toMatchObject({ required: 8, proven: 0, todo: 8 });
  });

  it('a recheck step answered in an earlier run of every step keeps its answer', () => {
    const view = chambers({ 'sc-import-one': 'pass' }, 'mine');
    expect(statuses(view)['sc-import-one']).toBe('pass');
  });

  it('counts every status it can show', () => {
    const view = chambers({}, 'mine');
    for (const status of STEP_STATUSES) expect(view.counts[status]).toBeTypeOf('number');
  });
});

describe('the derived state of a section', () => {
  const stateOf = (id, runs = {}) => sectionOf(hubView(MODEL, runs), id).state;

  it('a draft nobody answered is not ready', () => {
    expect(stateOf('sample-mast')).toBe('not-ready');
  });

  it('a handed-over section nobody answered is ready', () => {
    expect(stateOf('sample-chambers')).toBe('ready');
  });

  it('one answer puts it in test, a draft too', () => {
    expect(chambers({ 'sc-setup-build': 'pass' }).state).toBe('in-test');
    expect(chambers({ 'sc-setup-build': 'skip' }).state).toBe('in-test');
    const runs = {
      'sample-mast-20261130T080000': run('sample-mast', { 'sx-setup-build': 'pass' }),
    };
    expect(stateOf('sample-mast', runs)).toBe('in-test');
  });

  it('a fail means fixes are needed, whatever else passed', () => {
    expect(chambers({ ...allPass(MINE), 'sc-view-look': 'fail' }).state).toBe('fixes-needed');
    expect(sectionOf(hubView(H0_MODEL, {}), 'sample-rooms').state).toBe('fixes-needed');
  });

  it('a verdict in the ledger makes it approved, with its date and build', () => {
    const view = sectionOf(hubView(MODEL, {}), 'sample-yard');
    expect(view.state).toBe('approved');
    expect(view.approval).toMatchObject({ on: '2026-11-28', build: '112f7b456', via: 'backfill' });
  });

  it('an approved run in the store makes it approved before the ledger knows', () => {
    const view = chambers(allPass(MINE), 'mine', {
      verdict: 'approved',
      approvedAt: '2026-11-30T12:00:00Z',
    });
    expect(view.state).toBe('approved');
    expect(view.approval).toMatchObject({ on: '2026-11-30', build: COMMIT, via: 'page', run: RUN });
    // approved on his steps: the recheck steps stay proven, they were not left out
    expect(statuses(view)['sc-import-one']).toBe('proven');
    expect(view.counts.owed).toBe(0);
    expect(
      retestList(
        hubView(MODEL, {
          [RUN]: run('sample-chambers', allPass(MINE), {
            verdict: 'approved',
            approvedAt: '2026-11-30T12:00:00Z',
          }),
        }),
      ).filter((r) => r.section.id === 'sample-chambers'),
    ).toEqual([]);
  });

  it('a fail after the approval asks for fixes again, a pass keeps it approved', () => {
    const later = (s) => ({
      'sample-yard-20261130T080000': run('sample-yard', { 'sy-real-totals': s }),
    });
    expect(stateOf('sample-yard', later('fail'))).toBe('fixes-needed');
    expect(stateOf('sample-yard', later('pass'))).toBe('approved');
  });
});

describe('Approve section (F2)', () => {
  it('is offered when every step of the run has an answer and none failed', () => {
    expect(chambers(allPass(MINE)).approve).toBe('offered');
    expect(chambers({ ...allPass(MINE), 'sc-view-look': 'skip' }).approve).toBe('offered');
  });

  it('is not offered while a step is open', () => {
    expect(chambers(allPass(MINE.slice(0, 5))).approve).toBe('open');
    expect(chambers({}).approve).toBe('open');
    expect(chambers(allPass(MINE), 'all').approve).toBe('open');
  });

  it('is not offered after a fail, also one outside the scope of the run', () => {
    expect(chambers({ ...allPass(MINE), 'sc-real-import': 'fail' }).approve).toBe('failed');
    expect(chambers({ ...allPass(MINE), 'sc-import-one': 'fail' }).approve).toBe('failed');
  });

  it('is not offered on a draft list', () => {
    const runs = {
      'sample-mast-20261130T080000': run(
        'sample-mast',
        allPass(['sx-setup-build', 'sx-setup-pack']),
      ),
    };
    expect(sectionOf(hubView(MODEL, runs), 'sample-mast').approve).toBe('draft');
  });

  it('is not offered again until something was answered after the last approval', () => {
    const approved = chambers(allPass(MINE), 'mine', {
      verdict: 'approved',
      approvedAt: '2026-11-30T12:00:00Z',
    });
    expect(approved.approve).toBe('approved');
  });

  it('is not offered again when the approval is known from the ledger only', () => {
    // The approving run was recorded and the page rebuilt: the store may be empty (another
    // browser, or old runs folded away). The answers of that run are later than its start, which
    // is the moment the verdict counts from; they are the approval's own, not something new.
    const model = structuredClone(MODEL);
    const section = model.sections.find((s) => s.id === 'sample-chambers');
    const all = section.groups.flatMap((g) => g.steps);
    section.state = 'approved';
    section.ledger = {
      format: 'quadrion-test-ledger/1',
      section: section.id,
      runs: [
        {
          id: RUN,
          granularity: 'step',
          scope: 'mine',
          build: COMMIT,
          app: '0.32.0',
          pack: '0.36.0',
          startedAt: '2026-11-30T08:00:00Z',
          recordedAt: '2026-11-30T13:00:00Z',
          steps: Object.fromEntries(
            MINE.map((id, i) => [
              id,
              { s: 'pass', t: `2026-11-30T09:1${i}:00Z`, rev: stepOf(id).rev },
            ]),
          ),
        },
      ],
      verdicts: [
        {
          outcome: 'approved',
          on: '2026-11-30',
          via: 'page',
          run: RUN,
          build: COMMIT,
          app: '0.32.0',
          pack: '0.36.0',
          passed: all.map((s) => s.id),
          skipped: [],
          notRun: [],
        },
      ],
      fixes: [],
    };
    expect(validatePageModel(model)).toEqual([]);
    const fromLedger = sectionOf(hubView(model, {}), section.id);
    expect(fromLedger.state).toBe('approved');
    expect(fromLedger.steps.every((item) => !item.required || item.status === 'pass')).toBe(true);
    expect(fromLedger.approve).toBe('approved');
    // the same run still in the store, as on the browser that approved it
    const kept = run(section.id, allPass(MINE), {
      verdict: 'approved',
      approvedAt: '2026-11-30T12:00:00Z',
    });
    expect(sectionOf(hubView(model, { [RUN]: kept }), section.id).approve).toBe('approved');
    // an answer in a later run is something new: the approval can be given again
    const again = {
      'sample-chambers-20261201T080000': run(
        section.id,
        { 'sc-view-look': doc('sc-view-look', 'pass', { t: '2026-12-01T08:05:00Z' }) },
        { startedAt: '2026-12-01T08:00:00Z' },
      ),
    };
    expect(sectionOf(hubView(model, again), section.id).approve).toBe('offered');
  });

  it('lists the never-run steps of an approved section, and offers a clean approval once run', () => {
    const before = sectionOf(hubView(MODEL, {}), 'sample-yard');
    expect(statuses(before)['sy-real-totals']).toBe('owed');
    expect(before.approve).toBe('open');
    expect(before.next).toBe(5);

    const runs = {
      'sample-yard-20261130T080000': run('sample-yard', { 'sy-real-totals': 'pass' }),
    };
    const after = sectionOf(hubView(MODEL, runs), 'sample-yard');
    expect(statuses(after)['sy-real-totals']).toBe('pass');
    expect(after.approve).toBe('offered');
  });
});

describe('a fail needs a note and a skip needs a reason (F5)', () => {
  it('says what an answer lacks', () => {
    expect(answerProblem('fail', '')).toBe('note');
    expect(answerProblem('fail', '   \n')).toBe('note');
    expect(answerProblem('fail', undefined)).toBe('note');
    expect(answerProblem('skip', '')).toBe('reason');
    expect(answerProblem('fail', 'The list stayed empty.')).toBeNull();
    expect(answerProblem('skip', 'No data here.')).toBeNull();
    expect(answerProblem('pass', '')).toBeNull();
  });

  it('never makes the document of a fail without a note', () => {
    const step = stepOf('sc-view-look');
    const now = new Date('2026-11-30T09:30:15.250Z');
    expect(() => makeStepDoc({ s: 'fail', c: ' ' }, step, now)).toThrow('A fail needs a note.');
    expect(() => makeStepDoc({ s: 'skip' }, step, now)).toThrow('A skip needs a reason.');
  });

  it('makes a document the store contract accepts', () => {
    const step = stepOf('sc-real-import');
    const now = new Date('2026-11-30T09:30:15.250Z');
    const made = makeStepDoc(
      { s: 'fail', c: ' Two rooms short. ', a: ' The room count. ' },
      step,
      now,
    );
    expect(made).toEqual({
      s: 'fail',
      c: 'Two rooms short.',
      a: 'The room count.',
      t: '2026-11-30T09:30:15Z',
      rev: step.rev,
      assets: [],
    });
    expect(validateStepDoc(made)).toEqual([]);
    const plain = makeStepDoc({ s: 'pass', c: '', a: '  ', assets: ['asset-1'] }, step, now);
    expect(plain).not.toHaveProperty('a');
    expect(plain.assets).toEqual(['asset-1']);
    expect(validateStepDoc(plain)).toEqual([]);
  });
});

describe('a run', () => {
  const now = new Date('2026-11-30T08:00:00.400Z');

  it('starts on the build of the page with the store contract', () => {
    const made = makeRunDoc(CHAMBERS, MODEL.facts, 'mine', now);
    expect(made).toMatchObject({ section: 'sample-chambers', build: COMMIT, scope: 'mine' });
    expect(made.startedAt).toBe('2026-11-30T08:00:00Z');
    expect(validateRunDoc(made)).toEqual([]);
    expect(makeRunId(CHAMBERS, now)).toBe(RUN);
    expect(stampOf(now)).toBe('2026-11-30T08:00:00Z');
  });

  it('the next answer goes to the newest open run on this build', () => {
    const runs = {
      'sample-chambers-20261129T080000': run('sample-chambers', {}, { build: '112f7b456' }),
      'sample-chambers-20261130T080000': run('sample-chambers', {}),
      'sample-chambers-20261130T100000': run(
        'sample-chambers',
        {},
        { startedAt: '2026-11-30T10:00:00Z' },
      ),
      'sample-yard-20261130T110000': run('sample-yard', {}, { startedAt: '2026-11-30T11:00:00Z' }),
    };
    expect(activeRunId(runs, 'sample-chambers', COMMIT)).toBe('sample-chambers-20261130T100000');
    expect(activeRunId(runs, 'sample-chambers', COMMIT.slice(0, 7))).toBe(
      'sample-chambers-20261130T100000',
    );
  });

  it('an approved run and a run on another build take no more answers', () => {
    const runs = {
      'sample-chambers-20261129T080000': run('sample-chambers', {}, { build: '112f7b456' }),
      'sample-chambers-20261130T080000': run(
        'sample-chambers',
        {},
        { verdict: 'approved', approvedAt: '2026-11-30T09:00:00Z' },
      ),
    };
    expect(activeRunId(runs, 'sample-chambers', COMMIT)).toBeNull();
    expect(activeRunId({}, 'sample-chambers', COMMIT)).toBeNull();
  });
});

describe('what is due again', () => {
  const reasonsOf = (view, id) =>
    view.steps.find((i) => i.step.id === id).reasons.map((r) => r.reason);

  it('takes the list of the build: a fail with a landed fix, changed code, never run', () => {
    const view = sectionOf(hubView(H0_MODEL, {}), 'sample-rooms');
    expect(reasonsOf(view, 'sr-import-one')).toEqual(['failed', 'fix-landed']);
    expect(reasonsOf(view, 'sr-import-again')).toEqual(['code-changed']);
    expect(reasonsOf(view, 'sr-real-import')).toEqual(['never-run']);
    expect(statuses(view)).toMatchObject({
      'sr-import-one': 'fail',
      // due again, but it waits for the failed step before it
      'sr-import-again': 'blocked',
      'sr-real-import': 'owed',
    });
  });

  const rooms = (answers, build = H0_MODEL.facts.commit) => {
    const steps = {};
    for (const [id, s] of Object.entries(answers)) {
      const step = stepIndex(H0_MODEL).get(id).step;
      steps[id] = { s, c: 'A note.', t: '2026-11-30T09:00:00Z', rev: step.rev, assets: [] };
    }
    const runs = { 'sample-rooms-20261130T080000': { ...run('sample-rooms', {}), build, steps } };
    return sectionOf(hubView(H0_MODEL, runs), 'sample-rooms');
  };

  it('an answer on the build of the page settles the listed reasons', () => {
    const view = rooms({ 'sr-import-again': 'pass' });
    expect(reasonsOf(view, 'sr-import-again')).toEqual([]);
    expect(rooms({ 'sr-setup-build': 'pass' }).steps[0].status).toBe('pass');
    expect(retestList(hubView(H0_MODEL, {})).map((r) => r.step.id)).toContain('sr-import-one');
  });

  it('a new fail on this build is due as failed, without the old fix', () => {
    expect(reasonsOf(rooms({ 'sr-import-one': 'fail' }), 'sr-import-one')).toEqual(['failed']);
  });

  it('a pass on the build a step failed on does not end its fix item', () => {
    // the fixture's page is built from the commit the step failed on: no fix can be in it
    const view = rooms({ 'sr-import-one': 'pass' });
    expect(view.steps.find((i) => i.step.id === 'sr-import-one').reasons).toEqual([
      { reason: 'failed', detail: SAME_BUILD_PASS },
    ]);
    expect(statuses(view)['sr-import-one']).toBe('due');
    expect(view.approve).not.toBe('offered');
    expect(retestList(hubView(H0_MODEL, {})).map((r) => r.step.id)).toContain('sr-import-one');
  });

  it('a pass on a build after the failing one ends the fail', () => {
    const later = structuredClone(H0_MODEL);
    later.facts.commit = 'aaaaaaa01';
    const steps = {
      'sr-import-one': {
        s: 'pass',
        c: '',
        t: '2026-11-30T09:00:00Z',
        rev: '0'.repeat(12),
        assets: [],
      },
    };
    steps['sr-import-one'].rev = stepIndex(later).get('sr-import-one').step.rev;
    const runs = {
      'sample-rooms-20261130T080000': { ...run('sample-rooms', {}), build: 'aaaaaaa01', steps },
    };
    const view = sectionOf(hubView(later, runs), 'sample-rooms');
    expect(reasonsOf(view, 'sr-import-one')).toEqual([]);
    expect(statuses(view)['sr-import-one']).toBe('pass');
  });

  it('a pass of the store on another build than the page, not recorded yet, is due', () => {
    const view = rooms({ 'sr-import-one': 'pass', 'sr-import-again': 'pass' }, '112f7b456');
    // the fail of the ledger is no longer the last word, but nobody compared the two builds
    expect(view.steps.find((i) => i.step.id === 'sr-import-one').reasons).toEqual([
      { reason: 'code-changed', detail: 'answered on build 112f7b456, not recorded yet' },
    ]);
    expect(reasonsOf(view, 'sr-import-again')).toEqual(['code-changed']);
    expect(statuses(view)['sr-import-again']).toBe('due');
    expect(statuses(view)['sr-import-one']).toBe('due');
  });

  it('an answer the ledger recorded for another wording is due', () => {
    const view = sectionOf(hubView(H0_RAW, {}), 'sample-rooms');
    expect(reasonsOf(view, 'sr-setup-build')).toEqual(['text-changed']);
    expect(statuses(view)['sr-setup-build']).toBe('due');
  });

  it('an answer given to another wording is due', () => {
    const view = chambers({ 'sc-view-look': doc('sc-view-look', 'pass', { rev: '000000000000' }) });
    expect(reasonsOf(view, 'sc-view-look')).toEqual(['text-changed']);
    expect(statuses(view)['sc-view-look']).toBe('due');
    expect(view.approve).toBe('open');
  });

  it('groups the steps by phase group, each with its own count', () => {
    const view = chambers({ 'sc-setup-build': 'pass', 'sc-setup-pack': 'fail' }, 'all');
    const groups = groupsOf(view);
    expect(groups.map((g) => g.group.id)).toEqual([
      ...new Set(view.steps.map((item) => item.group.id)),
    ]);
    expect(groups.flatMap((g) => g.items)).toEqual(view.steps);
    expect(groups.map((g) => g.n)).toEqual(groups.map((_, i) => i + 1));
    const setup = groups[0];
    expect(setup).toMatchObject({ done: 2, fail: 1, complete: false });
    expect(setup.required).toBe(setup.items.length);
    for (const g of groups.slice(1)) {
      expect(g.done).toBe(0);
      expect(g.open + g.items.filter((i) => i.status === 'blocked').length).toBe(g.required);
    }
    const passed = groupsOf(chambers({ 'sc-setup-build': 'pass', 'sc-setup-pack': 'skip' }, 'all'));
    expect(passed[0]).toMatchObject({ done: 2, fail: 0, open: 0, complete: true });
  });

  it('has a mark and a plain label for every status', () => {
    expect(Object.keys(STATUS_MARKS).sort()).toEqual([...STEP_STATUSES].sort());
    expect(STATUS_MARKS.pass.glyph).toBe('✓');
    expect(STATUS_MARKS.fail.glyph).toBe('✗');
    expect(STATUS_MARKS.skip.glyph).toBe('–');
    expect(STATUS_MARKS.todo.glyph).toBe('○');
  });

  it('an answer given to a wording the step lists in was still stands', () => {
    const model = structuredClone(MODEL);
    const look = model.sections
      .flatMap((s) => s.groups.flatMap((g) => g.steps))
      .find((s) => s.id === 'sc-view-look');
    look.was = ['000000000000'];
    const answers = { 'sc-view-look': doc('sc-view-look', 'pass', { rev: '000000000000' }) };
    const view = sectionOf(
      hubView(model, { [RUN]: run('sample-chambers', answers) }, {}),
      'sample-chambers',
    );
    expect(reasonsOf(view, 'sc-view-look')).toEqual([]);
    expect(statuses(view)['sc-view-look']).toBe('pass');
  });

  it('a step never run in an approved section is due until it has an answer', () => {
    const model = structuredClone(MODEL);
    model.sections[0].retest = [];
    const view = sectionOf(hubView(model, {}), 'sample-yard');
    expect(reasonsOf(view, 'sy-real-totals')).toEqual(['never-run']);
    const runs = {
      'sample-yard-20261130T080000': run('sample-yard', { 'sy-real-totals': 'skip' }),
    };
    expect(reasonsOf(sectionOf(hubView(MODEL, runs), 'sample-yard'), 'sy-real-totals')).toEqual([]);
  });

  it('the retest list is every due step in section and working order', () => {
    const runs = { [RUN]: run('sample-chambers', { 'sc-setup-pack': 'fail' }) };
    const list = retestList(hubView(MODEL, runs));
    expect(list.map((r) => [r.section.id, r.n, r.reasons.map((x) => x.reason)])).toEqual([
      ['sample-yard', 4, ['code-changed']],
      ['sample-yard', 6, ['never-run']],
      ['sample-chambers', 2, ['failed']],
    ]);
    expect(list[2].note).toBe('Seen on the test PC.');
    expect(list[0].reasons[0].detail).toBe('apps/desktop/src/renderer/volumes/base.ts');
  });
});

describe('the overview lists', () => {
  it('waiting for you: fails with their note, open questions, never-run steps', () => {
    const runs = {
      [RUN]: run('sample-chambers', {
        'sc-setup-pack': 'fail',
        'sc-real-import': doc('sc-real-import', 'pass', { a: 'None differs.' }),
      }),
    };
    const list = waitingList(hubView(MODEL, runs));
    expect(list).toEqual([
      expect.objectContaining({ type: 'fail', n: 2, note: 'Seen on the test PC.' }),
      expect.objectContaining({ type: 'ask', n: 7, question: stepOf('sc-report-register').asks }),
      expect.objectContaining({ type: 'owed', steps: [6] }),
    ]);
    expect(list[2].section.id).toBe('sample-yard');
  });

  it('a question stays until it is answered, and a draft does not ask yet', () => {
    const open = waitingList(hubView(MODEL, {})).filter((w) => w.type === 'ask');
    expect(open.map((w) => w.step.id)).toEqual(['sc-report-register', 'sc-real-import']);
    const model = structuredClone(MODEL);
    model.sections[2].groups[0].steps[0].asks = 'Is the line clear?';
    expect(waitingList(hubView(model, {})).filter((w) => w.type === 'ask')).toHaveLength(2);
  });

  it('a fail the page only knows from the ledger is listed without a note', () => {
    const list = waitingList(hubView(H0_MODEL, {}));
    expect(list[0]).toMatchObject({ type: 'fail', n: 3, note: '' });
  });

  it('what changed: steps due per reason, and a first hand-over', () => {
    expect(changedList(hubView(MODEL, {}))).toEqual([
      expect.objectContaining({ first: false, count: 1, reasons: { 'code-changed': 1 } }),
      expect.objectContaining({ first: true, count: 8 }),
    ]);
    const h0 = changedList(hubView(H0_MODEL, {}));
    expect(h0[0]).toMatchObject({
      count: 2,
      reasons: { failed: 1, 'fix-landed': 1, 'code-changed': 1 },
    });
  });

  it('history: one line per run, newest first, a run in the store over its ledger copy', () => {
    const runs = {
      [RUN]: run('sample-chambers', { 'sc-setup-build': 'pass', 'sc-setup-pack': 'fail' }),
    };
    const lines = historyLines(MODEL, runs);
    expect(lines.map((l) => l.id)).toEqual([RUN, 'sample-yard-20261128T090000']);
    expect(lines[0]).toMatchObject({ outcome: 'fixes', recorded: false, build: COMMIT });
    expect(lines[0].counts).toEqual({ pass: 1, fail: 1, skip: 0, notRun: null });
    expect(lines[1]).toMatchObject({ outcome: 'approved', recorded: true, pack: '0.36.0' });
    // the verdict of that run was taken from notes; what the page recorded was not
    expect(lines.map((l) => l.reconstructed)).toEqual([false, true]);
    expect(lines[1].counts).toEqual({ pass: 5, fail: 0, skip: 0, notRun: 1 });

    const h0 = historyLines(H0_MODEL, {});
    expect(h0[0].counts).toEqual({ pass: 2, fail: 1, skip: 1, notRun: null });
    expect(h0[0].outcome).toBe('fixes');
    expect(h0[1].outcome).toBe('approved');
    expect(h0.map((l) => l.reconstructed)).toEqual([false, true]);
    // a run of the store keeps the mark of its copy in the ledger
    const [, backfilled] = h0;
    const again = historyLines(H0_MODEL, {
      [backfilled.id]: run(backfilled.section.id, {}, { build: backfilled.build }),
    });
    expect(again.find((l) => l.id === backfilled.id).reconstructed).toBe(true);
  });

  it('history: an approved run of the store, and runs of unknown sections left out', () => {
    const runs = {
      [RUN]: run('sample-chambers', allPass(MINE), {
        verdict: 'approved',
        approvedAt: '2026-11-30T12:00:00Z',
      }),
      'gone-20261130T080000': run('gone', {}),
    };
    const lines = historyLines(MODEL, runs);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ id: RUN, outcome: 'approved' });
  });
});

describe('resume where he stopped', () => {
  it('reopens on the step he was on', () => {
    const view = chambers({ 'sc-setup-build': 'pass' });
    expect(resumeAt(view, 'sc-view-look')).toBe(4);
  });

  it('falls back to the first step that wants an answer, then to the first step', () => {
    const view = chambers({ 'sc-setup-build': 'pass', 'sc-setup-pack': 'pass' });
    expect(resumeAt(view, 'sc-retired-step')).toBe(3);
    expect(resumeAt(view, undefined)).toBe(3);
    expect(resumeAt(chambers(allPass(MINE)), null)).toBe(0);
  });

  it('the next unanswered step skips proven, answered and blocked ones and wraps round', () => {
    const view = chambers({
      'sc-setup-build': 'pass',
      'sc-confirm-summary': 'fail',
    });
    expect(view.next).toBe(1);
    expect(nextOpen(view, 1)).toBe(7);
    expect(nextOpen(view, 7)).toBe(1);
    expect(nextOpen(chambers(allPass(MINE)), 0)).toBe(-1);
  });
});

describe('merging runs', () => {
  const early = doc('sc-setup-build', 'pass', { t: '2026-11-30T09:00:00Z' });
  const late = doc('sc-setup-build', 'fail', { t: '2026-11-30T10:00:00Z' });

  it('the later answer wins, whichever side holds it', () => {
    const a = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    const b = { [RUN]: run('sample-chambers', { 'sc-setup-build': late }) };
    const forward = mergeRuns(a, b);
    expect(forward.runs[RUN].steps['sc-setup-build'].s).toBe('fail');
    expect(forward.changed).toEqual([stepKey(RUN, 'sc-setup-build')]);
    const back = mergeRuns(b, a);
    expect(back.runs[RUN].steps['sc-setup-build'].s).toBe('fail');
    expect(back.changed).toEqual([]);
  });

  it('the incoming answer wins a tie, and an equal answer changes nothing', () => {
    const same = { ...early, s: 'skip', c: 'Not today.' };
    const a = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    const merged = mergeRuns(a, { [RUN]: run('sample-chambers', { 'sc-setup-build': same }) });
    expect(merged.runs[RUN].steps['sc-setup-build'].s).toBe('skip');
    expect(mergeRuns(a, structuredClone(a)).changed).toEqual([]);
  });

  it('takes a run and an answer only one side has, and leaves the inputs alone', () => {
    const other = 'sample-yard-20261130T080000';
    const a = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    const b = {
      [RUN]: run('sample-chambers', { 'sc-setup-pack': 'pass' }),
      [other]: run('sample-yard', { 'sy-real-totals': 'pass' }),
    };
    const before = JSON.stringify(a);
    const merged = mergeRuns(a, b);
    expect(Object.keys(merged.runs[RUN].steps)).toEqual(['sc-setup-build', 'sc-setup-pack']);
    expect(merged.runs[other].steps['sy-real-totals'].s).toBe('pass');
    expect(merged.changed).toEqual([
      stepKey(RUN, 'sc-setup-pack'),
      runKey(other),
      stepKey(other, 'sy-real-totals'),
    ]);
    expect(JSON.stringify(a)).toBe(before);
  });

  it('never loses an approval', () => {
    const approved = { verdict: 'approved', approvedAt: '2026-11-30T12:00:00Z' };
    const a = { [RUN]: run('sample-chambers', {}) };
    const b = { [RUN]: run('sample-chambers', {}, approved) };
    expect(mergeRuns(a, b).runs[RUN].verdict).toBe('approved');
    expect(mergeRuns(a, b).changed).toEqual([runKey(RUN)]);
    expect(mergeRuns(b, a).runs[RUN]).toMatchObject(approved);
    expect(mergeRuns(b, a).changed).toEqual([]);
  });
});

describe('reading the store over what this browser holds', () => {
  const early = doc('sc-setup-build', 'pass', { t: '2026-11-30T09:00:00Z' });
  const late = doc('sc-setup-build', 'fail', { t: '2026-11-30T10:00:00Z' });

  it('keeps an answer that was not stored yet, and says it is still to store', () => {
    const local = { [RUN]: run('sample-chambers', { 'sc-setup-build': late }) };
    const pending = [runKey(RUN), stepKey(RUN, 'sc-setup-build')];
    const made = reconcile({}, local, pending);
    expect(made.runs[RUN].steps['sc-setup-build'].s).toBe('fail');
    expect(made.pending.sort()).toEqual([...pending].sort());
  });

  it('starts the run in the store when only the answer was pending', () => {
    const local = { [RUN]: run('sample-chambers', { 'sc-setup-build': late }) };
    const made = reconcile({}, local, [stepKey(RUN, 'sc-setup-build')]);
    expect(made.runs[RUN].section).toBe('sample-chambers');
    expect(made.pending.sort()).toEqual([runKey(RUN), stepKey(RUN, 'sc-setup-build')].sort());
  });

  it('a pending answer older than the store gives way', () => {
    const store = { [RUN]: run('sample-chambers', { 'sc-setup-build': late }) };
    const local = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    const made = reconcile(store, local, [stepKey(RUN, 'sc-setup-build')]);
    expect(made.runs[RUN].steps['sc-setup-build'].s).toBe('fail');
    expect(made.pending).toEqual([]);
  });

  it('a pending removal removes, and is done when the store no longer has the answer', () => {
    const store = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    const local = { [RUN]: run('sample-chambers', {}) };
    const made = reconcile(store, local, [stepKey(RUN, 'sc-setup-build')]);
    expect(made.runs[RUN].steps).toEqual({});
    expect(made.pending).toEqual([stepKey(RUN, 'sc-setup-build')]);
    expect(reconcile(local, local, [stepKey(RUN, 'sc-setup-build')]).pending).toEqual([]);
  });

  it('drops what this browser holds that is neither pending nor in the store', () => {
    const local = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    expect(reconcile({}, local, [])).toEqual({ runs: {}, pending: [], moved: [] });
  });

  it('a pending approval reaches the store, and an approval there is never undone', () => {
    const approved = { verdict: 'approved', approvedAt: '2026-11-30T12:00:00Z' };
    const open = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    const done = { [RUN]: run('sample-chambers', {}, approved) };
    const up = reconcile(open, done, [runKey(RUN)]);
    expect(up.runs[RUN]).toMatchObject(approved);
    expect(up.runs[RUN].steps['sc-setup-build'].s).toBe('pass');
    expect(up.pending).toEqual([runKey(RUN)]);
    const down = reconcile(done, open, [runKey(RUN)]);
    expect(down.runs[RUN].verdict).toBe('approved');
    expect(down.pending).toEqual([]);
  });
});

describe('a stale tab or a second device against an approved run', () => {
  const early = doc('sc-setup-build', 'pass', { t: '2026-11-30T09:00:00Z' });
  const approved = { verdict: 'approved', approvedAt: '2026-11-30T12:00:00Z' };
  const afterwards = (stepId, s = 'pass', t = '2026-11-30T13:00:00Z') => doc(stepId, s, { t });
  const NEW = 'sample-chambers-20261130T130000';
  /** A run without its answers: the document of `runs/<run id>`. */
  const docOf = (entry) =>
    Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'steps'));
  /** The store holds the run approved; this browser still holds it open. */
  const store = () => ({ [RUN]: run('sample-chambers', { 'sc-setup-build': early }, approved) });

  it('never replaces a stored approval with an unapproved run document', () => {
    const local = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }, { scope: 'all' }) };
    const made = reconcile(store(), local, [runKey(RUN)]);
    expect(made.runs[RUN]).toMatchObject({ ...approved, scope: 'mine' });
    expect(made.pending).toEqual([]);
    expect(made.moved).toEqual([]);
    // nor with another approval: the first one stands
    const twice = {
      [RUN]: run(
        'sample-chambers',
        {},
        { verdict: 'approved', approvedAt: '2026-11-30T14:00:00Z' },
      ),
    };
    const kept = reconcile(store(), twice, [runKey(RUN)]);
    expect(kept.runs[RUN].approvedAt).toBe('2026-11-30T12:00:00Z');
    expect(kept.pending).toEqual([]);
  });

  it('starts a new run for an answer given after the stored approval', () => {
    const local = {
      [RUN]: run('sample-chambers', {
        'sc-setup-build': early,
        'sc-view-look': afterwards('sc-view-look', 'fail'),
      }),
    };
    const pending = [runKey(RUN), stepKey(RUN, 'sc-view-look')];
    const made = reconcile(store(), local, pending);
    // the approved run is as the store has it
    expect(made.runs[RUN]).toEqual(store()[RUN]);
    // the answer went to a run of its own, open, on the same build, started when it was given
    expect(Object.keys(made.runs).sort()).toEqual([RUN, NEW].sort());
    expect(made.runs[NEW]).toMatchObject({
      section: 'sample-chambers',
      build: COMMIT,
      startedAt: '2026-11-30T13:00:00Z',
      verdict: null,
      approvedAt: null,
    });
    expect(Object.keys(made.runs[NEW].steps)).toEqual(['sc-view-look']);
    expect(made.runs[NEW].steps['sc-view-look'].s).toBe('fail');
    expect(validateRunDoc(docOf(made.runs[NEW]))).toEqual([]);
    expect(made.pending.sort()).toEqual([runKey(NEW), stepKey(NEW, 'sc-view-look')].sort());
    expect(made.moved).toEqual([{ from: RUN, to: NEW, step: 'sc-view-look' }]);
    // the page then answers into the new run, and the section asks for fixes again
    expect(activeRunId(made.runs, 'sample-chambers', COMMIT)).toBe(NEW);
    expect(sectionOf(hubView(MODEL, made.runs), 'sample-chambers').state).toBe('fixes-needed');
    // read again, nothing moves twice
    const again = reconcile({ ...store(), [NEW]: made.runs[NEW] }, made.runs, made.pending);
    expect(again.moved).toEqual([]);
    expect(Object.keys(again.runs).sort()).toEqual([RUN, NEW].sort());
  });

  it('puts every such answer of a run into one new run, whose id is free', () => {
    const local = {
      [RUN]: run('sample-chambers', {
        'sc-view-look': afterwards('sc-view-look', 'pass', '2026-11-30T13:00:00Z'),
        'sc-real-import': afterwards('sc-real-import', 'pass', '2026-11-30T13:05:00Z'),
      }),
      // a run that already has the id the new one would get
      [NEW]: run('sample-chambers', {}, { startedAt: '2026-11-30T13:00:00Z', build: 'bbbbbbb02' }),
    };
    const stored = { ...store(), [NEW]: local[NEW] };
    const made = reconcile(stored, local, [
      stepKey(RUN, 'sc-real-import'),
      stepKey(RUN, 'sc-view-look'),
    ]);
    const fresh = Object.keys(made.runs).filter((id) => id !== RUN && id !== NEW);
    expect(fresh).toEqual(['sample-chambers-20261130T130001']);
    expect(Object.keys(made.runs[fresh[0]].steps).sort()).toEqual([
      'sc-real-import',
      'sc-view-look',
    ]);
    expect(made.runs[NEW].steps).toEqual({});
    expect(made.moved.map((item) => item.to)).toEqual([fresh[0], fresh[0]]);
  });

  it('still stores an answer that was given before the approval', () => {
    const before = doc('sc-view-look', 'pass', { t: '2026-11-30T11:00:00Z' });
    const local = { [RUN]: run('sample-chambers', { 'sc-view-look': before }) };
    const made = reconcile(store(), local, [stepKey(RUN, 'sc-view-look')]);
    expect(made.runs[RUN].steps['sc-view-look']).toEqual(before);
    expect(made.runs[RUN].verdict).toBe('approved');
    expect(made.pending).toEqual([stepKey(RUN, 'sc-view-look')]);
    expect(made.moved).toEqual([]);
  });

  it('takes no answer back out of an approved run', () => {
    const local = { [RUN]: run('sample-chambers', {}) };
    const made = reconcile(store(), local, [stepKey(RUN, 'sc-setup-build')]);
    expect(made.runs[RUN].steps['sc-setup-build']).toEqual(early);
    expect(made.pending).toEqual([]);
  });

  it('says before a write whether the store moved on: the run documents are read first', () => {
    const docs = (runs) =>
      Object.fromEntries(Object.entries(runs).map(([id, entry]) => [id, docOf(entry)]));
    const open = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }) };
    const answered = {
      [RUN]: run('sample-chambers', {
        'sc-setup-build': early,
        'sc-view-look': afterwards('sc-view-look'),
      }),
    };
    // nothing in the store yet, or the same open run: write
    expect(staleAgainst({}, open, [runKey(RUN), stepKey(RUN, 'sc-setup-build')])).toBe(false);
    expect(staleAgainst(docs(open), answered, [stepKey(RUN, 'sc-view-look')])).toBe(false);
    // approved in the store meanwhile: an open run document, a new answer or a taking back
    expect(staleAgainst(docs(store()), open, [runKey(RUN)])).toBe(true);
    expect(staleAgainst(docs(store()), answered, [stepKey(RUN, 'sc-view-look')])).toBe(true);
    expect(
      staleAgainst(docs(store()), { [RUN]: run('sample-chambers', {}) }, [
        stepKey(RUN, 'sc-setup-build'),
      ]),
    ).toBe(true);
    // the browser that approved it writes the rest of its own approval
    const mine = { [RUN]: run('sample-chambers', { 'sc-setup-build': early }, approved) };
    expect(staleAgainst(docs(store()), mine, [runKey(RUN), stepKey(RUN, 'sc-setup-build')])).toBe(
      false,
    );
    // and after the store was read again, nothing is stale
    const made = reconcile(store(), answered, [runKey(RUN), stepKey(RUN, 'sc-view-look')]);
    expect(staleAgainst(docs(store()), made.runs, made.pending)).toBe(false);
  });
});

describe('stored documents that do not hold the contract', () => {
  const good = run('sample-chambers', { 'sc-setup-build': 'pass', 'sc-setup-pack': 'pass' });
  const { steps, ...data } = good;
  const OTHER = 'sample-chambers-20261129T080000';

  it('names what was left out, so the copy of this browser can be kept', () => {
    const made = soundRuns([
      {
        id: RUN,
        data,
        steps: [
          { id: 'sc-setup-build', data: steps['sc-setup-build'] },
          { id: 'sc-setup-pack', data: { s: 'fail', c: '', t: 'x', rev: 'y', assets: [] } },
        ],
      },
      { id: OTHER, data: { ...data, build: 'not a commit' }, steps: [{ id: 'sc-setup-build' }] },
    ]);
    expect(made.dropped).toBe(3);
    expect(made.unsound).toEqual({ runs: [OTHER], steps: [stepKey(RUN, 'sc-setup-pack')] });
    expect(soundRuns([{ id: RUN, data, steps: [] }]).unsound).toEqual({ runs: [], steps: [] });
  });

  it('keeps the run and the answer this browser holds when the stored one is unsound', () => {
    const local = { [RUN]: good, [OTHER]: run('sample-chambers', { 'sc-view-look': 'pass' }) };
    const store = { [RUN]: { ...data, steps: { 'sc-setup-build': steps['sc-setup-build'] } } };
    // without the names, what the store does not hold was removed elsewhere and goes
    const plain = reconcile(store, local, []);
    expect(Object.keys(plain.runs)).toEqual([RUN]);
    expect(Object.keys(plain.runs[RUN].steps)).toEqual(['sc-setup-build']);
    // with them, this browser's copy stays, and nothing is written over the stored document
    const keep = { runs: [OTHER], steps: [stepKey(RUN, 'sc-setup-pack')] };
    const made = reconcile(store, local, [], { keep });
    expect(made.runs[OTHER]).toEqual(local[OTHER]);
    expect(made.runs[RUN].steps['sc-setup-pack']).toEqual(steps['sc-setup-pack']);
    expect(made.pending).toEqual([]);
    // a name with no copy here keeps nothing
    expect(reconcile(store, {}, [], { keep }).runs).toEqual(reconcile(store, {}, []).runs);
  });
});

describe('what the card shows before an answer is given', () => {
  const view = (runs, model = MODEL) => sectionOf(hubView(model, runs), 'sample-chambers');
  const itemOf = (v, id) => v.steps.find((item) => item.step.id === id);
  const EMPTY = { s: '', c: '', a: '', assets: [] };

  it('shows the answer of this build, with its note', () => {
    const fail = doc('sc-view-look', 'fail', { c: 'The view is empty.', assets: ['asset-1'] });
    const item = itemOf(
      view({ [RUN]: run('sample-chambers', { 'sc-view-look': fail }) }),
      'sc-view-look',
    );
    expect(draftFor(item, undefined, COMMIT)).toEqual({
      s: 'fail',
      c: 'The view is empty.',
      a: '',
      assets: ['asset-1'],
    });
    expect(draftFor(itemOf(view({}), 'sc-view-look'), undefined, COMMIT)).toEqual(EMPTY);
  });

  it('shows nothing of a fail from an older build: a note typed now is no fail of this build', () => {
    const fail = doc('sc-view-look', 'fail', { c: 'The view is empty.', a: 'The second one.' });
    const older = {
      [RUN]: run('sample-chambers', { 'sc-view-look': fail }, { build: 'bbbbbbb02' }),
    };
    const item = itemOf(view(older), 'sc-view-look');
    expect(item.status).toBe('fail');
    // the card starts empty; only the answer to the step's question is carried
    expect(draftFor(item, undefined, COMMIT)).toEqual({ ...EMPTY, a: 'The second one.' });
    // so a note typed there is a note without an answer, which the page never stores
    const typed = { ...draftFor(item, undefined, COMMIT), c: 'Still empty today?' };
    expect(typed.s).toBe('');
    // the same for a pass or a skip given on another build
    for (const s of ['pass', 'skip']) {
      const other = {
        [RUN]: run('sample-chambers', { 'sc-view-look': s }, { build: 'bbbbbbb02' }),
      };
      expect(draftFor(itemOf(view(other), 'sc-view-look'), undefined, COMMIT).s).toBe('');
    }
  });

  it('shows the unsaved draft over everything, and nothing of an answer that no longer stands', () => {
    const fail = doc('sc-view-look', 'fail', { c: 'The view is empty.' });
    const item = itemOf(
      view({ [RUN]: run('sample-chambers', { 'sc-view-look': fail }) }),
      'sc-view-look',
    );
    expect(draftFor(item, { s: 'pass' }, COMMIT)).toEqual({ ...EMPTY, s: 'pass' });
    // an answer of this build to another wording is due again: the card does not repeat it
    const reworded = doc('sc-view-look', 'pass', { rev: '000000000000', a: 'Yes.' });
    const due = itemOf(
      view({ [RUN]: run('sample-chambers', { 'sc-view-look': reworded }) }),
      'sc-view-look',
    );
    expect(due.status).toBe('due');
    expect(draftFor(due, undefined, COMMIT)).toEqual({ ...EMPTY, a: 'Yes.' });
  });
});

describe('documents from the store and the results file', () => {
  it('leaves out a run or an answer that does not hold the contract, and counts it', () => {
    const good = run('sample-chambers', { 'sc-setup-build': 'pass' });
    const { steps, ...data } = good;
    const made = soundRuns([
      {
        id: RUN,
        data,
        steps: [
          { id: 'sc-setup-build', data: steps['sc-setup-build'] },
          { id: 'sc-setup-pack', data: { s: 'fail', c: '', t: 'x', rev: 'y', assets: [] } },
          { id: 'Not An Id', data: steps['sc-setup-build'] },
        ],
      },
      { id: 'not a run id', data, steps: [] },
      { id: 'sample-yard-20261130T080000', data: { section: 'sample-yard' }, steps: [{}] },
      { id: 'sample-yard-20261130T090000', data: null, steps: [] },
    ]);
    expect(Object.keys(made.runs)).toEqual([RUN]);
    expect(Object.keys(made.runs[RUN].steps)).toEqual(['sc-setup-build']);
    expect(made.dropped).toBe(6);
  });

  it('writes a results file the contract accepts, runs in id order', () => {
    const runs = {
      [RUN]: run('sample-chambers', { 'sc-setup-build': 'pass', 'sc-setup-pack': 'fail' }),
      'sample-chambers-20261129T080000': { ...run('sample-chambers', {}), extra: 'left out' },
    };
    const file = toResultsFile(runs, new Date('2026-11-30T12:00:00.123Z'));
    expect(validateResultsFile(file)).toEqual([]);
    expect(file).toMatchObject({ savedAt: '2026-11-30T12:00:00Z', source: 'page' });
    expect(file.runs.map((r) => r.id)).toEqual(['sample-chambers-20261129T080000', RUN]);
    expect(toResultsFile({}, new Date(), 'store').source).toBe('store');
  });

  it('reads back what it wrote', () => {
    const runs = { [RUN]: run('sample-chambers', { 'sc-setup-build': 'skip' }) };
    const back = readResultsFile(JSON.parse(JSON.stringify(toResultsFile(runs, new Date()))));
    expect(back.issues).toEqual([]);
    expect(back.runs).toEqual(runs);
  });

  it("reads the contract's own results file", () => {
    const back = readResultsFile(fixture('results-file.json'));
    expect(Object.keys(back.runs)).toEqual(['sample-rooms-20261129T101500']);
    expect(back.runs['sample-rooms-20261129T101500'].steps['sr-real-import'].a).toBe(
      'None differs.',
    );
  });

  it('refuses a file of another format or with a fail that has no note', () => {
    expect(readResultsFile({ format: 'quadrion-test-results/1' }).runs).toBeNull();
    const file = toResultsFile(
      { [RUN]: run('sample-chambers', { 'sc-setup-build': 'pass' }) },
      new Date(),
    );
    file.runs[0].steps['sc-setup-build'] = { ...file.runs[0].steps['sc-setup-build'], s: 'fail' };
    const back = readResultsFile(file);
    expect(back.runs).toBeNull();
    expect(back.issues[0].code).toBe('note-required');
  });
});

describe('an approval carries the earlier answers into its run', () => {
  it('copies answers of other runs with their own time, not those of its own run', () => {
    const old = 'sample-chambers-20261129T080000';
    const runs = {
      [old]: run(
        'sample-chambers',
        {
          'sc-setup-build': doc('sc-setup-build', 'pass', { t: '2026-11-29T08:10:00Z' }),
          'sc-view-look': doc('sc-view-look', 'skip', { t: '2026-11-29T08:20:00Z', c: 'No demo.' }),
        },
        { build: '112f7b456', startedAt: '2026-11-29T08:00:00Z' },
      ),
      [RUN]: run('sample-chambers', { 'sc-setup-pack': 'pass' }),
    };
    // the build knows the older run from the ledger and found no code changed under it
    const model = structuredClone(MODEL);
    model.sections[1].ledger = {
      format: 'quadrion-test-ledger/1',
      section: 'sample-chambers',
      runs: [
        {
          id: old,
          granularity: 'step',
          scope: 'mine',
          build: '112f7b456',
          app: '0.32.0',
          pack: '0.36.0',
          startedAt: '2026-11-29T08:00:00Z',
          recordedAt: '2026-11-29T12:00:00Z',
          steps: { 'sc-setup-build': { s: 'pass', t: '2026-11-29T08:10:00Z' } },
        },
      ],
      verdicts: [],
      fixes: [],
    };
    expect(validatePageModel(model)).toEqual([]);
    const unrecorded = carriedDocs(sectionOf(hubView(MODEL, runs), 'sample-chambers'), RUN);
    expect(Object.keys(unrecorded)).toEqual(['sc-view-look']);
    const view = sectionOf(hubView(model, runs), 'sample-chambers');
    const carried = carriedDocs(view, RUN);
    expect(Object.keys(carried)).toEqual(['sc-setup-build', 'sc-view-look']);
    expect(carried['sc-setup-build'].t).toBe('2026-11-29T08:10:00Z');
    expect(carried['sc-view-look']).toMatchObject({ s: 'skip', c: 'No demo.' });
    for (const made of Object.values(carried)) expect(validateStepDoc(made)).toEqual([]);
  });

  it('gives a skip of the ledger a reason, and leaves answers known from a verdict alone', () => {
    const rooms = sectionOf(hubView(H0_MODEL, {}), 'sample-rooms');
    const fromLedger = carriedDocs(rooms, 'sample-rooms-20261130T080000');
    expect(Object.keys(fromLedger)).toEqual(['sr-setup-build', 'sr-setup-pack']);
    expect(validateStepDoc(fromLedger['sr-setup-build'])).toEqual([]);

    const model = structuredClone(H0_MODEL);
    model.sections[0].retest = [];
    const again = carriedDocs(sectionOf(hubView(model, {}), 'sample-rooms'), 'x');
    expect(again['sr-import-again'].c).toBe('Skipped in run sample-rooms-20261129T101500.');
    expect(validateStepDoc(again['sr-import-again'])).toEqual([]);

    const yard = sectionOf(hubView(MODEL, {}), 'sample-yard');
    expect(carriedDocs(yard, 'sample-yard-20261130T080000')).toEqual({});
  });
});

describe('texts', () => {
  it('splits a printed text into plain, bold and code parts', () => {
    expect(markParts('Pick **Import**, then press `Ctrl+I` twice.')).toEqual([
      { kind: 'text', text: 'Pick ' },
      { kind: 'bold', text: 'Import' },
      { kind: 'text', text: ', then press ' },
      { kind: 'code', text: 'Ctrl+I' },
      { kind: 'text', text: ' twice.' },
    ]);
    expect(markParts('Plain.')).toEqual([{ kind: 'text', text: 'Plain.' }]);
    expect(markParts('')).toEqual([]);
    expect(markParts('<b>**<i>**')).toEqual([
      { kind: 'text', text: '<b>' },
      { kind: 'bold', text: '<i>' },
    ]);
  });

  it('prints a day and each kind of proof', () => {
    expect(dayText('2026-11-29')).toBe('29 Nov 2026');
    expect(dayText('2026-01-05T10:00:00Z')).toBe('5 Jan 2026');
    expect(proofText({ type: 'e2e', spec: 'a.spec.ts', test: 'does it' })).toBe(
      '`a.spec.ts`, "does it"',
    );
    expect(proofText({ type: 'unit', file: 'apps/x/src/a.test.ts', test: 'does it' })).toBe(
      '`a.test.ts`, "does it"',
    );
    expect(proofText({ type: 'run', on: '2026-11-29', what: 'The job.' })).toBe(
      'Real run on 29 Nov 2026: The job.',
    );
    expect(proofText({ type: 'eye', why: 'The look.' })).toBe('Needs your eye: The look.');
    expect(proofText({ type: 'planned', task: 'T5', what: 'the list' })).toBe(
      'Not driven yet, planned in T5: the list',
    );
  });

  it('knows the approval of a section from the ledger or the runs', () => {
    expect(approvalOf(CHAMBERS, {})).toBeNull();
    expect(approvalOf(MODEL.sections[0], {})).toMatchObject({ on: '2026-11-28' });
  });
});

describe('an archived section', () => {
  const withArchive = () => {
    const model = structuredClone(MODEL);
    const old = structuredClone(MODEL.sections[0]);
    const ids = old.groups.flatMap((g) => g.steps).map((s) => s.id);
    Object.assign(old, {
      id: 'old-yard',
      prefix: 'oy',
      title: 'Old yard',
      order: 101,
      state: 'archived',
      note: 'docs/sessions/2026-10-31-1046-a-note.md',
      retest: [],
    });
    const rename = (id) => id.replace(/^sy-/, 'oy-');
    for (const group of old.groups)
      for (const step of group.steps) Object.assign(step, { id: rename(step.id), after: [] });
    old.ledger = {
      format: 'quadrion-test-ledger/1',
      section: 'old-yard',
      runs: [
        {
          id: 'old-yard-20261031T000000',
          granularity: 'step',
          scope: 'all',
          build: '0a1b2c3d4',
          app: '0.21.0',
          pack: '0.20.0',
          startedAt: '2026-10-31T00:00:00Z',
          recordedAt: '2026-11-29T12:00:00Z',
          reconstructed: true,
          steps: { [rename(ids[1])]: { s: 'fail', t: '2026-10-31T00:00:00Z' } },
        },
      ],
      verdicts: [
        {
          outcome: 'approved',
          on: '2026-10-31',
          via: 'backfill',
          run: 'old-yard-20261031T000000',
          reconstructed: true,
          build: '0a1b2c3d4',
          app: '0.21.0',
          pack: '0.20.0',
          passed: [rename(ids[0])],
          skipped: [],
          notRun: [rename(ids[2])],
        },
      ],
      fixes: [],
    };
    model.sections.push(old);
    return { model, ids: ids.map(rename) };
  };

  it('holds the contract and is in no run, retest list, waiting list or history line', () => {
    const { model } = withArchive();
    expect(validatePageModel(model)).toEqual([]);
    const hub = hubView(model, {});
    expect(hub.sections.map((view) => view.section.id)).not.toContain('old-yard');
    expect(sectionOf(hub, 'old-yard')).toBeNull();
    expect(hub.index.has('oy-setup-build')).toBe(false);
    expect(retestList(hub)).toEqual(retestList(hubView(MODEL, {})));
    expect(waitingList(hub)).toEqual(waitingList(hubView(MODEL, {})));
    expect(historyLines(model, {}).map((line) => line.section.id)).not.toContain('old-yard');
  });

  it('takes no answer: a run that names it is not shown', () => {
    const { model } = withArchive();
    const runs = { 'old-yard-20261130T080000': run('old-yard', {}) };
    expect(historyLines(model, runs).map((line) => line.section.id)).not.toContain('old-yard');
    expect(hubView(model, runs).sections).toHaveLength(3);
  });

  it('is listed as earlier testing with what the note recorded per step', () => {
    const { model, ids } = withArchive();
    const [entry, ...rest] = earlierTesting(model);
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      on: '2026-10-31',
      build: '0a1b2c3d4',
      outcome: 'fixes',
      note: 'docs/sessions/2026-10-31-1046-a-note.md',
    });
    expect(entry.steps.slice(0, 4).map((item) => [item.step.id, item.result])).toEqual([
      [ids[0], 'pass'],
      [ids[1], 'fail'],
      [ids[2], 'not-run'],
      [ids[3], null],
    ]);
    expect(entry.counts).toMatchObject({ pass: 1, fail: 1, notRun: 1 });
    expect(earlierTesting(MODEL)).toEqual([]);
  });

  it('may be recorded without steps', () => {
    const { model } = withArchive();
    const old = model.sections.at(-1);
    old.groups = [];
    old.ledger.runs[0].steps = {};
    old.ledger.verdicts[0].passed = [];
    old.ledger.verdicts[0].notRun = [];
    expect(validatePageModel(model)).toEqual([]);
    expect(earlierTesting(model)[0]).toMatchObject({ outcome: 'approved', steps: [] });
    expect(hubView(model, {}).sections).toHaveLength(3);
  });
});

describe('a demo project this build does not have yet', () => {
  const lacking = () => {
    const model = structuredClone(MODEL);
    const step = model.sections[1].groups[0].steps[1];
    step.needs.push({
      type: 'demo',
      value: 'Demo tower',
      text: 'The demo project **Demo tower**, in the app since build 4ea2c11.',
      since: '4ea2c11',
      missing: true,
    });
    return { model, id: step.id };
  };

  it('makes the step wait instead of taking an answer, and holds the approval back', () => {
    const { model, id } = lacking();
    expect(validatePageModel(model)).toEqual([]);
    const view = sectionOf(hubView(model, {}), 'sample-chambers');
    const item = view.steps.find((i) => i.step.id === id);
    expect(item.status).toBe('blocked');
    expect(item.lacks).toMatchObject({ value: 'Demo tower', since: '4ea2c11' });
    expect(missingDemo(item.step)).toBe(item.lacks);
    const answered = { [RUN]: run('sample-chambers', allPass(MINE.filter((s) => s !== id))) };
    expect(sectionOf(hubView(model, answered), 'sample-chambers').approve).toBe('open');
  });

  it('does not touch a step whose demo is in the build', () => {
    const { model, id } = lacking();
    model.sections[1].groups[0].steps[1].needs.at(-1).missing = false;
    const view = sectionOf(hubView(model, {}), 'sample-chambers');
    expect(view.steps.find((i) => i.step.id === id).status).toBe('todo');
  });
});

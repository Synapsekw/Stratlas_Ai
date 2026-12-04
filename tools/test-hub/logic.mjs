// The test hub page's rules, as pure functions: what a step and a section look like given the
// page model and the runs, what a run walks, when a section can be approved, what is due again
// and where a run resumes. page.html draws what these return and never decides on its own.
//
// build.mjs inlines this module into the page after schema.mjs, each in its own function scope,
// and only exported names become names of the page. So: imports come from './schema.mjs' only,
// each on ONE line, and every export is one `export const` or `export function`.
//
// Runs are held as `{ '<run id>': RunDoc & { steps: { '<step id>': StepDoc } } }`, the store's
// documents and the entries of a results file in one shape.

import { ARCHIVED, FORMATS, allSteps, newRunId, sameCommit, verdictTime } from './schema.mjs';
import { sameWording } from './schema.mjs';
import { validateResultsFile, validateRunDoc, validateStepDoc } from './schema.mjs';

/** @typedef {import('./schema.mjs').PageModel} PageModel */
/** @typedef {import('./schema.mjs').PageSection} PageSection */
/** @typedef {import('./schema.mjs').PageStep} PageStep */
/** @typedef {import('./schema.mjs').RunDoc} RunDoc */
/** @typedef {import('./schema.mjs').StepDoc} StepDoc */
/** @typedef {Record<string, RunDoc & { steps: Record<string, StepDoc> }>} Runs */
/**
 * The answer that counts for a step: the latest one over the ledger and the runs.
 * @typedef {{ s: 'pass' | 'fail' | 'skip', at: number, t: string | null, run: string | null,
 *   build: string, source: 'store' | 'ledger' | 'verdict', c?: string, a?: string, rev?: string,
 *   assets?: string[] }} Answer
 */

/** Founder decision F3: a run walks the steps that need his eye or his data, unless switched. */
export const DEFAULT_SCOPE = 'mine';

export const STATE_LABELS = Object.freeze({
  'not-ready': 'Not ready',
  ready: 'Ready to test',
  'in-test': 'In test',
  'fixes-needed': 'Fixes needed',
  approved: 'Approved',
});
export const REASON_LABELS = Object.freeze({
  failed: 'Failed last time',
  'fix-landed': 'A fix landed',
  'text-changed': 'Wording changed',
  'code-changed': 'Code changed',
  'never-run': 'Not run yet',
});
export const KIND_LABELS = Object.freeze({
  eye: 'Needs your eye',
  data: 'Needs your data',
  recheck: 'Checked by tests; you confirm it',
});
export const PHASE_LABELS = Object.freeze({
  setup: 'Setup',
  import: 'Import',
  confirm: 'Confirm',
  view: 'View',
  work: 'Work',
  tools: 'Tools',
  report: 'Report',
  edge: 'Edge cases',
  'own-data': 'Your data',
});
/**
 * What the page shows for a step. `pass`, `fail` and `skip` are answers; `blocked` waits for a
 * failed step; `due` was answered and has to be looked at again; `owed` was never run although
 * its section was approved or handed back; `proven` is a recheck step outside the run's scope;
 * `todo` is open.
 */
export const STEP_STATUSES = Object.freeze([
  'pass',
  'fail',
  'skip',
  'blocked',
  'due',
  'owed',
  'proven',
  'todo',
]);

/**
 * The mark of a step's row on the page and what it says: works, fails, skipped, open. A step
 * that waits shows a pause, one checked by tests outside his steps a quiet tick.
 */
export const STATUS_MARKS = Object.freeze({
  pass: { glyph: '✓', label: 'Works' },
  fail: { glyph: '✗', label: 'Fails' },
  skip: { glyph: '–', label: 'Skipped' },
  blocked: { glyph: '‖', label: 'Waits' },
  due: { glyph: '○', label: 'Look at it again' },
  owed: { glyph: '○', label: 'Not run yet' },
  proven: { glyph: '✓', label: 'Checked by tests' },
  todo: { glyph: '○', label: 'Open' },
});

const STEP_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const millis = (stamp) => Date.parse(stamp);
const copyOf = (value) => JSON.parse(JSON.stringify(value));

/** A UTC time to the second, as the store and the ledger write it. */
export const stampOf = (when) => when.toISOString().replace(/\.\d+Z$/, 'Z');

/** A section of the page that is tested now; an archived one is history only. */
export const isLive = (section) => section.state !== ARCHIVED;

/** True when a run of this scope walks the step: `mine` leaves the recheck steps as proven. */
export const inScope = (step, scope) => scope === 'all' || step.kind !== 'recheck';

/** `where` of a pending key: `r|<run>` is a run document, `s|<run>|<step>` an answer. */
export const runKey = (runId) => `r|${runId}`;
export const stepKey = (runId, stepId) => `s|${runId}|${stepId}`;
const readKey = (key) => {
  const [kind, run, step] = key.split('|');
  return { kind, run, step };
};

// ---- answers -----------------------------------------------------------------------------------

/** Every step of the sections tested now by id: `{ step, n, group, section }`. */
export function stepIndex(model) {
  const index = new Map();
  for (const section of model.sections.filter(isLive))
    for (const entry of allSteps(section))
      index.set(entry.step.id, { ...entry, n: entry.step.n ?? entry.n, section });
  return index;
}

/**
 * The answer that counts for each step of a section: the latest of the ledger's verdicts, the
 * ledger's recorded answers and the answers of the runs. A run in the store beats its own copy
 * in the ledger, because it still has the note.
 * @param {PageSection} section
 * @param {Runs} runs
 * @returns {Map<string, Answer>}
 */
export function answersOf(section, runs) {
  const found = new Map();
  const offer = (id, answer) => {
    const old = found.get(id);
    if (!old || answer.at >= old.at) found.set(id, answer);
  };
  const ledger = section.ledger;
  if (ledger) {
    for (const verdict of ledger.verdicts) {
      const at = millis(verdictTime(verdict, ledger));
      const from = { at, t: null, run: verdict.run, build: verdict.build, source: 'verdict' };
      for (const id of verdict.passed) offer(id, { s: 'pass', ...from });
      for (const id of verdict.skipped) offer(id, { s: 'skip', ...from });
    }
    for (const run of ledger.runs)
      for (const [id, item] of Object.entries(run.steps))
        offer(id, {
          s: item.s,
          at: millis(item.t),
          t: item.t,
          rev: item.rev,
          run: run.id,
          build: run.build,
          source: 'ledger',
        });
  }
  for (const [runId, run] of Object.entries(runs)) {
    if (run.section !== section.id) continue;
    for (const [id, doc] of Object.entries(run.steps ?? {}))
      offer(id, {
        s: doc.s,
        at: millis(doc.t),
        t: doc.t,
        c: doc.c,
        a: doc.a,
        rev: doc.rev,
        assets: doc.assets ?? [],
        run: runId,
        build: run.build,
        source: 'store',
      });
  }
  return found;
}

/**
 * The latest approval of a section, from the ledger's verdicts and the approved runs. `notRun`
 * is what a verdict of the ledger left out; an approved run of the store has its `scope` instead,
 * and left out the steps of that scope without an answer.
 * @returns {{ at: number, on: string, build: string, via: string, run: string | null,
 *   notRun: string[] | null, scope: 'mine' | 'all' | null } | null}
 */
export function approvalOf(section, runs) {
  let best = null;
  const offer = (approval) => {
    if (!best || approval.at >= best.at) best = approval;
  };
  const ledger = section.ledger;
  if (ledger) {
    for (const verdict of ledger.verdicts)
      offer({
        at: millis(verdictTime(verdict, ledger)),
        on: verdict.on,
        build: verdict.build,
        via: verdict.via,
        run: verdict.run,
        notRun: verdict.notRun,
        scope: null,
      });
  }
  for (const [runId, run] of Object.entries(runs)) {
    if (run.section !== section.id || run.verdict !== 'approved' || !run.approvedAt) continue;
    offer({
      at: millis(run.approvedAt),
      on: run.approvedAt.slice(0, 10),
      build: run.build,
      via: 'page',
      run: runId,
      notRun: null,
      scope: run.scope,
    });
  }
  return best;
}

/**
 * The failed step a step waits for, directly or further up its `after` chain, else null. A
 * skipped step does not block. Ids the model does not have are passed over.
 */
export function blockerOf(stepId, index, answers, seen = new Set()) {
  const entry = index.get(stepId);
  if (!entry) return null;
  for (const dep of entry.step.after) {
    if (seen.has(dep)) continue;
    seen.add(dep);
    const before = index.get(dep);
    if (!before) continue;
    if (answers.get(dep)?.s === 'fail') return before;
    const further = blockerOf(dep, index, answers, seen);
    if (further) return further;
  }
  return null;
}

/** What a pass on the build a step failed on says: the fix item stays open. */
export const SAME_BUILD_PASS =
  'It passed on the build it failed on. That does not close the fix item: it waits for a build that has the fix.';

/** What a pass says on a build that is not the failing one and still cannot have seen the fix. */
export const OTHER_LINE_PASS =
  'It passed on a build that does not hold the fix. That does not close the fix item: it waits for a build that has the fix.';

/** True when the ledger of a section already holds this answer of a run of the store. */
function isRecorded(section, answer) {
  const run = section.ledger?.runs.find((entry) => entry.id === answer.run);
  return Object.values(run?.steps ?? {}).some((item) => item.t === answer.t);
}

/**
 * Why a step is due again. The build lists what the ledger and git know; the runs add what
 * happened since: an answer on the build of this page settles the listed reasons, a fail is
 * always due, and an answer given to a different wording is due. A step an approval left out is
 * never-run until it has an answer; a recheck step outside the scope of an approved run is
 * proven, not left out.
 *
 * Two rules keep a run tied to its build. A step with an open fix item stays due until it is
 * answered on another build than the one it failed on: a pass on the failing build cannot have
 * seen the fix. And a pass of the store given on another build than this page's, which the
 * ledger does not hold yet, is due: nobody compared the code under it between the two builds
 * (record the run, then build the page, and the build decides).
 */
export function reasonsFor(section, step, answer, commit, approval) {
  const listed = section.retest.find((item) => item.step === step.id)?.reasons ?? [];
  const live = answer?.source === 'store';
  const fresh = live && sameCommit(answer.build, commit);
  const fix = section.ledger?.fixes.find((item) => item.step === step.id && !item.closedOn);
  const onFailingBuild = Boolean(fix && answer && sameCommit(answer.build, fix.build));
  let out = fresh ? [] : listed.map((item) => ({ ...item }));
  // the ledger cannot know a later answer of the store: its fail is no longer the last word
  if (live && answer.s !== 'fail' && !onFailingBuild)
    out = out.filter((item) => item.reason !== 'failed' && item.reason !== 'fix-landed');
  const add = (reason, detail) => {
    if (!out.some((item) => item.reason === reason))
      out.push(detail ? { reason, detail } : { reason });
  };
  if (answer?.s === 'fail') add('failed');
  else if (onFailingBuild && answer.s === 'pass') {
    out = out.filter((item) => item.reason !== 'failed');
    add('failed', SAME_BUILD_PASS);
  }
  if (live && !fresh && answer.s === 'pass' && !isRecorded(section, answer))
    add('code-changed', `answered on build ${answer.build.slice(0, 9)}, not recorded yet`);
  if (!sameWording(answer?.rev, step.rev, step.was)) add('text-changed');
  const leftOut = approval?.notRun
    ? approval.notRun.includes(step.id)
    : approval && inScope(step, approval.scope);
  if (!answer && leftOut) add('never-run');
  return answer ? out.filter((item) => item.reason !== 'never-run') : out;
}

const STALE_REASONS = ['text-changed', 'code-changed'];
const OPEN_STATUSES = ['todo', 'owed', 'due'];
/** An answer no longer stands when its wording or code moved, or its fix item is still open. */
const isStale = (reasons, answer) =>
  reasons.some(
    (item) =>
      STALE_REASONS.includes(item.reason) || (item.reason === 'failed' && answer?.s !== 'fail'),
  );
/** The demo project a step needs that this build does not have yet, else null. */
export const missingDemo = (step) => step.needs.find((need) => need.missing) ?? null;

/**
 * Everything the page shows, worked out once: per section its steps with their status, the
 * counts, the derived state, the approval and whether **Approve section** is offered. Archived
 * sections are not in it: they are history (`earlierTesting`), never a run.
 * @param {PageModel} model
 * @param {Runs} runs
 * @param {Record<string, 'mine' | 'all'>} [scopes] the scope per section id, `mine` when absent
 */
export function hubView(model, runs, scopes = {}) {
  const index = stepIndex(model);
  const answers = new Map();
  const perSection = new Map();
  const tested = model.sections.filter(isLive);
  for (const section of tested) {
    const own = answersOf(section, runs);
    perSection.set(section.id, own);
    for (const [id, answer] of own) answers.set(id, answer);
  }

  const sections = tested.map((section) => {
    const scope = scopes[section.id] ?? DEFAULT_SCOPE;
    const approval = approvalOf(section, runs);
    const own = perSection.get(section.id);
    const counts = { total: 0, required: 0, done: 0, eye: 0, data: 0 };
    for (const status of STEP_STATUSES) counts[status] = 0;

    const steps = allSteps(section).map(({ step, group }) => {
      const answer = own.get(step.id) ?? null;
      const required = inScope(step, scope);
      const blocker = blockerOf(step.id, index, answers);
      const reasons = reasonsFor(section, step, answer, model.facts.commit, approval);
      const stale = isStale(reasons, answer);
      const lacks = missingDemo(step);
      let status = 'todo';
      if (answer?.s === 'fail') status = 'fail';
      else if (lacks) status = 'blocked';
      else if (answer && !stale) status = answer.s;
      else if (blocker) status = 'blocked';
      else if (answer) status = 'due';
      else if (reasons.some((item) => item.reason === 'never-run')) status = 'owed';
      else if (!required) status = 'proven';

      counts.total++;
      counts[status]++;
      if (step.kind === 'eye') counts.eye++;
      if (step.kind === 'data') counts.data++;
      if (required) {
        counts.required++;
        if (status === 'pass' || status === 'skip' || status === 'fail') counts.done++;
      }
      const blockedBy = blocker
        ? { id: blocker.step.id, n: blocker.n, title: blocker.step.title, section: blocker.section }
        : null;
      return {
        step,
        group,
        n: step.n,
        section,
        status,
        answer,
        blockedBy,
        lacks,
        reasons,
        required,
      };
    });

    const answered = [...own.values()];
    let state = 'in-test';
    if (counts.fail > 0) state = 'fixes-needed';
    else if (approval) state = 'approved';
    else if (answered.length === 0) state = section.state === 'building' ? 'not-ready' : 'ready';

    const settled = steps.every(
      (item) => !item.required || item.status === 'pass' || item.status === 'skip',
    );
    // Something new since the approval: an answer later than it that is not of its own run. A
    // verdict counts from the start of its run, so the answers of that run are all later.
    const moved =
      !approval ||
      answered.some(
        (answer) =>
          answer.at > approval.at && !(approval.run !== null && answer.run === approval.run),
      );
    let approve = 'offered';
    if (counts.fail > 0) approve = 'failed';
    else if (!settled) approve = 'open';
    else if (section.state === 'building') approve = 'draft';
    else if (!moved) approve = 'approved';

    const next = steps.findIndex((item) => item.required && OPEN_STATUSES.includes(item.status));
    return { section, scope, steps, counts, state, approval, approve, next };
  });
  return { model, sections, index };
}

/**
 * The phase groups of a section view, in order, each with its steps and its own count: `done`
 * of `required` answered (a fail counts as answered), `fail`, `open` (required and still
 * wanting an answer) and `complete` when every required step works or was skipped.
 * @param {{ steps: { group: { id: string, title: string, phase: string }, status: string,
 *   required: boolean }[] }} view
 */
export function groupsOf(view) {
  const out = [];
  for (const item of view.steps) {
    let entry = out.at(-1);
    if (!entry || entry.group.id !== item.group.id) {
      entry = {
        group: item.group,
        n: out.length + 1,
        items: [],
        required: 0,
        done: 0,
        fail: 0,
        open: 0,
      };
      out.push(entry);
    }
    entry.items.push(item);
    if (!item.required) continue;
    entry.required++;
    if (['pass', 'skip', 'fail'].includes(item.status)) entry.done++;
    if (item.status === 'fail') entry.fail++;
    if (OPEN_STATUSES.includes(item.status)) entry.open++;
  }
  for (const entry of out)
    entry.complete = entry.required > 0 && entry.done === entry.required && entry.fail === 0;
  return out;
}

/** The view of one section of a hub view, or null. */
export const sectionOf = (hub, sectionId) =>
  hub.sections.find((view) => view.section.id === sectionId) ?? null;

// ---- answering ---------------------------------------------------------------------------------

/**
 * Founder decision F5: what an answer still lacks before the run moves on. `note` for a fail
 * without a note, `reason` for a skip without a reason, else null.
 */
export function answerProblem(s, note) {
  if (typeof note === 'string' && note.trim()) return null;
  if (s === 'fail') return 'note';
  if (s === 'skip') return 'reason';
  return null;
}

/** The document `runs/<run id>` of a run that starts now on the build of the page. */
export function makeRunDoc(section, facts, scope, now) {
  return {
    section: section.id,
    build: facts.commit,
    app: facts.app,
    pack: facts.pack,
    startedAt: stampOf(now),
    scope,
    verdict: null,
    approvedAt: null,
  };
}

/** The id of a run of a section that starts now. */
export const makeRunId = (section, now) => newRunId(section.id, now);

/**
 * The document of an answer. Throws when a fail has no note or a skip no reason, so such an
 * answer can never be written.
 * @param {{ s: string, c?: string, a?: string, assets?: string[] }} draft
 */
export function makeStepDoc(draft, step, now) {
  const lacks = answerProblem(draft.s, draft.c);
  if (lacks) throw new Error(lacks === 'note' ? 'A fail needs a note.' : 'A skip needs a reason.');
  const doc = {
    s: draft.s,
    c: (draft.c ?? '').trim(),
    t: stampOf(now),
    rev: step.rev,
    assets: [...(draft.assets ?? [])],
  };
  if (draft.a?.trim()) doc.a = draft.a.trim();
  return doc;
}

/**
 * The run that takes the next answer of a section: the newest one on the build of the page that
 * has no verdict yet. Null when the next answer starts a new run.
 */
export function activeRunId(runs, sectionId, commit) {
  const open = Object.keys(runs)
    .filter((id) => {
      const run = runs[id];
      return run.section === sectionId && run.verdict === null && sameCommit(run.build, commit);
    })
    .sort((a, b) => millis(runs[a].startedAt) - millis(runs[b].startedAt) || (a < b ? -1 : 1));
  return open.at(-1) ?? null;
}

/**
 * The answers an approval copies into its run, so the verdict's run accounts for every step that
 * was answered in an earlier run and still stands. Each keeps its own time and text hash. An
 * answer known from a verdict alone has no time of its own and stays with that verdict.
 * @returns {Record<string, StepDoc>}
 */
export function carriedDocs(view, runId) {
  const out = {};
  for (const item of view.steps) {
    const answer = item.answer;
    if (!answer || answer.run === runId || !answer.t) continue;
    if (item.status !== 'pass' && item.status !== 'skip') continue;
    const note = answer.c?.trim() || (answer.s === 'skip' ? `Skipped in run ${answer.run}.` : '');
    const doc = {
      s: answer.s,
      c: note,
      t: answer.t,
      rev: answer.rev ?? item.step.rev,
      assets: [...(answer.assets ?? [])],
    };
    if (answer.a?.trim()) doc.a = answer.a.trim();
    out[item.step.id] = doc;
  }
  return out;
}

// ---- moving through a run ----------------------------------------------------------------------

/** The next step that still wants an answer after position `from`, wrapping round; -1 when none. */
export function nextOpen(view, from = -1) {
  const count = view.steps.length;
  for (let k = 1; k <= count; k++) {
    const i = (((from + k) % count) + count) % count;
    const item = view.steps[i];
    if (item.required && OPEN_STATUSES.includes(item.status)) return i;
  }
  return -1;
}

/**
 * Where a run reopens: the step he was on when it still exists, else the first step that wants
 * an answer, else the first step.
 */
export function resumeAt(view, lastStepId) {
  const last = view.steps.findIndex((item) => item.step.id === lastStepId);
  if (last >= 0) return last;
  return Math.max(view.next, 0);
}

// ---- the lists of the overview, retest and history ----------------------------------------------

/** Every step that is due again, in section and working order, each with its reasons. */
export function retestList(hub) {
  const out = [];
  for (const view of hub.sections)
    for (const item of view.steps)
      if (item.reasons.length > 0)
        out.push({
          section: view.section,
          step: item.step,
          n: item.n,
          status: item.status,
          reasons: item.reasons,
          note: item.answer?.c ?? '',
        });
  return out;
}

/**
 * "Waiting for you": the failed steps (with the note, when the page has it), the open questions
 * of sections that are in his hands, and per approved section the steps that were never run.
 */
export function waitingList(hub) {
  const out = [];
  for (const view of hub.sections) {
    const { section } = view;
    for (const item of view.steps)
      if (item.status === 'fail')
        out.push({
          type: 'fail',
          section,
          step: item.step,
          n: item.n,
          note: item.answer.c?.trim() ?? '',
        });
  }
  for (const view of hub.sections) {
    if (view.state === 'not-ready') continue;
    for (const item of view.steps)
      if (item.step.asks && !item.answer?.a?.trim())
        out.push({
          type: 'ask',
          section: view.section,
          step: item.step,
          n: item.n,
          question: item.step.asks,
        });
  }
  for (const view of hub.sections) {
    const owed = view.steps.filter((item) => item.status === 'owed');
    if (view.approval && owed.length > 0)
      out.push({ type: 'owed', section: view.section, steps: owed.map((item) => item.n) });
  }
  return out;
}

/**
 * "What changed since you last tested": per section the number of steps due again by reason
 * (never-run steps are "Waiting for you", not a change), or a first hand-over.
 */
export function changedList(hub) {
  const out = [];
  for (const view of hub.sections) {
    const reasons = {};
    let count = 0;
    for (const item of view.steps) {
      const moved = item.reasons.filter((r) => r.reason !== 'never-run');
      if (moved.length === 0) continue;
      count++;
      for (const r of moved) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
    }
    if (count > 0) out.push({ section: view.section, first: false, count, reasons });
    else if (view.state === 'ready')
      out.push({ section: view.section, first: true, count: view.counts.total, reasons });
  }
  return out;
}

/**
 * One line per run, newest first, from the runs and the ledgers (a run in both is taken from the
 * runs). A run recorded per section takes its counts from its verdict. `reconstructed` marks a
 * run or a verdict that was written from session notes: its build and its time of day are not
 * what a page recorded.
 */
export function historyLines(model, runs) {
  const lines = new Map();
  for (const section of model.sections) {
    const ledger = section.ledger;
    if (!ledger || !isLive(section)) continue;
    for (const run of ledger.runs) {
      const verdict = ledger.verdicts.find((v) => v.run === run.id) ?? null;
      const counts = { pass: 0, fail: 0, skip: 0, notRun: verdict?.notRun.length ?? null };
      if (run.granularity === 'section' && verdict) {
        counts.pass = verdict.passed.length;
        counts.skip = verdict.skipped.length;
      } else for (const item of Object.values(run.steps)) counts[item.s]++;
      lines.set(run.id, {
        id: run.id,
        section,
        startedAt: run.startedAt,
        build: run.build,
        app: run.app,
        pack: run.pack,
        scope: run.scope,
        counts,
        outcome: verdict ? 'approved' : counts.fail > 0 ? 'fixes' : 'open',
        recorded: true,
        reconstructed: run.reconstructed === true || verdict?.reconstructed === true,
      });
    }
  }
  for (const [id, run] of Object.entries(runs)) {
    const section = model.sections.find((s) => s.id === run.section && isLive(s));
    if (!section) continue;
    const counts = { pass: 0, fail: 0, skip: 0, notRun: null };
    for (const doc of Object.values(run.steps ?? {})) counts[doc.s]++;
    const approved = run.verdict === 'approved' || lines.get(id)?.outcome === 'approved';
    lines.set(id, {
      id,
      section,
      startedAt: run.startedAt,
      build: run.build,
      app: run.app,
      pack: run.pack,
      scope: run.scope,
      counts,
      outcome: approved ? 'approved' : counts.fail > 0 ? 'fixes' : 'open',
      recorded: lines.has(id),
      reconstructed: lines.get(id)?.reconstructed ?? false,
    });
  }
  return [...lines.values()].sort(
    (a, b) => millis(b.startedAt) - millis(a.startedAt) || (a.id < b.id ? 1 : -1),
  );
}

/**
 * "Earlier testing": the archived sections, newest first. Each is testing that predates the hub,
 * taken from a session note: when it was tested, the outcome, the note that records it, and per
 * step what the ledger says (`pass`, `fail`, `skip`, `not-run`, or null when the note records
 * the area and not that step). `build` is the commit the result was recorded at: the notes of
 * that time name no tested commit. A section without a ledger is a problem he reported, with the
 * note as its whole record (`reported`); its day is the day of the note. Read-only: nothing here
 * is ever answered.
 */
export function earlierTesting(model) {
  const noteDay = (note) => /(?:^|\/)(\d{4}-\d{2}-\d{2})-/.exec(note ?? '')?.[1] ?? null;
  const out = [];
  for (const section of model.sections) {
    if (isLive(section)) continue;
    const ledger = section.ledger;
    const answers = answersOf(section, {});
    const verdict = ledger?.verdicts.at(-1) ?? null;
    const lastRun = ledger?.runs.at(-1) ?? null;
    const notRun = new Set((ledger?.verdicts ?? []).flatMap((item) => item.notRun));
    const counts = { pass: 0, fail: 0, skip: 0, notRun: 0, unknown: 0 };
    const steps = allSteps(section).map(({ step, group }) => {
      const s = answers.get(step.id)?.s ?? (notRun.has(step.id) ? 'not-run' : null);
      counts[s === 'not-run' ? 'notRun' : (s ?? 'unknown')]++;
      return { step, group, n: step.n, result: s };
    });
    const from = verdict ?? lastRun;
    out.push({
      section,
      on: verdict?.on ?? lastRun?.startedAt.slice(0, 10) ?? noteDay(section.note),
      build: from?.build ?? null,
      app: from?.app ?? null,
      pack: from?.pack ?? null,
      outcome: !ledger ? 'reported' : counts.fail > 0 ? 'fixes' : verdict ? 'approved' : 'recorded',
      note: section.note ?? null,
      reconstructed: [...(ledger?.runs ?? []), ...(ledger?.verdicts ?? [])].some(
        (item) => item.reconstructed === true,
      ),
      counts,
      steps,
    });
  }
  return out.sort((a, b) => ((a.on ?? '') < (b.on ?? '') ? 1 : -1));
}

// ---- keeping and merging runs ------------------------------------------------------------------

const RUN_FIELDS = [
  'section',
  'build',
  'app',
  'pack',
  'startedAt',
  'scope',
  'verdict',
  'approvedAt',
];
const runFields = (run) => Object.fromEntries(RUN_FIELDS.map((key) => [key, run[key]]));

/**
 * Two sets of runs as one: a run only one side has is taken as it is, an answer both have is
 * the later one (the incoming one on a tie), and an approval is never lost. `changed` lists the
 * keys where the incoming side won, for the page to store.
 * @param {Runs} base
 * @param {Runs} incoming
 * @returns {{ runs: Runs, changed: string[] }}
 */
export function mergeRuns(base, incoming) {
  const runs = copyOf(base);
  const changed = [];
  for (const [id, theirs] of Object.entries(incoming)) {
    const mine = runs[id];
    if (!mine) {
      runs[id] = copyOf({ ...runFields(theirs), steps: theirs.steps ?? {} });
      changed.push(runKey(id), ...Object.keys(runs[id].steps).map((step) => stepKey(id, step)));
      continue;
    }
    const theirsApproved = theirs.verdict === 'approved';
    const laterApproval =
      theirsApproved &&
      (mine.verdict !== 'approved' || millis(theirs.approvedAt) > millis(mine.approvedAt));
    if (laterApproval) {
      Object.assign(mine, runFields(theirs));
      changed.push(runKey(id));
    }
    mine.steps ??= {};
    for (const [step, doc] of Object.entries(theirs.steps ?? {})) {
      const old = mine.steps[step];
      if (old && millis(old.t) > millis(doc.t)) continue;
      if (old && JSON.stringify(old) === JSON.stringify(doc)) continue;
      mine.steps[step] = copyOf(doc);
      changed.push(stepKey(id, step));
    }
  }
  return { runs, changed };
}

/**
 * What the page holds after it read the store: the store's runs, with every change this browser
 * made and has not stored yet laid over them (`pending`, the keys of those changes). A pending
 * answer older than the store's is dropped, a pending removal removes, and anything this browser
 * holds that is neither pending nor in the store was removed elsewhere and goes. Returns the
 * runs and the keys still to store.
 *
 * An approval in the store is final for this browser, which may be a tab left open or a second
 * device that still holds the run as open:
 *   - its run document is never replaced, neither by an open one nor by another approval;
 *   - an answer given after that approval goes to a new run of the section, started at the time
 *     of the answer, on the build this browser answered on (`moved` lists each one);
 *   - an answer given before it is still stored into the run, and nothing is taken back out of it.
 *
 * `keep` names the stored documents that did not hold the contract (`soundRuns`): the copy this
 * browser holds of such a run or answer stays as it is, and nothing is written over the stored
 * one.
 * @param {Runs} storeRuns
 * @param {Runs} localRuns
 * @param {string[]} pending
 * @param {{ keep?: { runs: string[], steps: string[] } }} [options]
 * @returns {{ runs: Runs, pending: string[],
 *   moved: { from: string, to: string, step: string }[] }}
 */
export function reconcile(storeRuns, localRuns, pending, { keep } = {}) {
  const runs = copyOf(storeRuns);
  for (const run of Object.values(runs)) run.steps ??= {};
  const still = new Set();
  const moved = [];
  const ensureRun = (id) => {
    if (runs[id]) return true;
    if (!localRuns[id]) return false;
    runs[id] = { ...copyOf(runFields(localRuns[id])), steps: {} };
    still.add(runKey(id));
    return true;
  };
  const approvedAt = (id) =>
    storeRuns[id]?.verdict === 'approved' ? millis(storeRuns[id].approvedAt) : null;
  /** The new run that takes the answers given after the stored approval of `id`. */
  const successors = new Map();
  const successorOf = (id, firstAnswer) => {
    if (successors.has(id)) return successors.get(id);
    const local = localRuns[id];
    let start = new Date(millis(firstAnswer.t));
    let fresh = newRunId(local.section, start);
    while (runs[fresh] || localRuns[fresh] || storeRuns[fresh]) {
      start = new Date(start.getTime() + 1000);
      fresh = newRunId(local.section, start);
    }
    runs[fresh] = {
      ...copyOf(runFields(local)),
      startedAt: stampOf(start),
      verdict: null,
      approvedAt: null,
      steps: {},
    };
    still.add(runKey(fresh));
    successors.set(id, fresh);
    return fresh;
  };
  // the answers in the order they were given, so a new run starts with its first one
  const timeOf = (key) => {
    const { kind, run: id, step } = readKey(key);
    return kind === 's' ? millis(localRuns[id]?.steps?.[step]?.t ?? '') || 0 : 0;
  };
  const ordered = [...pending].sort(
    (a, b) => timeOf(a) - timeOf(b) || (a < b ? -1 : a > b ? 1 : 0),
  );
  for (const key of ordered) {
    const { kind, run: id, step } = readKey(key);
    const local = localRuns[id];
    const approval = approvedAt(id);
    if (kind === 'r') {
      if (!local || approval !== null) continue;
      runs[id] = { ...copyOf(runFields(local)), steps: runs[id]?.steps ?? {} };
      still.add(key);
    } else if (kind === 's') {
      const doc = local?.steps?.[step];
      const stored = storeRuns[id]?.steps?.[step];
      if (!doc) {
        if (!stored || approval !== null) continue;
        runs[id].steps = Object.fromEntries(
          Object.entries(runs[id].steps).filter(([key]) => key !== step),
        );
        still.add(key);
      } else if (approval !== null && millis(doc.t) > approval) {
        const fresh = successorOf(id, doc);
        runs[fresh].steps[step] = copyOf(doc);
        still.add(stepKey(fresh, step));
        moved.push({ from: id, to: fresh, step });
      } else if (!stored || millis(doc.t) >= millis(stored.t)) {
        if (!ensureRun(id)) continue;
        runs[id].steps[step] = copyOf(doc);
        still.add(key);
      }
    }
  }
  for (const id of keep?.runs ?? [])
    if (localRuns[id] && !runs[id])
      runs[id] = { ...copyOf(runFields(localRuns[id])), steps: copyOf(localRuns[id].steps ?? {}) };
  for (const key of keep?.steps ?? []) {
    const { run: id, step } = readKey(key);
    const doc = localRuns[id]?.steps?.[step];
    if (doc && runs[id] && !runs[id].steps[step]) runs[id].steps[step] = copyOf(doc);
  }
  return { runs, pending: [...still], moved };
}

/**
 * Asked before anything is written, with the run documents as the store holds them now: true
 * when the store moved on and a pending change of this browser would write into an approval it
 * does not know (an open run document over an approved one, an answer given after that approval,
 * or a taking back). The page then reads the store again (`reconcile`) instead of writing.
 * @param {Record<string, RunDoc>} storedDocs the documents of `runs`, by run id
 * @param {Runs} localRuns
 * @param {string[]} pending
 */
export function staleAgainst(storedDocs, localRuns, pending) {
  return pending.some((key) => {
    const { kind, run: id, step } = readKey(key);
    const stored = storedDocs[id];
    if (stored?.verdict !== 'approved') return false;
    const local = localRuns[id];
    if (kind === 'r')
      return (
        Boolean(local) && JSON.stringify(runFields(local)) !== JSON.stringify(runFields(stored))
      );
    const doc = local?.steps?.[step];
    return !doc || millis(doc.t) > millis(stored.approvedAt);
  });
}

/**
 * What the step card shows before an answer is given: the unsaved draft, else the answer that
 * counts, when it stands and was given on the build of this page. An answer of another build
 * is history: the card starts empty (the step list still shows its result), so a note typed
 * under an old fail is a note without an answer, never a new fail of this build. The answer to
 * the step's question is carried in every case.
 * @param {{ status: string, answer: Answer | null }} item a step of `hubView`
 * @param {{ s?: string, c?: string, a?: string, assets?: string[] } | undefined} draft
 * @param {string} commit the build of the page
 * @returns {{ s: string, c: string, a: string, assets: string[] }}
 */
export function draftFor(item, draft, commit) {
  const empty = { s: '', c: '', a: '', assets: [] };
  if (draft) return { ...empty, ...draft };
  const answer = item.answer;
  if (!answer) return empty;
  const stands = ['pass', 'fail', 'skip'].includes(item.status) && sameCommit(answer.build, commit);
  if (!stands) return { ...empty, a: answer.a ?? '' };
  return { s: answer.s, c: answer.c ?? '', a: answer.a ?? '', assets: [...(answer.assets ?? [])] };
}

/**
 * Documents as they came from the store, checked: a run or an answer that does not hold the
 * contract is left out and counted, since stored data is never trusted. `unsound` names what
 * was left out (run ids, and answers as `stepKey`), so the copy this browser holds of it can be
 * kept (`reconcile`) and the page can say how many there were.
 * @param {{ id: string, data: unknown, steps: { id: string, data: unknown }[] }[]} listing
 * @returns {{ runs: Runs, dropped: number, unsound: { runs: string[], steps: string[] } }}
 */
export function soundRuns(listing) {
  const runs = {};
  const unsound = { runs: [], steps: [] };
  let dropped = 0;
  for (const entry of listing) {
    const probe = {
      format: FORMATS.results,
      savedAt: '2026-01-01T00:00:00Z',
      source: 'store',
      runs: [{ id: entry.id, ...(entry.data ?? {}), steps: {} }],
    };
    if (validateRunDoc(entry.data).length > 0 || validateResultsFile(probe).length > 0) {
      dropped += 1 + entry.steps.length;
      unsound.runs.push(entry.id);
      continue;
    }
    const steps = {};
    for (const item of entry.steps) {
      if (STEP_KEY.test(item.id) && validateStepDoc(item.data).length === 0)
        steps[item.id] = copyOf(item.data);
      else {
        dropped++;
        unsound.steps.push(stepKey(entry.id, item.id));
      }
    }
    runs[entry.id] = { ...copyOf(entry.data), steps };
  }
  return { runs, dropped, unsound };
}

/** The results file of these runs (`quadrion-test-hub-results/1`), runs in id order. */
export function toResultsFile(runs, now, source = 'page') {
  return {
    format: FORMATS.results,
    savedAt: stampOf(now),
    source,
    runs: Object.keys(runs)
      .sort()
      .map((id) => ({ id, ...copyOf(runFields(runs[id])), steps: copyOf(runs[id].steps ?? {}) })),
  };
}

/**
 * A results file as runs, or the issues that make it unreadable.
 * @returns {{ runs: Runs | null, issues: import('./schema.mjs').Issue[] }}
 */
export function readResultsFile(value) {
  const issues = validateResultsFile(value);
  if (issues.length > 0) return { runs: null, issues };
  const runs = {};
  for (const { id, ...run } of value.runs) runs[id] = copyOf(run);
  return { runs, issues };
}

// ---- texts -------------------------------------------------------------------------------------

/**
 * A printed text in parts, for the page to draw without ever reading it as markup:
 * `{ kind: 'text' | 'bold' | 'code', text }`.
 */
export function markParts(printed) {
  const parts = [];
  let from = 0;
  for (const found of printed.matchAll(/\*\*([^*]+)\*\*|`([^`]+)`/g)) {
    if (found.index > from) parts.push({ kind: 'text', text: printed.slice(from, found.index) });
    parts.push(
      found[1] !== undefined ? { kind: 'bold', text: found[1] } : { kind: 'code', text: found[2] },
    );
    from = found.index + found[0].length;
  }
  if (from < printed.length) parts.push({ kind: 'text', text: printed.slice(from) });
  return parts;
}

/**
 * What the overview says the build is, from the build facts: where the commit sits against the
 * pushed `main`. "On local main, not pushed" is said only of `main` ahead of the pushed `main`
 * (the open batch); a page built on a feature branch names that branch, and `main` at the pushed
 * commit reads "On origin main".
 * @param {import('./schema.mjs').BuildFacts} facts
 * @returns {{ standing: 'ahead' | 'pushed' | 'behind' | 'branch' | 'unknown', label: string,
 *   value: string }}
 */
export function buildStanding(facts) {
  const ahead = facts.unpushed.length;
  const commits = `${ahead} ${ahead === 1 ? 'commit' : 'commits'}`;
  const onMain = facts.branch === 'main';
  const place = onMain
    ? 'On local main'
    : facts.branch === 'detached'
      ? 'No branch (a detached commit)'
      : `Branch ${facts.branch}`;
  if (!facts.lastPushed)
    return { standing: 'unknown', label: place, value: 'origin main is not known here' };
  const same = sameCommit(facts.commit, facts.lastPushed);
  if (onMain) {
    if (ahead) return { standing: 'ahead', label: 'On local main, not pushed', value: commits };
    if (same)
      return { standing: 'pushed', label: 'On origin main', value: 'pushed, nothing waits' };
    return { standing: 'behind', label: place, value: 'behind origin main' };
  }
  if (ahead) return { standing: 'branch', label: `${place}, not on origin main`, value: commits };
  return {
    standing: 'branch',
    label: place,
    value: same ? 'the same commit as origin main' : 'behind origin main',
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-11-29` or a UTC time as `29 Nov 2026`. */
export function dayText(stamp) {
  const [year, month, day] = stamp.slice(0, 10).split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** One proof as a line the step card prints, with the marks `markParts` reads. */
export function proofText(item) {
  const file = (path) => path.split('/').at(-1);
  if (item.type === 'e2e') return `\`${item.spec}\`, "${item.test}"`;
  if (item.type === 'unit') return `\`${file(item.file)}\`, "${item.test}"`;
  if (item.type === 'run')
    return `Real run on ${dayText(item.on)}${item.build ? `, build ${item.build}` : ''}: ${item.what}`;
  if (item.type === 'eye') return `Needs your eye: ${item.why}`;
  return `Not driven yet, planned in ${item.task}: ${item.what}`;
}

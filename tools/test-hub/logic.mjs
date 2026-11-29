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

import { FORMATS, allSteps, newRunId } from './schema.mjs';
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
  recheck: 'Recheck: agents proved it',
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

const STEP_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const millis = (stamp) => Date.parse(stamp);
const copyOf = (value) => JSON.parse(JSON.stringify(value));

/** A UTC time to the second, as the store and the ledger write it. */
export const stampOf = (when) => when.toISOString().replace(/\.\d+Z$/, 'Z');

/** Two commit ids of different lengths name the same commit when one starts with the other. */
export const sameCommit = (a, b) =>
  typeof a === 'string' && typeof b === 'string' && (a.startsWith(b) || b.startsWith(a));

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

/** Every step of the model by id: `{ step, n, group, section }`. */
export function stepIndex(model) {
  const index = new Map();
  for (const section of model.sections)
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
    const started = new Map(ledger.runs.map((run) => [run.id, run.startedAt]));
    for (const verdict of ledger.verdicts) {
      const at = millis(started.get(verdict.run) ?? `${verdict.on}T00:00:00Z`);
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
    const started = new Map(ledger.runs.map((run) => [run.id, run.startedAt]));
    for (const verdict of ledger.verdicts)
      offer({
        at: millis(started.get(verdict.run) ?? `${verdict.on}T00:00:00Z`),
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

/**
 * Why a step is due again. The build lists what the ledger and git know; the runs add what
 * happened since: an answer on the build of this page settles the listed reasons, a fail is
 * always due, and an answer given to a different wording is due. A step an approval left out is
 * never-run until it has an answer; a recheck step outside the scope of an approved run is
 * proven, not left out.
 */
export function reasonsFor(section, step, answer, commit, approval) {
  const listed = section.retest.find((item) => item.step === step.id)?.reasons ?? [];
  const live = answer?.source === 'store';
  const fresh = live && sameCommit(answer.build, commit);
  let out = fresh ? [] : listed.map((item) => ({ ...item }));
  // the ledger cannot know a later answer of the store: its fail is no longer the last word
  if (live && answer.s !== 'fail')
    out = out.filter((item) => item.reason !== 'failed' && item.reason !== 'fix-landed');
  const add = (reason) => {
    if (!out.some((item) => item.reason === reason)) out.push({ reason });
  };
  if (answer?.s === 'fail') add('failed');
  if (answer?.rev && answer.rev !== step.rev) add('text-changed');
  const leftOut = approval?.notRun
    ? approval.notRun.includes(step.id)
    : approval && inScope(step, approval.scope);
  if (!answer && leftOut) add('never-run');
  return answer ? out.filter((item) => item.reason !== 'never-run') : out;
}

const STALE_REASONS = ['text-changed', 'code-changed'];
const OPEN_STATUSES = ['todo', 'owed', 'due'];

/**
 * Everything the page shows, worked out once: per section its steps with their status, the
 * counts, the derived state, the approval and whether **Approve section** is offered.
 * @param {PageModel} model
 * @param {Runs} runs
 * @param {Record<string, 'mine' | 'all'>} [scopes] the scope per section id, `mine` when absent
 */
export function hubView(model, runs, scopes = {}) {
  const index = stepIndex(model);
  const answers = new Map();
  const perSection = new Map();
  for (const section of model.sections) {
    const own = answersOf(section, runs);
    perSection.set(section.id, own);
    for (const [id, answer] of own) answers.set(id, answer);
  }

  const sections = model.sections.map((section) => {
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
      const stale = reasons.some((item) => STALE_REASONS.includes(item.reason));
      let status = 'todo';
      if (answer?.s === 'fail') status = 'fail';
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
      return { step, group, n: step.n, section, status, answer, blockedBy, reasons, required };
    });

    const answered = [...own.values()];
    let state = 'in-test';
    if (counts.fail > 0) state = 'fixes-needed';
    else if (approval) state = 'approved';
    else if (answered.length === 0) state = section.state === 'building' ? 'not-ready' : 'ready';

    const settled = steps.every(
      (item) => !item.required || item.status === 'pass' || item.status === 'skip',
    );
    const moved = !approval || answered.some((answer) => answer.at > approval.at);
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
 * runs). A run recorded per section takes its counts from its verdict.
 */
export function historyLines(model, runs) {
  const lines = new Map();
  for (const section of model.sections) {
    const ledger = section.ledger;
    if (!ledger) continue;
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
      });
    }
  }
  for (const [id, run] of Object.entries(runs)) {
    const section = model.sections.find((s) => s.id === run.section);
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
    });
  }
  return [...lines.values()].sort(
    (a, b) => millis(b.startedAt) - millis(a.startedAt) || (a.id < b.id ? 1 : -1),
  );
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
 * @param {Runs} storeRuns
 * @param {Runs} localRuns
 * @param {string[]} pending
 */
export function reconcile(storeRuns, localRuns, pending) {
  const runs = copyOf(storeRuns);
  for (const run of Object.values(runs)) run.steps ??= {};
  const still = new Set();
  const ensureRun = (id) => {
    if (runs[id]) return true;
    if (!localRuns[id]) return false;
    runs[id] = { ...copyOf(runFields(localRuns[id])), steps: {} };
    still.add(runKey(id));
    return true;
  };
  for (const key of pending) {
    const { kind, run: id, step } = readKey(key);
    const local = localRuns[id];
    if (kind === 'r') {
      if (!local) continue;
      const stored = storeRuns[id];
      if (stored?.verdict === 'approved' && local.verdict !== 'approved') continue;
      runs[id] = { ...copyOf(runFields(local)), steps: runs[id]?.steps ?? {} };
      still.add(key);
    } else if (kind === 's') {
      const doc = local?.steps?.[step];
      const stored = storeRuns[id]?.steps?.[step];
      if (!doc) {
        if (!stored) continue;
        runs[id].steps = Object.fromEntries(
          Object.entries(runs[id].steps).filter(([key]) => key !== step),
        );
        still.add(key);
      } else if (!stored || millis(doc.t) >= millis(stored.t)) {
        if (!ensureRun(id)) continue;
        runs[id].steps[step] = copyOf(doc);
        still.add(key);
      }
    }
  }
  return { runs, pending: [...still] };
}

/**
 * Documents as they came from the store, checked: a run or an answer that does not hold the
 * contract is left out and counted, since stored data is never trusted.
 * @param {{ id: string, data: unknown, steps: { id: string, data: unknown }[] }[]} listing
 * @returns {{ runs: Runs, dropped: number }}
 */
export function soundRuns(listing) {
  const runs = {};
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
      continue;
    }
    const steps = {};
    for (const item of entry.steps) {
      if (STEP_KEY.test(item.id) && validateStepDoc(item.data).length === 0)
        steps[item.id] = copyOf(item.data);
      else dropped++;
    }
    runs[entry.id] = { ...copyOf(entry.data), steps };
  }
  return { runs, dropped };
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
  if (item.type === 'run') return `Real run on ${dayText(item.on)}: ${item.what}`;
  if (item.type === 'eye') return `Needs your eye: ${item.why}`;
  return `Not driven yet, planned in ${item.task}: ${item.what}`;
}

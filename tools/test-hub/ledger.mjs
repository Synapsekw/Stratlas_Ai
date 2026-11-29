// The public ledger of a section (`quadrion-test-ledger/1`, docs/testing/results/<id>.json) as
// pure functions: add a run, add a verdict, open or close a fix item. Nothing here reads a file
// or a clock, and every function returns a new ledger and leaves the one it was given alone.
//
// No free text can pass through this module. A run, a verdict and a fix item are built field by
// field from the names the format has, so a note, an answer or a screenshot id of the store has
// nowhere to go. record.mjs is the command that reads the store and writes the files.
//
// Fix items follow the answers, in the order the founder gave them:
//   a fail opens one item for the step, unless one is open already;
//   a later pass of that step on another build closes it, and names the run that passed (a
//   pass on the build it failed on cannot have seen the fix, so the item stays open);
//   nothing else closes it. The session that fixes the step only notes its commit (`fixedIn`).

/** @typedef {import('./schema.mjs').Ledger} Ledger */
/** @typedef {import('./schema.mjs').LedgerRun} LedgerRun */
/** @typedef {import('./schema.mjs').Verdict} Verdict */
/** @typedef {import('./schema.mjs').FixItem} FixItem */
import { sameCommit, verdictTime } from './schema.mjs';

/**
 * Whether a pass on `passBuild` can close an item that failed on `failBuild`. Without git this
 * says: any other build. record.mjs asks git as well, so the passing build has to hold the
 * failing one and at least one commit more.
 * @typedef {(failBuild: string, passBuild: string) => boolean} Later
 * @type {Later}
 */
export const anotherBuild = (failBuild, passBuild) => !sameCommit(failBuild, passBuild);

const day = (time) => time.slice(0, 10);
const ms = (time) => Date.parse(time);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = (step, runId) => `${runId}\n${step}`;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Two sets of answers of one run as one: the later answer of a step wins, an answer of the same
 * moment is taken from `incoming`. The result is ordered by time, so it does not depend on the
 * order a store happens to list its documents in.
 * @template {{ t: string }} T
 * @param {Record<string, T>} known
 * @param {Record<string, T>} incoming
 * @returns {Record<string, T>}
 */
export function mergeSteps(known, incoming) {
  const merged = { ...known };
  for (const [id, answer] of Object.entries(incoming)) {
    if (!Object.hasOwn(merged, id) || ms(answer.t) >= ms(merged[id].t)) merged[id] = answer;
  }
  return Object.fromEntries(
    Object.entries(merged).sort(([a, x], [b, y]) => ms(x.t) - ms(y.t) || byText(a, b)),
  );
}

/**
 * A run of the results file as the ledger holds it: the answer, its time and the text hash of
 * each step, and no note, answer text or screenshot. `keep` says which step ids may enter the
 * ledger (record.mjs passes the ids the section knows). The text hash is carried as given.
 * @param {import('./schema.mjs').ResultsFile['runs'][number]} run
 * @param {string} recordedAt
 * @param {(stepId: string) => boolean} [keep]
 * @returns {LedgerRun}
 */
export function ledgerRun(run, recordedAt, keep = () => true) {
  const steps = {};
  for (const [id, answer] of Object.entries(run.steps ?? {})) {
    if (!keep(id)) continue;
    steps[id] = { s: answer.s, t: answer.t, ...(answer.rev ? { rev: answer.rev } : {}) };
  }
  return {
    id: run.id,
    granularity: 'step',
    scope: run.scope,
    build: run.build,
    app: run.app,
    pack: run.pack,
    startedAt: run.startedAt,
    recordedAt,
    steps: mergeSteps({}, steps),
  };
}

/**
 * Adds a run, or the new answers of a run the ledger already holds, and settles the fix items.
 * Recording a run again with nothing new in it changes nothing, its `recordedAt` included.
 * @param {Ledger} ledger
 * @param {LedgerRun} run
 * @param {Later} [later]
 * @returns {Ledger}
 */
export function addRun(ledger, run, later = anotherBuild) {
  const known = ledger.runs.find((entry) => entry.id === run.id);
  let next = run;
  if (known) {
    const merged = { ...run, steps: mergeSteps(known.steps, run.steps) };
    const unchanged = same({ ...merged, recordedAt: known.recordedAt }, known);
    next = unchanged ? known : merged;
  }
  const runs = [...ledger.runs.filter((entry) => entry.id !== run.id), next].sort(
    (a, b) => ms(a.startedAt) - ms(b.startedAt) || byText(a.id, b.id),
  );
  return settleFixes({ ...ledger, runs }, later);
}

/** Every answer of the step-by-step runs, in the order the answers were given. */
function answersInOrder(ledger) {
  const events = [];
  for (const run of ledger.runs) {
    if (run.granularity !== 'step') continue;
    for (const [step, answer] of Object.entries(run.steps))
      events.push({ step, run, s: answer.s, t: answer.t, at: ms(answer.t), seed: false });
  }
  return events;
}

/**
 * The fix items the answers of the ledger call for. Items already recorded are kept: a closed one
 * stays as it was closed, an open one keeps its `fixedIn`. A pass closes an open item only when
 * it was given on a later build than the fail (`later`). Run it after any change to `runs`
 * (`addRun` does).
 * @param {Ledger} ledger
 * @param {Later} [later]
 * @returns {Ledger}
 */
export function settleFixes(ledger, later = anotherBuild) {
  const events = answersInOrder(ledger);
  const failed = new Set(events.filter((e) => e.s === 'fail').map((e) => key(e.step, e.run.id)));
  const recorded = new Map(ledger.fixes.map((item) => [key(item.step, item.run), item]));
  // An item whose run no longer shows the fail (the answer was corrected, or the run was
  // recorded by its verdict only) still stands: it counts as a fail at the start of its run.
  for (const item of ledger.fixes) {
    if (failed.has(key(item.step, item.run))) continue;
    const run = ledger.runs.find((entry) => entry.id === item.run);
    const at = run ? ms(run.startedAt) - 1 : ms(`${item.openedOn}T00:00:00Z`);
    events.push({ step: item.step, run: run ?? { id: item.run }, s: 'fail', at, seed: true });
  }
  events.sort(
    (a, b) =>
      a.at - b.at ||
      Number(b.seed) - Number(a.seed) ||
      byText(a.run.id, b.run.id) ||
      byText(a.step, b.step),
  );

  /** @type {FixItem[]} */
  const fixes = [];
  /** @type {Map<string, FixItem>} */
  const open = new Map();
  for (const event of events) {
    const current = open.get(event.step);
    if (event.s === 'pass' && current && later(current.build, event.run.build)) {
      current.closedOn = day(event.t);
      current.closedBy = event.run.id;
      open.delete(event.step);
    }
    if (event.s !== 'fail') continue;
    const was = recorded.get(key(event.step, event.run.id));
    if (was && was.closedOn !== null) {
      fixes.push(was);
    } else if (current) {
      current.fixedIn ??= was?.fixedIn ?? null;
    } else {
      const item = was
        ? { ...was }
        : {
            step: event.step,
            openedOn: day(event.t),
            build: event.run.build,
            run: event.run.id,
            fixedIn: null,
            closedOn: null,
            closedBy: null,
          };
      open.set(event.step, item);
      fixes.push(item);
    }
  }
  return same(fixes, ledger.fixes) ? ledger : { ...ledger, fixes };
}

/** The fix items that are still open. */
export const openFixes = (ledger) => ledger.fixes.filter((item) => item.closedOn === null);

const stepRun = (ledger, runId) => {
  const run = ledger.runs.find((entry) => entry.id === runId);
  if (!run) throw new Error(`The ledger of ${ledger.section} has no run ${runId}.`);
  return run;
};

/**
 * Opens a fix item for a step that failed in a run of the ledger. `addRun` does this on its own;
 * this is the same rule for a caller that holds a ledger. One open item per step.
 * @returns {Ledger}
 */
export function openFix(ledger, step, runId) {
  const run = stepRun(ledger, runId);
  const answer = run.steps[step];
  if (answer?.s !== 'fail') throw new Error(`${step} did not fail in the run ${runId}.`);
  if (ledger.fixes.some((item) => item.step === step && (item.run === runId || !item.closedOn)))
    return ledger;
  const item = {
    step,
    openedOn: day(answer.t),
    build: run.build,
    run: runId,
    fixedIn: null,
    closedOn: null,
    closedBy: null,
  };
  return { ...ledger, fixes: [...ledger.fixes, item] };
}

/**
 * Closes the open fix item of a step by a run of the ledger that passed the step after it failed,
 * on a later build. There is no other way to close one: a fix is confirmed by the founder's pass
 * on a build that has it, never by the session that made it.
 * @param {Later} [later]
 * @returns {Ledger}
 */
export function closeFix(ledger, step, runId, later = anotherBuild) {
  const item = openFixes(ledger).find((entry) => entry.step === step);
  if (!item) throw new Error(`${step} has no open fix item.`);
  const run = stepRun(ledger, runId);
  const answer = run.steps[step];
  const failedAt = ledger.runs.find((entry) => entry.id === item.run)?.steps[step];
  const passedLater =
    answer?.s === 'pass' &&
    runId !== item.run &&
    later(item.build, run.build) &&
    (failedAt ? ms(answer.t) > ms(failedAt.t) : true) &&
    ms(run.startedAt) >= ms(stepRun(ledger, item.run).startedAt);
  if (!passedLater)
    throw new Error(
      `The run ${runId} holds no pass of ${step} on a later build; the item stays open.`,
    );
  const closed = { ...item, closedOn: day(answer.t), closedBy: runId };
  return { ...ledger, fixes: ledger.fixes.map((entry) => (entry === item ? closed : entry)) };
}

/**
 * Notes the commit that fixes a step (the one whose body carries `Test-step: <id>`) on the step's
 * open fix item. It does not close the item.
 * @returns {Ledger}
 */
export function markFixed(ledger, step, sha) {
  const item = openFixes(ledger).find((entry) => entry.step === step);
  if (!item || item.fixedIn === sha) return ledger;
  return {
    ...ledger,
    fixes: ledger.fixes.map((entry) => (entry === item ? { ...item, fixedIn: sha } : entry)),
  };
}

/**
 * Adds a verdict. One verdict per source, run and build: the same one again changes nothing (its
 * date included), one whose lists or versions differ takes the place of the old one.
 * @param {Ledger} ledger
 * @param {Verdict} given
 * @returns {Ledger}
 */
export function addVerdict(ledger, given) {
  /** @type {Verdict} */
  const verdict = {
    outcome: 'approved',
    on: given.on,
    via: given.via,
    run: given.run ?? null,
    build: given.build,
    app: given.app,
    pack: given.pack,
    passed: [...given.passed],
    skipped: [...given.skipped],
    notRun: [...given.notRun],
  };
  const at = ledger.verdicts.findIndex(
    (v) => v.via === verdict.via && v.run === verdict.run && v.build === verdict.build,
  );
  if (at === -1) return { ...ledger, verdicts: [...ledger.verdicts, verdict] };
  if (same({ ...verdict, on: ledger.verdicts[at].on }, ledger.verdicts[at])) return ledger;
  return { ...ledger, verdicts: ledger.verdicts.with(at, verdict) };
}

/**
 * The last answer of every step across the step-by-step runs: step id to `{ s, t, run }`. With
 * `until` (a time), the answers given after it are left out.
 * @param {Ledger} ledger
 * @param {string} [until]
 * @returns {Map<string, { s: 'pass' | 'fail' | 'skip', t: string, run: string }>}
 */
export function latestAnswers(ledger, until) {
  const answers = new Map();
  const events = answersInOrder(ledger)
    .filter((event) => until === undefined || event.at <= ms(until))
    .sort((a, b) => a.at - b.at || byText(a.run.id, b.run.id));
  for (const event of events)
    answers.set(event.step, { s: event.s, t: event.t, run: event.run.id });
  return answers;
}

/**
 * What stands for every step when a new verdict is written: the last answer of the step-by-step
 * runs (`latestAnswers`), and for a step without a later answer of its own what an earlier
 * verdict said of it, passed or skipped. A verdict recorded per section holds no answers, so
 * without this a later approval would list as never run what the earlier one had passed. A
 * verdict counts from `verdictTime`, the rule the page and the retest list share; `except` names
 * a run whose own verdict is left out (the run that is being approved).
 * @param {Ledger} ledger
 * @param {{ until?: string, except?: string | null }} [options]
 * @returns {Map<string, { s: 'pass' | 'fail' | 'skip', t: string | null, run: string | null }>}
 */
export function standingAnswers(ledger, { until, except = null } = {}) {
  const limit = until === undefined ? Infinity : ms(until);
  /** @type {Map<string, { s: string, t: string | null, run: string | null, at: number }>} */
  const found = new Map();
  for (const verdict of ledger.verdicts) {
    if (except !== null && verdict.run === except) continue;
    const at = ms(verdictTime(verdict, ledger));
    if (at > limit) continue;
    for (const [list, s] of [
      ['passed', 'pass'],
      ['skipped', 'skip'],
    ])
      for (const id of verdict[list])
        if (!found.has(id) || at >= found.get(id).at)
          found.set(id, { s, t: null, run: verdict.run, at });
  }
  // an answer of a run outranks a verdict of the same moment: it is the more exact record
  for (const [id, answer] of latestAnswers(ledger, until))
    if (!found.has(id) || ms(answer.t) >= found.get(id).at)
      found.set(id, { ...answer, at: ms(answer.t) });
  return new Map([...found].map(([id, { s, t, run }]) => [id, { s, t, run }]));
}

/**
 * The three lists of a verdict, in working order, each step in exactly one, plus the steps that
 * stand in the way (`failed`: a verdict with one of those is not recorded).
 *
 * A step named in `notRun` or `skipped` goes there whatever its answer. Otherwise its answer
 * decides. A step without an answer was not run, except: with `proven`, a `recheck` step counts
 * as passed (a run of the founder's own steps leaves the proven ones to their proof), and with
 * `rest: 'passed'` every such step does (his word in chat covers what he does not name).
 * @param {{ id: string, kind: string }[]} steps
 * @param {{ answers?: Map<string, { s: string }>, proven?: boolean, rest?: 'passed' | 'notRun',
 *   notRun?: string[], skipped?: string[] }} [options]
 */
export function accountFor(steps, options = {}) {
  const { answers = new Map(), proven = false, rest = 'notRun' } = options;
  const lists = { passed: [], skipped: [], notRun: [], failed: [] };
  for (const { id, kind } of steps) {
    const s = answers.get(id)?.s;
    if (options.notRun?.includes(id)) lists.notRun.push(id);
    else if (options.skipped?.includes(id) || s === 'skip') lists.skipped.push(id);
    else if (s === 'fail') lists.failed.push(id);
    else if (s === 'pass' || rest === 'passed' || (proven && kind === 'recheck'))
      lists.passed.push(id);
    else lists.notRun.push(id);
  }
  return lists;
}

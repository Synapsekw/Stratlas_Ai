// Which steps of a section are due for a retest, and why. Five reasons (RETEST_REASONS):
//
//   failed        the last answer to the step was a fail, or its fix item is still open: a
//                 pass on the build it failed on cannot have seen the fix
//   fix-landed    the step has an open fix item, and a commit that names it (`Test-step: <id>`)
//                 is on this build; the fixer never closes the item, a later pass does
//   text-changed  the step reads differently now than when it was last answered (its `rev`)
//   code-changed  a file under the step's `covers` changed since the commit it was passed on
//   never-run     the section was tested, and this step has no answer in it
//
// The signal is coarse on purpose: it may ask for a retest that was not needed, never hide one.
// So wherever git cannot tell (a commit this checkout does not have), the step is listed.
//
// `retestList` is pure. `retestSources` gives it what it needs from git.
import {
  ARCHIVED,
  allSteps,
  fixTrailerSteps,
  sameCommit,
  sameWording,
  verdictTime,
} from './schema.mjs';
import { tryGit } from './facts.mjs';
import { OTHER_LINE_PASS, SAME_BUILD_PASS } from './logic.mjs';

/** A `covers` entry as a pattern: `**` crosses folders, `*` and `?` stay inside one name. */
export function globToRegExp(glob) {
  const clean = glob.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  let out = '';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '*' && clean[i + 1] === '*') {
      i++;
      if (clean[i + 1] === '/') {
        i++;
        out += '(?:.*/)?';
      } else out += '.*';
    } else if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else out += ch.replace(/[\\^$+.()|[\]{}]/g, '\\$&');
  }
  // a path without a pattern at its end also covers everything below it, when it is a folder
  return new RegExp(`^${out}(?:/.*)?$`);
}

/** The files of a list that lie under one of the `covers` paths. */
export function coveredFiles(files, covers) {
  const patterns = covers.map(globToRegExp);
  return files.filter((file) => {
    const path = file.replaceAll('\\', '/');
    return patterns.some((pattern) => pattern.test(path));
  });
}

/** The `covers` of a step: its own list, else its group's, else the section's. */
export function coversOf(section, group, step) {
  for (const owner of [step, group, section]) if (owner.covers?.length) return owner.covers;
  return [];
}

const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

/**
 * What the ledger last says about each step: `{ s, at, build, run, rev }` by step id. An answer
 * of a run counts with its time. A verdict that lists a step as passed or skipped counts too,
 * from the start of its run (`verdictTime`, the rule the page shares) and without a text hash,
 * unless the run it was given on holds the answer itself (a verdict recorded per section holds
 * none).
 * @param {import('./schema.mjs').Ledger | null} ledger
 */
export function lastKnown(ledger) {
  /** @type {Map<string, { s: string, at: string, build: string, run: string | null, rev?: string }[]>} */
  const seen = new Map();
  const note = (id, entry) => seen.set(id, [...(seen.get(id) ?? []), entry]);
  const answered = new Set();
  for (const run of ledger?.runs ?? []) {
    for (const [id, answer] of Object.entries(run.steps)) {
      answered.add(`${run.id} ${id}`);
      note(id, { s: answer.s, at: answer.t, build: run.build, run: run.id, rev: answer.rev });
    }
  }
  for (const verdict of ledger?.verdicts ?? []) {
    const at = verdictTime(verdict, ledger);
    for (const [key, s] of [
      ['passed', 'pass'],
      ['skipped', 'skip'],
    ]) {
      for (const id of verdict[key]) {
        if (verdict.run && answered.has(`${verdict.run} ${id}`)) continue;
        note(id, { s, at, build: verdict.build, run: verdict.run });
      }
    }
  }
  const at = (entry) => ({ ...entry, at: new Date(entry.at).toISOString() });
  return new Map([...seen].map(([id, entries]) => [id, entries.map(at).sort(byTime).at(-1)]));
}

/**
 * The retest list of a section, in working order; a step that is not due is not in it.
 *
 * A step is `never-run` when nothing in the ledger answers it and either a verdict lists it as
 * not run, or the section was tested at all (a run or a verdict exists) and the step is one the
 * runs so far would have walked: an `eye` or `data` step always, a `recheck` step only once a
 * run walked every step (scope `all`). A section nobody tested yet has no retest list: all of
 * it is simply still to test. An archived section is history and has none either.
 *
 * @param {object} o
 * @param {import('./schema.mjs').Section} o.section
 * @param {Record<string, string>} o.revs the text hash of each step as the page prints it now
 * @param {import('./schema.mjs').Ledger | null} o.ledger
 * @param {Record<string, string[]>} [o.landed] by step id, the fix commits on this build
 * @param {(build: string) => string[] | null} [o.changedSince] the files changed since a
 *   commit, or null when this checkout does not have it
 * @returns {import('./schema.mjs').RetestItem[]}
 */
export function retestList({ section, revs, ledger, landed = {}, changedSince = () => [] }) {
  if (section.state === ARCHIVED) return [];
  const last = lastKnown(ledger);
  const runs = ledger?.runs ?? [];
  const verdicts = ledger?.verdicts ?? [];
  const tested = runs.length > 0 || verdicts.length > 0;
  const walkedAll = runs.some((run) => run.scope === 'all' && run.granularity === 'step');
  const listedNotRun = new Set(verdicts.flatMap((verdict) => verdict.notRun));
  const open = new Map(
    (ledger?.fixes ?? []).filter((fix) => fix.closedOn === null).map((fix) => [fix.step, fix]),
  );

  const items = [];
  for (const { step, group } of allSteps(section)) {
    const known = last.get(step.id);
    const reasons = [];
    if (known?.s === 'fail') reasons.push({ reason: 'failed' });
    // an open item whose step passed since: record.mjs closes an item only on a pass that can
    // have seen the fix, so this pass was given on the build the step failed on, or on one that
    // does not hold the fix the item names
    else if (open.has(step.id)) {
      const passed = known?.s === 'pass';
      const sameBuild = passed && sameCommit(known.build, open.get(step.id).build);
      reasons.push(
        passed
          ? { reason: 'failed', detail: sameBuild ? SAME_BUILD_PASS : OTHER_LINE_PASS }
          : { reason: 'failed' },
      );
    }
    if (open.has(step.id) && landed[step.id]?.length)
      reasons.push({ reason: 'fix-landed', detail: landed[step.id].join(', ') });
    if (!sameWording(known?.rev, revs[step.id], step.was)) reasons.push({ reason: 'text-changed' });
    if (known?.s === 'pass') {
      const covers = coversOf(section, group, step);
      const files = covers.length ? changedSince(known.build) : [];
      if (files === null)
        reasons.push({
          reason: 'code-changed',
          detail: `since ${known.build}, a commit this checkout does not have`,
        });
      else {
        const hit = coveredFiles(files, covers);
        if (hit.length)
          reasons.push({
            reason: 'code-changed',
            detail: hit.length === 1 ? hit[0] : `${hit[0]} and ${hit.length - 1} more`,
          });
      }
    }
    if (!known && (listedNotRun.has(step.id) || (tested && (step.kind !== 'recheck' || walkedAll))))
      reasons.push({ reason: 'never-run' });
    if (reasons.length) items.push({ step: step.id, reasons });
  }
  return items;
}

// ---- what git knows ----------------------------------------------------------------------------

const RECORD = '\x1e';
const FIELD = '\x1f';
/** `<short sha> 0x1f <the whole message> 0x1e` per commit; git writes the two separators. */
const LOG_FORMAT = '--format=%h%x1f%B%x1e';

/** The commits of a `git log` in LOG_FORMAT that name steps: `{ sha, steps }`, newest first. */
export function parseFixLog(text) {
  return text
    .split(RECORD)
    .map((record) => record.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((record) => {
      const cut = record.indexOf(FIELD);
      return { sha: record.slice(0, cut), steps: fixTrailerSteps(record.slice(cut + 1)) };
    })
    .filter((commit) => commit.sha && commit.steps.length);
}

/**
 * What `retestList` needs from git, for one checkout. Each answer is asked once.
 *
 * `landed(ledger)` gives, per step with an open fix item, the commits on this build that fix
 * it: the item's `fixedIn` when that commit is an ancestor of the build, and every commit after
 * the build the step failed on whose message carries `Test-step: <id>`. When this checkout does
 * not have the failing build, the whole history is searched instead.
 *
 * `changedSince(build)` is `git diff --name-only <build>..HEAD`, or null without that commit.
 *
 * @param {(args: string[]) => string} git
 */
export function retestSources(git) {
  const diffs = new Map();
  const logs = new Map();
  const changedSince = (build) => {
    if (!diffs.has(build)) {
      const out = tryGit(git, ['diff', '--name-only', `${build}..HEAD`]);
      diffs.set(build, out === null ? null : out.split(/\r?\n/).filter(Boolean));
    }
    return diffs.get(build);
  };
  const fixCommits = (build) => {
    if (!logs.has(build)) {
      const grep = ['-i', '--grep=test-step:', LOG_FORMAT];
      const out =
        tryGit(git, ['log', ...grep, `${build}..HEAD`]) ?? tryGit(git, ['log', ...grep, 'HEAD']);
      logs.set(build, parseFixLog(out ?? ''));
    }
    return logs.get(build);
  };
  const onBuild = (sha) => tryGit(git, ['merge-base', '--is-ancestor', sha, 'HEAD']) !== null;
  const same = (a, b) => a.startsWith(b) || b.startsWith(a);

  /** @param {import('./schema.mjs').Ledger | null} ledger */
  const landed = (ledger) => {
    /** @type {Record<string, string[]>} */
    const out = {};
    for (const fix of ledger?.fixes ?? []) {
      if (fix.closedOn !== null) continue;
      const shas = fix.fixedIn && onBuild(fix.fixedIn) ? [fix.fixedIn] : [];
      for (const commit of fixCommits(fix.build))
        if (commit.steps.includes(fix.step) && !shas.some((sha) => same(sha, commit.sha)))
          shas.push(commit.sha);
      if (shas.length) out[fix.step] = shas;
    }
    return out;
  };
  return { landed, changedSince };
}

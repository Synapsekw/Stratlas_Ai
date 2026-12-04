#!/usr/bin/env node
/* eslint-disable no-console -- CLI output */
// The test hub's check: what validate.mjs cannot see because it needs other files. Design:
// docs/plans/2026-11-29-test-hub-design.md, sections 3 and 4.
//
//   node tools/test-hub/check.mjs                  every section under docs/testing
//   node tools/test-hub/check.mjs --ready <id>     the hand-over gate: that section by the strict
//                                                  rules although it still says "building"
//   node tools/test-hub/check.mjs --root <folder>  the same for another checkout
//
// Exit 1 when there is an error. sections.test.mjs runs the same check in `pnpm check`.
//
// Always an error, whatever the state of the section:
//   - the shape and the ids (schema.mjs), also across sections: one id, prefix and order each;
//   - the file is named after the section's id;
//   - order: a group's phase never comes before the phase of the group above; the section starts
//     with a `setup` group whose first step compares the build and which checks the processing
//     tools version; `after` names an earlier step of the section, or a step of an approved one;
//   - a demo project a step needs is named in the section's `demos`;
//   - a ledger that is there has the ledger's shape and belongs to the section, and every
//     ledger file has a section.
// A warning while the section is `building`, an error from `ready`:
//   - an `e2e` or `unit` proof names a file that exists and a test title declared in it;
//   - a `{{key}}` is in the catalogue; bold text equals a catalogue text or is in `names`;
//   - every step has a proof; a `recheck` step an `e2e`, `unit` or `run` one; no `planned` left;
//   - an `eye` or `data` step says why in an `eye` proof;
//   - every `covers` path matches a tracked file (unchecked where git cannot list them).
// The same, but only a warning for a section that is approved already (the rule is younger):
//   - an `eye` or `data` step has an `e2e`, `unit` or `run` proof beside its `eye` sentence;
//   - a `run` proof names the build it ran on.
//   - a commit in `demos` is in the history of the build (existing in git is not enough). Where
//     git cannot say (a shallow clone, as on CI, or a folder that is no checkout) the commits
//     are skipped with one warning.
// A warning in every state:
//   - a step's `was` lists the text hash the step has now (it is no earlier wording).
// Only for `approved`: the ledger holds a verdict that accounts for every current step.
// An `archived` section is testing that predates the hub: its shape, its ids and its ledger's
// shape are checked, and nothing else. Its steps are what a note said then, not a list to keep.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sectionRevs } from './build.mjs';
import { catalogueTexts, loadCatalogue } from './catalogue.mjs';
import { appVersion, packVersion, VERSION_FILES } from './facts.mjs';
import { ledgerFile, PATHS, readJson, repoRoot } from './files.mjs';
import { resolveProof } from './proofs.mjs';
import { coveredFiles } from './retest.mjs';
import {
  ARCHIVED,
  allSteps,
  boldTexts,
  BUILD_TOKENS,
  flatText,
  PHASES,
  phaseIndex,
  STEP_TEXT_FIELDS,
  templateKeys,
  validateFlaky,
  validateLedger,
  validateSection,
  validateSectionSet,
} from './schema.mjs';

/**
 * @typedef {{ level: 'error' | 'warning', file: string, section: string | null, path: string,
 *   step: string | null, code: string, message: string }} Finding
 * `message` reads `path: what is wrong`, with the step id after the path when there is one.
 *
 * @typedef {{ catalogue: Record<string, string>, texts: Set<string>, root: string,
 *   cache: Map<string, unknown>, steps: Map<string, import('./schema.mjs').Section>,
 *   retired: Map<string, string> }} Context
 * `steps` maps every step id of every sound section to its section, `retired` every retired id
 * to the id of the section that retired it.
 */

/** A step is the build check when it prints the app version or speaks of the commit or build. */
const isBuildCheck = (step) =>
  ['where', 'do', 'expect'].some((field) => templateKeys(flatText(step[field])).includes('app')) ||
  /\b(?:commit|build)\b/i.test(
    [step.title, step.where, flatText(step.do), flatText(step.expect)].join('\n'),
  );

/** A step is the tools check when it prints the processing tools version or needs one. */
const isPackCheck = (step) =>
  ['where', 'do', 'expect'].some((field) => templateKeys(flatText(step[field])).includes('pack')) ||
  step.needs.some((need) => Object.hasOwn(need, 'pack'));

/**
 * The order rules of one section: phases, the setup group and `after`. Every issue is an error
 * in every state. The section must have passed `validateSection`.
 * @param {import('./schema.mjs').Section} section
 * @param {Pick<Context, 'steps' | 'retired'>} context
 * @returns {{ path: string, step: string | null, code: string, text: string }[]}
 */
export function orderIssues(section, { steps, retired }) {
  const out = [];
  const add = (path, step, code, text) => out.push({ path, step, code, text });

  section.groups.forEach((group, g) => {
    if (g === 0) return;
    const above = section.groups[g - 1];
    if (phaseIndex(group.phase) < phaseIndex(above.phase))
      add(
        `groups[${g}].phase`,
        null,
        'phase-order',
        `"${group.phase}" comes before "${above.phase}", the phase of the group above. ` +
          `The order is: ${PHASES.join(', ')}.`,
      );
  });

  const [first] = section.groups;
  if (first.phase !== 'setup') {
    add(
      'groups[0].phase',
      null,
      'setup-first',
      'a section starts with a "setup" group that checks the build and the processing tools.',
    );
  } else {
    const opening = first.steps[0];
    if (!isBuildCheck(opening))
      add(
        'groups[0].steps[0]',
        opening.id,
        'setup-build',
        'the first step of a section compares the commit of the page with the build of the ' +
          'app (and may print {{app}}), so a stale page is caught at step 1.',
      );
    const setup = section.groups.filter((group) => group.phase === 'setup');
    if (!setup.some((group) => group.steps.some(isPackCheck)))
      add(
        'groups[0].steps',
        null,
        'setup-pack',
        'the setup group has a step that checks the processing tools version: it prints ' +
          '{{pack}} or needs { "pack": "current" }.',
      );
  }

  const order = allSteps(section);
  const place = new Map(order.map(({ step, n }) => [step.id, n]));
  for (const { step, n, path } of order) {
    step.after.forEach((id, k) => {
      const here = `${path}.after[${k}]`;
      const owner = steps.get(id);
      if (id === step.id) add(here, step.id, 'after-self', 'a step cannot depend on itself.');
      else if (place.has(id)) {
        if (place.get(id) > n)
          add(
            here,
            step.id,
            'after-later',
            `"${id}" is step ${place.get(id)} and this is step ${n}; a step depends only on ` +
              'earlier ones.',
          );
      } else if (section.retired.includes(id) || retired.has(id))
        add(here, step.id, 'after-retired', `"${id}" is a retired step.`);
      else if (!owner) add(here, step.id, 'after-unknown', `there is no step "${id}".`);
      else if (owner.state !== 'approved')
        add(
          here,
          step.id,
          'after-unapproved',
          `"${id}" is a step of ${owner.id}, which is not approved (it is "${owner.state}").`,
        );
    });
  }
  return out;
}

/** The proofs that say an agent drove the step. */
const DRIVEN = ['e2e', 'unit', 'run'];

/**
 * The rules that only warn while a section is `building`: proofs and labels. An issue marked
 * `sinceGate` belongs to a rule that came after the first approvals: it is an error at the gate
 * and for a section that is handed over, and a warning for one that is approved already. The section must
 * have passed `validateSection`.
 * @param {import('./schema.mjs').Section} section
 * @param {Pick<Context, 'catalogue' | 'texts' | 'root' | 'cache'>} context
 * @returns {{ path: string, step: string, code: string, text: string, sinceGate: boolean }[]}
 */
export function proofAndLabelIssues(section, { catalogue, texts, root, cache }) {
  const out = [];
  for (const { step, path } of allSteps(section)) {
    const add = (where, code, text, sinceGate = false) =>
      out.push({ path: where, step: step.id, code, text, sinceGate });
    const types = new Set(step.proof.map((proof) => proof.type));

    if (!step.proof.length)
      add(`${path}.proof`, 'proof-missing', 'a step says what drove it before the hand-over.');
    else if (step.kind === 'recheck' && !['e2e', 'unit', 'run'].some((type) => types.has(type)))
      add(
        `${path}.proof`,
        'proof-recheck',
        'a "recheck" step has an "e2e", "unit" or "run" proof: agents proved it.',
      );
    else if (step.kind !== 'recheck' && !types.has('eye'))
      add(
        `${path}.proof`,
        'proof-eye',
        `a step of kind "${step.kind}" says in an "eye" proof why no test can decide it.`,
      );
    // Every step is driven before the hand-over, the ones a person judges too: the sentence
    // that says why he has to look is no proof that the route works.
    if (step.proof.length && step.kind !== 'recheck' && !DRIVEN.some((type) => types.has(type)))
      add(
        `${path}.proof`,
        'proof-driven',
        `a step of kind "${step.kind}" has an "e2e", "unit" or "run" proof beside its "eye" ` +
          'sentence: an agent drove the route before the hand-over, he judges the result.',
        true,
      );

    step.proof.forEach((proof, k) => {
      const here = `${path}.proof[${k}]`;
      if (proof.type === 'planned')
        add(
          here,
          'proof-planned',
          `still planned (task ${proof.task}): a section that is handed over has no planned proof.`,
        );
      if (proof.type === 'run' && !proof.build)
        add(
          here,
          'proof-run-build',
          `the real run of ${proof.on} names the build it ran on: "build": "<commit>".`,
          true,
        );
      const issue = resolveProof(proof, { root, cache });
      if (issue) add(here, issue.code, issue.message);
    });

    const names = new Set(step.names ?? []);
    for (const field of STEP_TEXT_FIELDS) {
      if (step[field] === undefined) continue;
      const value = flatText(step[field]);
      for (const key of new Set(templateKeys(value))) {
        if (BUILD_TOKENS.includes(key) || Object.hasOwn(catalogue, key)) continue;
        add(`${path}.${field}`, 'label-key', `the catalogue has no label {{${key}}}.`);
      }
      for (const bold of new Set(boldTexts(value))) {
        if (bold.includes('{{') || texts.has(bold) || names.has(bold)) continue;
        add(
          `${path}.${field}`,
          'label-bold',
          `"${bold}" in bold is no text of the catalogue; write it as {{key}}, or list it in ` +
            'the step\'s "names" when it is no label of the app.',
        );
      }
    }
  }
  return out;
}

/**
 * What an approved section owes: a ledger with a verdict that accounts for every current step.
 * `ledger` is the section's ledger (sound), or null when there is none.
 * @param {import('./schema.mjs').Section} section
 * @param {import('./schema.mjs').Ledger | null} ledger
 * @returns {{ path: string, step: null, code: string, text: string }[]}
 */
export function approvalIssues(section, ledger) {
  const issue = (code, text) => [{ path: 'state', step: null, code, text }];
  const file = ledgerFile(section.id);
  if (!ledger)
    return issue('ledger-missing', `an approved section has a ledger, and there is no ${file}.`);
  if (!ledger.verdicts.length)
    return issue('verdict-missing', `an approved section has a verdict, and ${file} has none.`);
  const ids = allSteps(section).map(({ step }) => step.id);
  let fewest = ids;
  for (const verdict of ledger.verdicts) {
    const counted = new Set([...verdict.passed, ...verdict.skipped, ...verdict.notRun]);
    const left = ids.filter((id) => !counted.has(id));
    if (left.length < fewest.length) fewest = left;
  }
  if (!fewest.length) return [];
  return issue(
    'verdict-steps',
    `no verdict in ${file} accounts for every current step. Not in "passed", "skipped" or ` +
      `"notRun": ${fewest.join(', ')}. For a step added after the approval, set "state" back to ` +
      '"ready" in the same commit: the step then waits for him on the page, and his next ' +
      'approval accounts for it.',
  );
}

/**
 * Asks the git of a checkout whether the build (its `HEAD`) holds a commit: `known` when the
 * commit is in the history of the build, `elsewhere` when git has it and the build does not (it
 * is on another branch, or its branch was rebased), `missing` when git has no such commit, and
 * `unknown` when git cannot say: a shallow clone has only part of the history, and a folder
 * that is no checkout has none. Whether the history is whole is asked once, and only when a
 * commit was not found in the build.
 * @typedef {'known' | 'elsewhere' | 'missing' | 'unknown'} CommitState
 * @param {string} root
 * @returns {(sha: string) => CommitState}
 */
export function commitStateOf(root) {
  const git = (args) =>
    spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  let whole;
  return (sha) => {
    if (git(['merge-base', '--is-ancestor', `${sha}^{commit}`, 'HEAD']).status === 0)
      return 'known';
    if (whole === undefined) {
      const shallow = git(['rev-parse', '--is-shallow-repository']);
      whole = shallow.status === 0 && shallow.stdout.trim() === 'false';
    }
    if (!whole) return 'unknown';
    return git(['cat-file', '-e', `${sha}^{commit}`]).status === 0 ? 'elsewhere' : 'missing';
  };
}

/**
 * The demo projects of a section. A demo a step needs is named in `demos` (an error in every
 * state: without the commit the page cannot tell a build that lacks the demo from one that has
 * it). Each commit named there is asked of git: one the build does not hold makes every step
 * that needs the demo wait on every build, so it is an issue of its own; the commits git cannot
 * judge are listed in one issue, which is never more than a warning.
 * @param {import('./schema.mjs').Section} section
 * @param {(sha: string) => CommitState} commitState
 * @returns {{ path: string, step: string | null, code: string, text: string }[]}
 */
export function demoIssues(section, commitState) {
  const out = [];
  const named = section.demos ?? {};
  for (const { step, path } of allSteps(section))
    step.needs.forEach((need, k) => {
      if (!Object.hasOwn(need, 'demo') || Object.hasOwn(named, need.demo)) return;
      out.push({
        path: `${path}.needs[${k}].demo`,
        step: step.id,
        code: 'demo-unknown',
        text:
          `the section's "demos" does not name "${need.demo}". Say there which commit ` +
          'introduced the demo project, so a build without it makes the step wait.',
      });
    });
  const unchecked = [];
  for (const [name, sha] of Object.entries(named)) {
    const state = commitState(sha);
    if (state === 'unknown') unchecked.push(sha);
    else if (state !== 'known')
      out.push({
        path: `demos.${name}`,
        step: null,
        code: 'demo-commit',
        text:
          (state === 'missing'
            ? `git has no commit ${sha}. `
            : `the commit ${sha} is not in the history of this build (it is on another branch, or was rebased away). `) +
          `The steps that need "${name}" would wait on every build; name the commit of this history that introduced the demo.`,
      });
  }
  if (unchecked.length)
    out.push({
      path: 'demos',
      step: null,
      code: 'demo-commit-unchecked',
      text:
        `not checked against git (a shallow clone, or no checkout): ${unchecked.join(', ')}. ` +
        'A full clone checks them.',
    });
  return out;
}

/**
 * The `covers` paths of a section, its groups and its steps that match no tracked file of the
 * checkout. Such a path never makes a step due, so a misspelt or moved one hides every retest it
 * was written for. Nothing is said when git could not list the files (`tracked` null).
 * @param {import('./schema.mjs').Section} section
 * @param {string[] | null} tracked the files of the checkout, from its root, with forward slashes
 * @returns {{ path: string, step: string | null, code: string, text: string }[]}
 */
export function coversIssues(section, tracked) {
  if (tracked === null) return [];
  const out = [];
  const look = (covers, where, step) =>
    (covers ?? []).forEach((glob, k) => {
      if (coveredFiles(tracked, [glob]).length) return;
      out.push({
        path: `${where}covers[${k}]`,
        step,
        code: 'covers-unmatched',
        text:
          `"${glob}" matches no file of this checkout, so a change can never make the steps it ` +
          'covers due for a retest. Name the source path as it is now.',
      });
    });
  look(section.covers, '', null);
  section.groups.forEach((group, g) => look(group.covers, `groups[${g}].`, null));
  for (const { step, path } of allSteps(section)) look(step.covers, `${path}.`, step.id);
  return out;
}

/** The tracked files of a checkout, or null when git cannot list them (no checkout). */
export function trackedFilesOf(root) {
  const out = spawnSync('git', ['-C', root, 'ls-files'], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.status === 0 ? out.stdout.split(/\r?\n/).filter(Boolean) : null;
}

/**
 * A `was` entry that is the step's text hash now: it names no earlier wording, so it is dropped.
 * `revs` maps each step id to its text hash as the page prints it now. Always a warning.
 * @param {import('./schema.mjs').Section} section
 * @param {Record<string, string>} revs
 * @returns {{ path: string, step: string, code: string, text: string }[]}
 */
export function wasIssues(section, revs) {
  const out = [];
  for (const { step, path } of allSteps(section))
    (step.was ?? []).forEach((rev, i) => {
      if (rev === revs[step.id])
        out.push({
          path: `${path}.was[${i}]`,
          step: step.id,
          code: 'was-current',
          text: `${rev} is the text hash of the step now, no earlier wording; drop it.`,
        });
    });
  return out;
}

/** The app and processing tools versions of a checkout, or null when it has no version files. */
function versionsOf(root) {
  try {
    const read = (file) => readFileSync(join(root, file), 'utf8');
    return {
      app: appVersion(read(VERSION_FILES.app)),
      pack: packVersion(read(VERSION_FILES.pack)),
    };
  } catch {
    return null;
  }
}

/** How grave each demo issue is: by the state of the section, except where it says otherwise. */
const DEMO_LEVELS = {
  'demo-unknown': () => 'error',
  'demo-commit': (strict) => (strict ? 'error' : 'warning'),
  'demo-commit-unchecked': () => 'warning',
};

/** The `.json` files of a folder from the root, sorted, as paths with forward slashes. */
const jsonIn = (root, folder) =>
  existsSync(join(root, folder))
    ? readdirSync(join(root, folder))
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => `${folder}/${name}`)
    : [];

/**
 * Checks every section file of a checkout, with its ledger and the occasional failures file.
 * @param {{ root?: string, ready?: string[],
 *   commitState?: (sha: string) => 'known' | 'missing' | 'unknown',
 *   trackedFiles?: string[] | null }} [options] `ready` lists section ids to check by the strict
 *   rules although they still say `building` (the hand-over gate); `commitState` and
 *   `trackedFiles` stand in for git (the tests)
 * @returns {Promise<{ findings: Finding[], errors: Finding[], warnings: Finding[],
 *   sections: { file: string, id: string | null, state: string | null, strict: boolean,
 *     steps: number }[] }>} `sections` in section order, `findings` in that order too
 */
export async function checkRepo({
  root = repoRoot,
  ready = [],
  commitState = commitStateOf(root),
  trackedFiles,
} = {}) {
  /** @type {Finding[]} */
  const findings = [];
  const add = (level, file, section, { path, step = null, code, text }) =>
    findings.push({
      level,
      file,
      section,
      path,
      step,
      code,
      message: `${path}${step ? ` (${step})` : ''}: ${text}`,
    });
  /** An issue of a schema.mjs validator; its message already starts with the path. */
  const addIssue = (file, section, issue, prefix = '') =>
    findings.push({
      level: 'error',
      file,
      section,
      path: issue.path,
      step: null,
      code: issue.code,
      message: `${prefix}${issue.message}`,
    });
  const read = (file) => {
    try {
      return readJson(join(root, file));
    } catch (error) {
      add('error', file, null, { path: '(file)', code: 'unreadable', text: error.message });
      return undefined;
    }
  };

  const entries = [];
  for (const file of jsonIn(root, PATHS.sections)) {
    const value = read(file);
    if (value === undefined) continue;
    const issues = validateSection(value);
    const id = typeof value?.id === 'string' ? value.id : null;
    for (const issue of issues) addIssue(file, id, issue);
    const name = file.slice(PATHS.sections.length + 1, -'.json'.length);
    if (id !== null && id !== name)
      add('error', file, id, {
        path: 'id',
        code: 'file-name',
        text: `the file of the section "${id}" is named ${id}.json, not ${name}.json.`,
      });
    entries.push({ file, value, id, sound: !issues.length });
  }
  entries.sort((a, b) => (Number(a.value?.order) || 0) - (Number(b.value?.order) || 0));

  const sound = entries.filter((entry) => entry.sound);
  const fileOf = new Map(sound.map((entry) => [entry.id, entry.file]));
  for (const issue of validateSectionSet(sound.map((entry) => entry.value)))
    findings.push({
      level: 'error',
      file: fileOf.get(issue.section),
      section: issue.section,
      path: issue.path,
      step: null,
      code: issue.code,
      message: issue.message.slice(`${issue.section}: `.length),
    });

  const steps = new Map();
  const retired = new Map();
  for (const { value } of sound) {
    for (const { step } of allSteps(value)) if (!steps.has(step.id)) steps.set(step.id, value);
    for (const id of value.retired) retired.set(id, value.id);
  }
  const catalogue = sound.length ? await loadCatalogue(root) : {};
  const context = {
    catalogue,
    texts: catalogueTexts(catalogue),
    root,
    cache: new Map(),
    steps,
    retired,
  };

  const sections = [];
  /** @type {string[] | null | undefined} the checkout's files, asked of git once, when needed */
  let tracked;
  /** @type {{ app: string, pack: string } | null | undefined} read once, when a step has `was` */
  let versions;
  for (const { file, value, id, sound: isSound } of entries) {
    const state = typeof value?.state === 'string' ? value.state : null;
    if (!isSound) {
      sections.push({ file, id, state, strict: false, steps: 0 });
      continue;
    }
    const archived = state === ARCHIVED;
    const strict = !archived && (state !== 'building' || ready.includes(id));
    sections.push({ file, id, state, strict, steps: allSteps(value).length });
    if (archived && ready.includes(id))
      add('error', file, id, {
        path: '--ready',
        code: 'archived',
        text: 'an archived section is history; it is never handed over.',
      });
    if (!archived) {
      for (const issue of orderIssues(value, context)) add('error', file, id, issue);
      for (const issue of proofAndLabelIssues(value, context)) {
        const eased = issue.sinceGate && state === 'approved' && !ready.includes(id);
        add(strict && !eased ? 'error' : 'warning', file, id, issue);
      }
      for (const issue of demoIssues(value, commitState))
        add(DEMO_LEVELS[issue.code](strict), file, id, issue);
      if (tracked === undefined)
        tracked = trackedFiles === undefined ? trackedFilesOf(root) : trackedFiles;
      for (const issue of coversIssues(value, tracked))
        add(strict ? 'error' : 'warning', file, id, issue);
      if (allSteps(value).some(({ step }) => step.was)) {
        if (versions === undefined) versions = versionsOf(root);
        if (versions)
          for (const issue of wasIssues(
            value,
            sectionRevs(value, { labels: catalogue, ...versions }),
          ))
            add('warning', file, id, issue);
      }
    }

    const ledgerPath = ledgerFile(id);
    let ledger = null;
    if (existsSync(join(root, ledgerPath))) {
      const loaded = read(ledgerPath);
      if (loaded === undefined) continue;
      const issues = validateLedger(loaded);
      for (const issue of issues) addIssue(ledgerPath, id, issue);
      if (issues.length) continue;
      if (loaded.section !== id) {
        add('error', ledgerPath, id, {
          path: 'section',
          code: 'ledger-section',
          text: `this is the ledger of "${id}", and it says "${loaded.section}".`,
        });
        continue;
      }
      ledger = loaded;
    }
    if (state === 'approved')
      for (const issue of approvalIssues(value, ledger)) add('error', file, id, issue);
  }

  // a ledger nobody reads: its section was renamed or removed, and its results with it
  const sectionIds = new Set(entries.map((entry) => entry.id));
  for (const file of jsonIn(root, PATHS.results)) {
    const id = file.slice(PATHS.results.length + 1, -'.json'.length);
    if (sectionIds.has(id)) continue;
    add('error', file, null, {
      path: '(file)',
      code: 'ledger-orphan',
      text: `there is no section "${id}" under ${PATHS.sections}; a ledger belongs to a section file of the same name.`,
    });
    const loaded = read(file);
    if (loaded !== undefined)
      for (const issue of validateLedger(loaded)) addIssue(file, null, issue);
  }

  for (const id of ready)
    if (!entries.some((entry) => entry.id === id))
      add('error', PATHS.sections, null, {
        path: '--ready',
        code: 'unknown-section',
        text: `there is no section "${id}" under ${PATHS.sections}.`,
      });

  if (existsSync(join(root, PATHS.flaky))) {
    const flaky = read(PATHS.flaky);
    if (flaky !== undefined)
      for (const issue of validateFlaky(flaky)) addIssue(PATHS.flaky, null, issue);
  }

  return {
    findings,
    errors: findings.filter((finding) => finding.level === 'error'),
    warnings: findings.filter((finding) => finding.level === 'warning'),
    sections,
  };
}

/**
 * The report of a check as lines: one per file, then its findings as `path: what [code]`.
 * @param {Awaited<ReturnType<typeof checkRepo>>} result
 * @param {string[]} [ready] the ids that were checked as ready
 * @returns {string[]}
 */
export function report({ findings, errors, warnings, sections }, ready = []) {
  const lines = [];
  const files = [...new Set([...sections.map((s) => s.file), ...findings.map((f) => f.file)])];
  for (const file of files) {
    const own = findings.filter((finding) => finding.file === file);
    const section = sections.find((s) => s.file === file);
    const mark = own.some((f) => f.level === 'error') ? 'FAIL' : own.length ? 'warn' : 'ok  ';
    const gate = section && ready.includes(section.id) && section.state === 'building';
    const about = section
      ? ` (${section.state ?? 'no state'}${gate ? ', checked as ready' : ''}, ${section.steps} steps)`
      : '';
    lines.push(`${mark}  ${file}${about}`);
    for (const finding of own)
      lines.push(
        `  ${finding.level === 'error' ? 'error  ' : 'warning'}  ${finding.message} [${finding.code}]`,
      );
  }
  if (!sections.length) lines.push(`No section files under ${PATHS.sections}.`);
  lines.push(
    `${sections.length} section(s): ${errors.length} error(s), ${warnings.length} warning(s).`,
  );
  return lines;
}

/** The ids after each `--ready`, and the folder after `--root`. Throws on a flag without a value. */
export function parseArgs(argv) {
  const ready = [];
  let root = repoRoot;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag !== '--ready' && flag !== '--root')
      throw new Error(`Unknown argument ${flag}. Use --ready <section id> or --root <folder>.`);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
    if (flag === '--ready') ready.push(value);
    else root = resolve(value);
    i += 1;
  }
  return { ready, root };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  const result = await checkRepo(options);
  for (const line of report(result, options.ready)) console.log(line);
  process.exit(result.errors.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

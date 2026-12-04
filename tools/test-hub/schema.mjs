// The test hub's contract: the shapes every other module of tools/test-hub reads and writes, as
// plain validators. Design: docs/plans/2026-11-29-test-hub-design.md. How to write a section:
// docs/testing/README.md.
//
//   section file   docs/testing/sections/<id>.json    validateSection, validateSectionSet
//   ledger         docs/testing/results/<id>.json     validateLedger (public: no free text at all)
//   store          runs/<run id>, runs/<run id>/steps/<step id>   validateRunDoc, validateStepDoc
//   results file   what the page saves and record.mjs reads       validateResultsFile
//   page model     what build.mjs embeds and the page reads       validatePageModel
//   occasional failures   docs/testing/known-flaky.json           validateFlaky
//
// Every validator returns a list of issues `{ path, code, message }`, empty when the value is
// sound. Shape and identity only: the rules that need other files (order, proofs against real
// tests, labels against the catalogue, the state rules) are check.mjs.
//
// No import, on purpose: the build may inline this module into the page next to logic.mjs.

/** @typedef {{ path: string, code: string, message: string }} Issue */
/** @typedef {(value: unknown, path: string, add: (path: string, code: string, text: string) => void) => void} Checker */

/**
 * @typedef {{ type: 'e2e', spec: string, test: string }
 *   | { type: 'unit', file: string, test: string }
 *   | { type: 'run', on: string, what: string, build?: string }
 *   | { type: 'eye', why: string }
 *   | { type: 'planned', task: string, what: string }} Proof
 * @typedef {{ data: string } | { demo: string } | { pack: string }} Need
 * @typedef {{ id: string, title: string, kind: 'eye' | 'data' | 'recheck', where: string,
 *   do: StepText, expect: StepText, asks?: string, names?: string[], needs: Need[],
 *   after: string[], covers?: string[], proof: Proof[], was?: string[] }} Step
 * @typedef {string | string[]} StepText `do` and `expect`: one text, or a list of short ones
 * @typedef {{ id: string, phase: string, title: string, covers?: string[], steps: Step[] }} Group
 * @typedef {{ format: string, id: string, prefix: string, title: string, order: number,
 *   state: 'building' | 'ready' | 'approved' | 'archived', plan?: string, note?: string,
 *   covers?: string[], demos?: Record<string, string>,
 *   data?: Record<string, string>, groups: Group[], retired: string[] }} Section
 *
 * @typedef {{ s: 'pass' | 'fail' | 'skip', t: string, rev?: string }} LedgerStep
 * @typedef {{ id: string, granularity: 'step' | 'section', scope: 'mine' | 'all', build: string,
 *   app: string, pack: string, startedAt: string, recordedAt: string, reconstructed?: boolean,
 *   steps: Record<string, LedgerStep> }} LedgerRun
 * @typedef {{ outcome: 'approved', on: string, via: 'page' | 'chat' | 'backfill',
 *   run: string | null, reconstructed?: boolean, build: string, app: string, pack: string,
 *   passed: string[], skipped: string[], notRun: string[] }} Verdict
 * @typedef {{ step: string, openedOn: string, build: string, run: string, fixedIn: string | null,
 *   closedOn: string | null, closedBy: string | null }} FixItem
 * @typedef {{ format: string, section: string, runs: LedgerRun[], verdicts: Verdict[],
 *   fixes: FixItem[] }} Ledger
 *
 * @typedef {{ section: string, build: string, app: string, pack: string, startedAt: string,
 *   scope: 'mine' | 'all', verdict: 'approved' | null, approvedAt: string | null }} RunDoc
 * @typedef {{ s: 'pass' | 'fail' | 'skip', c: string, a?: string, t: string, rev: string,
 *   assets: string[] }} StepDoc
 * @typedef {{ format: string, savedAt: string, source: 'page' | 'store',
 *   runs: (RunDoc & { id: string, steps: Record<string, StepDoc> })[] }} ResultsFile
 *
 * @typedef {{ spec: string, test: string, seen: string, lastSeen?: string, known: string }} FlakyItem
 * @typedef {{ type: 'data' | 'demo' | 'pack', value: string, text: string, since?: string,
 *   missing?: boolean }} PageNeed
 * @typedef {Omit<Step, 'needs' | 'names' | 'covers'> & { n: number, needs: PageNeed[], rev: string }} PageStep
 * @typedef {{ step: string, reasons: { reason: string, detail?: string }[] }} RetestItem
 * @typedef {{ id: string, prefix: string, title: string, order: number, state: string,
 *   plan?: string, note?: string, data: Record<string, string>,
 *   groups: { id: string, phase: string, title: string, steps: PageStep[] }[],
 *   ledger: Ledger | null, retest: RetestItem[] }} PageSection
 * @typedef {{ commit: string, commitDate: string, branch: string, app: string, pack: string,
 *   unpushed: { sha: string, subject: string }[], lastPushed: string | null }} BuildFacts
 * @typedef {{ format: string, builtAt: string, private: boolean, facts: BuildFacts,
 *   sections: PageSection[], flaky: FlakyItem[] }} PageModel
 */

const list = (...items) => Object.freeze(items);

export const FORMATS = Object.freeze({
  section: 'quadrion-test-section/1',
  ledger: 'quadrion-test-ledger/1',
  results: 'quadrion-test-hub-results/1',
  page: 'quadrion-test-page/1',
  flaky: 'quadrion-test-flaky/1',
});

/** The phases of a section in working order. A group's phase never comes before the one above it. */
export const PHASES = list(
  'setup',
  'import',
  'confirm',
  'view',
  'work',
  'tools',
  'report',
  'edge',
  'own-data',
);
/** Why the founder is asked: a person has to judge it, it needs his data, or agents proved it. */
export const STEP_KINDS = list('eye', 'data', 'recheck');
/** What drove a step before the hand-over. */
export const PROOF_TYPES = list('e2e', 'unit', 'run', 'eye', 'planned');
/**
 * The states a session writes in a section file. `archived` is testing that predates the hub:
 * read-only history, never checked, never due for a retest and never in a run.
 */
export const SECTION_STATES = list('building', 'ready', 'approved', 'archived');
export const ARCHIVED = 'archived';
/** The states the page shows; it derives them from the file's state and the results. */
export const DERIVED_STATES = list('not-ready', 'ready', 'in-test', 'fixes-needed', 'approved');
export const RESULTS = list('pass', 'fail', 'skip');
/** What a run walks: the steps that need his eye or his data (the default), or every step. */
export const RUN_SCOPES = list('mine', 'all');
export const RUN_GRANULARITIES = list('step', 'section');
export const VERDICT_SOURCES = list('page', 'chat', 'backfill');
export const RESULTS_SOURCES = list('page', 'store');
export const RETEST_REASONS = list(
  'failed',
  'fix-landed',
  'text-changed',
  'code-changed',
  'never-run',
);
/** `{{pack}}` and `{{app}}` print the versions of the build; every other token is a label key. */
export const BUILD_TOKENS = list('pack', 'app');
/** The step fields that may hold `{{key}}` tokens and `**bold**` labels. */
export const STEP_TEXT_FIELDS = list('where', 'do', 'expect', 'asks');
/** The step fields that may be a list of short texts instead of one: numbered, and bullets. */
export const STEP_LIST_FIELDS = list('do', 'expect');

/** The texts of a step field, one per item: a list as it is, one text as a list of one. */
export const textItems = (value) => (Array.isArray(value) ? value : [value]);
/** A step field as one text, the items of a list on their own lines: for searching and hashing. */
export const flatText = (value) => (Array.isArray(value) ? value.join('\n') : value);
/** A step field printed item by item: `print` maps each text, a list stays a list. */
export const mapText = (value, print) =>
  Array.isArray(value) ? value.map((item) => print(item)) : print(value);

/**
 * True when an answer given to the wording `rev` still answers the step as it reads now: it is
 * the step's current text hash, or one of its `was` (an earlier wording with the same meaning).
 * An answer without a hash is taken as it is.
 * @param {string | undefined} rev the hash the answer was given to
 * @param {string} current the step's text hash now
 * @param {string[]} [was] the step's earlier hashes of the same meaning
 */
export const sameWording = (rev, current, was = []) => !rev || rev === current || was.includes(rev);

/** The place of a phase in the working order, or -1 when it is not one of the nine. */
export const phaseIndex = (phase) => PHASES.indexOf(phase);

const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const PREFIX = /^[a-z][a-z0-9]{1,5}$/;
const STEP_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const LETTER = /^[A-Z]$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const SHA = /^[0-9a-f]{7,40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const REV = /^[0-9a-f]{12}$/;
const RUN_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d{8}T\d{6}$/;
/** A document of the repository by its path: the pointer of an archived section to its note. */
const DOC_PATH = /^docs\/[A-Za-z0-9._/-]+\.md$/;
const TOKEN = /\{\{([A-Za-z][\w.-]*)\}\}/g;
const BOLD = /\*\*([^*]+)\*\*/g;

/**
 * The store of the published page (the Artifact's `db`), and the listing a session saves from it.
 * A run is one document in `runs`; its answers are the documents of `runs/<run id>/steps`, keyed
 * by step id. The listing is `{ format: 'artifact-db-export', collections: { '<collection>':
 * [{ id, data }] } }`, as tools/test-board/export-artifact.mjs reads it.
 */
export const STORE = Object.freeze({
  runs: 'runs',
  steps: (runId) => `runs/${runId}/steps`,
  /** The run id of a `runs/<run id>/steps` collection name, else null. */
  parseSteps: (collection) => /^runs\/([^/]+)\/steps$/.exec(collection)?.[1] ?? null,
  exportFormat: 'artifact-db-export',
});

/**
 * The two places of page.html that build.mjs fills, each present exactly once:
 * a script element of type `application/json` with the id `test-hub-model` that holds only the
 * `model` mark takes the page model (script-safe JSON), and a script element holding only the
 * `logic` mark below takes schema.mjs and then logic.mjs with their `export` keywords and import
 * lines removed. So logic.mjs imports from './schema.mjs' only, and neither module touches Node
 * or the document. A page may also hold the `fonts` mark once, inside a style element: the build
 * writes the app's fonts there as data, so the page asks no other computer for anything.
 */
export const EMBED = Object.freeze({
  model: '__TEST_HUB_MODEL__',
  logic: '/*__TEST_HUB_LOGIC__*/',
  fonts: '/*__TEST_HUB_FONTS__*/',
  modelElementId: 'test-hub-model',
});

/**
 * A commit that fixes a failed step names it in its body, one trailer line per step or several
 * ids on one line: `Test-step: cs-import-one`. Retest shows the step as "a fix landed" once that
 * commit is on the build.
 */
export const FIX_TRAILER = 'Test-step';

/** The step ids of the `Test-step:` trailer lines of a commit message. */
export function fixTrailerSteps(message) {
  const ids = [];
  for (const line of message.split(/\r?\n/)) {
    const found = /^test-step:\s*(.+)$/i.exec(line.trim());
    if (!found) continue;
    for (const word of found[1].split(/[\s,]+/)) if (STEP_ID.test(word)) ids.push(word);
  }
  return ids;
}

/**
 * The moment a verdict counts from, as a UTC time: the start of the run it was given on when the
 * ledger holds that run, else the start of its day. The retest list (retest.mjs) and the page
 * (logic.mjs) both order a verdict against the answers by this, so they cannot disagree. An
 * answer given later on the same day therefore outranks a verdict recorded per section.
 * @param {{ on: string, run: string | null }} verdict
 * @param {{ runs: { id: string, startedAt: string }[] } | null} ledger
 */
export function verdictTime(verdict, ledger) {
  const run = verdict.run ? ledger?.runs.find((entry) => entry.id === verdict.run) : undefined;
  return run?.startedAt ?? `${verdict.on}T00:00:00Z`;
}

/** Two commit ids of different lengths name the same commit when one starts with the other. */
export const sameCommit = (a, b) =>
  typeof a === 'string' && typeof b === 'string' && (a.startsWith(b) || b.startsWith(a));

/** `<section id>-<UTC start time to the second>`: sorts by time within a section. */
export function newRunId(sectionId, startedAt) {
  const stamp = startedAt
    .toISOString()
    .replace(/\.\d+Z$/, '')
    .replaceAll(/[-:]/g, '');
  return `${sectionId}-${stamp}`;
}

/**
 * Every step of a section in working order: `{ step, n, group, path }`, `n` counting from 1
 * through the whole section and `path` as the validators print it.
 * @param {Section} section
 */
export function allSteps(section) {
  const out = [];
  section.groups.forEach((group, g) => {
    group.steps.forEach((step, s) => {
      out.push({ step, n: out.length + 1, group, path: `groups[${g}].steps[${s}]` });
    });
  });
  return out;
}

// ---- label tokens ------------------------------------------------------------------------------

/** The keys of every `{{key}}` in a text, in order, `pack` and `app` included. */
export const templateKeys = (text) => [...text.matchAll(TOKEN)].map((m) => m[1]);

/** The texts written `**like this**`: labels with no single key. */
export const boldTexts = (text) => [...text.matchAll(BOLD)].map((m) => m[1]);

/** True when a text holds a `{{` or `}}` that is not part of a well-formed token. */
const hasBrokenToken = (text) => /\{\{|\}\}/.test(text.replaceAll(TOKEN, ''));

/**
 * A step text as the page shows it: `{{pack}}` and `{{app}}` become the versions, every other
 * `{{key}}` becomes its catalogue text in bold. The result holds two marks only, `**bold**` and
 * `` `code` ``, which the page renders. Throws on a key the catalogue does not have.
 * @param {string} text
 * @param {{ labels: Record<string, string>, pack: string, app: string }} context
 */
export function renderText(text, { labels, pack, app }) {
  return text.replaceAll(TOKEN, (_, key) => {
    if (key === 'pack') return pack;
    if (key === 'app') return app;
    if (!Object.hasOwn(labels, key)) throw new Error(`No label {{${key}}} in the catalogue.`);
    return `**${labels[key]}**`;
  });
}

// ---- the validator kit -------------------------------------------------------------------------

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const at = (path, key) => (path ? `${path}.${key}` : key);

/** @returns {{ issues: Issue[], add: (path: string, code: string, text: string) => void }} */
function collector() {
  const issues = [];
  return {
    issues,
    add: (path, code, text) => issues.push({ path, code, message: `${path}: ${text}` }),
  };
}

/** @type {Checker} */
const text = (value, path, add) => {
  if (typeof value !== 'string') add(path, 'type', 'must be a text.');
  else if (!value.trim()) add(path, 'empty', 'must not be empty.');
};
/** A text that may be empty. @type {Checker} */
const anyText = (value, path, add) => {
  if (typeof value !== 'string') add(path, 'type', 'must be a text.');
};
/** @type {Checker} */
const bool = (value, path, add) => {
  if (typeof value !== 'boolean') add(path, 'type', 'must be true or false.');
};
/** @type {Checker} */
const positiveInt = (value, path, add) => {
  if (!Number.isInteger(value)) add(path, 'type', 'must be a whole number.');
  else if (value < 1) add(path, 'range', 'must be 1 or more.');
};
/** @returns {Checker} */
const literal = (expected) => (value, path, add) => {
  if (value !== expected) add(path, 'literal', `must be "${expected}".`);
};
/** @returns {Checker} */
const oneOf =
  (values, code = 'enum') =>
  (value, path, add) => {
    if (!values.includes(value)) add(path, code, `must be one of: ${values.join(', ')}.`);
  };
/** @returns {Checker} */
const matches = (pattern, what) => (value, path, add) => {
  if (typeof value !== 'string') add(path, 'type', 'must be a text.');
  else if (!pattern.test(value)) add(path, 'format', `must be ${what}.`);
};
/** @returns {Checker} */
const nullable = (checker) => (value, path, add) => {
  if (value !== null) checker(value, path, add);
};
/** @returns {Checker} */
const arrayOf =
  (checker, { min = 0 } = {}) =>
  (value, path, add) => {
    if (!Array.isArray(value)) return add(path, 'type', 'must be a list.');
    if (value.length < min) add(path, 'empty', 'must not be empty.');
    value.forEach((item, i) => checker(item, `${path}[${i}]`, add));
  };
/** An object whose keys and values are both checked. @returns {Checker} */
const mapOf = (keyPattern, keyWhat, checker) => (value, path, add) => {
  if (!isObject(value)) return add(path, 'type', 'must be an object.');
  for (const [key, item] of Object.entries(value)) {
    if (!keyPattern.test(key)) add(at(path, key), 'format', `the key must be ${keyWhat}.`);
    else checker(item, at(path, key), add);
  }
};
/**
 * An object with exactly these fields: a missing required one, and any field not named, is an
 * issue. That strictness is what keeps free text out of the ledger.
 * @param {Record<string, Checker>} required
 * @param {Record<string, Checker>} [optional]
 * @returns {Checker}
 */
const shape =
  (required, optional = {}) =>
  (value, path, add) => {
    if (!isObject(value)) return add(path || '(root)', 'type', 'must be an object.');
    for (const [key, checker] of Object.entries(required)) {
      if (!Object.hasOwn(value, key)) add(at(path, key), 'required', 'is missing.');
      else checker(value[key], at(path, key), add);
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(required, key)) continue;
      if (Object.hasOwn(optional, key)) optional[key](item, at(path, key), add);
      else add(at(path, key), 'unknown-field', 'is not a field of this format.');
    }
  };

const slug = matches(SLUG, 'a lower-case slug such as "confined-spaces"');
const stepId = matches(STEP_ID, 'a step id such as "cs-import-one"');
const runId = matches(RUN_ID, 'a run id such as "telecom-20261128T090000"');
const date = matches(DATE, 'a date as YYYY-MM-DD');
const time = matches(TIME, 'a UTC time such as 2026-11-29T10:15:00Z');
const sha = matches(SHA, 'a commit id of 7 to 40 hex digits');
const version = matches(VERSION, 'a version such as 0.36.0');
const rev = matches(REV, 'a text hash of 12 hex digits');
const phase = oneOf(PHASES, 'unknown-phase');

/** A step text: not empty, and every `{{` belongs to a well-formed token. @type {Checker} */
const stepText = (value, path, add) => {
  text(value, path, add);
  if (typeof value === 'string' && hasBrokenToken(value))
    add(path, 'token', 'has a label token that is not written as {{key}}.');
};
/** A text of the page model: the build printed every token. @type {Checker} */
const printedText = (value, path, add) => {
  text(value, path, add);
  if (typeof value === 'string' && /\{\{|\}\}/.test(value))
    add(path, 'token', 'still holds a label token; the build prints them all.');
};
/** One text, or a list of at least one: `do` and `expect`. @returns {Checker} */
const textOrList = (checker) => (value, path, add) => {
  if (Array.isArray(value)) arrayOf(checker, { min: 1 })(value, path, add);
  else checker(value, path, add);
};
/** Earlier text hashes of a step, each once. @type {Checker} */
const wasList = (value, path, add) => {
  arrayOf(rev, { min: 1 })(value, path, add);
  if (!Array.isArray(value)) return;
  value.forEach((item, i) => {
    if (value.indexOf(item) !== i)
      add(`${path}[${i}]`, 'duplicate-rev', `"${item}" is listed twice.`);
  });
};

// ---- the section file --------------------------------------------------------------------------

const PROOF_SHAPES = {
  e2e: shape({ type: literal('e2e'), spec: text, test: text }),
  unit: shape({ type: literal('unit'), file: text, test: text }),
  run: shape({ type: literal('run'), on: date, what: text }, { build: sha }),
  eye: shape({ type: literal('eye'), why: text }),
  planned: shape({ type: literal('planned'), task: text, what: text }),
};
/** @type {Checker} */
const proof = (value, path, add) => {
  if (!isObject(value)) return add(path, 'type', 'must be an object.');
  if (!Object.hasOwn(PROOF_SHAPES, value.type))
    return oneOf(PROOF_TYPES)(value.type, at(path, 'type'), add);
  PROOF_SHAPES[value.type](value, path, add);
};

const NEED_FIELDS = {
  data: matches(LETTER, 'one capital letter that the section explains in "data"'),
  demo: text,
  pack: (value, path, add) => {
    if (value !== 'current')
      matches(VERSION, '"current" or a version such as 0.36.0')(value, path, add);
  },
};
/** @type {Checker} */
const need = (value, path, add) => {
  const keys = isObject(value) ? Object.keys(value) : [];
  if (keys.length !== 1 || !Object.hasOwn(NEED_FIELDS, keys[0]))
    return add(path, 'one-of', 'must have exactly one of: data, demo, pack.');
  NEED_FIELDS[keys[0]](value[keys[0]], at(path, keys[0]), add);
};

const covers = arrayOf(text);
const step = shape(
  {
    id: stepId,
    title: text,
    kind: oneOf(STEP_KINDS),
    where: stepText,
    do: textOrList(stepText),
    expect: textOrList(stepText),
    needs: arrayOf(need),
    after: arrayOf(stepId),
    proof: arrayOf(proof),
  },
  // `was`: the text hashes of earlier wordings with the same meaning; an answer to one of them
  // answers the step as it reads now
  { asks: stepText, names: arrayOf(text), covers, was: wasList },
);
const group = shape({ id: slug, phase, title: text, steps: arrayOf(step, { min: 1 }) }, { covers });
const docPath = matches(DOC_PATH, 'the path of a document, such as docs/sessions/<note>.md');
const section = shape(
  {
    format: literal(FORMATS.section),
    id: slug,
    prefix: matches(PREFIX, 'a lower-case word of 2 to 6 characters, the start of every step id'),
    title: text,
    order: positiveInt,
    state: oneOf(SECTION_STATES),
    groups: arrayOf(group),
    retired: arrayOf(stepId),
  },
  {
    plan: text,
    note: docPath,
    covers,
    data: mapOf(LETTER, 'one capital letter', text),
    // the commit that introduced each demo project a step needs: on a build without that commit
    // the step waits, with that reason, instead of being failed
    demos: mapOf(/\S/, 'the name of a demo project', sha),
  },
);

/** Calls `visit(step, path)` for every step that is an object, whatever else is wrong. */
function eachStep(value, visit) {
  if (!isObject(value) || !Array.isArray(value.groups)) return;
  value.groups.forEach((g, gi) => {
    if (!isObject(g) || !Array.isArray(g.steps)) return;
    g.steps.forEach((s, si) => {
      if (isObject(s)) visit(s, `groups[${gi}].steps[${si}]`);
    });
  });
}

/**
 * A section file: its shape, and the identity rules that need no other file. Step and group ids
 * are unique, a retired id is never used again, every step id starts with the section's prefix,
 * and a data letter a step needs is explained in `data`.
 * @param {unknown} value
 * @returns {Issue[]}
 */
export function validateSection(value) {
  const { issues, add } = collector();
  section(value, '', add);
  if (!isObject(value)) return issues;
  // Testing that predates the hub may have been recorded without a list of steps, and it says
  // where it was recorded. Every other section has steps.
  const archived = value.state === ARCHIVED;
  if (!archived && Array.isArray(value.groups) && value.groups.length === 0)
    add('groups', 'empty', 'must not be empty.');
  if (archived && !Object.hasOwn(value, 'note'))
    add('note', 'required', 'an archived section names the note that records its testing.');
  if (!archived && Object.hasOwn(value, 'note'))
    add('note', 'unexpected', 'only an archived section points to a note; use "plan".');

  const retired = new Set();
  if (Array.isArray(value.retired))
    value.retired.forEach((id, i) => {
      if (retired.has(id)) add(`retired[${i}]`, 'duplicate-id', `"${id}" is listed twice.`);
      retired.add(id);
    });

  const groupIds = new Set();
  if (Array.isArray(value.groups))
    value.groups.forEach((g, gi) => {
      if (!isObject(g) || typeof g.id !== 'string') return;
      if (groupIds.has(g.id))
        add(`groups[${gi}].id`, 'duplicate-id', `the group id "${g.id}" is used twice.`);
      groupIds.add(g.id);
    });

  const prefix =
    typeof value.prefix === 'string' && PREFIX.test(value.prefix) ? value.prefix : null;
  const letters = isObject(value.data) ? value.data : {};
  const stepIds = new Set();
  eachStep(value, (s, path) => {
    if (typeof s.id === 'string') {
      if (stepIds.has(s.id))
        add(`${path}.id`, 'duplicate-id', `the step id "${s.id}" is used twice.`);
      else if (retired.has(s.id))
        add(`${path}.id`, 'retired-reused', `"${s.id}" is retired; a removed id is never reused.`);
      else if (prefix && STEP_ID.test(s.id) && !s.id.startsWith(`${prefix}-`))
        add(`${path}.id`, 'prefix', `must start with "${prefix}-", the prefix of this section.`);
      stepIds.add(s.id);
    }
    if (!Array.isArray(s.needs)) return;
    s.needs.forEach((n, ni) => {
      if (!isObject(n) || Object.keys(n).length !== 1 || !LETTER.test(String(n.data))) return;
      if (!Object.hasOwn(letters, n.data))
        add(
          `${path}.needs[${ni}].data`,
          'unknown-letter',
          `the section's "data" does not say what ${n.data} is.`,
        );
    });
  });
  return issues;
}

/**
 * The rules across section files: a section id, a prefix, an order and a step id each belong to
 * one section, and no section uses an id another one retired. Issues carry the `section` they are
 * about. Run `validateSection` on each file first; this reads only sound fields.
 * @param {Section[]} sections
 * @returns {(Issue & { section: string })[]}
 */
export function validateSectionSet(sections) {
  const issues = [];
  const add = (sectionId, path, code, message) =>
    issues.push({ section: sectionId, path, code, message: `${sectionId}: ${path}: ${message}` });
  const seen = { id: new Map(), prefix: new Map(), order: new Map() };
  const codes = { id: 'duplicate-id', prefix: 'duplicate-prefix', order: 'duplicate-order' };
  const owner = new Map();
  const retiredBy = new Map();
  for (const s of sections) for (const id of s.retired ?? []) retiredBy.set(id, s.id);

  for (const s of sections) {
    for (const field of ['id', 'prefix', 'order']) {
      const first = seen[field].get(s[field]);
      if (first !== undefined)
        add(s.id, field, codes[field], `"${s[field]}" is already used by another section file.`);
      else seen[field].set(s[field], s.id);
    }
    eachStep(s, (st, path) => {
      const first = owner.get(st.id);
      if (first !== undefined && first !== s)
        add(s.id, `${path}.id`, 'duplicate-id', `"${st.id}" is a step of ${first.id} too.`);
      else owner.set(st.id, s);
      const retiredIn = retiredBy.get(st.id);
      if (retiredIn !== undefined && retiredIn !== s.id)
        add(s.id, `${path}.id`, 'retired-reused', `"${st.id}" is retired in ${retiredIn}.`);
    });
  }
  return issues;
}

// ---- the ledger --------------------------------------------------------------------------------

const ledgerStep = shape({ s: oneOf(RESULTS), t: time }, { rev });
const ledgerRun = shape(
  {
    id: runId,
    granularity: oneOf(RUN_GRANULARITIES),
    scope: oneOf(RUN_SCOPES),
    build: sha,
    app: version,
    pack: version,
    startedAt: time,
    recordedAt: time,
    steps: mapOf(STEP_ID, 'a step id', ledgerStep),
  },
  // written from session notes after the fact: its build and its times are reconstructed
  { reconstructed: bool },
);
const verdict = shape(
  {
    outcome: literal('approved'),
    on: date,
    via: oneOf(VERDICT_SOURCES),
    run: nullable(runId),
    build: sha,
    app: version,
    pack: version,
    passed: arrayOf(stepId),
    skipped: arrayOf(stepId),
    notRun: arrayOf(stepId),
  },
  { reconstructed: bool },
);
const fixItem = shape({
  step: stepId,
  openedOn: date,
  build: sha,
  run: runId,
  fixedIn: nullable(sha),
  closedOn: nullable(date),
  closedBy: nullable(runId),
});
const ledger = shape({
  format: literal(FORMATS.ledger),
  section: slug,
  runs: arrayOf(ledgerRun),
  verdicts: arrayOf(verdict),
  fixes: arrayOf(fixItem),
});

/** @type {Checker} */
function ledgerAt(value, path, add) {
  ledger(value, path, add);
  if (!isObject(value)) return;
  const list = (key) => (Array.isArray(value[key]) ? value[key].filter(isObject) : []);
  const index = (key, item) => `${at(path, key)}[${value[key].indexOf(item)}]`;

  const runs = new Set();
  for (const run of list('runs')) {
    if (typeof run.id !== 'string' || !RUN_ID.test(run.id)) continue;
    if (runs.has(run.id))
      add(`${index('runs', run)}.id`, 'duplicate-id', `the run id "${run.id}" is used twice.`);
    runs.add(run.id);
  }
  const knownRun = (id, where) => {
    if (typeof id === 'string' && RUN_ID.test(id) && !runs.has(id))
      add(where, 'unknown-run', `the ledger has no run "${id}".`);
  };

  for (const v of list('verdicts')) {
    const here = index('verdicts', v);
    knownRun(v.run, `${here}.run`);
    // A verdict taken from session notes says so, and so does the run it stands on: the page
    // prints "Reconstructed from notes" and no time of day for them.
    if (v.via === 'backfill') {
      if (v.reconstructed !== true)
        add(
          `${here}.reconstructed`,
          'required',
          'a backfilled verdict says "reconstructed": true.',
        );
      const run = list('runs').find((entry) => entry.id === v.run);
      if (run && run.reconstructed !== true)
        add(
          `${index('runs', run)}.reconstructed`,
          'required',
          'the run of a backfilled verdict says "reconstructed": true.',
        );
    } else if (v.reconstructed === true && VERDICT_SOURCES.includes(v.via))
      add(`${here}.reconstructed`, 'unexpected', 'only a backfilled verdict is reconstructed.');
    const counted = new Set();
    for (const key of ['passed', 'skipped', 'notRun']) {
      if (!Array.isArray(v[key])) continue;
      v[key].forEach((id, i) => {
        if (counted.has(id))
          add(`${here}.${key}[${i}]`, 'duplicate-id', `the verdict counts "${id}" twice.`);
        counted.add(id);
      });
    }
  }

  const open = new Set();
  for (const fix of list('fixes')) {
    const here = index('fixes', fix);
    knownRun(fix.run, `${here}.run`);
    knownRun(fix.closedBy, `${here}.closedBy`);
    if (fix.closedOn !== null || typeof fix.step !== 'string') continue;
    if (open.has(fix.step))
      add(`${here}.step`, 'duplicate-open-fix', `"${fix.step}" already has an open fix item.`);
    open.add(fix.step);
  }
}

/**
 * The public ledger of one section: runs, verdicts and fix items. It has no free-text field, so
 * a note can never reach the repository through it.
 *
 * A verdict accounts for a step when the step id is in its `passed`, `skipped` or `notRun`.
 * @param {unknown} value
 * @returns {Issue[]}
 */
export function validateLedger(value) {
  const { issues, add } = collector();
  ledgerAt(value, '', add);
  return issues;
}

// ---- the store and the results file ------------------------------------------------------------

const RUN_DOC = {
  section: slug,
  build: sha,
  app: version,
  pack: version,
  startedAt: time,
  scope: oneOf(RUN_SCOPES),
  verdict: nullable(literal('approved')),
  approvedAt: nullable(time),
};
const STEP_DOC = [
  { s: oneOf(RESULTS), c: anyText, t: time, rev, assets: arrayOf(text) },
  { a: anyText },
];

/** @type {Checker} */
function runDocAt(value, path, add, extra = {}) {
  shape({ ...RUN_DOC, ...extra })(value, path, add);
  if (!isObject(value)) return;
  if (value.verdict === 'approved' && value.approvedAt === null)
    add(at(path, 'approvedAt'), 'required', 'an approved run says when it was approved.');
  if (value.verdict === null && typeof value.approvedAt === 'string')
    add(at(path, 'approvedAt'), 'unexpected', 'only an approved run has an approval time.');
}
/** @type {Checker} */
function stepDocAt(value, path, add) {
  shape(...STEP_DOC)(value, path, add);
  if (!isObject(value) || typeof value.c !== 'string') return;
  if ((value.s === 'fail' || value.s === 'skip') && !value.c.trim())
    add(
      at(path, 'c'),
      'note-required',
      value.s === 'fail' ? 'a fail needs a note.' : 'a skip needs a reason.',
    );
}

/** The document `runs/<run id>` of the store. */
export function validateRunDoc(value) {
  const { issues, add } = collector();
  runDocAt(value, '', add);
  return issues;
}

/**
 * The document `runs/<run id>/steps/<step id>`: the answer `s`, the note `c` (required for a fail
 * and for a skip), the answer `a` to the step's `asks`, the time, the text hash of the step as
 * answered, and the ids of the screenshots. `c` and `a` are private and never enter the ledger.
 */
export function validateStepDoc(value) {
  const { issues, add } = collector();
  stepDocAt(value, '', add);
  return issues;
}

/**
 * The results file: what **Save results file** writes and what a store listing becomes before
 * record.mjs reads it. One entry per run, the run document plus its `id` and its step documents.
 */
export function validateResultsFile(value) {
  const { issues, add } = collector();
  shape({
    format: literal(FORMATS.results),
    savedAt: time,
    source: oneOf(RESULTS_SOURCES),
    runs: arrayOf((run, path) =>
      runDocAt(run, path, add, { id: runId, steps: mapOf(STEP_ID, 'a step id', stepDocAt) }),
    ),
  })(value, '', add);
  return issues;
}

// ---- occasional failures and the page model ----------------------------------------------------

const flakyItem = shape({ spec: text, test: text, seen: text, known: text }, { lastSeen: date });

/** `docs/testing/known-flaky.json`: the end to end tests that fail now and then. */
export function validateFlaky(value) {
  const { issues, add } = collector();
  shape({ format: literal(FORMATS.flaky), items: arrayOf(flakyItem) })(value, '', add);
  return issues;
}

const pageStep = shape(
  {
    id: stepId,
    n: positiveInt,
    title: text,
    kind: oneOf(STEP_KINDS),
    where: printedText,
    do: textOrList(printedText),
    expect: textOrList(printedText),
    needs: arrayOf(
      shape(
        { type: oneOf(['data', 'demo', 'pack']), value: text, text: printedText },
        { since: sha, missing: bool },
      ),
    ),
    after: arrayOf(stepId),
    proof: arrayOf(proof),
    rev,
  },
  { asks: printedText, was: wasList },
);
const pageSection = shape(
  {
    id: slug,
    prefix: matches(PREFIX, 'a lower-case word of 2 to 6 characters'),
    title: text,
    order: positiveInt,
    state: oneOf(SECTION_STATES),
    data: mapOf(LETTER, 'one capital letter', text),
    groups: arrayOf(shape({ id: slug, phase, title: text, steps: arrayOf(pageStep, { min: 1 }) })),
    ledger: nullable(ledgerAt),
    retest: arrayOf(
      shape({
        step: stepId,
        reasons: arrayOf(shape({ reason: oneOf(RETEST_REASONS) }, { detail: text }), { min: 1 }),
      }),
    ),
  },
  { plan: text, note: docPath },
);
const pageModel = shape({
  format: literal(FORMATS.page),
  builtAt: time,
  private: bool,
  facts: shape({
    commit: sha,
    commitDate: time,
    branch: text,
    app: version,
    pack: version,
    unpushed: arrayOf(shape({ sha, subject: text })),
    lastPushed: nullable(sha),
  }),
  sections: arrayOf(pageSection),
  flaky: arrayOf(flakyItem),
});

/**
 * The page model: what build.mjs embeds and the page reads. Sections in order with every label
 * printed, each step numbered and hashed (`rev`), the public ledger, the retest list and the
 * build facts. `private` says whether the private folder was merged in.
 */
export function validatePageModel(value) {
  const { issues, add } = collector();
  pageModel(value, '', add);
  return issues;
}

// ---- by format ---------------------------------------------------------------------------------

const BY_FORMAT = {
  [FORMATS.section]: ['section', validateSection],
  [FORMATS.ledger]: ['ledger', validateLedger],
  [FORMATS.results]: ['results', validateResultsFile],
  [FORMATS.page]: ['page', validatePageModel],
  [FORMATS.flaky]: ['flaky', validateFlaky],
};

/**
 * Validates a file by its `format` field. `kind` is `section`, `ledger`, `results`, `page` or
 * `flaky`, or null when the format is none of the hub's.
 * @returns {{ kind: string | null, issues: Issue[] }}
 */
export function validateByFormat(value) {
  const entry = isObject(value) ? BY_FORMAT[value.format] : undefined;
  if (entry) return { kind: entry[0], issues: entry[1](value) };
  const formats = Object.values(FORMATS).join(', ');
  return {
    kind: null,
    issues: [{ path: 'format', code: 'literal', message: `format: must be one of: ${formats}.` }],
  };
}

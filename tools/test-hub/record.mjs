#!/usr/bin/env node
/* eslint-disable no-console -- CLI output */
// Brings the results of the test hub home: from the store of the published page, or from a
// results file the page saved, to the public ledger, the private run files and the fix items.
//
//   node tools/test-hub/record.mjs <export.json> --private <folder>
//       <export.json> is a listing of the store (`artifact-db-export`, as a session saves it with
//       ArtifactData) or a results file (`quadrion-test-hub-results/1`, **Save results file**).
//       Writes docs/testing/results/<section>.json (ids, answers, times, builds: no free text),
//       writes <folder>/runs/<run id>.json (the notes, the answers to questions, the screenshot
//       ids), records the verdict of a run approved on the page and sets that section's `state`
//       to `approved`, and prints one fix item per failed step with the line its fix commit
//       carries. `--private` may come from QUADRION_TEST_HUB_PRIVATE. The export and the private
//       folder both lie outside the repository: the notes can name a site.
//
//   node tools/test-hub/record.mjs --approve <section> --build <sha>
//           [--not-run <ids>] [--skipped <ids>] [--on <YYYY-MM-DD>] [--app <v>] [--pack <v>]
//       A verdict given in chat, recorded the same way (`via: chat`): every step is listed as
//       passed, skipped or not run, and the section's `state` goes to `approved`. Ids are
//       separated by commas. A step whose last answer is a fail stands in the way until it
//       passes on the page, or is named in --not-run. So does an open fix item: a step that
//       failed and has passed only on the build it failed on has not been seen with its fix.
//
//   --root <folder>   work on another checkout (the tests use a temporary copy)
//
// Recording the same export twice changes nothing. A fix item is never closed here by hand: only
// a later pass of the step on the page closes it, and only on another build: one that holds the
// failing one and a commit more, or, when the failing commit was rebased away, one that holds
// the fix (`laterBuild`). An archived section is history: a run of one is left out. Exit 1
// when something was refused or left out.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertOutsideRepo,
  emptyLedger,
  ledgerFile,
  privateFolder,
  readJson,
  readLedger,
  readSections,
  repoRoot,
  writeJson,
} from './files.mjs';
import {
  accountFor,
  addRun,
  addVerdict,
  ledgerRun,
  markFixed,
  mergeSteps,
  openFixes,
  settleFixes,
  standingAnswers,
} from './ledger.mjs';
import {
  ARCHIVED,
  FIX_TRAILER,
  FORMATS,
  STORE,
  allSteps,
  fixTrailerSteps,
  sameCommit,
  validateLedger,
  validateResultsFile,
} from './schema.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const utc = (date) => date.toISOString().replace(/\.\d+Z$/, 'Z');
const SHA = /^[0-9a-f]{7,40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Neither in the checkout worked on nor in the one this tool lies in. */
function assertPrivatePlace(folder, root) {
  assertOutsideRepo(folder, root);
  assertOutsideRepo(folder, repoRoot);
}

/**
 * A listing of the store as a results file. `problems` names what the listing held that is not
 * part of the hub's store; it never quotes a document.
 * @returns {{ results: import('./schema.mjs').ResultsFile, problems: string[] }}
 */
export function fromListing(listing, savedAt) {
  if (!isObject(listing?.collections))
    throw new Error('The listing has no "collections"; save it as the store lists it.');
  const problems = [];
  const records = (name) => {
    const list = listing.collections[name];
    if (Array.isArray(list)) return list.filter(isObject);
    if (list !== undefined) problems.push(`The collection ${name} is not a list; left out.`);
    return [];
  };
  const runs = new Map();
  for (const { id, data } of records(STORE.runs))
    runs.set(id, { ...(isObject(data) ? data : {}), id, steps: {} });
  for (const name of Object.keys(listing.collections)) {
    if (name === STORE.runs) continue;
    const runId = STORE.parseSteps(name);
    const run = runId === null ? undefined : runs.get(runId);
    if (runId === null) problems.push(`The collection ${name} is not the hub's; left out.`);
    else if (!run) problems.push(`The answers of ${runId} have no run document; left out.`);
    else for (const { id, data } of records(name)) run.steps[id] = data;
  }
  return {
    results: { format: FORMATS.results, savedAt, source: 'store', runs: [...runs.values()] },
    problems,
  };
}

/** A run for the private folder, with its fields in one fixed order whatever the export's. */
function privateRun(run, steps) {
  const { id, section, build, app, pack, startedAt, scope, verdict, approvedAt } = run;
  const answer = ({ s, c, a, t, rev, assets }) => ({
    s,
    c,
    ...(a === undefined ? {} : { a }),
    t,
    rev,
    assets,
  });
  return {
    id,
    section,
    build,
    app,
    pack,
    startedAt,
    scope,
    verdict,
    approvedAt,
    steps: Object.fromEntries(Object.entries(steps).map(([step, doc]) => [step, answer(doc)])),
  };
}

/** The export as a results file, whichever of the two formats it is in. */
function readExport(exported, now) {
  if (exported?.format === STORE.exportFormat) return fromListing(exported, utc(now));
  if (exported?.format === FORMATS.results) return { results: exported, problems: [] };
  throw new Error(
    `The export is neither a store listing (${STORE.exportFormat}) nor a results file (${FORMATS.results}).`,
  );
}

/**
 * The commits after a build, newest first, as `{ sha, message }`. Empty when git cannot say (the
 * folder is no checkout, or it does not have that commit).
 */
export function commitsSince(root, build) {
  const git = spawnSync('git', ['-C', root, 'log', '--format=%H%x1f%B%x1e', `${build}..HEAD`], {
    encoding: 'utf8',
  });
  if (git.status !== 0 || typeof git.stdout !== 'string') return [];
  return git.stdout
    .split('\x1e')
    .map((entry) => entry.trim().split('\x1f'))
    .filter(([sha, message]) => SHA.test(sha) && message !== undefined)
    .map(([sha, message]) => ({ sha, message }));
}

/**
 * Whether a pass on one build can close a fix item that failed on another, asked of git:
 *
 *   - never on the very same commit: that build cannot hold the fix;
 *   - yes when the passing build holds the failing one and at least a commit more;
 *   - never on an older build than the failing one;
 *   - when the failing build is not in the passing one at all (its branch was rebased before it
 *     landed, so the failing commit is in no later build): yes, unless the item names its fix
 *     (`fixedIn`) and the passing build does not hold that commit.
 *
 * Where git cannot say (the folder is no checkout, or it does not have one of the commits),
 * another commit is enough.
 * @returns {import('./ledger.mjs').Later}
 */
export function laterBuild(root) {
  /** 0 when `a` is an ancestor of `b` (or `b` itself), 1 when it is not, else git cannot say. */
  const ancestor = (a, b) =>
    spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', a, b], { encoding: 'utf8' })
      .status;
  return (failBuild, passBuild, item) => {
    if (sameCommit(failBuild, passBuild)) return false;
    if (ancestor(failBuild, passBuild) !== 1) return true;
    if (ancestor(passBuild, failBuild) === 0) return false;
    return !item?.fixedIn || ancestor(item.fixedIn, passBuild) !== 1;
  };
}

/** Sets `fixedIn` on the open items whose step a commit after the failing build names. */
function noteFixCommits(ledger, commits) {
  let next = ledger;
  for (const item of openFixes(ledger)) {
    const fix = commits(item.build).find(({ message }) =>
      fixTrailerSteps(message).includes(item.step),
    );
    if (fix) next = markFixed(next, item.step, fix.sha.slice(0, 9));
  }
  return next;
}

async function writeIfChanged(file, value) {
  if (existsSync(file) && same(readJson(file), value)) return false;
  await writeJson(file, value);
  return true;
}

/** Writes a ledger that is sound, or throws: a broken one never reaches the repository. */
async function writeLedger(root, ledger) {
  const issues = validateLedger(ledger);
  if (issues.length)
    throw new Error(
      `The ledger of ${ledger.section} would not be valid:\n  ${issues.map((i) => i.message).join('\n  ')}`,
    );
  const file = ledgerFile(ledger.section);
  return (await writeIfChanged(join(root, file), ledger)) ? file : null;
}

/** Sets `state` to `approved` in the section file; the path when it changed. */
async function markApproved(root, sectionId) {
  const entry = readSections(root).find(({ section }) => section?.id === sectionId);
  if (!entry || entry.section.state === 'approved') return null;
  await writeJson(join(root, entry.file), { ...entry.section, state: 'approved' });
  return entry.file;
}

const proofText = (proof) =>
  ({
    e2e: `e2e ${proof.spec}, "${proof.test}"`,
    unit: `unit ${proof.file}, "${proof.test}"`,
    run: `a real run on ${proof.on}${proof.build ? `, build ${proof.build}` : ''}: ${proof.what}`,
    eye: `by eye: ${proof.why}`,
    planned: `planned in ${proof.task}: ${proof.what}`,
  })[proof.type];

/**
 * A fix item as a session reads it: the step, where it failed, what proved it before, the
 * founder's note and the line the fix commit carries. The note is private; it is printed for the
 * session, never written to the repository.
 */
export function fixItemText({ item, section, answer }) {
  const found = allSteps(section).find(({ step }) => step.id === item.step);
  const lines = [
    `Fix item: ${item.step}${found ? `  (${found.step.title})` : ''}`,
    `  Section ${section.id}${found ? `, step ${found.n}` : ''}; failed on ${item.openedOn}, build ${item.build}, run ${item.run}.`,
  ];
  for (const proof of found?.step.proof ?? []) lines.push(`  Driven before by ${proofText(proof)}`);
  if (answer?.c)
    lines.push(`  His note (private, use your own words in the repository): ${answer.c}`);
  if (answer?.assets?.length) lines.push(`  Screenshots in the store: ${answer.assets.join(', ')}`);
  lines.push(
    item.fixedIn
      ? `  A fix landed in ${item.fixedIn}; it waits for his pass on the page.`
      : '  The commit that fixes it carries this line in its body:',
    ...(item.fixedIn ? [] : [`    ${FIX_TRAILER}: ${item.step}`]),
    '  Only a later pass of this step on the page closes the item.',
  );
  return lines.join('\n');
}

/**
 * Records an export. Returns what was written (`written`: paths from the root, `privateFiles`:
 * absolute paths), what was refused or left out (`problems`), the verdicts recorded and the open
 * fix items of the sections the export touches, each with its text.
 * @param {{ exported: unknown, privateDir: string | null, root?: string, now?: Date,
 *   commits?: (build: string) => { sha: string, message: string }[],
 *   later?: import('./ledger.mjs').Later }} options
 */
export async function record({
  exported,
  privateDir,
  root = repoRoot,
  now = new Date(),
  commits,
  later = laterBuild(root),
}) {
  if (!privateDir)
    throw new Error(
      'record.mjs needs the private folder for the notes: --private <folder>, or QUADRION_TEST_HUB_PRIVATE.',
    );
  assertPrivatePlace(privateDir, root);
  const { results, problems } = readExport(exported, now);
  const frame = { ...results, runs: [] };
  const frameIssues = validateResultsFile(frame);
  if (!Array.isArray(results.runs) || frameIssues.length)
    throw new Error(
      `The results file is not valid:\n  ${frameIssues.map((i) => i.message).join('\n  ') || 'runs: must be a list.'}`,
    );

  const sections = new Map(readSections(root).map(({ section }) => [section.id, section]));
  const ledgers = new Map();
  const answersOf = new Map();
  const approvedRuns = [];
  const written = [];
  const privateFiles = [];
  const recordedAt = utc(now);

  for (const run of results.runs) {
    const name = typeof run?.id === 'string' ? run.id : 'A run without an id';
    const issues = validateResultsFile({ ...frame, runs: [run] });
    if (issues.length) {
      const what = issues.map((i) => i.message.replace(/^runs\[0\]\.?/, '')).join('; ');
      problems.push(`${name} is not valid and was left out: ${what}`);
      continue;
    }
    const section = sections.get(run.section);
    if (!section) {
      problems.push(`${name} is of the section ${run.section}, which has no file; left out.`);
      continue;
    }
    if (section.state === ARCHIVED) {
      problems.push(`${name} is of ${section.id}, which is archived history; left out.`);
      continue;
    }
    if (!new RegExp(`^${section.id}-\\d{8}T\\d{6}$`).test(run.id)) {
      problems.push(`${name} is not a run id of the section ${section.id}; left out.`);
      continue;
    }
    const known = new Set([...allSteps(section).map(({ step }) => step.id), ...section.retired]);
    const strangers = Object.keys(run.steps).filter((id) => !known.has(id));
    if (strangers.length)
      problems.push(
        `${name} answers ${strangers.join(', ')}, which ${section.id} does not have; kept out of the ledger.`,
      );

    const file = join(privateDir, 'runs', `${run.id}.json`);
    const before = existsSync(file) ? readJson(file).runs?.[0] : undefined;
    const kept = privateRun(run, mergeSteps(before?.steps ?? {}, run.steps));
    if (!same(before, kept)) {
      await writeJson(file, { ...frame, runs: [kept] });
      privateFiles.push(file);
    }
    answersOf.set(run.id, kept.steps);

    const ledger =
      ledgers.get(section.id) ?? readLedger(root, section.id) ?? emptyLedger(section.id);
    ledgers.set(
      section.id,
      addRun(
        ledger,
        ledgerRun(run, recordedAt, (id) => known.has(id)),
        later,
      ),
    );
    if (run.verdict === 'approved') approvedRuns.push(run);
  }

  const verdicts = [];
  for (const run of approvedRuns) {
    const section = sections.get(run.section);
    const ledger = ledgers.get(section.id);
    const mine = ledger.runs.find((entry) => entry.id === run.id).steps;
    // What this run did not answer is taken from the runs and the verdicts before it, a fail
    // excepted: a verdict recorded per section holds no answers, and what it passed stays passed.
    const answers = new Map(
      [...standingAnswers(ledger, { until: run.approvedAt, except: run.id })].filter(
        ([id, a]) => a.s !== 'fail' && !Object.hasOwn(mine, id),
      ),
    );
    for (const [id, answer] of Object.entries(mine)) answers.set(id, answer);
    const lists = accountFor(
      allSteps(section).map(({ step }) => step),
      { answers, proven: run.scope === 'mine' },
    );
    if (section.state === 'building') {
      problems.push(
        `${run.id} is approved, but ${section.id} is still "building"; the verdict was not recorded.`,
      );
    } else if (lists.failed.length) {
      problems.push(
        `${run.id} is approved, but ${lists.failed.join(', ')} failed in it; the verdict was not recorded.`,
      );
    } else {
      const verdict = {
        outcome: 'approved',
        on: run.approvedAt.slice(0, 10),
        via: 'page',
        run: run.id,
        build: run.build,
        app: run.app,
        pack: run.pack,
        passed: lists.passed,
        skipped: lists.skipped,
        notRun: lists.notRun,
      };
      ledgers.set(section.id, addVerdict(ledger, verdict));
      verdicts.push({ section: section.id, ...verdict });
    }
  }

  const since = commits ?? ((build) => commitsSince(root, build));
  const fixItems = [];
  for (const [sectionId, settled] of ledgers) {
    // settled once more with the fix commits named: an item whose failing build was rebased
    // away closes on a pass that holds its fix, and only the names say which build does
    const ledger = settleFixes(noteFixCommits(settled, since), later);
    const file = await writeLedger(root, ledger);
    if (file) written.push(file);
    for (const item of openFixes(ledger)) {
      const saved = join(privateDir, 'runs', `${item.run}.json`);
      const steps =
        answersOf.get(item.run) ??
        (existsSync(saved) ? readJson(saved).runs?.[0]?.steps : undefined);
      const section = sections.get(sectionId);
      const answer = steps?.[item.step];
      fixItems.push({ item, section: sectionId, text: fixItemText({ item, section, answer }) });
    }
  }
  for (const verdict of verdicts) {
    const file = await markApproved(root, verdict.section);
    if (file) written.push(file);
  }
  return { written, privateFiles, problems, verdicts, fixItems, runs: results.runs.length };
}

/** The app and tools versions of a checkout, from its version files; null where one is missing. */
function versionsOf(root) {
  const read = (file, pick) => {
    const path = join(root, file);
    return existsSync(path) ? (pick(readFileSync(path, 'utf8')) ?? null) : null;
  };
  return {
    app: read('apps/desktop/package.json', (text) => JSON.parse(text).version),
    pack: read('python/pyproject.toml', (text) => /^version\s*=\s*"([^"]+)"/m.exec(text)?.[1]),
  };
}

/**
 * Records a verdict given in chat on a named build, and sets the section's `state` to
 * `approved`. Every current step lands in exactly one of `passed`, `skipped` and `notRun`: the
 * ones named in `notRun` and `skipped`, the ones the ledger shows as skipped last, and the rest
 * as passed on his word. The versions come from the options, else from a recorded run of that
 * build, else from the version files of the checkout.
 * @param {{ section: string, build: string, notRun?: string[], skipped?: string[], on?: string,
 *   app?: string, pack?: string, root?: string, now?: Date }} options
 */
export async function approve(options) {
  const { root = repoRoot, now = new Date(), notRun = [], skipped = [] } = options;
  const section = readSections(root).find(
    (entry) => entry.section?.id === options.section,
  )?.section;
  if (!section) throw new Error(`There is no section file for "${options.section}".`);
  if (section.state === ARCHIVED)
    throw new Error(`${section.id} is archived history; it takes no new verdict.`);
  if (section.state === 'building')
    throw new Error(
      `${section.id} is still "building". Hand it over first (state "ready"), then approve it.`,
    );
  if (!SHA.test(options.build ?? ''))
    throw new Error(
      '--approve needs the build it is given on: --build <commit of 7 to 40 hex digits>.',
    );
  const on = options.on ?? utc(now).slice(0, 10);
  if (!DATE.test(on)) throw new Error('--on takes a date as YYYY-MM-DD.');

  const steps = allSteps(section).map(({ step }) => step);
  const ids = new Set(steps.map((step) => step.id));
  const strangers = [...notRun, ...skipped].filter((id) => !ids.has(id));
  if (strangers.length)
    throw new Error(`${section.id} has no step ${strangers.join(', ')}; nothing was recorded.`);
  const twice = notRun.filter((id) => skipped.includes(id));
  if (twice.length) throw new Error(`${twice.join(', ')} cannot be both skipped and not run.`);

  const ledger = readLedger(root, section.id) ?? emptyLedger(section.id);
  const { failed, ...lists } = accountFor(steps, {
    answers: standingAnswers(ledger),
    rest: 'passed',
    notRun,
    skipped,
  });
  if (failed.length)
    throw new Error(
      `${failed.join(', ')} failed last and has not passed since. A pass on the page comes first, or name the step in --not-run; nothing was recorded.`,
    );
  // The page holds an approval back while a fix item is open (a pass on the build the step
  // failed on cannot have seen the fix); his word in chat is held back the same way.
  const unfixed = openFixes(ledger).filter(
    (item) => ids.has(item.step) && !notRun.includes(item.step),
  );
  if (unfixed.length)
    throw new Error(
      `${unfixed.map((item) => `${item.step} (failed on build ${item.build})`).join(', ')} still has an open fix item: the step has not passed on a later build than the one it failed on. A pass on the page, on a build that holds the fix, comes first, or name the step in --not-run; nothing was recorded.`,
    );

  const ofBuild = ledger.runs.findLast(
    (run) => run.build.startsWith(options.build) || options.build.startsWith(run.build),
  );
  const files = versionsOf(root);
  const app = options.app ?? ofBuild?.app ?? files.app;
  const pack = options.pack ?? ofBuild?.pack ?? files.pack;
  if (!VERSION.test(app ?? '') || !VERSION.test(pack ?? ''))
    throw new Error('Name the versions of that build: --app <version> --pack <version>.');

  const verdict = { on, via: 'chat', run: null, build: options.build, app, pack, ...lists };
  const next = addVerdict(ledger, verdict);
  const written = [await writeLedger(root, next), await markApproved(root, section.id)];
  const recorded = next.verdicts.find((v) => v.via === 'chat' && v.build === options.build);
  return { verdict: { section: section.id, ...recorded }, written: written.filter(Boolean) };
}

const verdictText = (verdict) =>
  [
    `Verdict: ${verdict.section} approved on ${verdict.on} (${verdict.via}), build ${verdict.build}, app ${verdict.app}, tools ${verdict.pack}.`,
    `  Passed (${verdict.passed.length}): ${verdict.passed.join(', ') || 'none'}`,
    `  Skipped (${verdict.skipped.length}): ${verdict.skipped.join(', ') || 'none'}`,
    `  Never run (${verdict.notRun.length}): ${verdict.notRun.join(', ') || 'none'}`,
  ].join('\n');

const VALUE_FLAGS = [
  '--private',
  '--root',
  '--approve',
  '--build',
  '--not-run',
  '--skipped',
  '--on',
  '--app',
  '--pack',
];

/** `{ flags, files }` of a command line; throws on a flag it does not know or one left empty. */
function parseArgs(argv) {
  const flags = {};
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) files.push(arg);
    else if (!VALUE_FLAGS.includes(arg)) throw new Error(`Unknown option ${arg}.`);
    else if (argv[i + 1] === undefined || argv[i + 1].startsWith('--'))
      throw new Error(`${arg} needs a value.`);
    else flags[arg.slice(2)] = argv[++i];
  }
  return { flags, files };
}

const idList = (value) => (value ? value.split(/[\s,]+/).filter(Boolean) : []);

/** The command. Returns the exit code. */
export async function main(argv, env = process.env) {
  const { flags, files } = parseArgs(argv);
  const root = flags.root ? resolve(flags.root) : repoRoot;

  if (flags.approve) {
    if (files.length) throw new Error('--approve takes no export; record the export first.');
    const { verdict, written } = await approve({
      root,
      section: flags.approve,
      build: flags.build,
      notRun: idList(flags['not-run']),
      skipped: idList(flags.skipped),
      on: flags.on,
      app: flags.app,
      pack: flags.pack,
    });
    console.log(verdictText(verdict));
    for (const file of written) console.log(`Wrote ${file}`);
    if (!written.length) console.log('Nothing new: this verdict is in the ledger already.');
    return 0;
  }

  if (files.length !== 1)
    throw new Error(
      'Usage: record.mjs <export.json> --private <folder>, or record.mjs --approve <section> --build <sha>.',
    );
  const file = resolve(files[0]);
  assertPrivatePlace(dirname(file), root);
  const result = await record({
    exported: readJson(file),
    privateDir: privateFolder(argv, env),
    root,
  });

  console.log(`Read ${result.runs} run(s) from ${file}.`);
  for (const path of result.written) console.log(`Wrote ${path}`);
  for (const path of result.privateFiles) console.log(`Wrote ${path} (private)`);
  if (!result.written.length && !result.privateFiles.length && !result.problems.length)
    console.log('Nothing new: the ledger and the private folder hold this export already.');
  for (const verdict of result.verdicts) console.log(`\n${verdictText(verdict)}`);
  for (const { text } of result.fixItems) console.log(`\n${text}`);
  if (!result.fixItems.length) console.log('\nNo open fix item.');
  for (const problem of result.problems) console.error(`Left out: ${problem}`);
  return result.problems.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

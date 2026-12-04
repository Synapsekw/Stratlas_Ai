#!/usr/bin/env node
/* eslint-disable no-console -- CLI output */
/* global document, window -- the functions handed to the browser */
// Drives the BUILT test hub page in a headless browser, once, and takes screenshots. It is no
// part of `pnpm check` and no Vitest file, because it starts a browser: run it by hand after a
// build, one heavy run at a time.
//
//   node tools/test-hub/build.mjs --public
//   node tools/test-hub/page.check.mjs
//   node tools/test-hub/page.check.mjs --page <built page> --shots <folder>
//
//   --page   the built page (default: tools/test-hub/dist/test-hub.html)
//   --shots  where the screenshots and the downloaded results file go (default: a folder
//            `page-check` beside the page; it must lie outside the repository or be git-ignored)
//   QUADRION_TEST_HUB_CHROME   another browser to start than the one Playwright installed
//
// What it proves, on the real sections and ledgers of the build. The largest section in test
// whose steps depend on each other is driven as a fresh draft (no results, no demo waiting for a
// later build), so the run starts from nothing whatever state the real sections are in.
//   A  from disk at 1100 x 720: one column, no tabs; sections and groups fold and unfold; the
//      rows and the group counts as the rules give them; a step opens in place and reads Go to,
//      Do, Check; an answer by click and by key stays on its step without moving the page, and
//      Next (or the key N) opens the next one; the same answer again takes it back; a fail that
//      needs a note and blocks its chain; a skip that needs a reason; reload reopens the step
//      and the folds; the draft refuses an approval; an approved section is approved again on
//      this build; the results file out and in; record.mjs takes those results into a scratch
//      copy of the ledgers; History with its rounds and "Earlier testing"; no developer terms in
//      the page's own labels; light and dark; 640, 400 and 360 wide without sideways scroll.
//   A4 a step written as lists (numbered Do, Check as bullets), and an answer to an earlier
//      wording that the step lists in `was`, which still counts.
//   A2 the same page with one section turned to `ready` (its first test): the approve flow.
//   B  inside a stand-in for the Artifact runtime (`window.claude`): the store, a failed write,
//      screenshots, downloads, and record.mjs on the documents of that store.
//   B3 two windows on one store: a run approved elsewhere is never written over and an answer
//      given after it starts a new run; the store is read again when the window comes back;
//      stored documents that do not hold the contract are counted and said.
//   A3 a fail from an older build takes no note as a new fail; markup in a title, a note and a
//      results file shows as text.
//   C  the page as it lies in the repository, not built: it says so.
// After every answer the statuses on screen are compared with what logic.mjs works out from the
// same model and runs, so the page cannot draw anything the rules do not say. The page may ask
// no other computer for anything, and may use the `db`, `assets` and `downloads` capabilities only.
import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readModel, scriptJson } from './build.mjs';
import { PATHS, assertOutsideRepo, readLedger, repoRoot } from './files.mjs';
import {
  activeRunId,
  buildStanding,
  earlierTesting,
  groupsOf,
  hubView,
  isLive,
  nextOpen,
  retestList,
  sectionOf,
} from './logic.mjs';
import { record } from './record.mjs';
import {
  PHASES,
  STORE,
  allSteps,
  validateLedger,
  validateResultsFile,
  validateRunDoc,
  validateStepDoc,
} from './schema.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const PAGE = resolve(option('--page') ?? join(repoRoot, PATHS.dist, 'test-hub.html'));
const SHOTS = resolve(option('--shots') ?? join(dirname(PAGE), 'page-check'));
const CAPABILITIES = ['db', 'assets', 'downloads'];
const LOCAL_KEY = 'quadrion-test-hub/1';

if (!existsSync(PAGE)) {
  console.error(`${PAGE} is not there. Build it first: node tools/test-hub/build.mjs --public`);
  process.exit(2);
}
const HTML = readFileSync(PAGE, 'utf8');
const BUILT = readModel(HTML);
if (!BUILT) {
  console.error(`${PAGE} holds no page model; it is not a built page.`);
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'test-hub-page-check-'));

/** The built page with another model in it: the same page, the same logic. */
function withModel(model, name) {
  const mark = `id="${'test-hub-model'}">`;
  const from = HTML.indexOf(mark) + mark.length;
  const file = join(scratch, name);
  writeFileSync(
    file,
    HTML.slice(0, from) + scriptJson(model) + HTML.slice(HTML.indexOf('</script>', from)),
  );
  assert.deepEqual(readModel(readFileSync(file, 'utf8')), model);
  return file;
}
// The section to drive as a draft: the largest one in test whose steps depend on each other,
// made a fresh draft without results (and without a demo a later build brings), so the run
// starts from nothing whatever state the real sections are in.
const countOf = (section) => section.groups.reduce((n, group) => n + group.steps.length, 0);
const chained = (section) => section.groups.some((g) => g.steps.some((step) => step.after.length));
const candidates = BUILT.sections
  .filter((section) => isLive(section) && chained(section))
  .sort((a, b) => countOf(b) - countOf(a));
const DRAFT_ID = (candidates.find((section) => section.state !== 'approved') ?? candidates[0])?.id;
assert.ok(DRAFT_ID, 'the build has a section whose steps depend on each other');
const MODEL = structuredClone(BUILT);
for (const section of MODEL.sections.filter((one) => one.id === DRAFT_ID)) {
  Object.assign(section, { state: 'building', ledger: null, retest: [] });
  for (const group of section.groups)
    for (const step of group.steps)
      for (const need of step.needs) {
        delete need.since;
        delete need.missing;
      }
}
const PAGE_URL = pathToFileURL(withModel(MODEL, 'page.html')).href;
const shot = (name) => join(SHOTS, name);
const log = (...words) => console.log('  ', ...words);

// ---- what the build holds -------------------------------------------------------------------
const LIVE = MODEL.sections.filter(isLive);
const ARCHIVED = MODEL.sections.filter((section) => !isLive(section));
const DRAFT = LIVE.find((section) => section.id === DRAFT_ID);
const APPROVED = LIVE.filter((section) => section.state === 'approved');
/** The approved section with the most steps still owed: the one to approve again. */
const AGAIN = [...APPROVED]
  .filter((section) => section !== DRAFT)
  .sort((a, b) => b.retest.length - a.retest.length)[0];
assert.ok(DRAFT, 'the build has a section that is still a draft');
assert.ok(AGAIN, 'the build has an approved section');
const stepsOf = (section) => allSteps(section).map((entry) => entry.step);
const dependentsOf = (section, id) => {
  const found = new Set([id]);
  for (const step of stepsOf(section))
    if (step.after.some((dep) => found.has(dep))) found.add(step.id);
  found.delete(id);
  return [...found];
};

const require = createRequire(join(repoRoot, 'package.json'));
const { chromium } = require('@playwright/test');
/**
 * The browser to start: the one named, else the one this Playwright installed, else the newest
 * headless shell another Playwright version left on this computer (the page needs no more).
 */
function browserPath() {
  if (process.env.QUADRION_TEST_HUB_CHROME) return process.env.QUADRION_TEST_HUB_CHROME;
  if (existsSync(chromium.executablePath())) return undefined;
  const home = join(
    process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'),
    'ms-playwright',
  );
  const shells = existsSync(home)
    ? readdirSync(home)
        .filter((name) => /^chromium_headless_shell-\d+$/.test(name))
        .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
        .map((name) => join(home, name, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'))
        .filter((file) => existsSync(file))
    : [];
  return shells[0];
}
const executablePath = browserPath();
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

const errors = [];
const outside = [];
async function open(url, { scheme = 'dark', init, width = 1100, height = 720 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    colorScheme: scheme,
    acceptDownloads: true,
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on('pageerror', (problem) => errors.push(`pageerror: ${problem.message}`));
  page.on('console', (message) => {
    // the stand-in runtime has no file behind a screenshot id; the real one serves it
    if (message.type() === 'error' && !message.location().url.includes('/_blob/'))
      errors.push(`console: ${message.text()}`);
  });
  page.on('request', (request) => {
    if (!/^(?:file|data|blob|about):/.test(request.url())) outside.push(request.url());
  });
  await page.goto(url);
  return { context, page };
}

const kept = (page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), LOCAL_KEY);
/** Where a step sits in the build: its section and its group. */
function placeOf(id) {
  for (const section of MODEL.sections)
    for (const group of section.groups)
      if (group.steps.some((step) => step.id === id)) return { section, group };
  throw new Error(`no step ${id} in the build`);
}
const sectionBox = (page, section) => page.locator(`[data-section-id="${section.id}"]`);
const rowOf = (page, section) => sectionBox(page, section).locator('.sec-head');
const stateOf = (page, section) => rowOf(page, section).locator('.state').innerText();
const groupHead = (page, section, group) =>
  page.locator(`.grp-head[data-fold="g:${section.id}/${group.id}"]`);
const isExpanded = async (locator) => (await locator.getAttribute('aria-expanded')) === 'true';
async function expand(locator) {
  if (!(await isExpanded(locator))) await locator.click();
}
async function collapse(locator) {
  if (await isExpanded(locator)) await locator.click();
}
const openSection = (page, section) => expand(rowOf(page, section));
/** Unfolds the section and the group of a step, so its row is on the page. */
async function reveal(page, id) {
  const { section, group } = placeOf(id);
  await openSection(page, section);
  await expand(groupHead(page, section, group));
}
/** Every group of a section unfolded: all its rows on the page. */
async function expandAll(page, section) {
  await openSection(page, section);
  for (const group of section.groups) await expand(groupHead(page, section, group));
}
/** Opens a step in place by its row, as he clicks it. */
async function goToStep(page, id) {
  await reveal(page, id);
  await expand(page.locator(`.st-row[data-open="${id}"]`));
}
/** The step that is open, by its id; null when none is. */
const openStepId = async (page) =>
  (await page.locator('.st-body').count())
    ? page.locator('.st-body').getAttribute('data-step')
    : null;
async function statusOf(page, id) {
  await reveal(page, id);
  return page.locator(`.st[data-step="${id}"]`).getAttribute('class');
}
/** Leaves the note or the field he typed in: the page stores it, as when he clicks elsewhere. */
const blur = (page) => page.evaluate(() => document.activeElement?.blur());
/** The note of the open step: opened with "Add a note" when it is not shown yet. */
async function noteOf(page) {
  if ((await page.locator('#note').count()) === 0) await page.locator('#add-note').click();
  return page.locator('#note');
}
async function openFold(page, id) {
  const fold = page.locator(`#${id}`);
  if (!(await fold.evaluate((node) => node.open))) await fold.locator('summary').first().click();
}
/** The rows of "What changed" of every section, unfolded. */
async function againRows(page) {
  let rows = 0;
  for (const section of LIVE) {
    await openSection(page, section);
    const fold = sectionBox(page, section).locator('details.again');
    if ((await fold.count()) === 0) continue;
    if (!(await fold.evaluate((node) => node.open))) await fold.locator('summary').click();
    rows += await fold.locator('li').count();
  }
  return rows;
}
async function noOverflow(page, what) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (wide <= 0) return;
  const culprits = await page.evaluate(() => {
    const edge = document.documentElement.clientWidth;
    return [...document.querySelectorAll('body *')]
      .filter((node) => node.getBoundingClientRect().right > edge + 1)
      .slice(0, 5)
      .map((node) => `${node.tagName.toLowerCase()}.${node.className}`);
  });
  assert.fail(`${what}: the page scrolls sideways by ${wide}px (${culprits.join(', ')})`);
}
/** No text a template left behind: an unprinted token, a missing value. */
async function noLeftovers(page, what) {
  const text = await page.locator('#hub').evaluate((node) => node.textContent);
  const found = /\{\{|\}\}|\bundefined\b|\bNaN\b|\[object |\bnull\b|__TEST_HUB/.exec(text);
  assert.equal(found, null, `${what}: the page shows "${found?.[0]}"`);
}

/** What logic.mjs says the page shows for a section, from the runs this browser keeps. */
async function expected(page, model, section) {
  const local = (await kept(page)) ?? { runs: {}, ui: {} };
  const scopes = {};
  for (const one of model.sections.filter(isLive)) {
    const active = activeRunId(local.runs ?? {}, one.id, model.facts.commit);
    scopes[one.id] = local.ui?.scope?.[one.id] ?? (active ? local.runs[active].scope : 'mine');
  }
  const hub = hubView(model, local.runs ?? {}, scopes);
  return { hub, view: sectionOf(hub, section.id), local };
}
/** The rows of a section on screen against the rules: every step, its status, in working order. */
async function sameAsRules(page, model, section, what) {
  const { view } = await expected(page, model, section);
  await expandAll(page, section);
  const shown = await sectionBox(page, section)
    .locator('.st')
    .evaluateAll((nodes) =>
      nodes.map((node) => [node.dataset.step, node.className.replace(/^st /, '')]),
    );
  assert.deepEqual(
    shown,
    view.steps.map((item) => [item.step.id, item.status]),
    `${what}: the step list differs from what the rules say`,
  );
  const counts = await sectionBox(page, section).locator('.grp-head .count').allInnerTexts();
  assert.deepEqual(
    counts,
    groupsOf(view).map((g) =>
      g.required ? `${g.done} / ${g.required}${g.complete ? ' ✓' : ''}` : 'checked by tests',
    ),
    `${what}: the counts of the groups differ from the rules`,
  );
  return view;
}
/** Answers every step of a section that still wants one, each by the key 1. */
async function passAllOpen(page, section) {
  for (let guard = 0; guard < 400; guard++) {
    await expandAll(page, section);
    const open = sectionBox(page, section).locator('.st.todo, .st.owed, .st.due');
    if ((await open.count()) === 0) return guard;
    await expand(open.first().locator('.st-row'));
    await page.keyboard.press('1');
  }
  throw new Error('the run never ran out of open steps');
}
const answersOf = (run) =>
  Object.fromEntries(Object.entries(run.steps).map(([id, { s, t, rev }]) => [id, { s, t, rev }]));

/** A scratch copy of the sections and ledgers of this checkout, and a private folder beside it. */
function scratchCheckout(name) {
  const root = join(scratch, name, 'checkout');
  cpSync(join(repoRoot, 'docs', 'testing'), join(root, 'docs', 'testing'), { recursive: true });
  // the section driven as a draft is one here too, without its results
  const sectionFile = join(root, PATHS.sections, `${DRAFT.id}.json`);
  const raw = JSON.parse(readFileSync(sectionFile, 'utf8'));
  writeFileSync(sectionFile, JSON.stringify({ ...raw, state: 'building' }));
  rmSync(join(root, PATHS.results, `${DRAFT.id}.json`), { force: true });
  return { root, privateDir: join(scratch, name, 'private') };
}

// ---- A. the built page, opened from disk --------------------------------------------------------
console.log(`A. ${PAGE}`);
console.log(
  `   built from ${MODEL.facts.commit}: ${LIVE.length} sections, ${ARCHIVED.length} of earlier testing`,
);
{
  const { context, page } = await open(PAGE_URL);

  // one column: a header per section tested now, in order, no archived one and no tabs
  assert.equal(await page.locator('[role=tab]').count(), 0, 'no tabs');
  assert.equal(await page.locator('.sec-head').count(), LIVE.length);
  assert.deepEqual(
    await page.locator('.sec-head .name').allInnerTexts(),
    LIVE.map((section) => section.title),
    'the sections tested now, in their order, and no archived one',
  );
  assert.match(await page.locator('#save-text').innerText(), /Kept in this browser/);
  assert.equal(await page.locator('#download').isVisible(), true);
  assert.equal(await stateOf(page, DRAFT), 'Not ready');
  for (const section of APPROVED) assert.equal(await stateOf(page, section), 'Approved');
  // the bar names the build the setup step compares with the app
  assert.match(await page.locator('#build').innerText(), new RegExp(MODEL.facts.commit));
  assert.match(
    await page.locator('#build').innerText(),
    new RegExp(`Processing tools ${MODEL.facts.pack}`),
  );
  // the build facts sit folded; a branch is never called local main
  await openFold(page, 'about');
  const standing = buildStanding(MODEL.facts);
  assert.equal(await page.locator('#standing dt').innerText(), standing.label);
  assert.equal(await page.locator('#standing dd').innerText(), standing.value);
  if (MODEL.facts.branch !== 'main')
    assert.doesNotMatch(await page.locator('#hub').innerText(), /local main/i);
  // the page's own words: no developer terms in his face
  // (the steps' own words are the section files'; these are the labels of the page)
  const words = (
    await page
      .locator(
        '.bar, #about summary, #waiting summary, .sec-head, .grp-head, .sec-foot, .done, .foot > .fold > summary, .keys, .st-body .lbl, .st-body .how dt, .st-body .acts, .next-row, .more summary',
      )
      .allInnerTexts()
  ).join('\n');
  for (const jargon of [/\bpack\b/i, /\bcommit\b/i, /hand-over/i, /agents proved/i, /\brecheck\b/i])
    assert.doesNotMatch(words, jargon, `the page says ${jargon}`);
  await noOverflow(page, 'home');
  await noLeftovers(page, 'at the start');
  for (const head of await page.locator('.sec-head[aria-expanded="true"]').all())
    await head.click();
  assert.equal(await page.locator('.sec-body').count(), 0, 'every section folds');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: shot('01-home-folded-dark.png') });
  log(`home: ${LIVE.map((s) => s.title).join(' / ')}; every section folds`);

  // every section lists its groups and steps in working order: the nine phases, never backwards
  for (const section of LIVE) {
    await openSection(page, section);
    await sectionBox(page, section).locator('[data-scope="all"]').click();
    const view = await sameAsRules(page, MODEL, section, section.id);
    const phases = view.steps.map((item) => PHASES.indexOf(item.group.phase));
    assert.ok(
      phases.every((phase, i) => phase >= 0 && (i === 0 || phase >= phases[i - 1])),
      `${section.id}: the steps do not follow the nine phases`,
    );
    const titles = await sectionBox(page, section)
      .locator('.grp-head > span:nth-child(2)')
      .allInnerTexts();
    assert.deepEqual(
      titles,
      section.groups.map((group, i) => `${i + 1}. ${group.title}`),
    );
    assert.equal(view.steps[0].group.phase, 'setup');
    await sectionBox(page, section).locator('[data-scope="mine"]').click();
    // a group folds and unfolds, and its rows go and come with it
    const [group] = section.groups;
    await collapse(groupHead(page, section, group));
    assert.equal(
      await sectionBox(page, section).locator(`[data-group="${group.id}"] .st`).count(),
      0,
      `${section.id}: a folded group shows no rows`,
    );
    await expand(groupHead(page, section, group));
    assert.equal(
      await sectionBox(page, section).locator(`[data-group="${group.id}"] .st`).count(),
      group.steps.length,
    );
    await collapse(rowOf(page, section));
  }
  log(
    'each section: its groups in phase order, setup first, rows and counts as the rules give them; groups fold',
  );

  // the draft section: an answer stays on its step; Next opens the next one
  const steps = stepsOf(DRAFT);
  await openSection(page, DRAFT);
  await sectionBox(page, DRAFT).locator('[data-scope="all"]').click();
  await goToStep(page, steps[0].id);
  assert.equal(await openStepId(page), steps[0].id);
  const body = page.locator('.st-body');
  assert.deepEqual(
    await body.locator('.how dt').allInnerTexts(),
    ['GO TO', 'DO', 'CHECK'],
    'the step reads Go to, Do, Check',
  );
  assert.equal(
    await body.locator('details.more').evaluate((node) => node.open),
    false,
    'Details folded',
  );
  await page.screenshot({ path: shot('02-step-open-dark.png') });
  const rowTop = () =>
    page
      .locator(`.st[data-step="${steps[0].id}"] .st-row`)
      .evaluate((n) => n.getBoundingClientRect().top);
  await page.locator('.act.p').scrollIntoViewIfNeeded();
  const before = await rowTop();
  await page.locator('.act.p').click();
  assert.equal(Math.round(await rowTop()), Math.round(before), 'and the page does not jump');
  assert.match(await statusOf(page, steps[0].id), /pass/);
  assert.equal(await openStepId(page), steps[0].id, 'a pass stays on the step');
  assert.equal(await page.locator('.act.p').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#answered').innerText(), /Your answer: Works/);
  await page.screenshot({ path: shot('03-after-works-dark.png') });
  await page.locator('#next').click();
  const second = (await expected(page, MODEL, DRAFT)).view;
  assert.equal(
    await openStepId(page),
    second.steps[nextOpen(second, 0)].step.id,
    'Next opens the next open step',
  );
  await page.keyboard.press('1');
  const secondId = await openStepId(page);
  assert.match(await statusOf(page, secondId), /pass/);
  assert.equal(await openStepId(page), secondId, 'the key 1 stays on the step too');
  await page.keyboard.press('n');
  assert.notEqual(await openStepId(page), secondId, 'the key N opens the next step');
  await sameAsRules(page, MODEL, DRAFT, 'after two passes');
  log('a pass by click and by the key 1 stays on its step; Next and the key N open the next one');

  // the same answer again takes it back
  await goToStep(page, steps[0].id);
  await page.keyboard.press('1');
  assert.doesNotMatch(await statusOf(page, steps[0].id), /pass/, 'the same answer takes it back');
  await page.keyboard.press('1');
  assert.match(await statusOf(page, steps[0].id), /pass/);

  // a fail needs a note, and blocks the steps that depend on it
  const failing =
    steps.find(
      (step, i) => i > 1 && dependentsOf(DRAFT, step.id).length > 0 && !step.after.length,
    ) ?? steps.find((step, i) => i > 1 && dependentsOf(DRAFT, step.id).length > 0);
  assert.ok(failing, 'the draft has a step other steps depend on');
  const chain = dependentsOf(DRAFT, failing.id);
  const free =
    steps.find(
      (step, i) =>
        i > 1 && step.id !== failing.id && !chain.includes(step.id) && !step.after.length,
    ) ?? steps.find((step, i) => i > 1 && step.id !== failing.id && !chain.includes(step.id));
  await goToStep(page, failing.id);
  await page.keyboard.press('2');
  assert.equal(await page.locator('#problem').isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'note');
  assert.equal(await page.locator('#note').inputValue(), '', 'the digit stays out of the note');
  await page.locator('#next').click();
  assert.match(await page.locator('#notice-text').innerText(), /is not stored yet/);
  assert.equal(await openStepId(page), failing.id, 'a fail without a note keeps its step open');
  let local = await kept(page);
  const draftRun = Object.keys(local.runs).find((id) => local.runs[id].section === DRAFT.id);
  assert.equal(local.runs[draftRun].steps[failing.id], undefined, 'no fail without a note');
  assert.equal(local.ui.drafts[failing.id].s, 'fail', 'the unfinished answer is kept as a draft');
  await page.screenshot({ path: shot('04-fail-needs-note-dark.png') });
  await page.locator('#note').fill('The list shows four items where five came in.');
  await blur(page);
  local = await kept(page);
  assert.equal(local.runs[draftRun].steps[failing.id].s, 'fail');
  for (const id of chain) assert.match(await statusOf(page, id), /blocked/, `${id} waits`);
  assert.doesNotMatch(await statusOf(page, free.id), /blocked/);
  await sameAsRules(page, MODEL, DRAFT, 'after the fail');
  await goToStep(page, chain[0]);
  assert.match(await page.locator('.block').innerText(), /Waits for step \d+.*which fails/);
  assert.equal(await page.locator('.act.p').isDisabled(), true);
  await page.keyboard.press('1');
  assert.equal(
    (await kept(page)).runs[draftRun].steps[chain[0]],
    undefined,
    'a step that waits takes no answer',
  );
  await page.screenshot({ path: shot('05-blocked-chain-dark.png') });
  log(
    `step ${failing.id} failed with a note; ${chain.length} steps wait for it, ${free.id} does not`,
  );

  // a skip needs a reason
  await goToStep(page, free.id);
  await page.keyboard.press('3');
  assert.match(await page.locator('#problem').innerText(), /A skip needs a reason/);
  await page.locator('#note').fill('Not at hand on this PC today.');
  await page.keyboard.press('Control+Enter');
  local = await kept(page);
  assert.equal(local.runs[draftRun].steps[free.id].s, 'skip');
  assert.equal(await openStepId(page), free.id, 'Ctrl+Enter stores the note and stays');
  await sameAsRules(page, MODEL, DRAFT, 'after the skip');
  log(`step ${free.id} skipped: the key 3 asks for a reason, Ctrl+Enter stores it`);

  // the header, "Waiting for you" and "What changed" know the fail
  assert.equal(await stateOf(page, DRAFT), 'Fixes needed');
  await openFold(page, 'waiting');
  assert.match(await page.locator('#waiting .todo li.f').first().innerText(), /fails/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: shot('06-waiting-fixes-dark.png') });
  const due = retestList((await expected(page, MODEL, DRAFT)).hub);
  assert.equal(await againRows(page), due.length, 'what changed lists every step due again');
  assert.ok(due.some((item) => item.step.id === failing.id));
  await noOverflow(page, 'what changed');

  // the results file while the fail stands: record.mjs opens a fix item from it
  const save = async (name) => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#download').click(),
    ]);
    await download.saveAs(shot(name));
    const file = JSON.parse(readFileSync(shot(name), 'utf8'));
    assert.deepEqual(validateResultsFile(file), []);
    return file;
  };
  const early = await save('results-with-fail.json');
  const place = scratchCheckout('disk');
  let recorded = await record({ exported: early, ...place, commits: () => [] });
  assert.deepEqual(recorded.problems, []);
  let ledger = readLedger(place.root, DRAFT.id);
  assert.deepEqual(validateLedger(ledger), []);
  assert.deepEqual(ledger.runs.at(-1).steps, answersOf(early.runs.find((r) => r.id === draftRun)));
  assert.deepEqual(
    ledger.fixes.filter((item) => !item.closedOn).map((item) => item.step),
    [failing.id],
  );
  assert.match(recorded.fixItems.map((item) => item.text).join('\n'), new RegExp(failing.id));
  log('record.mjs on the results file: the answers as ledger rows, one fix item for the fail');

  // reload: the same step is open, the folds as he left them
  await goToStep(page, chain[0]);
  const folded = AGAIN;
  await collapse(rowOf(page, folded));
  await page.reload();
  assert.equal(await openStepId(page), chain[0], 'reopens on the step he left');
  assert.equal(await isExpanded(rowOf(page, folded)), false, 'a folded section stays folded');
  assert.match(await statusOf(page, failing.id), /fail/);
  assert.match(await statusOf(page, steps[0].id), /pass/);
  assert.match(await statusOf(page, free.id), /skip/);
  await sameAsRules(page, MODEL, DRAFT, 'after the reload');
  log('reload: the step he left is open again, with the answers and the folds');

  // the fail passes, the chain comes back, every step gets an answer: a draft is not approved
  await goToStep(page, failing.id);
  assert.equal(
    await page.locator('#note').inputValue(),
    'The list shows four items where five came in.',
  );
  await page.locator('.act.p').click();
  for (const id of chain) assert.doesNotMatch(await statusOf(page, id), /blocked/);
  const passed = await passAllOpen(page, DRAFT);
  const done = await sameAsRules(page, MODEL, DRAFT, 'with every step answered');
  assert.equal(done.approve, 'draft');
  assert.equal(await page.locator('#approve').count(), 0, 'a draft offers no approval');
  assert.match(
    await sectionBox(page, DRAFT).locator('.done').innerText(),
    /This list is a draft\..*can only be approved once its list is final/s,
  );
  await page.screenshot({ path: shot('07-draft-not-approved-dark.png') });
  log(
    `${passed} more steps passed by key; all ${steps.length} answered; the draft refuses an approval`,
  );

  // an approved section, approved again on this build once its open steps are answered
  await collapse(rowOf(page, DRAFT));
  await openSection(page, AGAIN);
  const beforeAgain = await sameAsRules(page, MODEL, AGAIN, AGAIN.id);
  assert.equal(await page.locator('#approve').count(), 0, 'nothing to approve before an answer');
  if (beforeAgain.counts.owed > 0)
    assert.match(await statusOf(page, beforeAgain.steps[beforeAgain.next].step.id), /owed/);
  await page.screenshot({ path: shot('08-approved-section-owed-dark.png') });
  const again = await passAllOpen(page, AGAIN);
  const ready = await sameAsRules(page, MODEL, AGAIN, 'with its open steps answered');
  assert.equal(ready.approve, 'offered');
  assert.equal(await page.locator('#approve').isVisible(), true);
  await page.locator('#approve').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot('09-approve-offered-dark.png') });
  await page.locator('#approve').click();
  await page.locator('#approve-yes').click();
  local = await kept(page);
  const againRun = Object.keys(local.runs).find((id) => local.runs[id].section === AGAIN.id);
  assert.equal(local.runs[againRun].verdict, 'approved');
  assert.equal(local.runs[againRun].build, MODEL.facts.commit);
  assert.deepEqual(
    validateRunDoc(
      Object.fromEntries(Object.entries(local.runs[againRun]).filter(([key]) => key !== 'steps')),
    ),
    [],
  );
  for (const doc of Object.values(local.runs[againRun].steps))
    assert.deepEqual(validateStepDoc(doc), []);
  assert.match(
    await sectionBox(page, AGAIN).locator('.done').innerText(),
    new RegExp(`${AGAIN.title} approved on ${MODEL.facts.commit}`),
  );
  log(
    `${AGAIN.title}: ${again} open steps passed, approval offered, confirmed, on ${MODEL.facts.commit}`,
  );

  // the results file out, into the ledgers, and back into an emptied browser
  const file = await save('results.json');
  const resultsPath = shot('results.json');
  assert.deepEqual(file.runs.map((run) => run.id).sort(), [draftRun, againRun].sort());
  recorded = await record({ exported: file, ...place, commits: () => [] });
  assert.deepEqual(recorded.problems, []);
  for (const run of file.runs) {
    ledger = readLedger(place.root, run.section);
    assert.deepEqual(validateLedger(ledger), []);
    const row = ledger.runs.find((entry) => entry.id === run.id);
    assert.deepEqual(row.steps, answersOf(run), `${run.id}: every answer is a ledger row`);
    assert.equal(row.build, MODEL.facts.commit);
  }
  ledger = readLedger(place.root, AGAIN.id);
  const verdict = ledger.verdicts.at(-1);
  assert.deepEqual(
    [verdict.via, verdict.run, verdict.build],
    ['page', againRun, MODEL.facts.commit],
  );
  assert.deepEqual(
    [...verdict.passed, ...verdict.skipped, ...verdict.notRun].sort(),
    stepsOf(AGAIN)
      .map((step) => step.id)
      .sort(),
    'the verdict accounts for every step',
  );
  // the pass of the failed step was given on the build it failed on: its fix item stays open
  assert.deepEqual(
    readLedger(place.root, DRAFT.id).fixes.map((item) => [item.step, item.closedOn]),
    [[failing.id, null]],
  );
  assert.deepEqual(
    recorded.verdicts.map((item) => item.section),
    [AGAIN.id],
  );
  log('record.mjs on the final results: both runs as rows, the verdict, the fix item still open');

  await page.locator('#file-in').setInputFiles(resultsPath);
  await page.waitForFunction(() =>
    /Nothing new/.test(document.getElementById('notice-text').textContent),
  );
  {
    const fresh = await open(PAGE_URL);
    assert.equal(await stateOf(fresh.page, DRAFT), 'Not ready');
    await fresh.page.locator('#file-in').setInputFiles(resultsPath);
    await fresh.page.waitForFunction(() =>
      /Loaded 2 runs/.test(document.getElementById('notice-text').textContent),
    );
    assert.equal(await stateOf(fresh.page, DRAFT), 'In test');
    assert.deepEqual((await kept(fresh.page)).runs, (await kept(page)).runs);
    await fresh.page.locator('#file-in').setInputFiles({
      name: 'x.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"format":"other"}'),
    });
    await fresh.page.waitForFunction(() =>
      /not a results file/.test(document.getElementById('notice-text').textContent),
    );
    await fresh.context.close();
  }
  log('the results file loads into an emptied browser with every answer; a wrong file is refused');

  // history: the rounds of the ledgers, the runs of this page, and the earlier testing
  await page.locator('#notice-close').click();
  await openFold(page, 'history');
  const rounds = LIVE.reduce((n, section) => n + (section.ledger?.runs.length ?? 0), 0);
  assert.equal(await page.locator('#history .tbl tbody tr').count(), rounds + 2);
  for (const section of APPROVED) {
    const rows = page.locator('#history .tbl tbody tr', { hasText: section.title });
    assert.equal(await rows.count(), section.ledger.runs.length + (section === AGAIN ? 1 : 0));
  }
  // what was written from notes says so, and shows a day without a time of day
  const fromNotes = LIVE.flatMap((section) => section.ledger?.runs ?? []).filter(
    (run) => run.reconstructed,
  );
  assert.ok(fromNotes.length > 0, 'the backfilled rounds of the real ledgers are in this build');
  const marked = page.locator('#history .tbl tbody tr[data-reconstructed]');
  assert.equal(await marked.count(), fromNotes.length);
  for (const text of await marked.allInnerTexts()) {
    assert.match(text, /Reconstructed from notes/);
    assert.doesNotMatch(text, /\d\d:\d\d/, 'no time of day on a reconstructed round');
  }
  const unmarked = page.locator('#history .tbl tbody tr:not([data-reconstructed])');
  for (const text of await unmarked.allInnerTexts())
    assert.doesNotMatch(text, /Reconstructed from notes/);
  const earlier = earlierTesting(MODEL);
  assert.equal(earlier.length, ARCHIVED.length);
  assert.equal(await page.locator('#history details.old').count(), ARCHIVED.length);
  assert.deepEqual(
    await page
      .locator('#history details.old .t')
      .evaluateAll((nodes) => nodes.map((node) => node.firstChild.textContent)),
    earlier.map((entry) => entry.section.title),
    'earlier testing, newest first',
  );
  await page.screenshot({ path: shot('10-history-dark.png') });
  const withSteps = earlier.find((entry) => entry.steps.length > 0);
  if (withSteps) {
    const block = page.locator(`details.old[data-old="${withSteps.section.id}"]`);
    await block.locator('summary').click();
    assert.equal(await block.locator('li').count(), withSteps.steps.length);
    assert.match(
      await block.locator('.body').innerText(),
      new RegExp(withSteps.note.replaceAll('.', '\\.')),
    );
    assert.equal(await block.locator('button, input, textarea').count(), 0, 'read-only');
    assert.equal(
      /Reconstructed from notes/.test(await block.locator('.body').innerText()),
      withSteps.reconstructed,
    );
    await block.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot('11-earlier-testing-open-dark.png') });
  }
  const reported = earlier.find((entry) => entry.steps.length === 0);
  if (reported) {
    const block = page.locator(`details.old[data-old="${reported.section.id}"]`);
    await block.locator('summary').click();
    assert.match(await block.locator('.body').innerText(), /no list of steps was kept/);
  }
  // archived sections are nowhere else
  assert.deepEqual(
    await page
      .locator('[data-section-id]')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.sectionId)),
    LIVE.map((section) => section.id),
  );
  await againRows(page);
  const sectionsText = await page.locator('#sections').innerText();
  for (const section of ARCHIVED) assert.ok(!sectionsText.includes(section.title));
  await noLeftovers(page, 'after the runs');
  log(
    `history: ${rounds} recorded rounds, 2 runs of this page, ${ARCHIVED.length} of earlier testing, read-only`,
  );

  // a step written as lists: Do numbered, Check as bullets
  const listed = LIVE.flatMap((section) => stepsOf(section)).find(
    (step) => Array.isArray(step.do) || Array.isArray(step.expect),
  );
  if (listed) {
    await goToStep(page, listed.id);
    if (Array.isArray(listed.do))
      assert.equal(await page.locator('.st-body .how ol li').count(), listed.do.length);
    if (Array.isArray(listed.expect))
      assert.equal(await page.locator('.st-body .how ul li').count(), listed.expect.length);
    log(`${listed.id}: its lists show as a numbered list and bullets`);
  } else log('no section of this build writes a step as lists yet (A4 drives them)');

  // light, and narrow down to 360 wide
  await page.locator('#theme').click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: shot('12-home-light.png') });
  await goToStep(page, steps[0].id);
  await page.screenshot({ path: shot('13-step-light.png') });
  await openFold(page, 'history');
  await page.locator('#history').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot('14-history-light.png') });
  for (const [width, name] of [
    [640, 'beside'],
    [400, 'phone'],
    [360, 'small'],
  ]) {
    await page.setViewportSize({ width, height: 720 });
    await goToStep(page, steps[0].id);
    await noOverflow(page, `a step at ${width}`);
    await page.locator('.st-body').scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot(`15-${name}-step-light.png`) });
    await openFold(page, 'history');
    await noOverflow(page, `history at ${width}`);
    await page.locator('#theme').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await noOverflow(page, `home at ${width}, dark`);
    await page.screenshot({ path: shot(`16-${name}-home-dark.png`) });
    await page.locator('#theme').click();
  }
  await page.reload();
  assert.equal(
    await page.evaluate(() => document.documentElement.dataset.theme),
    'light',
    'the theme is remembered',
  );
  log('light and dark, 640, 400 and 360 wide: nothing scrolls sideways');
  await context.close();
}

// ---- A4. a step written as lists, and one reworded with was ------------------------------------
console.log('A4. a step written as lists, and an answer to an earlier wording listed in was');
{
  const model = structuredClone(MODEL);
  const section = model.sections.find((one) => one.id === DRAFT.id);
  const [first, second] = allSteps(section).map((entry) => entry.step);
  first.do = ['Open the first place.', 'Click the first **button**.', 'Wait for it.'];
  first.expect = ['One row per item.', 'Nothing else moves.'];
  const answeredRev = 'abcdefabcdef';
  second.was = [answeredRev];
  const mark = `id="${'test-hub-model'}">`;
  const from = HTML.indexOf(mark) + mark.length;
  const variant = join(scratch, 'lists.html');
  writeFileSync(
    variant,
    HTML.slice(0, from) + scriptJson(model) + HTML.slice(HTML.indexOf('</script>', from)),
  );
  const OLD = `${DRAFT.id}-20260101T000000`;
  const seeded = {
    runs: {
      [OLD]: {
        section: DRAFT.id,
        build: MODEL.facts.commit,
        app: MODEL.facts.app,
        pack: MODEL.facts.pack,
        startedAt: '2026-01-01T00:00:00Z',
        scope: 'all',
        verdict: null,
        approvedAt: null,
        steps: {
          [second.id]: {
            s: 'pass',
            c: '',
            t: '2026-01-01T00:05:00Z',
            rev: answeredRev,
            assets: [],
          },
        },
      },
    },
    pending: [],
    ui: {},
  };
  const seed = `if (!localStorage.getItem(${JSON.stringify(LOCAL_KEY)})) localStorage.setItem(${JSON.stringify(LOCAL_KEY)}, ${JSON.stringify(JSON.stringify(seeded))});`;
  const { context, page } = await open(pathToFileURL(variant).href, { init: seed, width: 1280 });
  await goToStep(page, first.id);
  const how = page.locator('.st-body .how');
  assert.deepEqual(
    await how.locator('ol li').evaluateAll((nodes) => nodes.map((n) => n.textContent)),
    ['Open the first place.', 'Click the first button.', 'Wait for it.'],
  );
  assert.equal(await how.locator('ol li .ui').innerText(), 'button', 'bold inside an item');
  assert.deepEqual(await how.locator('ul li').allInnerTexts(), [
    'One row per item.',
    'Nothing else moves.',
  ]);
  await page.screenshot({ path: shot('17-step-as-lists-dark.png') });
  assert.match(await statusOf(page, second.id), /pass/, 'an answer to a wording in was stands');
  await sameAsRules(page, model, section, 'with lists and was');
  await page.setViewportSize({ width: 360, height: 720 });
  await noOverflow(page, 'lists at 360');
  await context.close();
  log('lists render as a numbered list and bullets; an answer to a wording in was still counts');
}

// ---- A2. a first hand-over: one section of the build turned to `ready` --------------------------
console.log('A2. the same page with a section ready for its first test');
{
  const model = structuredClone(MODEL);
  const section = model.sections.find((one) => one.id === AGAIN.id);
  Object.assign(section, { state: 'ready', ledger: null, retest: [] });
  const mark = `id="${'test-hub-model'}">`;
  const from = HTML.indexOf(mark) + mark.length;
  const variant = join(scratch, 'ready.html');
  writeFileSync(
    variant,
    HTML.slice(0, from) + scriptJson(model) + HTML.slice(HTML.indexOf('</script>', from)),
  );
  assert.deepEqual(readModel(readFileSync(variant, 'utf8')), model);

  const { context, page } = await open(pathToFileURL(variant).href, { scheme: 'light' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), undefined);
  assert.equal(await stateOf(page, section), 'Ready to test');
  await page.screenshot({ path: shot('19-ready-home-system-light.png') });
  await openSection(page, section);
  const first = await sameAsRules(page, model, section, 'ready');
  assert.ok(first.counts.proven > 0, 'his steps leave the ones checked by tests to their tests');
  assert.equal(await page.locator('#approve').count(), 0);
  const answered = await passAllOpen(page, section);
  const view = await sameAsRules(page, model, section, 'his steps answered');
  assert.equal(view.approve, 'offered');
  assert.match(
    await sectionBox(page, section).locator('.done').innerText(),
    /Not run by you: step .*\(checked by tests\)/,
  );
  await page.locator('#approve').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot('20-ready-approve-offered-light.png') });
  await page.locator('#approve').click();
  assert.equal(await page.locator('#approve-yes').isVisible(), true);
  await page.locator('#approve-no').click();
  assert.equal((await sameAsRules(page, model, section, 'not yet')).approve, 'offered');
  await page.locator('#approve').click();
  await page.locator('#approve-yes').click();
  const local = await kept(page);
  const [runId] = Object.keys(local.runs);
  assert.equal(local.runs[runId].verdict, 'approved');
  assert.equal(local.runs[runId].scope, 'mine');
  assert.equal(Object.keys(local.runs[runId].steps).length, answered);
  assert.equal(await stateOf(page, section), 'Approved');
  await page.screenshot({ path: shot('21-ready-approved-light.png') });

  // record.mjs: the recheck steps the run left out count as proven
  const place = scratchCheckout('ready');
  const sectionFile = join(place.root, PATHS.sections, `${section.id}.json`);
  const raw = JSON.parse(readFileSync(sectionFile, 'utf8'));
  writeFileSync(sectionFile, JSON.stringify({ ...raw, state: 'ready' }));
  rmSync(join(place.root, PATHS.results, `${section.id}.json`));
  const file = {
    format: 'quadrion-test-hub-results/1',
    savedAt: '2026-11-30T00:00:00Z',
    source: 'page',
    runs: [{ id: runId, ...local.runs[runId] }],
  };
  const recorded = await record({ exported: file, ...place, commits: () => [] });
  assert.deepEqual(recorded.problems, []);
  const ledger = readLedger(place.root, section.id);
  assert.deepEqual(ledger.runs[0].steps, answersOf(local.runs[runId]));
  assert.equal(ledger.verdicts[0].passed.length, stepsOf(section).length);
  assert.equal(JSON.parse(readFileSync(sectionFile, 'utf8')).state, 'approved');
  log(
    `${section.title} as ready: ${answered} of ${stepsOf(section).length} steps are his; approved; record.mjs counts the rest as proven`,
  );
  await context.close();
}

// ---- B. inside a runtime: a stand-in for window.claude ------------------------------------------
const fakeRuntime = (options) => {
  const o = JSON.parse(options);
  const load = () => JSON.parse(localStorage.getItem('fake-db') ?? '{}');
  const keep = (docs) => localStorage.setItem('fake-db', JSON.stringify(docs));
  let failures = o.failWrites ?? 0;
  window.__writes = [];
  window.__asked = [];
  const fail = (code) => Promise.reject({ code, message: code });
  const docRef = (path) => ({
    id: path.split('/').at(-1),
    path,
    set(data) {
      if (failures > 0) return (failures--, fail(o.failCode ?? 'quota_exceeded'));
      const docs = load();
      docs[path] = JSON.parse(JSON.stringify(data));
      keep(docs);
      window.__writes.push(['set', path]);
      return Promise.resolve();
    },
    delete() {
      keep(Object.fromEntries(Object.entries(load()).filter(([key]) => key !== path)));
      window.__writes.push(['delete', path]);
      return Promise.resolve();
    },
  });
  const collection = (path) => {
    if (path.split('/').length % 2 === 0)
      throw new TypeError('a collection path has an odd number of segments');
    const query = {
      path,
      limit: () => query,
      doc: (id) => docRef(`${path}/${id}`),
      get() {
        if (o.readFails) return fail('unavailable');
        const depth = path.split('/').length + 1;
        const docs = Object.entries(load())
          .filter(([key]) => key.startsWith(`${path}/`) && key.split('/').length === depth)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, data]) => ({
            id: key.split('/').at(-1),
            exists: true,
            data: () => Object.freeze(data),
          }));
        return Promise.resolve({ docs, size: docs.length, empty: docs.length === 0 });
      },
    };
    return query;
  };
  const caps = {
    db:
      o.db === false
        ? null
        : Object.freeze({
            collection,
            doc: (path) => {
              if (path.split('/').length % 2) throw new TypeError('odd');
              return docRef(path);
            },
          }),
    assets: o.assets
      ? Object.freeze({
          upload: (blob) =>
            Promise.resolve({
              id: 'a'.repeat(31) + String(window.__writes.length % 10),
              url: 'x',
              sizeBytes: blob.size,
              contentType: blob.type,
            }),
        })
      : null,
    downloads: o.downloads
      ? Object.freeze({
          save: (request) => {
            window.__saved = request;
            return Promise.resolve({ status: 'saved' });
          },
        })
      : null,
  };
  window.claude = {
    use: (name) => {
      window.__asked.push(name);
      return new Promise((done) => setTimeout(() => done(caps[name] ?? null), 30));
    },
  };
};
const withRuntime = (o) => `(${fakeRuntime.toString()})(${JSON.stringify(JSON.stringify(o))})`;
const online = (page) =>
  page.waitForFunction(() => document.getElementById('save').dataset.mode === 'online');
const stored = (page) =>
  page.waitForFunction(() => /^Stored/.test(document.getElementById('save-text').textContent));
const fakeDb = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('fake-db') ?? '{}'));

console.log('B. with a runtime: the store, screenshots, downloads');
{
  const steps = stepsOf(DRAFT);
  const [one, two] = steps;
  const { context, page } = await open(PAGE_URL, {
    init: withRuntime({ assets: true, downloads: true, failWrites: 1 }),
  });
  await online(page);
  assert.equal(await page.locator('#download').isVisible(), true);
  await goToStep(page, one.id);
  assert.equal(await page.locator('#attach').isVisible(), true);
  await page.locator('.act.p').click(); // the first write fails
  await page.waitForFunction(() => document.getElementById('save').dataset.mode === 'error');
  assert.match(
    await page.locator('#save-text').innerText(),
    /The store is full\. 2 changes kept in this browser/,
  );
  assert.equal(await page.locator('#retry').isVisible(), true);
  let local = await kept(page);
  const runId = Object.keys(local.runs)[0];
  assert.equal(local.runs[runId].steps[one.id].s, 'pass', 'the answer is kept locally');
  assert.equal(local.pending.length, 2);
  assert.deepEqual(await fakeDb(page), {});
  await page.screenshot({ path: shot('22-store-write-failed-dark.png') });
  await page.reload(); // still pending after a reload; the stand-in fails once per load
  await page.waitForFunction(() => document.getElementById('save').dataset.mode === 'error');
  assert.equal((await kept(page)).pending.length, 2);
  await page.locator('#retry').click();
  await stored(page);
  let docs = await fakeDb(page);
  assert.deepEqual(Object.keys(docs).sort(), [
    `${STORE.runs}/${runId}`,
    `${STORE.steps(runId)}/${one.id}`,
  ]);
  assert.deepEqual(validateRunDoc(docs[`${STORE.runs}/${runId}`]), []);
  assert.deepEqual(validateStepDoc(docs[`${STORE.steps(runId)}/${one.id}`]), []);
  assert.equal((await kept(page)).pending.length, 0);
  log('a failed write shows, the answer stays in this browser, and it is stored after Try again');

  // a screenshot on a step, a fail, then taking the answer back removes the document
  await goToStep(page, two.id);
  await page.locator('#attach-in').setInputFiles({
    name: 's.png',
    mimeType: 'image/png',
    buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
  });
  await page.waitForFunction(() => document.querySelectorAll('.shot').length === 1);
  await page.locator('#attach-in').setInputFiles({
    name: 's.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  });
  await page.waitForFunction(() =>
    /Only pictures/.test(document.getElementById('notice-text').textContent),
  );
  await blur(page);
  await page.keyboard.press('2');
  await page.locator('#note').fill('It shows the wrong version.');
  await blur(page);
  await stored(page);
  docs = await fakeDb(page);
  const failed = docs[`${STORE.steps(runId)}/${two.id}`];
  assert.equal(failed.s, 'fail');
  assert.equal(failed.assets.length, 1);
  assert.deepEqual(validateStepDoc(failed), []);
  await page.screenshot({ path: shot('23-store-fail-with-screenshot-dark.png') });

  // record.mjs on the documents of the store, as a session lists them
  const listing = { format: STORE.exportFormat, collections: {} };
  for (const [path, data] of Object.entries(docs)) {
    const parts = path.split('/');
    const name = parts.slice(0, -1).join('/');
    (listing.collections[name] ??= []).push({ id: parts.at(-1), data });
  }
  const place = scratchCheckout('store');
  const recorded = await record({ exported: listing, ...place, commits: () => [] });
  assert.deepEqual(recorded.problems, []);
  const ledger = readLedger(place.root, DRAFT.id);
  assert.deepEqual(validateLedger(ledger), []);
  assert.deepEqual(ledger.runs.at(-1).steps, {
    [one.id]: (({ s, t, rev }) => ({ s, t, rev }))(docs[`${STORE.steps(runId)}/${one.id}`]),
    [two.id]: (({ s, t, rev }) => ({ s, t, rev }))(failed),
  });
  assert.deepEqual(
    ledger.fixes.map((item) => item.step),
    [two.id],
  );
  assert.ok(!JSON.stringify(ledger).includes('wrong version'), 'no note in the ledger');
  assert.match(
    readFileSync(join(place.privateDir, 'runs', `${runId}.json`), 'utf8'),
    /It shows the wrong version\./,
  );
  log(
    'record.mjs on the store: the answers as ledger rows, the note and the screenshot id private',
  );

  await page.locator('.act.f').click(); // take it back
  await page.waitForFunction(
    (path) => !(path in JSON.parse(localStorage.getItem('fake-db'))),
    `${STORE.steps(runId)}/${two.id}`,
  );
  log('a text file is refused as a screenshot; taking an answer back deletes its document');

  // another device answered meanwhile: the store's later answer shows after a reload
  await page.evaluate(
    (path) => {
      const all = JSON.parse(localStorage.getItem('fake-db'));
      all[path] = {
        s: 'skip',
        c: 'Answered elsewhere.',
        t: '2030-01-01T00:00:00Z',
        rev: all[path].rev,
        assets: [],
      };
      localStorage.setItem('fake-db', JSON.stringify(all));
    },
    `${STORE.steps(runId)}/${one.id}`,
  );
  await page.reload();
  await online(page);
  assert.match(await statusOf(page, one.id), /skip/);
  await page.locator('#download').click();
  const saved = await page.evaluate(() => window.__saved);
  assert.match(saved.filename, /^test-hub-results-\d{4}-\d{2}-\d{2}\.json$/);
  assert.deepEqual(validateResultsFile(JSON.parse(saved.data)), []);
  const asked = await page.evaluate(() => [...new Set(window.__asked)].sort());
  assert.deepEqual(asked, [...CAPABILITIES].sort(), 'the capabilities the page asks for');
  log(
    `the store wins over an older local copy; downloads go through the capability; asked for: ${asked.join(', ')}`,
  );
  await context.close();
}

console.log('B2. a runtime without assets or downloads, and one whose store cannot be read');
{
  const [one] = stepsOf(DRAFT);
  const { context, page } = await open(PAGE_URL, { init: withRuntime({}) });
  await online(page);
  assert.equal(await page.locator('#download').isVisible(), false);
  await openFold(page, 'history');
  assert.equal(await page.locator('#load').isVisible(), true);
  assert.equal(await page.locator('#download-2').isVisible(), false);
  await goToStep(page, one.id);
  assert.equal(await page.locator('#attach').count(), 0);
  assert.doesNotMatch(await page.locator('.keys').innerText(), /screenshot/);
  await context.close();

  const off = await open(PAGE_URL, { init: withRuntime({ readFails: true }) });
  await off.page.waitForFunction(() => document.getElementById('save').dataset.mode === 'error');
  assert.match(await off.page.locator('#save-text').innerText(), /cannot be reached yet/);
  await goToStep(off.page, one.id);
  await off.page.locator('.act.p').click();
  assert.equal((await kept(off.page)).pending.length, 2);
  await off.context.close();

  const none = await open(PAGE_URL, { init: withRuntime({ db: false }) });
  await none.page.waitForFunction(() => document.getElementById('save').dataset.mode === 'local');
  assert.match(await none.page.locator('#save-text').innerText(), /No store in this view/);
  await none.context.close();
  log('controls hidden without the capabilities; an unreachable store keeps answers pending');
}

// ---- B3. two windows on one store: an approval elsewhere, unsound documents ---------------------
console.log('B3. a window left open while the run was approved elsewhere');
{
  const [one, two, three] = stepsOf(DRAFT);
  const { context, page } = await open(PAGE_URL, {
    init: withRuntime({ assets: true, downloads: true }),
  });
  await online(page);
  await goToStep(page, one.id);
  await page.keyboard.press('1');
  await stored(page);
  const [runId] = Object.keys((await kept(page)).runs);
  const runPath = `${STORE.runs}/${runId}`;
  const setDoc = (path, change) =>
    page.evaluate(
      ([key, patch]) => {
        const all = JSON.parse(localStorage.getItem('fake-db'));
        all[key] = { ...(all[key] ?? {}), ...patch };
        localStorage.setItem('fake-db', JSON.stringify(all));
      },
      [path, change],
    );
  const justNow = () => new Date(Date.now() - 2000).toISOString().replace(/\.\d+Z$/, 'Z');
  const noticeText = () => page.locator('#notice-text').innerText();

  // another window approves the run; this one still holds it as open and takes an answer
  const approvedAt = justNow();
  await setDoc(runPath, { verdict: 'approved', approvedAt });
  assert.equal((await kept(page)).runs[runId].verdict, null, 'this window does not know yet');
  await goToStep(page, two.id);
  await page.keyboard.press('1');
  await page.waitForFunction(
    ([id, step]) =>
      Object.keys(JSON.parse(localStorage.getItem('fake-db') ?? '{}')).some(
        (key) => !key.startsWith(`runs/${id}`) && key.endsWith(`/steps/${step}`),
      ),
    [runId, two.id],
  );
  let docs = await fakeDb(page);
  assert.deepEqual(
    { verdict: docs[runPath].verdict, approvedAt: docs[runPath].approvedAt },
    { verdict: 'approved', approvedAt },
    'the stored approval was not written over',
  );
  assert.equal(
    `${STORE.steps(runId)}/${two.id}` in docs,
    false,
    'no answer went into the approved run',
  );
  const newRunId = Object.keys(docs)
    .filter((key) => key.split('/').length === 2 && key !== runPath)
    .map((key) => key.split('/')[1])[0];
  assert.ok(newRunId, 'the answer started a new run');
  assert.deepEqual(validateRunDoc(docs[`${STORE.runs}/${newRunId}`]), []);
  assert.equal(docs[`${STORE.runs}/${newRunId}`].verdict, null);
  assert.equal(docs[`${STORE.steps(newRunId)}/${two.id}`].s, 'pass');
  let local = await kept(page);
  assert.equal(local.runs[runId].verdict, 'approved', 'this window took the approval over');
  assert.deepEqual(Object.keys(local.runs[newRunId].steps), [two.id]);
  assert.equal(activeRunId(local.runs, DRAFT.id, MODEL.facts.commit), newRunId);
  assert.match(await noticeText(), /approved from another window meanwhile\. 1 answer/);
  await sameAsRules(page, MODEL, DRAFT, 'after the approval elsewhere');
  await page.screenshot({ path: shot('24-approved-elsewhere-dark.png') });
  log('an answer against a run approved elsewhere started a new run; the approval stands');

  // the same for a run document: the scope switch of a stale window does not undo an approval
  const secondAt = justNow();
  await setDoc(`${STORE.runs}/${newRunId}`, { verdict: 'approved', approvedAt: secondAt });
  const scopeBefore = (await fakeDb(page))[`${STORE.runs}/${newRunId}`].scope;
  await sectionBox(page, DRAFT)
    .locator(`[data-scope="${scopeBefore === 'mine' ? 'all' : 'mine'}"]`)
    .click();
  await page.waitForFunction(
    ([key, id]) => JSON.parse(localStorage.getItem(key)).runs[id].verdict === 'approved',
    [LOCAL_KEY, newRunId],
  );
  docs = await fakeDb(page);
  assert.deepEqual(
    (({ verdict, approvedAt: at, scope }) => ({ verdict, at, scope }))(
      docs[`${STORE.runs}/${newRunId}`],
    ),
    { verdict: 'approved', at: secondAt, scope: scopeBefore },
    'an open run document was not written over the stored approval',
  );
  assert.equal((await kept(page)).pending.length, 0);
  log('a run document of a stale window never replaces a stored approval');

  // coming back to the window reads the store again: an answer given elsewhere shows at once
  const thirdRun = `${DRAFT.id}-20300101T000000`;
  await setDoc(`${STORE.runs}/${thirdRun}`, {
    ...docs[`${STORE.runs}/${newRunId}`],
    startedAt: '2030-01-01T00:00:00Z',
    verdict: null,
    approvedAt: null,
  });
  await setDoc(`${STORE.steps(thirdRun)}/${three.id}`, {
    s: 'skip',
    c: 'Answered in the other window.',
    t: '2030-01-01T00:01:00Z',
    rev: three.rev,
    assets: [],
  });
  assert.doesNotMatch(await statusOf(page, three.id), /skip/);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(
    (id) => /skip/.test(document.querySelector(`.st[data-step="${id}"]`)?.className ?? ''),
    three.id,
  );
  log('the store is read again when the window comes back to the front');

  // a stored document that does not hold the contract: counted, said, and this browser's copy kept
  await page.locator('#notice-close').click();
  await setDoc(runPath, { build: 'not a commit' });
  await setDoc(`${STORE.steps(thirdRun)}/${three.id}`, { s: 'fail', c: '' });
  local = await kept(page);
  const before = { run: local.runs[runId], answer: local.runs[thirdRun].steps[three.id] };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() =>
    /did not hold the contract/.test(document.getElementById('notice-text').textContent),
  );
  assert.match(await noticeText(), /^3 stored documents of the store did not hold the contract/);
  local = await kept(page);
  assert.deepEqual(local.runs[runId], before.run, "this browser's copy of the unsound run is kept");
  assert.deepEqual(local.runs[thirdRun].steps[three.id], before.answer);
  assert.equal((await fakeDb(page))[runPath].build, 'not a commit', 'nothing was written over it');
  await page.screenshot({ path: shot('25-unsound-documents-dark.png') });
  log('3 stored documents left out with a notice; what this browser held of them is kept');
  await context.close();
}

// ---- A3. an answer from an older build ----------------------------------------------------------
console.log('A3. a fail from an older build, and markup in a title, a note and a results file');
{
  const [one, two] = stepsOf(DRAFT);
  const OLD = `${DRAFT.id}-20260101T000000`;
  const seeded = {
    runs: {
      [OLD]: {
        section: DRAFT.id,
        build: 'aaaaaaa01',
        app: MODEL.facts.app,
        pack: MODEL.facts.pack,
        startedAt: '2026-01-01T00:00:00Z',
        scope: 'mine',
        verdict: null,
        approvedAt: null,
        steps: {
          [one.id]: {
            s: 'fail',
            c: 'It failed on the old build.',
            t: '2026-01-01T00:05:00Z',
            rev: one.rev,
            assets: [],
          },
        },
      },
    },
    pending: [],
    ui: {},
  };
  const seed = `if (!localStorage.getItem(${JSON.stringify(LOCAL_KEY)})) localStorage.setItem(${JSON.stringify(LOCAL_KEY)}, ${JSON.stringify(JSON.stringify(seeded))});`;
  const { context, page } = await open(PAGE_URL, { init: seed });
  await goToStep(page, one.id);
  assert.match(await statusOf(page, one.id), /fail/, 'the list still shows the old result');
  assert.equal(await (await noteOf(page)).inputValue(), '', 'the step starts empty');
  await page.locator('#note').fill('Is it still like that?');
  await goToStep(page, two.id);
  let local = await kept(page);
  assert.deepEqual(Object.keys(local.runs), [OLD], 'a note alone recorded nothing on this build');
  assert.equal(local.runs[OLD].steps[one.id].c, 'It failed on the old build.');
  // the note waits as a draft; with an answer it is an answer of this build, in a run of its own
  await goToStep(page, one.id);
  assert.equal(await page.locator('#note').inputValue(), 'Is it still like that?');
  await blur(page);
  await page.keyboard.press('2');
  await goToStep(page, two.id);
  local = await kept(page);
  const fresh = Object.keys(local.runs).find((id) => id !== OLD);
  assert.ok(fresh, 'the answer started a run on this build');
  assert.equal(local.runs[fresh].build, MODEL.facts.commit);
  assert.deepEqual((({ s, c }) => ({ s, c }))(local.runs[fresh].steps[one.id]), {
    s: 'fail',
    c: 'Is it still like that?',
  });
  await sameAsRules(page, MODEL, DRAFT, 'after the answer on this build');
  await context.close();
  log('a note typed under a fail of an older build records nothing; an answer starts a new run');

  // markup in a title, in a note and in a results file is text, never an element
  const HOSTILE = '<img src=x onerror="window.__ran = 1"><b>bold</b>';
  const model = structuredClone(MODEL);
  const section = model.sections.find((entry) => entry.id === DRAFT.id);
  const [first, second, third] = allSteps(section).map((entry) => entry.step);
  first.title = `${HOSTILE} in a title`;
  section.title = `${section.title} ${HOSTILE}`;
  const mark = `id="${'test-hub-model'}">`;
  const from = HTML.indexOf(mark) + mark.length;
  const variant = join(scratch, 'markup.html');
  writeFileSync(
    variant,
    HTML.slice(0, from) + scriptJson(model) + HTML.slice(HTML.indexOf('</script>', from)),
  );
  assert.deepEqual(readModel(readFileSync(variant, 'utf8')), model);
  const hostile = await open(pathToFileURL(variant).href);
  const plainText = async (what) => {
    assert.equal(await hostile.page.evaluate(() => window.__ran), undefined, `${what}: it ran`);
    const made = await hostile.page.evaluate(
      () =>
        document.querySelectorAll('img, [onerror]').length +
        [...document.querySelectorAll('b')].filter((node) => node.textContent === 'bold').length,
    );
    assert.equal(made, 0, `${what}: markup became an element`);
  };
  await plainText('the home');
  assert.match(await hostile.page.locator('#hub').innerText(), /<img src=x onerror=/);
  await goToStep(hostile.page, first.id);
  assert.match(
    await hostile.page.locator('.st-row[aria-expanded="true"]').innerText(),
    /<img src=x onerror=.* in a title/,
  );
  await plainText('the step');
  // a note, on a fail, shows on the overview and in Retest
  await hostile.page.keyboard.press('2');
  await hostile.page.locator('#note').fill(`${HOSTILE} in a note`);
  await goToStep(hostile.page, second.id);
  await openFold(hostile.page, 'waiting');
  await againRows(hostile.page);
  await openFold(hostile.page, 'history');
  await plainText('a note');
  assert.match(await hostile.page.locator('#waiting').innerText(), /<b>bold<\/b> in a note/);
  // a results file from somewhere else, with markup in the note and in the answer
  const fileRun = `${section.id}-20300101T000000`;
  const results = {
    format: 'quadrion-test-hub-results/1',
    savedAt: '2030-01-01T01:00:00Z',
    source: 'page',
    runs: [
      {
        id: fileRun,
        section: section.id,
        build: model.facts.commit,
        app: model.facts.app,
        pack: model.facts.pack,
        startedAt: '2030-01-01T00:00:00Z',
        scope: 'mine',
        verdict: null,
        approvedAt: null,
        steps: {
          [third.id]: {
            s: 'fail',
            c: `${HOSTILE} in a results file`,
            a: `${HOSTILE} as an answer`,
            t: '2030-01-01T00:10:00Z',
            rev: third.rev,
            assets: [],
          },
        },
      },
    ],
  };
  assert.deepEqual(validateResultsFile(results), []);
  await hostile.page.locator('#file-in').setInputFiles({
    name: 'results.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(results)),
  });
  await hostile.page.waitForFunction(() =>
    /Loaded 1 run/.test(document.getElementById('notice-text').textContent),
  );
  await againRows(hostile.page);
  await openFold(hostile.page, 'history');
  await plainText('a results file');
  assert.match(
    await hostile.page.locator('#sections').innerText(),
    /<b>bold<\/b> in a results file/,
  );
  await goToStep(hostile.page, third.id);
  assert.match(await hostile.page.locator('#note').inputValue(), /in a results file$/);
  await plainText('the step of a loaded answer');
  await hostile.page.screenshot({ path: shot('26-markup-is-text-dark.png') });
  await hostile.context.close();
  log('markup in a title, a note and a results file shows as text and runs nothing');
}

// ---- C. the page as it lies in the repository, not built ----------------------------------------
{
  const before = errors.length;
  const { context, page } = await open(pathToFileURL(join(here, 'page.html')).href);
  assert.match(await page.locator('#sections').innerText(), /was not built/);
  await context.close();
  errors.length = before; // an unbuilt page has no logic to run; what it logs is not a finding
  console.log('C. the unbuilt page says it was not built');
}

await browser.close();
rmSync(scratch, { recursive: true, force: true });
try {
  assertOutsideRepo(SHOTS);
} catch {
  console.log(`   note: ${SHOTS} is inside the repository; keep it git-ignored.`);
}
assert.deepEqual([...new Set(outside)], [], 'the page asked another computer for something');
console.log(`   no request left the page; screenshots and results in ${SHOTS}`);
console.log(errors.length ? `PAGE ERRORS:\n${errors.join('\n')}` : 'no page errors');
process.exit(errors.length ? 1 : 0);

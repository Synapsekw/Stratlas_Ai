#!/usr/bin/env node
/* eslint-disable no-console -- CLI output */
// Builds the test hub page: the section files, their ledgers and the occasional failures file
// become the page model (every label printed from the app's catalogue, each step numbered and
// hashed, the retest list, the build facts), and the model and the page's logic are written into
// page.html at its two EMBED marks. The result is one self-contained file: Claude publishes it as
// a private claude.ai Artifact, and the same file opens from disk.
//
//   node tools/test-hub/build.mjs                      the generic build, safe to show anyone
//   node tools/test-hub/build.mjs --private <folder>   with what each data letter means on this PC
//   node tools/test-hub/build.mjs --private            the same, the folder from
//                                                      QUADRION_TEST_HUB_PRIVATE
//   node tools/test-hub/build.mjs --public             the generic build even when
//                                                      QUADRION_TEST_HUB_PRIVATE names a folder
//   node tools/test-hub/build.mjs --check              exit 1 when the built page is older than
//                                                      the commit, the sections or the page itself
//   --out <folder>     where to write (default: tools/test-hub/dist, or <private folder>/dist)
//   --name <file>      the name of the page in that folder (default: test-hub.html)
//   --page <file>      another page.html;  --logic <file>  another logic.mjs
//   node tools/test-hub/build.mjs --revs <section id>  print the text hash (rev) of every step
//                                                      of that section as the page would have it,
//                                                      one "<step id> <rev> <title>" per line;
//                                                      writes nothing
//
// The private folder lies outside the repository. Its config.json is
// `{ "data": { "<section id>": { "<letter>": "<what that letter is on this PC>" } } }`; the
// sentence replaces the generic one of the section file. A private build is written outside the
// repository, or to a folder git ignores. Without the folder nothing private is read at all.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Script } from 'node:vm';
import { loadCatalogue } from './catalogue.mjs';
import { gatherFacts, gitRunner, tryGit, utcTime } from './facts.mjs';
import {
  PATHS,
  assertOutsideRepo,
  privateFolder,
  readFlaky,
  readJson,
  readLedger,
  readSections,
  repoRoot,
} from './files.mjs';
import { retestList, retestSources } from './retest.mjs';
import {
  ARCHIVED,
  BUILD_TOKENS,
  EMBED,
  FORMATS,
  STEP_TEXT_FIELDS,
  allSteps,
  flatText,
  mapText,
  renderText,
  templateKeys,
  validateFlaky,
  validateLedger,
  validatePageModel,
  validateSection,
  validateSectionSet,
} from './schema.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** The page as the Artifact takes it, and the whole document for a fragment (see `runBuild`). */
export const PAGE_FILE = 'test-hub.html';
export const DOCUMENT_FILE = 'Quadrion-Test-Hub.html';

// ---- the model ---------------------------------------------------------------------------------

/**
 * The text hash of a step, 12 hex digits: the start of the SHA-256 of its printed `title`,
 * `where`, `do`, `expect` and `asks` joined by line breaks (a step without `asks` hashes an empty
 * last line; a `do` or `expect` that is a list hashes its items on their own lines). It changes
 * when the step reads differently and not when it moves. Only the build computes it; everything
 * else copies it. Never change what it hashes: every answer given would be due again.
 * @param {{ title: string, where: string, do: string | string[], expect: string | string[],
 *   asks?: string }} printed
 */
export function stepRev(printed) {
  const text = [
    printed.title,
    printed.where,
    flatText(printed.do),
    flatText(printed.expect),
    printed.asks ?? '',
  ];
  return createHash('sha256').update(text.join('\n')).digest('hex').slice(0, 12);
}

/**
 * The text hash of every step of a section, by step id, as the page model gives it: labels from
 * `labels`, `{{pack}}` and `{{app}}` from the versions. A key the catalogue lacks prints as
 * `[key]`, as in a draft, so this never throws on a label.
 * @param {import('./schema.mjs').Section} section
 * @param {{ labels: Record<string, string>, pack: string, app: string }} context
 * @returns {Record<string, string>}
 */
export function sectionRevs(section, { labels, pack, app }) {
  const print = (text) => {
    let known = labels;
    for (const key of templateKeys(text))
      if (!BUILD_TOKENS.includes(key) && !Object.hasOwn(known, key))
        known = { ...known, [key]: `[${key}]` };
    return renderText(text, { labels: known, pack, app });
  };
  const revs = {};
  for (const { step } of allSteps(section)) {
    const printed = { title: step.title };
    for (const field of STEP_TEXT_FIELDS)
      if (step[field] !== undefined) printed[field] = mapText(step[field], print);
    revs[step.id] = stepRev(printed);
  }
  return revs;
}

/** Throws with every issue of a list, each on its own line. */
function assertSound(what, issues) {
  if (!issues.length) return;
  throw new Error(
    `${what}:\n${issues.map((issue) => `  ${issue.message} [${issue.code}]`).join('\n')}`,
  );
}

/**
 * The private config of a build: `{ data: { '<section id>': { '<letter>': '<text>' } } }`.
 * Throws on any other field, and on a letter text that is empty.
 */
export function validatePrivateConfig(value) {
  const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const fail = (text) => {
    throw new Error(`The private config ${text}`);
  };
  if (!isObject(value)) fail('must be an object.');
  for (const key of Object.keys(value)) if (key !== 'data') fail(`has no field "${key}".`);
  const data = value.data ?? {};
  if (!isObject(data)) fail('needs "data" as an object of sections.');
  for (const [sectionId, letters] of Object.entries(data)) {
    if (!isObject(letters)) fail(`needs data.${sectionId} as an object of letters.`);
    for (const [letter, text] of Object.entries(letters)) {
      if (!/^[A-Z]$/.test(letter))
        fail(`has data.${sectionId}.${letter}, which is no data letter.`);
      if (typeof text !== 'string' || !text.trim())
        fail(`needs a text for data.${sectionId}.${letter}.`);
    }
  }
  return { data };
}

/** The config of a private folder; an empty one when the folder has no config.json. */
export function readPrivateConfig(folder) {
  const file = join(folder, 'config.json');
  return validatePrivateConfig(existsSync(file) ? readJson(file) : {});
}

/**
 * The page model.
 *
 * Labels: `{{key}}` prints the catalogue's text in bold, `{{pack}}` and `{{app}}` the versions of
 * the build. A key the catalogue does not have throws in every section but a `building` one.
 * In a `building` section, whose keys may still be on a feature branch, it prints as `[key]` in
 * bold and is returned as a warning, so a draft never stops the page.
 *
 * Demo projects: a section says in `demos` which commit introduced each demo its steps need.
 * A need of such a demo carries that commit (`since`), and `missing` when the build does not
 * hold it (`hasCommit`): the page then lets the step wait instead of taking a fail for it.
 *
 * @param {object} o
 * @param {import('./schema.mjs').Section[]} o.sections any order; the model sorts them
 * @param {Record<string, import('./schema.mjs').Ledger | null>} [o.ledgers] by section id
 * @param {import('./schema.mjs').FlakyItem[]} [o.flaky]
 * @param {Record<string, string>} o.labels the catalogue
 * @param {import('./schema.mjs').BuildFacts} o.facts
 * @param {Date | string} o.builtAt
 * @param {{ data: Record<string, Record<string, string>> } | null} [o.privateConfig] null for
 *   the generic build
 * @param {(ledger: import('./schema.mjs').Ledger | null) => Record<string, string[]>} [o.landed]
 * @param {(build: string) => string[] | null} [o.changedSince]
 * @param {(commit: string) => boolean} [o.hasCommit] whether the build holds a commit
 * @returns {{ model: import('./schema.mjs').PageModel, warnings: string[] }}
 */
export function buildModel({
  sections,
  ledgers = {},
  flaky = [],
  labels,
  facts,
  builtAt,
  privateConfig = null,
  landed = () => ({}),
  changedSince = () => [],
  hasCommit = () => true,
}) {
  const warnings = [];
  const privateData = privateConfig?.data ?? {};
  for (const id of Object.keys(privateData))
    if (!sections.some((section) => section.id === id))
      throw new Error(`The private config names the section "${id}", which does not exist.`);

  const ordered = [...sections].sort((a, b) => a.order - b.order);
  const model = {
    format: FORMATS.page,
    builtAt: utcTime(builtAt),
    private: privateConfig !== null,
    facts,
    sections: ordered.map((section) => {
      const strict = section.state !== 'building';
      const print = (text, where) => {
        let known = labels;
        for (const key of templateKeys(text)) {
          if (BUILD_TOKENS.includes(key) || Object.hasOwn(labels, key)) continue;
          const what = `${section.id}: ${where}: no label {{${key}}} in the catalogue.`;
          if (strict) throw new Error(what);
          if (!warnings.includes(what)) warnings.push(what);
          known = { ...known, [key]: `[${key}]` };
        }
        return renderText(text, { labels: known, pack: facts.pack, app: facts.app });
      };

      const data = {};
      for (const [letter, text] of Object.entries(section.data ?? {}))
        data[letter] = print(text, `data.${letter}`);
      for (const [letter, text] of Object.entries(privateData[section.id] ?? {})) {
        if (!Object.hasOwn(data, letter))
          throw new Error(
            `The private config explains ${letter} of "${section.id}", which has no such letter.`,
          );
        data[letter] = text;
      }

      const need = (item) => {
        if ('data' in item) return { type: 'data', value: item.data, text: data[item.data] };
        if ('demo' in item) {
          const since = section.demos?.[item.demo];
          const text = `The demo project **${item.demo}**`;
          if (!since || section.state === ARCHIVED)
            return { type: 'demo', value: item.demo, text: `${text}.` };
          const missing = !hasCommit(since);
          return {
            type: 'demo',
            value: item.demo,
            text: missing
              ? `${text}. It arrives with build ${since}, which this build does not hold.`
              : `${text}, in the app since build ${since}.`,
            since,
            missing,
          };
        }
        const version = item.pack === 'current' ? facts.pack : item.pack;
        return { type: 'pack', value: version, text: `Processing tools ${version} or later.` };
      };

      const numbers = new Map(allSteps(section).map(({ step, n }) => [step.id, n]));
      const revs = {};
      const groups = section.groups.map((group) => ({
        id: group.id,
        phase: group.phase,
        title: group.title,
        steps: group.steps.map((step) => {
          const printed = { title: step.title };
          for (const field of STEP_TEXT_FIELDS)
            if (step[field] !== undefined)
              printed[field] = mapText(step[field], (text) => print(text, `${step.id}.${field}`));
          const rev = stepRev(printed);
          revs[step.id] = rev;
          if (step.was?.includes(rev))
            warnings.push(
              `${section.id}: ${step.id}.was lists ${rev}, the step's text hash now; drop it.`,
            );
          return {
            id: step.id,
            n: numbers.get(step.id),
            title: printed.title,
            kind: step.kind,
            where: printed.where,
            do: printed.do,
            expect: printed.expect,
            ...(printed.asks === undefined ? {} : { asks: printed.asks }),
            needs: step.needs.map(need),
            after: [...step.after],
            proof: step.proof.map((proof) => ({ ...proof })),
            rev,
            ...(step.was === undefined ? {} : { was: [...step.was] }),
          };
        }),
      }));

      const ledger = ledgers[section.id] ?? null;
      return {
        id: section.id,
        prefix: section.prefix,
        title: section.title,
        order: section.order,
        state: section.state,
        ...(section.plan === undefined ? {} : { plan: section.plan }),
        ...(section.note === undefined ? {} : { note: section.note }),
        data,
        groups,
        ledger,
        retest: retestList({ section, revs, ledger, landed: landed(ledger), changedSince }),
      };
    }),
    flaky,
  };
  assertSound('The page model is not sound', validatePageModel(model));
  return { model, warnings };
}

// ---- the page ----------------------------------------------------------------------------------

/** Written by its code: the escapes below are built, so no tool can misread them on the way. */
const BACKSLASH = String.fromCharCode(92);

/**
 * JSON that is safe inside a <script> element: no "<", and the two line separators that end a
 * line in older script parsers written as escapes.
 */
export function scriptJson(value) {
  let text = JSON.stringify(value);
  for (const code of [0x3c, 0x2028, 0x2029])
    text = text.replaceAll(
      String.fromCharCode(code),
      `${BACKSLASH}u${code.toString(16).padStart(4, '0')}`,
    );
  return text;
}

const IMPORT_LINE = /^import\s[^'"]*?from\s*['"]([^'"]+)['"];?[ \t]*\r?\n?/gm;
const EXPORT = /^export\s+((?:async\s+)?function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;

/**
 * The modules of the page as one classic script: schema.mjs, then logic.mjs. Each module becomes
 * a function that runs once and hands out what the module exports, as names of the page:
 *
 *   const { PHASES, allSteps } = (() => { 'use strict'; ...the module...; return { PHASES, allSteps }; })();
 *
 * So a helper a module keeps to itself (the contract has a "section", a "step", a "text") is not
 * a name of the page, and the page's own scripts and the logic may use those words. Only the
 * exported names are shared, and a name two modules both export is reported here, not in the
 * browser. A module may import from './schema.mjs' only (those names are there already, so the
 * import lines are dropped), and exports one name at a time with "export const",
 * "export function" or "export class". The text is made safe to sit inside a script element:
 * the modules may spell a closing script tag in a comment or a text.
 * @param {string[]} sources
 */
export function inlineModules(sources) {
  const parts = sources.map((source) => {
    const names = [];
    const code = source
      .replace(/^#!.*\r?\n/, '')
      .replaceAll(IMPORT_LINE, (_, from) => {
        if (from !== './schema.mjs')
          throw new Error(`The page's logic imports "${from}"; it may import './schema.mjs' only.`);
        return '';
      })
      .replaceAll(EXPORT, (_, keyword, name) => {
        names.push(name);
        return `${keyword} ${name}`;
      });
    const left = /^(?:export|import)\b.*$/m.exec(code);
    if (left)
      throw new Error(
        `The page's logic has a line the build cannot inline: "${left[0].trim()}". Export one name at a time with "export const", "export function" or "export class".`,
      );
    const run = `(() => {\n'use strict';\n${code.trim()}\nreturn { ${names.join(', ')} };\n})();`;
    return names.length ? `const { ${names.join(', ')} } = ${run}` : run;
  });
  const script = parts
    .join('\n\n')
    .replace(/<\/(script)/gi, `<${BACKSLASH}/$1`)
    .replaceAll('<!--', `<${BACKSLASH}!--`);
  try {
    new Script(script);
  } catch (error) {
    throw new Error(`The page's logic does not parse as one script: ${error.message}`, {
      cause: error,
    });
  }
  return script;
}

/**
 * The page: the template with the model and the logic written at its two marks. Each mark is in
 * the template exactly once. A template may also hold the fonts mark once, in a style element;
 * it takes `fonts` (style rules), or nothing.
 * @param {string} template page.html
 * @param {import('./schema.mjs').PageModel} model
 * @param {string[]} moduleSources the text of schema.mjs and of logic.mjs, in that order
 * @param {string} [fonts] the font rules of `fontFaces`
 */
export function fillPage(template, model, moduleSources, fonts = '') {
  if (/<\/style/i.test(fonts)) throw new Error('The font rules must not close a style element.');
  const fontMarks = template.split(EMBED.fonts).length - 1;
  if (fontMarks > 1)
    throw new Error(`The page may hold the mark ${EMBED.fonts} once; it has ${fontMarks}.`);
  const fills = [
    { mark: EMBED.model, text: scriptJson(model) },
    { mark: EMBED.logic, text: inlineModules(moduleSources) },
    ...(fontMarks ? [{ mark: EMBED.fonts, text: fonts }] : []),
  ].map((fill) => {
    const found = template.split(fill.mark).length - 1;
    if (found !== 1)
      throw new Error(`The page must hold the mark ${fill.mark} exactly once; it has ${found}.`);
    return { ...fill, at: template.indexOf(fill.mark) };
  });
  fills.sort((a, b) => a.at - b.at);
  let out = '';
  let from = 0;
  for (const fill of fills) {
    out += template.slice(from, fill.at) + fill.text;
    from = fill.at + fill.mark.length;
  }
  return out + template.slice(from);
}

/** The fonts of the app's tokens the page uses: family, package, weights. */
export const PAGE_FONTS = Object.freeze([
  { family: 'IBM Plex Sans', pack: '@fontsource/ibm-plex-sans', weights: [400, 500, 600] },
  {
    family: 'IBM Plex Sans Condensed',
    pack: '@fontsource/ibm-plex-sans-condensed',
    weights: [500, 600],
  },
  { family: 'IBM Plex Mono', pack: '@fontsource/ibm-plex-mono', weights: [400, 500] },
]);

/**
 * The page's fonts as style rules that hold the font files themselves (the Latin files of the
 * packages packages/ui installs), so the page loads nothing from another computer. `missing`
 * lists the files that are not installed; the page then falls back to the fonts of the system.
 * @param {string} root
 * @returns {{ css: string, missing: string[] }}
 */
export function fontFaces(root) {
  const rules = [];
  const missing = [];
  const find = createRequire(pathToFileURL(join(root, 'packages/ui/package.json')));
  const fileOf = (pack, name) => {
    try {
      return join(dirname(find.resolve(`${pack}/package.json`)), 'files', name);
    } catch {
      return null;
    }
  };
  for (const { family, pack, weights } of PAGE_FONTS) {
    for (const weight of weights) {
      const name = `${pack.split('/')[1]}-latin-${weight}-normal.woff2`;
      const file = fileOf(pack, name);
      if (!file || !existsSync(file)) {
        missing.push(name);
        continue;
      }
      const data = readFileSync(file).toString('base64');
      rules.push(
        `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format('woff2')}`,
      );
    }
  }
  return { css: rules.join('\n'), missing };
}

/** True when a page is a whole document already, not a fragment the Artifact wraps. */
export const isWholeDocument = (html) => /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(html);

/** A fragment as a whole document, for opening from disk. */
export const wholeDocument = (html) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test hub</title><style>body{margin:0}[hidden]{display:none!important}</style></head><body>${html}</body></html>`;

/**
 * The model a built page carries, or null when the file holds none. The inlined schema names the
 * model element in a comment, so every place that spells its id is tried.
 */
export function readModel(html) {
  const mark = `id="${EMBED.modelElementId}"`;
  for (let id = html.indexOf(mark); id !== -1; id = html.indexOf(mark, id + 1)) {
    const start = html.indexOf('>', id);
    const end = start === -1 ? -1 : html.indexOf('</script>', start);
    if (end === -1) return null;
    try {
      const model = JSON.parse(html.slice(start + 1, end));
      if (model?.format === FORMATS.page) return model;
    } catch {
      // not the model element: a mention of its id in the inlined code
    }
  }
  return null;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Why a built page is out of date against the model a build would make now: one sentence per
 * reason, none when it is current. `builtAt` is not compared.
 * @param {import('./schema.mjs').PageModel} built
 * @param {import('./schema.mjs').PageModel} fresh
 */
export function staleReasons(built, fresh) {
  const reasons = [];
  if (built.facts?.commit !== fresh.facts.commit)
    reasons.push(
      `It was built from ${built.facts?.commit ?? 'an unknown commit'}; the checkout is at ${fresh.facts.commit}.`,
    );
  else if (!same(built.facts, fresh.facts))
    reasons.push('The versions, the branch or what is pushed changed since it was built.');
  if (built.private !== fresh.private)
    reasons.push(
      fresh.private
        ? 'It is the generic build; a private one is asked for.'
        : 'It is a private build; the generic one is asked for.',
    );
  const before = new Map((built.sections ?? []).map((section) => [section.id, section]));
  for (const section of fresh.sections) {
    const old = before.get(section.id);
    before.delete(section.id);
    if (!old) reasons.push(`The section ${section.id} is new.`);
    else if (!same({ ...old, ledger: 0, retest: 0 }, { ...section, ledger: 0, retest: 0 }))
      reasons.push(`The steps of ${section.id} changed.`);
    else if (!same(old.ledger, section.ledger))
      reasons.push(`The results of ${section.id} changed.`);
    else if (!same(old.retest, section.retest))
      reasons.push(`The retest list of ${section.id} changed.`);
  }
  for (const id of before.keys()) reasons.push(`The section ${id} is gone.`);
  if (!same(built.flaky, fresh.flaky)) reasons.push('The known occasional failures changed.');
  return reasons;
}

// ---- the command -------------------------------------------------------------------------------

/** The value of `--name <value>` in a command line, or null. */
function option(argv, name) {
  const k = argv.indexOf(name);
  if (k === -1) return null;
  const value = argv[k + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value.`);
  return value;
}

/**
 * Where a build is written. The generic build goes to tools/test-hub/dist; a private one to the
 * private folder's `dist`. `--out` names another folder, and for a private build that folder
 * lies outside the repository or is one git ignores, so a private page cannot be committed.
 * `--name` gives the page another file name in that folder (`pageName`).
 */
export function outputFolder({ root, folder, out, git }) {
  if (!out) return folder ? join(folder, 'dist') : join(root, PATHS.dist);
  const target = resolve(out);
  if (!folder) return target;
  const rel = relative(root, target);
  const inside = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  if (inside && tryGit(git, ['check-ignore', '-q', '--', join(target, PAGE_FILE)]) === null)
    throw new Error(
      `A private build cannot go to ${target}: it is inside the repository and git does not ignore it.`,
    );
  return target;
}

/** The file name of the page: `--name <file>`, a plain `.html` name, else `test-hub.html`. */
export function pageName(argv) {
  const name = option(argv, '--name');
  if (name === null) return PAGE_FILE;
  if (basename(name) !== name || !/^[\w.-]+\.html$/.test(name))
    throw new Error('--name takes a file name that ends in .html, without a folder.');
  return name;
}

/** The sections, ledgers and failures of a checkout, each checked against the contract. */
export function readSources(root) {
  const read = readSections(root);
  for (const { file, section } of read)
    assertSound(`${file} is not sound`, validateSection(section));
  const sections = read.map(({ section }) => section);
  assertSound('The sections do not fit together', validateSectionSet(sections));
  const ledgers = {};
  for (const section of sections) {
    const ledger = readLedger(root, section.id);
    if (!ledger) continue;
    assertSound(`The ledger of ${section.id} is not sound`, validateLedger(ledger));
    if (ledger.section !== section.id)
      throw new Error(`The ledger of ${section.id} says it belongs to "${ledger.section}".`);
    ledgers[section.id] = ledger;
  }
  const flaky = readFlaky(root);
  assertSound(`${PATHS.flaky} is not sound`, validateFlaky(flaky));
  return { sections, ledgers, flaky: flaky.items };
}

/**
 * `--revs <section id>`: the text hash of every step of one section, as the page model has it
 * (labels printed from the catalogue, `{{pack}}` and `{{app}}` from this checkout). Writes nothing.
 */
export async function revsOfSection({ root = repoRoot, git = gitRunner(root), sectionId }) {
  const sources = readSources(root);
  const section = sources.sections.find((s) => s.id === sectionId);
  if (!section) throw new Error(`There is no section "${sectionId}".`);
  const { model } = buildModel({
    sections: [section],
    labels: await loadCatalogue(root),
    facts: gatherFacts({ root, git }),
    builtAt: new Date(),
  });
  return model.sections[0].groups.flatMap((group) =>
    group.steps.map((step) => ({ id: step.id, rev: step.rev, title: step.title })),
  );
}

async function printRevs({ root, git, sectionId, say }) {
  const revs = await revsOfSection({ root, git, sectionId });
  for (const { id, rev, title } of revs) say(`${id} ${rev} ${title}`);
  return { code: 0, model: null, files: [] };
}

/**
 * Runs the command. Returns the exit code, the model, and the files written (none for `--check`).
 * @param {object} [o]
 * @param {string} [o.root] the checkout to build from
 * @param {string[]} [o.argv]
 * @param {Record<string, string | undefined>} [o.env]
 * @param {Date} [o.now]
 * @param {(args: string[]) => string} [o.git]
 * @param {(line: string) => void} [o.say]
 */
export async function runBuild({
  root = repoRoot,
  argv = process.argv.slice(2),
  env = process.env,
  now = new Date(),
  git = gitRunner(root),
  say = console.log,
} = {}) {
  const revsOf = option(argv, '--revs');
  if (revsOf) return printRevs({ root, git, sectionId: revsOf, say });
  const folder = argv.includes('--public') ? null : privateFolder(argv, env);
  if (folder) assertOutsideRepo(folder, root);
  const out = outputFolder({ root, folder, out: option(argv, '--out'), git });
  const pageFile = resolve(option(argv, '--page') ?? join(here, 'page.html'));
  const logicFile = resolve(option(argv, '--logic') ?? join(here, 'logic.mjs'));
  for (const file of [pageFile, logicFile])
    if (!existsSync(file)) throw new Error(`${file} is not there; the page cannot be built.`);
  const template = readFileSync(pageFile, 'utf8');
  const modules = [readFileSync(join(here, 'schema.mjs'), 'utf8'), readFileSync(logicFile, 'utf8')];

  const sources = readSources(root);
  const labels = await loadCatalogue(root);
  const facts = gatherFacts({ root, git });
  const { landed, changedSince } = retestSources(git);
  const held = new Map();
  const hasCommit = (commit) => {
    if (!held.has(commit))
      held.set(commit, tryGit(git, ['merge-base', '--is-ancestor', commit, 'HEAD']) !== null);
    return held.get(commit);
  };
  const make = (builtAt) =>
    buildModel({
      ...sources,
      labels,
      facts,
      builtAt,
      privateConfig: folder ? readPrivateConfig(folder) : null,
      landed,
      changedSince,
      hasCommit,
    });
  const target = join(out, pageName(argv));
  const fonts = fontFaces(root);

  if (argv.includes('--check')) {
    if (!existsSync(target)) {
      say(`Stale: no page was built yet at ${target}.`);
      return { code: 1, model: null, files: [] };
    }
    const html = readFileSync(target, 'utf8');
    const built = readModel(html);
    if (!built) {
      say(`Stale: ${target} holds no page model.`);
      return { code: 1, model: null, files: [] };
    }
    const { model } = make(built.builtAt);
    const reasons = staleReasons(built, model);
    if (!reasons.length && fillPage(template, model, modules, fonts.css) !== html)
      reasons.push('The page itself or its logic changed.');
    if (!reasons.length) {
      say(`Current: ${target} (built ${built.builtAt} from ${built.facts.commit}).`);
      return { code: 0, model, files: [] };
    }
    say(`Stale: ${target} (built ${built.builtAt}).`);
    for (const reason of reasons) say(`  ${reason}`);
    return { code: 1, model, files: [] };
  }

  const { model, warnings } = make(now);
  const html = fillPage(template, model, modules, fonts.css);
  if (fonts.missing.length && template.includes(EMBED.fonts))
    warnings.push(
      `the fonts are not installed (${fonts.missing.length} files, run pnpm install); the page uses the fonts of the system.`,
    );
  mkdirSync(out, { recursive: true });
  writeFileSync(target, html);
  const files = [target];
  // The Artifact adds its own document skeleton to a fragment. A fragment also gets a copy that
  // is a whole document, the file to open from disk; a page that is one already serves as both.
  if (!isWholeDocument(html)) {
    files.push(join(out, DOCUMENT_FILE));
    writeFileSync(files[1], wholeDocument(html));
  }

  const live = model.sections.filter((section) => section.state !== ARCHIVED);
  for (const section of live) {
    const steps = section.groups.reduce((n, group) => n + group.steps.length, 0);
    say(
      `  ${String(section.order).padStart(2)}  ${section.title.padEnd(28)} ${section.state.padEnd(9)} ${String(steps).padStart(3)} steps, ${section.retest.length} due for a retest`,
    );
  }
  const archived = model.sections.length - live.length;
  if (archived) say(`  and ${archived} archived sections of earlier testing, under History.`);
  for (const warning of warnings) say(`  warning: ${warning}`);
  say(
    `Built from ${facts.commit} on ${facts.branch}: app ${facts.app}, processing tools ${facts.pack}, ${facts.unpushed.length} commits not on origin main.`,
  );
  say(
    folder
      ? `Private folder: ${folder}. This page is private; keep it out of the repository.`
      : 'No private folder: the generic build, safe to show anyone.',
  );
  for (const file of files) say(`${(html.length / 1024).toFixed(0)} KB: ${file}`);
  return { code: 0, model, files };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    process.exitCode = (await runBuild()).code;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

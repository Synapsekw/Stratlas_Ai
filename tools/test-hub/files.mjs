// Where the test hub's files lie, and how every module reads and writes them. Shared by the
// check, the build and the record modules, so none of them walks the folders its own way.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import { FORMATS } from './schema.mjs';

/** The repository this tool lies in. */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Paths from the repository root, with forward slashes. */
export const PATHS = Object.freeze({
  sections: 'docs/testing/sections',
  results: 'docs/testing/results',
  flaky: 'docs/testing/known-flaky.json',
  /** The generic build (git-ignored). A private build goes to `<private folder>/dist`. */
  dist: 'tools/test-hub/dist',
  catalogue: 'packages/ui/src/i18n/en',
});

/** The environment variable that names the private folder when `--private` is not given. */
export const PRIVATE_ENV = 'QUADRION_TEST_HUB_PRIVATE';

/** Parses a JSON file; an error names the file. */
export function readJson(file) {
  const text = readFileSync(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`, { cause: error });
  }
}

/**
 * Writes a JSON file formatted by the repository's prettier settings, so a ledger a script wrote
 * passes `pnpm format:check` as it is. Creates the folders on the way.
 */
export async function writeJson(file, value) {
  const options = (await prettier.resolveConfig(join(repoRoot, PATHS.results, 'x.json'))) ?? {};
  const text = await prettier.format(JSON.stringify(value), { ...options, parser: 'json' });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * Every section file as `{ file, section }`, in section order (then by file name). `file` is the
 * path from the root with forward slashes. Nothing is validated here.
 * @param {string} [root]
 * @returns {{ file: string, section: import('./schema.mjs').Section }[]}
 */
export function readSections(root = repoRoot) {
  const folder = join(root, PATHS.sections);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({
      file: `${PATHS.sections}/${name}`,
      section: readJson(join(folder, name)),
    }))
    .sort((a, b) => (Number(a.section?.order) || 0) - (Number(b.section?.order) || 0));
}

/** The path of a section's ledger from the root. */
export const ledgerFile = (sectionId) => `${PATHS.results}/${sectionId}.json`;

/**
 * The ledger of a section, or null when none was written yet.
 * @returns {import('./schema.mjs').Ledger | null}
 */
export function readLedger(root, sectionId) {
  const file = join(root, ledgerFile(sectionId));
  return existsSync(file) ? readJson(file) : null;
}

/** @returns {import('./schema.mjs').Ledger} */
export const emptyLedger = (sectionId) => ({
  format: FORMATS.ledger,
  section: sectionId,
  runs: [],
  verdicts: [],
  fixes: [],
});

/** The occasional failures file; an empty one when it is not there. */
export function readFlaky(root = repoRoot) {
  const file = join(root, PATHS.flaky);
  return existsSync(file) ? readJson(file) : { format: FORMATS.flaky, items: [] };
}

/**
 * The private folder to work with, if any: `--private <folder>`, then the environment (also for
 * `--private` without a folder, so no document has to spell the path of a PC). It holds
 * `config.json` (what each data letter means on this PC), `runs/<run id>.json` (the notes) and
 * `dist/` (the private build). Null means the generic build.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 */
export function privateFolder(argv, env = process.env) {
  const k = argv.indexOf('--private');
  if (k !== -1) {
    const folder = argv[k + 1];
    if (folder && !folder.startsWith('--')) return resolve(folder);
    if (!env[PRIVATE_ENV])
      throw new Error(`--private needs a folder, or ${PRIVATE_ENV} set to one.`);
  }
  return env[PRIVATE_ENV] ? resolve(env[PRIVATE_ENV]) : null;
}

/** Throws when the folder is the repository or lies inside it: notes never go there. */
export function assertOutsideRepo(folder, root = repoRoot) {
  const rel = relative(root, resolve(folder));
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)))
    throw new Error(`The folder ${folder} is inside the repository; use a private folder.`);
}

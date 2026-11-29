// The build facts of the page: which commit it was built from, the versions of that commit, and
// what lies on this checkout beyond the pushed `main`. A published page cannot see the PC, so
// these are read once, at build time, and printed in the page's top strip.
//
// The two versions, and where the app gets the numbers it shows:
//
//   app    `version` of apps/desktop/package.json. electron.vite.config.ts stamps it, with
//          `git rev-parse --short HEAD`, into the bundle; Settings, About shows both. `commit`
//          below is read the same way, so the page and the app print the same digits.
//   pack   `[project] version` of python/pyproject.toml: the version the processing tools of this
//          commit are built with (tools/pipeline-pack/build.mjs names the folder, the archive and
//          the pack's manifest.json after it, and refuses a pack that reports another number).
//          The app does NOT read that file. Settings, Processing tools shows the `version` of the
//          manifest.json of the pack that is installed in `<data folder>/runtime/` (findPack in
//          apps/desktop/src/main/jobs/pack.ts), or the word `dev` when QUADRION_PIPELINE_PYTHON
//          names an interpreter. So `pack` is what the app should show once the pack of this
//          build is installed, which is exactly what the setup step of every section has the
//          tester compare; an older pack on the PC shows its own, lower number.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './files.mjs';

/** The files the two versions are read from, from the repository root. */
export const VERSION_FILES = Object.freeze({
  app: 'apps/desktop/package.json',
  pack: 'python/pyproject.toml',
});

/** The branch whose head counts as pushed. */
export const PUSHED = 'origin/main';

/**
 * Runs git in a checkout: `git(['rev-parse', 'HEAD'])` gives the output without the line break
 * at its end, and throws when git fails (the error carries git's exit code as `status`).
 * @param {string} root
 * @returns {(args: string[]) => string}
 */
export function gitRunner(root) {
  return (args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\r?\n$/, '');
}

/** The output of a git command, or null when git fails (no such commit, no such branch). */
export function tryGit(git, args) {
  try {
    return git(args);
  } catch {
    return null;
  }
}

/** The app version: `version` of apps/desktop/package.json. */
export function appVersion(packageJson) {
  const { version } = JSON.parse(packageJson);
  if (typeof version !== 'string' || !version)
    throw new Error(`${VERSION_FILES.app} has no version.`);
  return version;
}

/** The processing tools version: `version` of the `[project]` table of python/pyproject.toml. */
export function packVersion(toml) {
  const found = /^\[project\][^[]*?^version\s*=\s*"([^"]+)"/ms.exec(toml);
  if (!found) throw new Error(`${VERSION_FILES.pack} has no [project] version.`);
  return found[1];
}

/** A commit time as the contract writes times: UTC, to the second. */
export function utcTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`"${value}" is not a time.`);
  return date.toISOString().replace(/\.\d+Z$/, 'Z');
}

/** The commits of `git log --format=%h%x09%s`, newest first. */
export function parseLog(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const tab = line.indexOf('\t');
      const sha = tab === -1 ? line.trim() : line.slice(0, tab);
      const subject = tab === -1 ? '' : line.slice(tab + 1).trim();
      return { sha, subject: subject || '(no subject)' };
    });
}

/**
 * The build facts of a checkout. `unpushed` lists the commits of this checkout that are not on
 * the pushed `main` (the open batch, when the build runs on local `main`), newest first, and
 * `lastPushed` is the head of the pushed `main`; without that branch there is nothing to compare
 * with, so the list is empty and `lastPushed` is null.
 * @param {{ root?: string, git?: (args: string[]) => string,
 *   read?: (file: string) => string }} [options]
 * @returns {import('./schema.mjs').BuildFacts}
 */
export function gatherFacts({
  root = repoRoot,
  git = gitRunner(root),
  read = (file) => readFileSync(join(root, file), 'utf8'),
} = {}) {
  const lastPushed = tryGit(git, ['rev-parse', '--short', '--verify', '--quiet', PUSHED]) || null;
  const log = lastPushed ? git(['log', '--format=%h%x09%s', `${PUSHED}..HEAD`]) : '';
  return {
    commit: git(['rev-parse', '--short', 'HEAD']),
    commitDate: utcTime(git(['show', '-s', '--format=%cI', 'HEAD'])),
    branch: tryGit(git, ['branch', '--show-current']) || 'detached',
    app: appVersion(read(VERSION_FILES.app)),
    pack: packVersion(read(VERSION_FILES.pack)),
    unpushed: parseLog(log),
    lastPushed,
  };
}

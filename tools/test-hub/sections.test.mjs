// The test hub's check over the real files of this repository, as part of `pnpm check`: every
// section under docs/testing/sections with its ledger, and the occasional failures file. A
// section that says `building` only warns here; from `ready` a renamed test title, a removed
// label key or a planned proof turns this red, and the message names the step. Passes when there
// is no section file yet.
//
// By hand, with the warnings: node tools/test-hub/check.mjs
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { envVar } from '../../packages/brand/src/env.ts';
import { findNames, forbiddenWords, isBinaryFile } from '../agent/check-public-text.mjs';
import { referenceSites } from '../demo/check-no-client-data.mjs';
import { checkRepo } from './check.mjs';
import { PATHS, repoRoot } from './files.mjs';

const DOCS = 'docs/testing';
/**
 * The check over the real files asks git whether the build holds each demo's commit: under a
 * second on an idle computer, several seconds under the full suite's load. Long enough for a loaded
 * machine, short enough that a git that hangs still fails the test.
 */
const GIT_TIMEOUT = 30_000;

describe('the test sections of this repository', () => {
  it(
    'pass the check: no error in a section, a ledger or the occasional failures file',
    async () => {
      const result = await checkRepo();
      expect(result.errors.map((f) => `${f.file}: ${f.message} [${f.code}]`)).toEqual([]);
      // ... and it really read them: a check that finds no file has no error either
      const byId = new Map(result.sections.map((section) => [section.id, section]));
      for (const id of ['volumetrics', 'telecom']) {
        expect(byId.get(id), id).toMatchObject({ state: 'approved', strict: true });
        expect(byId.get(id).steps).toBeGreaterThan(20);
      }
      expect(result.sections.length).toBeGreaterThanOrEqual(4);
      expect(
        result.sections.filter((section) => section.state === 'archived').length,
      ).toBeGreaterThan(10);
      expect(result.sections.every((section) => section.id !== null)).toBe(true);
    },
    GIT_TIMEOUT,
  );

  it('fails on a broken copy of the same files, so the pass above means something', async () => {
    const copy = mkdtempSync(join(tmpdir(), 'test-hub-sections-'));
    try {
      for (const folder of [PATHS.sections, PATHS.results, PATHS.catalogue])
        cpSync(join(repoRoot, folder), join(copy, folder), { recursive: true });
      const file = join(copy, PATHS.sections, 'telecom.json');
      const section = JSON.parse(readFileSync(file, 'utf8'));
      // an approved section whose first step forgot what drove it, and one more step
      section.groups[0].steps[0].proof = [];
      section.groups.at(-1).steps.push({
        ...section.groups.at(-1).steps.at(-1),
        id: 'tel-added-later',
        after: [],
      });
      writeFileSync(file, JSON.stringify(section));
      const result = await checkRepo({ root: copy, commitState: () => 'known' });
      const codes = result.errors.filter((f) => f.section === 'telecom').map((f) => f.code);
      expect(codes).toContain('proof-missing');
      expect(codes).toContain('verdict-steps');
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it('keep the section files where the check reads them', () => {
    expect(PATHS.sections.startsWith(`${DOCS}/`)).toBe(true);
    expect(PATHS.results.startsWith(`${DOCS}/`)).toBe(true);
    expect(PATHS.flaky.startsWith(`${DOCS}/`)).toBe(true);
  });

  it('name no client and no site anywhere under docs/testing', () => {
    // The same words as tools/agent/check-public-text.mjs: its built-in list, and on a computer
    // that holds real projects their names too.
    const dataRoot =
      envVar(process.env, 'DATA') ?? (process.platform === 'win32' ? 'E:\\Stratlas Data' : '');
    const words = forbiddenWords(referenceSites(join(dataRoot, 'projects')).names);
    const folder = join(repoRoot, DOCS);
    const files = existsSync(folder)
      ? readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => join(entry.parentPath, entry.name))
      : [];
    // the search itself works: a name planted in a step is found, and a clean text is not
    expect(words.length).toBeGreaterThan(0);
    const [, planted] = words[0];
    const text = (name) => JSON.stringify({ do: `Open the project of ${name} and look.` });
    const found = findNames(text(planted), 'planted.json', words);
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]).toContain('planted.json:1');
    expect(findNames(text('the demo tower'), 'planted.json', words)).toEqual([]);
    // and there is something to search: the sections, their ledgers and the README
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((file) => file.endsWith('README.md'))).toBe(true);
    const findings = [];
    for (const file of files) {
      if (isBinaryFile(file)) findings.push(`${file}: a binary file has no place here`);
      else findings.push(...findNames(readFileSync(file, 'utf8'), file, words));
    }
    expect(findings).toEqual([]);
  });
});

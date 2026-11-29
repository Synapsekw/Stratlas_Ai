// The test hub's check over the real files of this repository, as part of `pnpm check`: every
// section under docs/testing/sections with its ledger, and the occasional failures file. A
// section that says `building` only warns here; from `ready` a renamed test title, a removed
// label key or a planned proof turns this red, and the message names the step. Passes when there
// is no section file yet.
//
// By hand, with the warnings: node tools/test-hub/check.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { envVar } from '../../packages/brand/src/env.ts';
import { findNames, forbiddenWords, isBinaryFile } from '../agent/check-public-text.mjs';
import { referenceSites } from '../demo/check-no-client-data.mjs';
import { checkRepo } from './check.mjs';
import { PATHS, repoRoot } from './files.mjs';

const DOCS = 'docs/testing';

describe('the test sections of this repository', () => {
  it('pass the check: no error in a section, a ledger or the occasional failures file', async () => {
    const result = await checkRepo();
    expect(result.errors.map((f) => `${f.file}: ${f.message} [${f.code}]`)).toEqual([]);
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
    const findings = [];
    for (const file of files) {
      if (isBinaryFile(file)) findings.push(`${file}: a binary file has no place here`);
      else findings.push(...findNames(readFileSync(file, 'utf8'), file, words));
    }
    expect(findings).toEqual([]);
  });
});

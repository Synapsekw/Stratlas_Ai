import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import { afterAll, describe, expect, it } from 'vitest';
import {
  PATHS,
  assertOutsideRepo,
  emptyLedger,
  privateFolder,
  readFlaky,
  readJson,
  readLedger,
  readSections,
  repoRoot,
  writeJson,
} from './files.mjs';
import { validateFlaky, validateLedger } from './schema.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const fixture = (name) => join(here, '__fixtures__', `${name}.json`);
const dir = mkdtempSync(join(tmpdir(), 'test-hub-files-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A made-up repository root with the hub's folders. */
function root(name) {
  const folder = join(dir, name);
  mkdirSync(join(folder, PATHS.sections), { recursive: true });
  mkdirSync(join(folder, PATHS.results), { recursive: true });
  return folder;
}

describe('the layout', () => {
  it('keeps sections, ledgers and the failures file under docs/testing', () => {
    expect(PATHS).toMatchObject({
      sections: 'docs/testing/sections',
      results: 'docs/testing/results',
      flaky: 'docs/testing/known-flaky.json',
      dist: 'tools/test-hub/dist',
      catalogue: 'packages/ui/src/i18n/en',
    });
    expect(readFileSync(join(repoRoot, 'package.json'), 'utf8')).toContain('"name"');
  });
});

describe('readSections', () => {
  it('reads every section file, in section order, with where it came from', () => {
    const folder = root('sections');
    const section = readJson(fixture('section-valid'));
    writeFileSync(join(folder, PATHS.sections, 'b.json'), JSON.stringify({ ...section, order: 1 }));
    writeFileSync(join(folder, PATHS.sections, 'a.json'), JSON.stringify({ ...section, order: 2 }));
    writeFileSync(join(folder, PATHS.sections, 'notes.txt'), 'not a section');
    const read = readSections(folder);
    expect(read.map((entry) => entry.file)).toEqual([
      'docs/testing/sections/b.json',
      'docs/testing/sections/a.json',
    ]);
    expect(read[0].section.order).toBe(1);
  });

  it('answers an empty list when the folder is not there yet', () => {
    expect(readSections(join(dir, 'nothing-here'))).toEqual([]);
  });

  it('names the file when it is not JSON', () => {
    const folder = root('broken');
    writeFileSync(join(folder, PATHS.sections, 'bad.json'), '{ "id": ');
    expect(() => readSections(folder)).toThrow(/bad\.json/);
  });
});

describe('the ledger and the failures file', () => {
  it('reads a ledger by section id, and null when there is none', () => {
    const folder = root('ledger');
    writeFileSync(
      join(folder, PATHS.results, 'sample-rooms.json'),
      readFileSync(fixture('ledger-valid')),
    );
    expect(readLedger(folder, 'sample-rooms').runs).toHaveLength(2);
    expect(readLedger(folder, 'telecom')).toBe(null);
  });

  it('starts an empty ledger that is valid', () => {
    const ledger = emptyLedger('sample-rooms');
    expect(validateLedger(ledger)).toEqual([]);
    expect(ledger).toMatchObject({ section: 'sample-rooms', runs: [], verdicts: [], fixes: [] });
  });

  it('reads the failures file, and an empty valid one when it is missing', () => {
    const folder = root('flaky');
    expect(validateFlaky(readFlaky(folder))).toEqual([]);
    expect(readFlaky(folder).items).toEqual([]);
    writeFileSync(join(folder, PATHS.flaky), readFileSync(fixture('known-flaky')));
    expect(readFlaky(folder).items).toHaveLength(1);
  });
});

describe('writeJson', () => {
  it('writes the file the way prettier wants it, folders included', async () => {
    const file = join(dir, 'deep', 'er', 'ledger.json');
    await writeJson(file, readJson(fixture('ledger-valid')));
    const text = readFileSync(file, 'utf8');
    expect(text).toBe(readFileSync(fixture('ledger-valid'), 'utf8').replaceAll('\r\n', '\n'));
    const options = await prettier.resolveConfig(fixture('ledger-valid'));
    expect(await prettier.check(text, { ...options, filepath: file })).toBe(true);
  });
});

describe('the private folder', () => {
  it('takes --private first, then the environment, else none', () => {
    const env = { QUADRION_TEST_HUB_PRIVATE: join(dir, 'from-env') };
    expect(privateFolder(['--private', join(dir, 'from-flag')], env)).toBe(join(dir, 'from-flag'));
    expect(privateFolder(['--check'], env)).toBe(join(dir, 'from-env'));
    expect(privateFolder([], {})).toBe(null);
  });

  it('takes the folder of the environment for --private without a folder', () => {
    const env = { QUADRION_TEST_HUB_PRIVATE: join(dir, 'from-env') };
    expect(privateFolder(['--private'], env)).toBe(join(dir, 'from-env'));
    expect(privateFolder(['--private', '--check'], env)).toBe(join(dir, 'from-env'));
    // and says what is missing when neither names one
    expect(() => privateFolder(['--private'], {})).toThrow(
      /--private needs a folder, or QUADRION_TEST_HUB_PRIVATE/,
    );
    expect(() => privateFolder(['--private', '--check'], {})).toThrow(/--private needs a folder/);
  });

  it('refuses a folder inside the repository, and the repository itself', () => {
    expect(() => assertOutsideRepo(join(repoRoot, 'docs', 'testing'))).toThrow(/inside the repo/);
    expect(() => assertOutsideRepo(repoRoot)).toThrow(/inside the repo/);
    expect(() => assertOutsideRepo(join(dir, 'private'))).not.toThrow();
    expect(() => assertOutsideRepo(join(dir, 'x'), dir)).toThrow(/inside the repo/);
  });
});

describe('validate.mjs', () => {
  const run = (...args) =>
    spawnSync(process.execPath, [join(here, 'validate.mjs'), ...args], { encoding: 'utf8' });

  it('passes the valid fixtures and says what each file is', () => {
    const result = run(fixture('section-valid'), fixture('ledger-valid'), fixture('page-model'));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/section-valid\.json.*section/);
    expect(result.stdout).toMatch(/ledger-valid\.json.*ledger/);
  });

  it('fails on the broken fixture and prints each issue with its path', () => {
    const result = run(fixture('section-broken'), fixture('section-valid'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('section-broken.json');
    expect(result.stderr).toContain('format: must be');
    expect(result.stderr).not.toContain('section-valid.json');
  });

  it('checks docs/testing, and the sections against each other, without a file', () => {
    const folder = root('cli');
    const section = readJson(fixture('section-valid'));
    writeFileSync(join(folder, PATHS.sections, 'one.json'), JSON.stringify(section));
    writeFileSync(join(folder, PATHS.sections, 'two.json'), JSON.stringify(section));
    writeFileSync(
      join(folder, PATHS.results, 'sample-rooms.json'),
      readFileSync(fixture('ledger-valid')),
    );
    const result = run('--root', folder);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('duplicate-id');
    expect(result.stdout).toMatch(/sample-rooms\.json.*ledger/);
  });

  it('fails on a file that is not there', () => {
    const result = run(join(dir, 'missing.json'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing.json');
  });
});

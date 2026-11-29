import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { E2E_FOLDER, proofFile, resolveProof, testTitles } from './proofs.mjs';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const spec = readFileSync(join(fixtures, 'check-e2e-spec.txt'), 'utf8');
const unit = readFileSync(join(fixtures, 'check-unit-test.txt'), 'utf8');

const root = mkdtempSync(join(tmpdir(), 'test-hub-proofs-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
mkdirSync(join(root, E2E_FOLDER), { recursive: true });
cpSync(join(fixtures, 'check-e2e-spec.txt'), join(root, E2E_FOLDER, 'check-flow.spec.ts'));
put('packages/sample/src/rooms.test.ts', unit);
put(
  'python/tests/test_rooms.py',
  [
    'import pytest',
    '',
    'def test_reads_the_rooms(tmp_path):',
    '    assert True',
    '',
    'class TestMission:',
    '    async def test_counts_the_chambers(self):',
    '        assert True',
    '',
    '@pytest.mark.skip(reason="needs a GPU")',
    'def test_runs_on_the_gpu():',
    '    assert True',
    '',
    '# def test_commented_out():',
    'def helper_test_is_no_test():',
    '    pass',
    '',
  ].join('\n'),
);

const e2e = (test, specName = 'check-flow.spec.ts') => ({ type: 'e2e', spec: specName, test });
const unitProof = (test, file = 'packages/sample/src/rooms.test.ts') => ({
  type: 'unit',
  file,
  test,
});
const code = (proof) => resolveProof(proof, { root })?.code ?? 'ok';

describe('testTitles', () => {
  const titles = testTitles(spec, 'check-flow.spec.ts');
  const named = (title) => titles.filter((t) => t.title === title);

  it('reads a title in each kind of quote, also when it starts on the next line', () => {
    for (const title of [
      'imports a generated export as a space',
      'moving a finding point survives a second import',
      "a title in double quotes, with an it's",
      'a title in backticks',
      'a test that runs alone',
      'a test of an extended runner',
      'a test that joins two texts',
    ])
      expect(named(title), title).toMatchObject([{ skipped: false, dynamic: false }]);
  });

  it('does not read a test out of a comment or a text', () => {
    expect(named('a test that was commented out')).toEqual([]);
    expect(named('a test inside a block comment')).toEqual([]);
    expect(named('a title inside a text is no test')).toEqual([]);
  });

  it('does not take a group, a hook or the reason of a skip for a test', () => {
    expect(named('Sample rooms import')).toEqual([]);
    expect(named('no sample data on this computer')).toEqual([]);
    expect(titles.length).toBe(11);
  });

  it('marks a test that is switched off, itself or by its group', () => {
    expect(named('a test that is switched off')).toMatchObject([{ skipped: true }]);
    expect(named('a test that waits for a fix')).toMatchObject([{ skipped: true }]);
    expect(named('a test in a group that is switched off')).toMatchObject([{ skipped: true }]);
  });

  it('marks every test of a vitest group that is switched off: describe.skip and describe.todo', () => {
    const source = [
      "import { describe, expect, it, suite, test } from 'vitest';",
      "describe('a live group', () => {",
      "  it('runs', () => { expect(1).toBe(1); });",
      "  describe.skip('a group that is off', () => {",
      "    it('sleeps in a skipped group', () => {});",
      "    describe('and a group inside it', () => {",
      "      test('sleeps two groups down', () => {});",
      '    });',
      '  });',
      "  describe.skipIf(process.platform === 'win32')('a group for one platform', () => {",
      "    it('runs where the platform allows', () => {});",
      '  });',
      "  it('runs after the skipped group', () => {});",
      '});',
      "describe.todo('a group still to write', () => {",
      "  it('waits in a todo group', () => {});",
      '});',
      "suite.skip('a suite that is off', () => {",
      "  it('sleeps in a skipped suite', () => {});",
      '});',
      "describe.each([1, 2])('a group per case %d', () => {",
      "  it('runs in every case', () => {});",
      '});',
      "describe.concurrent('a group that only runs at once', () => {",
      "  it('runs at once', () => {});",
      '});',
    ].join('\n');
    const found = testTitles(source, 'groups.test.ts');
    expect(found.map((t) => `${t.title}${t.skipped ? ' (off)' : ''}`)).toEqual([
      'runs',
      'sleeps in a skipped group (off)',
      'sleeps two groups down (off)',
      'runs where the platform allows',
      'runs after the skipped group',
      'waits in a todo group (off)',
      'sleeps in a skipped suite (off)',
      'runs in every case',
      'runs at once',
    ]);
    // (the list is whole: no group or suite title was taken for a test)
  });

  it('matches a title with a computed part by its fixed words', () => {
    const [real] = titles.filter((t) => t.dynamic);
    expect(real.matches('@realdata imports the real export')).toBe(true);
    expect(real.matches('imports the real export')).toBe(false);
    expect(real.matches('@realdata imports another export')).toBe(false);
  });

  it('leaves out a title with no fixed words at all', () => {
    expect(titles.filter((t) => t.dynamic).length).toBe(1);
    expect(titles.some((t) => t.matches('a title that is a variable'))).toBe(false);
  });

  it('gives the line of each title', () => {
    expect(named('imports a generated export as a space')[0].line).toBe(
      spec.split('\n').findIndex((line) => line.includes("test('imports a generated")) + 1,
    );
  });

  it('reads vitest tests: each with its placeholders, skipIf, todo, and a file with generics', () => {
    const found = testTitles(unit, 'rooms.test.ts');
    expect(found.map((t) => t.title)).toEqual([
      'refuses an import on tools below the current version',
      'keeps the layer when the job is %s',
      'lists a $kind once',
      'reads a long path',
      'counts the rooms of a mission',
      'reads a value of any type',
    ]);
    const each = found[1];
    expect(each.matches('keeps the layer when the job is failed')).toBe(true);
    expect(each.matches('keeps the layer when the job is %s')).toBe(true);
    expect(each.matches('keeps the layer')).toBe(false);
    expect(found[2].matches('lists a cloud once')).toBe(true);
    expect(found[3].skipped).toBe(false);
    expect(found[4].skipped).toBe(true);
  });

  it('reads the test functions of a Python file', () => {
    const found = testTitles(
      readFileSync(join(root, 'python/tests/test_rooms.py'), 'utf8'),
      'x.py',
    );
    expect(found.map((t) => `${t.title}${t.skipped ? ' (off)' : ''}`)).toEqual([
      'test_reads_the_rooms',
      'test_counts_the_chambers',
      'test_runs_on_the_gpu (off)',
    ]);
  });
});

describe('proofFile', () => {
  it('finds an e2e spec under the e2e folder and a unit file from the root', () => {
    expect(proofFile(e2e('x'))).toBe('apps/desktop/e2e/check-flow.spec.ts');
    expect(proofFile(unitProof('x'))).toBe('packages/sample/src/rooms.test.ts');
    expect(proofFile({ type: 'run', on: '2026-11-29', what: 'A run.' })).toBe(null);
  });
});

describe('resolveProof', () => {
  it('accepts an e2e and a unit proof whose file and title exist', () => {
    expect(resolveProof(e2e('imports a generated export as a space'), { root })).toBe(null);
    expect(code(e2e('@realdata imports the real export'))).toBe('ok');
    expect(code(unitProof('refuses an import on tools below the current version'))).toBe('ok');
    expect(code(unitProof('keeps the layer when the job is cancelled'))).toBe('ok');
    expect(code(unitProof('test_reads_the_rooms', 'python/tests/test_rooms.py'))).toBe('ok');
    expect(
      code(unitProof('TestMission::test_counts_the_chambers', 'python/tests/test_rooms.py')),
    ).toBe('ok');
  });

  it('has nothing to resolve for a run, an eye or a planned proof', () => {
    expect(code({ type: 'run', on: '2026-11-29', what: 'A run.' })).toBe('ok');
    expect(code({ type: 'eye', why: 'By eye.' })).toBe('ok');
    expect(code({ type: 'planned', task: 'T1', what: 'A test.' })).toBe('ok');
  });

  it('reports a file that is not there, naming where it looked', () => {
    const issue = resolveProof(e2e('x', 'gone.spec.ts'), { root });
    expect(issue.code).toBe('proof-file');
    expect(issue.message).toContain('apps/desktop/e2e/gone.spec.ts');
    expect(code(unitProof('x', 'packages/sample/src/gone.test.ts'))).toBe('proof-file');
    expect(code(unitProof('x', 'packages/sample/src'))).toBe('proof-file');
  });

  it('reports a file name in another case, which only Windows would find', () => {
    expect(code(e2e('imports a generated export as a space', 'Check-Flow.spec.ts'))).toBe(
      'proof-file',
    );
  });

  it('refuses a path that leaves the repository or is not written with forward slashes', () => {
    expect(code(e2e('x', '../../../outside.spec.ts'))).toBe('proof-path');
    expect(code(unitProof('x', 'C:/elsewhere/a.test.ts'))).toBe('proof-path');
    expect(code(unitProof('x', '/elsewhere/a.test.ts'))).toBe('proof-path');
    expect(code(unitProof('x', 'packages\\sample\\src\\rooms.test.ts'))).toBe('proof-path');
  });

  it('reports a title the file does not have, and names the nearest one', () => {
    const issue = resolveProof(e2e('moving a finding point survives a re-import'), { root });
    expect(issue.code).toBe('proof-test');
    expect(issue.message).toContain('"moving a finding point survives a second import"');
    expect(code(e2e('a test that was commented out'))).toBe('proof-test');
    expect(code(e2e('Imports a generated export as a space'))).toBe('proof-test');
    expect(code(unitProof('test_commented_out', 'python/tests/test_rooms.py'))).toBe('proof-test');
  });

  it('reports a test that is switched off', () => {
    expect(code(e2e('a test that is switched off'))).toBe('proof-test-skipped');
    expect(code(e2e('a test in a group that is switched off'))).toBe('proof-test-skipped');
    expect(code(unitProof('counts the rooms of a mission'))).toBe('proof-test-skipped');
    expect(code(unitProof('test_runs_on_the_gpu', 'python/tests/test_rooms.py'))).toBe(
      'proof-test-skipped',
    );
  });

  it('reports a test whose vitest group is switched off', () => {
    put(
      'packages/sample/src/groups.test.ts',
      [
        "import { describe, it } from 'vitest';",
        "describe.skip('a group that is off', () => {",
        "  it('counts the chambers of a group that is off', () => {});",
        '});',
        "describe('a live group', () => {",
        "  it('counts the chambers of a live group', () => {});",
        '});',
      ].join('\n'),
    );
    const proof = (test) => ({ type: 'unit', file: 'packages/sample/src/groups.test.ts', test });
    expect(resolveProof(proof('counts the chambers of a live group'), { root })).toBeNull();
    expect(
      resolveProof(proof('counts the chambers of a group that is off'), { root }),
    ).toMatchObject({ code: 'proof-test-skipped' });
  });

  it('reads a file once when it is given a cache', () => {
    const cache = new Map();
    expect(resolveProof(e2e('a title in backticks'), { root, cache })).toBe(null);
    put(`${E2E_FOLDER}/cached.spec.ts`, "test('first', () => {});\n");
    expect(resolveProof(e2e('first', 'cached.spec.ts'), { root, cache })).toBe(null);
    put(`${E2E_FOLDER}/cached.spec.ts`, "test('second', () => {});\n");
    expect(resolveProof(e2e('first', 'cached.spec.ts'), { root, cache })).toBe(null);
    expect(resolveProof(e2e('first', 'cached.spec.ts'), { root })?.code).toBe('proof-test');
  });
});

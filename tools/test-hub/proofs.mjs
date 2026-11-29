// Resolves the proofs of a step against the repository: an `e2e` or `unit` proof names a file
// that exists and a test title that is really declared in it. This is what keeps a step from
// reaching the founder on the word of a test that was renamed, removed or switched off, itself or
// by a group around it (`test.describe.skip`, `describe.skip`, `describe.todo`).
//
// TypeScript and JavaScript files are read with the TypeScript parser, so a title in a comment or
// inside a text is not taken for a test. Python files are read by their `def test_...` lines.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import ts from 'typescript';
import { repoRoot } from './files.mjs';

/** Where the end to end specs lie; an `e2e` proof names a file under it. */
export const E2E_FOLDER = 'apps/desktop/e2e';

/**
 * A test as a file declares it. `matches` is true for a cited title: the same text, or for a
 * title with a computed part (a template, `it.each`) a text with the same fixed words.
 * @typedef {{ title: string, line: number, skipped: boolean, dynamic: boolean,
 *   matches: (cited: string) => boolean }} DeclaredTest
 */

/** A runner: `test`, `it`, or one made by extending them (`engTest`). */
const RUNNER = /^(?:test|it|specify)$|Test$/;
/** A group called by its own name, as Vitest has it: `describe.skip(...)`, `suite.todo(...)`. */
const GROUP = /^(?:describe|suite|context)$/;
/** What may stand between the runner and its call without changing what it declares. */
const MODIFIERS = new Set([
  ...['only', 'skip', 'fixme', 'todo', 'fail', 'fails', 'slow', 'concurrent', 'sequential'],
  ...['serial', 'parallel', 'each', 'for', 'skipIf', 'runIf'],
]);
const OFF = new Set(['skip', 'fixme', 'todo']);
/** The placeholders of an `it.each` title: `%s` and its kin, and `$name`. */
const PLACEHOLDER = /%[sdifjo#$%]|\$[A-Za-z_][\w.]*/g;
/** A title with a computed part needs this many fixed characters to be matched at all. */
const MIN_FIXED = 3;

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The callee of a call as a chain: `test.describe.skip` gives `{ root: 'test', members:
 * ['describe', 'skip'] }`. `it.each(table)` and a tagged table count as part of the chain. Null
 * when the callee is something else.
 */
function chainOf(node) {
  const members = [];
  let at = node;
  for (;;) {
    if (ts.isIdentifier(at)) return { root: at.text, members: members.reverse() };
    if (ts.isPropertyAccessExpression(at)) {
      members.push(at.name.text);
      at = at.expression;
    } else if (ts.isCallExpression(at)) at = at.expression;
    else if (ts.isTaggedTemplateExpression(at)) at = at.tag;
    else return null;
  }
}

/** The parts of a title: a text for what is fixed, null for what is computed. */
function titleParts(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node))
    return [node.head.text, ...node.templateSpans.flatMap((span) => [null, span.literal.text])];
  if (ts.isParenthesizedExpression(node)) return titleParts(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = titleParts(node.left);
    const right = titleParts(node.right);
    return left.concat(right);
  }
  return [null];
}

/** @returns {DeclaredTest | null} */
function declared(parts, { line, skipped, parametrised }) {
  // Join neighbouring fixed parts; an `each` title gets a computed part per placeholder.
  const pieces = [];
  const push = (piece) => {
    const last = pieces.length - 1;
    if (piece !== null && last >= 0 && pieces[last] !== null) pieces[last] += piece;
    else if (piece !== null || pieces[last] !== null || last < 0) pieces.push(piece);
  };
  for (const part of parts) {
    if (part === null || !parametrised) {
      push(part);
      continue;
    }
    part.split(PLACEHOLDER).forEach((fixed, i) => {
      if (i > 0) push(null);
      push(fixed);
    });
  }
  const written = parts
    .map((part) => part ?? '${...}')
    .join('')
    .trim();
  if (!pieces.includes(null)) {
    const title = pieces.join('');
    return { title, line, skipped, dynamic: false, matches: (cited) => cited === title };
  }
  const fixed = pieces.filter((piece) => piece !== null).join('');
  if (fixed.trim().length < MIN_FIXED) return null;
  const pattern = new RegExp(
    `^${pieces.map((piece) => (piece === null ? '[\\s\\S]+?' : escapeRegExp(piece))).join('')}$`,
  );
  const literal = parts.every((part) => part !== null) ? parts.join('') : null;
  return {
    title: literal ?? written,
    line,
    skipped,
    dynamic: true,
    matches: (cited) => cited === literal || pattern.test(cited),
  };
}

/** @returns {DeclaredTest[]} */
function scriptTitles(source, fileName) {
  const kind = /\.[jt]sx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, kind);
  const out = [];
  const visit = (node, groupOff) => {
    let off = groupOff;
    if (ts.isCallExpression(node)) {
      const chain = chainOf(node.expression);
      const [first] = node.arguments;
      if (chain && (RUNNER.test(chain.root) || GROUP.test(chain.root)) && first) {
        const isGroup = GROUP.test(chain.root) || chain.members.includes('describe');
        const members = chain.members.filter((member) => member !== 'describe');
        const plain = members.every((member) => MODIFIERS.has(member));
        const switchedOff = members.some((member) => OFF.has(member));
        if (isGroup && plain && switchedOff) off = true;
        // A test has a title and a body; `test.skip(condition, 'why')` has neither first.
        const hasBody = node.arguments.length > 1 || members.includes('todo');
        if (!isGroup && plain && hasBody) {
          const parts = titleParts(first);
          const found = parts.some((part) => part !== null)
            ? declared(parts, {
                line: file.getLineAndCharacterOfPosition(first.getStart(file)).line + 1,
                skipped: off || switchedOff,
                parametrised: members.includes('each') || members.includes('for'),
              })
            : null;
          if (found) out.push(found);
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, off));
  };
  visit(file, false);
  return out;
}

/** @returns {DeclaredTest[]} */
function pythonTitles(source) {
  const out = [];
  const lines = source.split(/\r?\n/);
  lines.forEach((text, i) => {
    const found = /^\s*(?:async\s+)?def\s+(test_\w*)\s*\(/.exec(text);
    if (!found) return;
    let k = i - 1;
    let skipped = false;
    for (; k >= 0 && /^\s*@/.test(lines[k]); k--)
      if (/^\s*@(?:pytest\.mark\.)?skip\b/.test(lines[k])) skipped = true;
    const title = found[1];
    // pytest names a test in a class as `TestClass::test_name`; the function name decides.
    const matches = (cited) => cited.split('::').at(-1) === title;
    out.push({ title, line: i + 1, skipped, dynamic: false, matches });
  });
  return out;
}

/**
 * The tests a file declares, in file order. A group (`describe`), a hook and the reason of a
 * conditional skip are not tests; a title that is only a variable cannot be read and is left out.
 * @param {string} source
 * @param {string} fileName decides how the file is read (`.py`, `.tsx`, else TypeScript)
 * @returns {DeclaredTest[]}
 */
export function testTitles(source, fileName) {
  return extname(fileName) === '.py' ? pythonTitles(source) : scriptTitles(source, fileName);
}

/** The file an `e2e` or `unit` proof names, from the repository root; null for other proofs. */
export function proofFile(proof) {
  if (proof.type === 'e2e') return `${E2E_FOLDER}/${proof.spec}`;
  if (proof.type === 'unit') return proof.file;
  return null;
}

const words = (text) => new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);

/** The declared title that shares most words with the cited one, or null when none comes near. */
function nearest(cited, tests) {
  const want = words(cited);
  let best = null;
  let bestScore = 0;
  for (const test of tests) {
    const have = words(test.title);
    let shared = 0;
    for (const word of want) if (have.has(word)) shared++;
    const score = shared / Math.max(1, new Set([...want, ...have]).size);
    if (score > bestScore) [best, bestScore] = [test, score];
  }
  return bestScore >= 0.4 ? best : null;
}

/**
 * Checks one proof against the repository. Null when it holds (and for `run`, `eye` and `planned`,
 * which name no file), else `{ code, message }`:
 *
 *   proof-path           the path is absolute, leaves the repository or has a backslash
 *   proof-file           no such file (the name must match in case, as on any computer)
 *   proof-test           the file declares no test with that title
 *   proof-test-skipped   the test is there but switched off (`skip`, `fixme`, `todo`)
 *
 * @param {import('./schema.mjs').Proof} proof
 * @param {{ root?: string, cache?: Map<string, DeclaredTest[] | null> }} [options] `cache` keeps
 *   the tests of each file read, for a run over many proofs
 * @returns {{ code: string, message: string } | null}
 */
export function resolveProof(proof, { root = repoRoot, cache = new Map() } = {}) {
  const file = proofFile(proof);
  if (file === null) return null;
  const named = proof.type === 'e2e' ? proof.spec : proof.file;
  if (/\\|^\/|^[A-Za-z]:/.test(named) || named.split('/').includes('..'))
    return {
      code: 'proof-path',
      message:
        proof.type === 'e2e'
          ? `the spec "${named}" must be a file name under ${E2E_FOLDER}, with forward slashes.`
          : `the file "${named}" must be a path from the repository root, with forward slashes.`,
    };

  if (!cache.has(file)) {
    const path = join(root, file);
    const there =
      existsSync(path) &&
      statSync(path).isFile() &&
      readdirSync(dirname(path)).includes(basename(path));
    cache.set(file, there ? testTitles(readFileSync(path, 'utf8'), file) : null);
  }
  const tests = cache.get(file);
  if (!tests) return { code: 'proof-file', message: `there is no file ${file}.` };

  const matching = tests.filter((test) => test.matches(proof.test));
  if (matching.some((test) => !test.skipped)) return null;
  if (matching.length)
    return {
      code: 'proof-test-skipped',
      message: `the test "${proof.test}" in ${file} (line ${matching[0].line}) is switched off.`,
    };
  const near = nearest(proof.test, tests);
  return {
    code: 'proof-test',
    message:
      `${file} has no test titled "${proof.test}".` +
      (near ? ` The nearest is "${near.title}" (line ${near.line}).` : ''),
  };
}

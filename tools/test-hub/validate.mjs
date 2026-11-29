#!/usr/bin/env node
/* eslint-disable no-console -- CLI output */
// Validates test hub files against the contract of schema.mjs: shape and ids only. The full
// check (order, proofs, labels, states) is check.mjs.
//
//   node tools/test-hub/validate.mjs <file.json> ...   these files, each by its "format"
//   node tools/test-hub/validate.mjs                   every file under docs/testing, and the
//                                                      sections against each other
//   node tools/test-hub/validate.mjs --root <folder>   the same for another checkout
//
// Exit 1 when a file has an issue.
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PATHS, readJson, repoRoot } from './files.mjs';
import { validateByFormat, validateSectionSet } from './schema.mjs';

const argv = process.argv.slice(2);
const rootAt = argv.indexOf('--root');
const root = rootAt === -1 ? repoRoot : resolve(argv[rootAt + 1] ?? '');
const named = argv.filter((arg, i) => !arg.startsWith('--') && (rootAt === -1 || i !== rootAt + 1));

const jsonIn = (folder) =>
  existsSync(join(root, folder))
    ? readdirSync(join(root, folder))
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => join(root, folder, name))
    : [];
const files = named.length
  ? named.map((file) => resolve(file))
  : [
      ...jsonIn(PATHS.sections),
      ...jsonIn(PATHS.results),
      ...(existsSync(join(root, PATHS.flaky)) ? [join(root, PATHS.flaky)] : []),
    ];

let failed = 0;
const sections = [];
for (const file of files) {
  let result;
  try {
    const value = readJson(file);
    result = validateByFormat(value);
    if (result.kind === 'section' && !result.issues.length) sections.push(value);
  } catch (error) {
    result = { kind: null, issues: [{ code: 'unreadable', message: error.message }] };
  }
  if (!result.issues.length) {
    console.log(`ok    ${file} (${result.kind})`);
    continue;
  }
  failed++;
  console.error(`FAIL  ${file}`);
  for (const issue of result.issues) console.error(`  ${issue.message} [${issue.code}]`);
}

if (!named.length) {
  const issues = validateSectionSet(sections);
  if (issues.length) {
    failed++;
    console.error('FAIL  the sections against each other');
    for (const issue of issues) console.error(`  ${issue.message} [${issue.code}]`);
  }
}

if (!files.length) console.log('No test hub files to validate.');
process.exit(failed ? 1 : 0);

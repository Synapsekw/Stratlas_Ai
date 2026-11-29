#!/usr/bin/env node
/* eslint-disable no-console -- release step output */
// Release step (tools/release/dist.mjs): make sure apps/desktop/demo holds a full demo build by
// this generator, then check it for client data. Builds it when it is missing, was built with
// --quick or with a photo set that is not bundled (the quick set, M10 decision 6), or was made by
// another version of tools/demo. Fails the release on any finding.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHOTO_SET_DEFAULT, PHOTO_SETS } from './photo-demo.mjs';
import { generatorStamp } from './stamp.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = join(here, '..', '..', 'apps', 'desktop', 'demo');

let info = null;
try {
  info = JSON.parse(readFileSync(join(out, 'demo.json'), 'utf8'));
} catch {
  // not built yet
}
const stamp = generatorStamp();
const why = !info
  ? 'not built yet'
  : info.quick
    ? 'built with --quick'
    : !PHOTO_SETS[info.photoSet]?.bundled
      ? `the photo demo was built from the ${String(info.photoSet ?? 'quick')} set`
      : info.generator !== stamp
        ? 'built by another version of tools/demo'
        : !existsSync(join(out, 'demo-change-site', 'manifest.json'))
          ? 'the change demo is missing'
          : !existsSync(join(out, 'demo-photo-processing', 'manifest.json'))
            ? 'the photo demo is missing'
            : !existsSync(join(out, 'demo-tower', 'manifest.json'))
              ? 'the Demo tower is missing'
              : !existsSync(join(out, 'demo-chamber', 'manifest.json'))
                ? 'the Demo chamber is missing'
                : null;
const run = (script, args = []) =>
  spawnSync(process.execPath, [join(here, script), ...args], { stdio: 'inherit' }).status ?? 1;

if (why) {
  console.log(`Demo project: building (${why}).`);
  if (run('build-demo.mjs', ['--out', out, '--photo-set', PHOTO_SET_DEFAULT]) !== 0)
    process.exit(1);
} else console.log(`Demo project: up to date (build ${String(info.build).slice(0, 12)}).`);
if (run('check-no-client-data.mjs', [out]) !== 0) process.exit(1);
process.exit(run('check-change-demo.mjs', [out]));

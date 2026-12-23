/* eslint-disable no-console -- local release check */
import { readFile } from 'node:fs/promises';
import {
  compareVolumes,
  formatComparison,
  parseReference,
  parseSeriesCsv,
} from '../apps/desktop/e2e/volumeReference.ts';

const [, , series, reference] = process.argv;
if (!series || !reference) {
  console.error('Usage: pnpm check:volume-release <volume-over-time.csv> <reference.csv>');
  process.exitCode = 2;
} else {
  const { rows, unit } = parseSeriesCsv(await readFile(series, 'utf8'));
  if (unit !== 'm³') throw new Error('Export the project figures in cubic metres.');
  const result = compareVolumes(rows, parseReference(await readFile(reference, 'utf8')));
  console.log(formatComparison(result));
  if (!result.releaseReady) {
    console.error(
      'Release check failed. Supply a fresh figure for every pile on every date and one independent total per date. Check names, duplicates and tolerances.',
    );
    process.exitCode = 1;
  } else console.log('All supplied piles and dates passed the release check.');
}

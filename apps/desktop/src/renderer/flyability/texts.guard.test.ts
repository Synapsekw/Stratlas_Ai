/**
 * Sentences of the confined-space texts that state a fact of the app, each held against the place
 * the fact comes from: the heading of the sidebar's list, the folders the export scan knows, and
 * the units an export of a space with its own frame can be written in.
 */
import {
  findInspectorExports,
  INSPECTOR_EXPORT_FOLDERS,
  INSPECTOR_EXPORT_REQUIRED,
} from '@aio/project/builder';
import { t } from '@aio/ui';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localSuffix } from '../survey/exportHelpers';

const renderer = join(import.meta.dirname, '..');

describe('where the summary says a thing is', () => {
  it('names the sidebar list by the heading it has on screen', () => {
    const sidebar = readFileSync(join(renderer, 'shell', 'Sidebar.tsx'), 'utf8');
    const heading = /<span className="caps">([^<{]+)<\/span>/.exec(sidebar)?.[1];
    expect(heading).toBe('Datasets');
    for (const key of [
      'fly.summary.where.clouds',
      'fly.summary.where.cloudsNoMerged',
      'fly.summary.where.flightLines',
    ] as const) {
      expect(t(key), key).toContain(String(heading));
      // the words of the code, which no screen shows
      expect(t(key), key).not.toMatch(/Layers column/i);
    }
  });
});

describe("the picker's hint for a folder without an export", () => {
  it('names every folder the top folder of an export holds, in order', () => {
    const hint = t('fly.picker.noneHint');
    const named = INSPECTOR_EXPORT_FOLDERS.map((f) => hint.search(new RegExp(`\\b${f}\\b`)));
    expect(named.every((at) => at >= 0)).toBe(true);
    expect([...named].sort((a, b) => a - b)).toEqual(named);
    expect(INSPECTOR_EXPORT_FOLDERS).toHaveLength(7);
    for (const f of INSPECTOR_EXPORT_REQUIRED) expect(INSPECTOR_EXPORT_FOLDERS).toContain(f);
  });

  it('the scan takes a folder that holds them for an export, and not one that lacks a required one', async () => {
    const base = await mkdtemp(join(tmpdir(), 'fly-hint-'));
    try {
      const whole = join(base, 'whole');
      for (const f of INSPECTOR_EXPORT_FOLDERS) await mkdir(join(whole, f), { recursive: true });
      expect((await findInspectorExports(whole)).exports).toEqual([whole]);
      for (const missing of INSPECTOR_EXPORT_REQUIRED) {
        const part = join(base, `no-${missing}`);
        for (const f of INSPECTOR_EXPORT_FOLDERS)
          if (f !== missing) await mkdir(join(part, f), { recursive: true });
        expect((await findInspectorExports(part)).exports, missing).toEqual([]);
      }
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe('what the export dialog says of a space with its own frame', () => {
  it('names no unit: the file follows the unit chosen', () => {
    // the file can end in metres, feet or US survey feet
    expect((['m', 'ft', 'us-ft'] as const).map(localSuffix)).toEqual([
      '_local_m',
      '_local_ft',
      '_local_usft',
    ]);
    const text = t('fly.local.exportOnly');
    expect(text).not.toMatch(/\b(metres?|meters?|feet|foot)\b/i);
    expect(text).toContain('the unit chosen here');
  });
});

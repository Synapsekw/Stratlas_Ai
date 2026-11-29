import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { catalogueTexts, loadCatalogue } from './catalogue.mjs';

const dir = mkdtempSync(join(tmpdir(), 'test-hub-catalogue-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('loadCatalogue', () => {
  it('reads the English catalogue of the app, every module of it', async () => {
    const catalogue = await loadCatalogue();
    expect(catalogue['fly.picker.import']).toBe('Import');
    expect(Object.keys(catalogue).length).toBeGreaterThan(1000);
    for (const value of Object.values(catalogue)) expect(typeof value).toBe('string');
  });

  it('merges every module of a folder and skips what is not a module', async () => {
    const en = join(dir, 'packages', 'ui', 'src', 'i18n', 'en');
    mkdirSync(en, { recursive: true });
    writeFileSync(join(en, 'one.ts'), "export const enOne = { 'one.a': 'First' };\n");
    writeFileSync(
      join(en, 'two.ts'),
      "export const enTwo = { 'two.a': 'Second', 'two.b': 'Third' } as const;\n",
    );
    writeFileSync(join(en, 'one.test.ts'), 'throw new Error("a test file is not read");\n');
    expect(await loadCatalogue(dir)).toEqual({
      'one.a': 'First',
      'two.a': 'Second',
      'two.b': 'Third',
    });
  });

  it('says which folder is missing', async () => {
    await expect(loadCatalogue(join(dir, 'nowhere'))).rejects.toThrow(/i18n/);
  });
});

describe('catalogueTexts', () => {
  it('is the set of texts, for labels written in bold', () => {
    const texts = catalogueTexts({ a: 'Settings', b: 'Import', c: 'Import' });
    expect([...texts].sort()).toEqual(['Import', 'Settings']);
  });
});

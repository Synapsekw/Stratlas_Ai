// The app's English label catalogue, for the check (is a key still there?) and the build (what
// does it read today?). Each file of packages/ui/src/i18n/en/ exports plain objects and imports
// nothing, so Node loads it as it is.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PATHS, repoRoot } from './files.mjs';

/**
 * Every key of the English catalogue with its text.
 * @param {string} [root] the repository root
 * @returns {Promise<Record<string, string>>}
 */
export async function loadCatalogue(root = repoRoot) {
  const folder = join(root, PATHS.catalogue);
  if (!existsSync(folder)) throw new Error(`No label catalogue at ${folder} (${PATHS.catalogue}).`);
  const catalogue = {};
  const modules = readdirSync(folder).filter((name) => /^[^.]+\.ts$/.test(name));
  for (const name of modules.sort()) {
    const loaded = await import(/* @vite-ignore */ pathToFileURL(join(folder, name)).href);
    for (const exported of Object.values(loaded)) {
      if (typeof exported !== 'object' || exported === null) continue;
      for (const [key, text] of Object.entries(exported))
        if (typeof text === 'string') catalogue[key] = text;
    }
  }
  return catalogue;
}

/** The texts of the catalogue: a label written in bold must be one of them. */
export const catalogueTexts = (catalogue) => new Set(Object.values(catalogue));

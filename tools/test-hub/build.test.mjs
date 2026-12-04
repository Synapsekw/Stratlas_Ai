import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DOCUMENT_FILE,
  PAGE_FILE,
  PAGE_FONTS,
  buildModel,
  fillPage,
  fontFaces,
  inlineModules,
  isWholeDocument,
  outputFolder,
  pageName,
  readModel,
  readPrivateConfig,
  runBuild,
  scriptJson,
  sectionRevs,
  staleReasons,
  stepRev,
  validatePrivateConfig,
  wholeDocument,
} from './build.mjs';
import { PUSHED, VERSION_FILES } from './facts.mjs';
import { PATHS, PRIVATE_ENV, readJson } from './files.mjs';
import { EMBED, validatePageModel } from './schema.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const fixturePath = (name) => join(here, '__fixtures__', name);
const fixture = (name) => readJson(fixturePath(`${name}.json`));
const text = (name) => readFileSync(fixturePath(name), 'utf8');
const clone = (value) => JSON.parse(JSON.stringify(value));

const dir = mkdtempSync(join(tmpdir(), 'test-hub-build-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LABELS = {
  'fly.picker.import': 'Import',
  'fly.picker.scanning': 'Reading the export...',
  'fly.picker.imported': 'Already imported, will merge',
};
const FACTS = fixture('page-model').facts;
const BUILT = '2026-11-29T12:00:00Z';
const TEMPLATE = text('build-page.html');
const MODULES = [readFileSync(join(here, 'schema.mjs'), 'utf8'), text('build-logic.mjs')];
const PRIVATE = fixture('build-private');
const PRIVATE_WORDS = 'north-hall';

/** The model of the valid section, with whatever a test changes. */
const modelOf = (o = {}) =>
  buildModel({
    sections: [fixture('section-valid')],
    labels: LABELS,
    facts: FACTS,
    builtAt: BUILT,
    ...o,
  });
const stepsOf = (model) => model.sections[0].groups.flatMap((group) => group.steps);
const stepOf = (model, id) => stepsOf(model).find((step) => step.id === id);

describe('the model', () => {
  it('prints the section as the page model fixture has it: labels, versions, needs, hashes', () => {
    const { model, warnings } = modelOf();
    const expected = fixture('page-model').sections[0];
    expect(warnings).toEqual([]);
    expect(validatePageModel(model)).toEqual([]);
    expect(model.sections[0].groups).toEqual(expected.groups);
    expect(model.sections[0].data).toEqual(expected.data);
    expect(model).toMatchObject({ builtAt: BUILT, private: false, facts: FACTS, flaky: [] });
  });

  it('prints a label in bold from the catalogue, and the versions of the build plain', () => {
    const { model } = modelOf({ labels: { ...LABELS, 'fly.picker.import': 'Bring in' } });
    expect(stepOf(model, 'sr-import-one').do).toBe('Pick one room of X, then **Bring in**.');
    expect(stepOf(model, 'sr-setup-pack').expect).toBe('The version reads 0.36.0.');
    expect(stepOf(model, 'sr-setup-build').expect).toContain('the app version is 0.32.0.');
    expect(JSON.stringify(model)).not.toContain('{{');
  });

  it('prints a need: the pack of the build or the one named, a data letter, a demo', () => {
    const { model } = modelOf({ facts: { ...FACTS, pack: '0.37.0' } });
    expect(stepOf(model, 'sr-import-one').needs).toEqual([
      { type: 'data', value: 'X', text: 'A generated export folder of two rooms.' },
      { type: 'pack', value: '0.37.0', text: 'Processing tools 0.37.0 or later.' },
      { type: 'demo', value: 'Demo tower', text: 'The demo project **Demo tower**.' },
    ]);
    expect(stepOf(model, 'sr-real-import').needs[1]).toEqual({
      type: 'pack',
      value: '0.36.0',
      text: 'Processing tools 0.36.0 or later.',
    });
  });

  it('throws on a key the catalogue does not have, once the section is handed over', () => {
    const labels = { ...LABELS };
    delete labels['fly.picker.scanning'];
    for (const state of ['ready', 'approved']) {
      const section = { ...fixture('section-valid'), state };
      expect(() => modelOf({ sections: [section], labels })).toThrow(
        /sample-rooms: sr-import-one\.expect: no label \{\{fly\.picker\.scanning\}\}/,
      );
    }
  });

  it('prints an unknown key of a draft as [key] and warns, so a draft never stops the page', () => {
    const labels = { ...LABELS };
    delete labels['fly.picker.import'];
    const { model, warnings } = modelOf({ labels });
    expect(stepOf(model, 'sr-import-one').do).toBe(
      'Pick one room of X, then **[fly.picker.import]**.',
    );
    expect(warnings).toEqual([
      'sample-rooms: sr-import-one.do: no label {{fly.picker.import}} in the catalogue.',
      'sample-rooms: sr-real-import.do: no label {{fly.picker.import}} in the catalogue.',
    ]);
  });

  it('sorts the sections by their order and numbers the steps through each', () => {
    const second = clone(fixture('section-valid'));
    Object.assign(second, { id: 'other-rooms', prefix: 'or', order: 2, retired: [] });
    for (const group of second.groups)
      for (const step of group.steps) {
        step.id = step.id.replace(/^sr-/, 'or-');
        step.after = step.after.map((id) => id.replace(/^sr-/, 'or-'));
      }
    const { model } = modelOf({ sections: [fixture('section-valid'), second] });
    expect(model.sections.map((section) => section.id)).toEqual(['other-rooms', 'sample-rooms']);
    expect(stepsOf(model).map((step) => step.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it('carries the ledger, the failures and the plan as they are', () => {
    const ledger = fixture('ledger-valid');
    const flaky = fixture('known-flaky').items;
    const { model } = modelOf({ ledgers: { 'sample-rooms': ledger }, flaky });
    expect(model.sections[0].ledger).toEqual(ledger);
    expect(model.sections[0].plan).toBe('docs/plans/2026-11-29-test-hub.md');
    expect(model.flaky).toEqual(flaky);
    expect(modelOf().model.sections[0].ledger).toBeNull();
  });

  it('refuses a model the contract does not accept', () => {
    expect(() => modelOf({ facts: { ...FACTS, app: 'next' } })).toThrow(
      /The page model is not sound:\n\s+facts\.app: must be a version/,
    );
  });
});

describe('the text hash', () => {
  it('is the start of the SHA-256 of the five printed texts, an absent question empty', () => {
    const printed = {
      title: 'The page and the app are the same build',
      where: '**Settings** > **About**',
      do: 'Compare the commit in the top bar of this page with the one the app shows.',
      expect: 'Both read the same commit, and the app version is 0.32.0.',
    };
    expect(stepRev(printed)).toBe('74f07e0451f3');
    expect(stepRev({ ...printed, asks: '' })).toBe('74f07e0451f3');
    expect(stepRev({ ...printed, asks: 'Why?' })).not.toBe('74f07e0451f3');
  });

  it('keeps the hash of every unchanged step as it was before lists and was', () => {
    // pinned: a change here would make every answer the founder gave due again
    const revs = Object.fromEntries(stepsOf(modelOf().model).map((step) => [step.id, step.rev]));
    expect(revs).toEqual({
      'sr-setup-build': '74f07e0451f3',
      'sr-setup-pack': '12b52d2f4d9e',
      'sr-import-one': '355e890290bf',
      'sr-import-again': '8937518b0bd8',
      'sr-real-import': 'f2ce8865be3c',
    });
    expect(sectionRevs(fixture('section-valid'), { labels: LABELS, ...FACTS })).toEqual(revs);
  });

  it('prints a list of do or expect item by item, and hashes its items on their own lines', () => {
    const listed = clone(fixture('section-valid'));
    const step = listed.groups[1].steps[0];
    const lines = ['Drop the folder on the library.', 'Click {{fly.picker.import}}.'];
    step.do = lines;
    step.expect = ['One row per inspection.'];
    const { model } = modelOf({ sections: [listed] });
    const printed = stepOf(model, 'sr-import-one');
    expect(printed.do).toEqual(['Drop the folder on the library.', 'Click **Import**.']);
    expect(printed.expect).toEqual(['One row per inspection.']);
    expect(validatePageModel(model)).toEqual([]);
    const flat = clone(listed);
    flat.groups[1].steps[0].do = lines.join('\n');
    flat.groups[1].steps[0].expect = 'One row per inspection.';
    expect(stepOf(modelOf({ sections: [flat] }).model, 'sr-import-one').rev).toBe(printed.rev);
  });

  it('carries was into the model, and warns when it lists the hash the step has now', () => {
    const before = stepOf(modelOf().model, 'sr-import-one').rev;
    const withWas = clone(fixture('section-valid'));
    withWas.groups[1].steps[0].was = ['0123456789ab'];
    const { model, warnings } = modelOf({ sections: [withWas] });
    expect(stepOf(model, 'sr-import-one')).toMatchObject({ rev: before, was: ['0123456789ab'] });
    expect(warnings).toEqual([]);
    withWas.groups[1].steps[0].was = [before];
    expect(modelOf({ sections: [withWas] }).warnings).toEqual([
      `sample-rooms: sr-import-one.was lists ${before}, the step's text hash now; drop it.`,
    ]);
  });

  it('changes with the text of a step, and with the label or version it prints', () => {
    const before = modelOf().model;
    const reworded = clone(fixture('section-valid'));
    reworded.groups[1].steps[0].title = 'Import one export folder';
    expect(stepOf(modelOf({ sections: [reworded] }).model, 'sr-import-one').rev).not.toBe(
      stepOf(before, 'sr-import-one').rev,
    );
    const relabelled = modelOf({ labels: { ...LABELS, 'fly.picker.imported': 'Merged' } }).model;
    expect(stepOf(relabelled, 'sr-import-again').rev).not.toBe(
      stepOf(before, 'sr-import-again').rev,
    );
    expect(stepOf(relabelled, 'sr-import-one').rev).toBe(stepOf(before, 'sr-import-one').rev);
    const bumped = modelOf({ facts: { ...FACTS, pack: '0.37.0' } }).model;
    expect(stepOf(bumped, 'sr-setup-pack').rev).not.toBe(stepOf(before, 'sr-setup-pack').rev);
  });

  it('does not change when a step moves, or with its kind, needs, proof or covers', () => {
    const before = modelOf().model;
    const moved = clone(fixture('section-valid'));
    const [one, again] = moved.groups[1].steps;
    again.after = ['sr-setup-pack'];
    one.after = ['sr-import-again'];
    moved.groups[1].steps = [again, one];
    Object.assign(one, { kind: 'eye', needs: [], covers: ['docs/**'] });
    one.proof = [{ type: 'eye', why: 'Changed for the test.' }];
    const after = modelOf({ sections: [moved] }).model;
    expect(stepOf(after, 'sr-import-one').n).toBe(4);
    expect(stepOf(before, 'sr-import-one').n).toBe(3);
    for (const id of ['sr-import-one', 'sr-import-again'])
      expect(stepOf(after, id).rev).toBe(stepOf(before, id).rev);
  });
});

describe('the retest list in the model', () => {
  it('hands each section its ledger, its fix commits and the changed files', () => {
    const ledger = fixture('ledger-valid');
    const asked = [];
    const { model } = modelOf({
      ledgers: { 'sample-rooms': ledger },
      landed: (given) => {
        asked.push(given);
        return { 'sr-import-one': ['abc1234'] };
      },
      changedSince: () => ['apps/desktop/src/renderer/flyability/Picker.tsx'],
    });
    expect(asked).toEqual([ledger]);
    // the hashes of the fixture ledger are made up, so every answered step also reads differently
    expect(model.sections[0].retest).toEqual([
      {
        step: 'sr-setup-build',
        reasons: [
          { reason: 'text-changed' },
          { reason: 'code-changed', detail: 'apps/desktop/src/renderer/flyability/Picker.tsx' },
        ],
      },
      {
        step: 'sr-setup-pack',
        reasons: [
          { reason: 'text-changed' },
          { reason: 'code-changed', detail: 'apps/desktop/src/renderer/flyability/Picker.tsx' },
        ],
      },
      {
        step: 'sr-import-one',
        reasons: [
          { reason: 'failed' },
          { reason: 'fix-landed', detail: 'abc1234' },
          { reason: 'text-changed' },
        ],
      },
      { step: 'sr-import-again', reasons: [{ reason: 'text-changed' }] },
      { step: 'sr-real-import', reasons: [{ reason: 'never-run' }] },
    ]);
  });

  it('finds no step due when the answers carry the hashes the build prints', () => {
    const ledger = fixture('ledger-valid');
    const revs = Object.fromEntries(stepsOf(modelOf().model).map((step) => [step.id, step.rev]));
    for (const [id, answer] of Object.entries(ledger.runs[1].steps)) {
      answer.rev = revs[id];
      answer.s = 'pass';
    }
    ledger.fixes = [];
    const { model } = modelOf({ ledgers: { 'sample-rooms': ledger } });
    expect(model.sections[0].retest).toEqual([
      { step: 'sr-real-import', reasons: [{ reason: 'never-run' }] },
    ]);
  });

  it('has no retest list for a section nobody tested', () => {
    expect(modelOf().model.sections[0].retest).toEqual([]);
  });
});

describe('the private folder', () => {
  it('replaces the generic words of a letter, in the section and in every need', () => {
    const { model } = modelOf({ privateConfig: PRIVATE });
    const words = PRIVATE.data['sample-rooms'].R;
    expect(model.private).toBe(true);
    expect(model.sections[0].data).toEqual({
      X: 'A generated export folder of two rooms.',
      R: words,
    });
    expect(stepOf(model, 'sr-real-import').needs[0]).toEqual({
      type: 'data',
      value: 'R',
      text: words,
    });
    expect(stepOf(model, 'sr-import-one').needs[0].text).toBe(
      'A generated export folder of two rooms.',
    );
  });

  it('leaves the text hashes as they are, so an answer fits both builds', () => {
    const generic = stepsOf(modelOf().model).map((step) => step.rev);
    expect(stepsOf(modelOf({ privateConfig: PRIVATE }).model).map((step) => step.rev)).toEqual(
      generic,
    );
  });

  it('carries nothing private in a build without it', () => {
    const { model } = modelOf();
    expect(model.private).toBe(false);
    const html = fillPage(TEMPLATE, model, MODULES);
    expect(html).not.toContain(PRIVATE_WORDS);
    expect(fillPage(TEMPLATE, modelOf({ privateConfig: PRIVATE }).model, MODULES)).toContain(
      PRIVATE_WORDS,
    );
  });

  it('marks a build private even when the folder explains nothing', () => {
    expect(modelOf({ privateConfig: { data: {} } }).model.private).toBe(true);
  });

  it('refuses a section or a letter that does not exist', () => {
    expect(() => modelOf({ privateConfig: { data: { 'no-such': { R: 'x' } } } })).toThrow(
      /names the section "no-such"/,
    );
    expect(() => modelOf({ privateConfig: { data: { 'sample-rooms': { Q: 'x' } } } })).toThrow(
      /explains Q of "sample-rooms"/,
    );
  });

  it('accepts only the shape it knows', () => {
    expect(validatePrivateConfig({})).toEqual({ data: {} });
    expect(validatePrivateConfig(PRIVATE)).toEqual(PRIVATE);
    expect(() => validatePrivateConfig([])).toThrow(/must be an object/);
    expect(() => validatePrivateConfig({ notes: {} })).toThrow(/has no field "notes"/);
    expect(() => validatePrivateConfig({ data: { a: { r: 'x' } } })).toThrow(/no data letter/);
    expect(() => validatePrivateConfig({ data: { a: { R: ' ' } } })).toThrow(/needs a text/);
    expect(() => validatePrivateConfig({ data: { a: 'x' } })).toThrow(/object of letters/);
  });

  it('reads config.json of the folder, and an empty config without it', () => {
    const folder = join(dir, 'private-read');
    mkdirSync(folder, { recursive: true });
    expect(readPrivateConfig(folder)).toEqual({ data: {} });
    writeFileSync(join(folder, 'config.json'), JSON.stringify(PRIVATE));
    expect(readPrivateConfig(folder)).toEqual(PRIVATE);
  });
});

describe('the page', () => {
  const { model } = modelOf({ ledgers: { 'sample-rooms': fixture('ledger-valid') } });

  it('writes JSON that cannot end a script element', () => {
    const separators = String.fromCharCode(0x2028, 0x2029);
    const value = { a: `</script><!-- ${separators}` };
    const json = scriptJson(value);
    expect(json).not.toContain('<');
    expect(json).not.toMatch(new RegExp(`[${separators}]`));
    expect(JSON.parse(json)).toEqual(value);
  });

  it('fills both marks, and the model reads back as it was', () => {
    const html = fillPage(TEMPLATE, model, MODULES);
    // the inlined contract still spells both marks, as the values of EMBED
    expect(html).toContain(`id="${EMBED.modelElementId}">{"format":"quadrion-test-page/1"`);
    expect(html).not.toMatch(/<script>\s*\/\*__TEST_HUB_LOGIC__\*\/\s*<\/script>/);
    expect(html).toContain('<h1>Test hub (stand-in)</h1>');
    expect(readModel(html)).toEqual(model);
  });

  it('inlines the contract and the logic as one script a browser can run', () => {
    const script = inlineModules(MODULES);
    expect(script).not.toMatch(/^(?:import|export)\b/m);
    expect(script).not.toMatch(/<\/script/i);
    const line = runInNewContext(
      `${script}\nsummaryLine(model) + ' ' + CLOSING_TAG + ' ' + countSteps(section)`,
      {
        model,
        section: fixture('section-valid'),
      },
    );
    expect(line).toBe(
      '1 sections, 9 phases, built from fbe83c150, own data is phase 9 </script> 5',
    );
  });

  it('keeps the page whole: one closing tag per script element of the stand-in', () => {
    const html = fillPage(TEMPLATE, model, MODULES);
    expect(html.match(/<\/script>/g)).toHaveLength(3);
  });

  it('wants each mark exactly once', () => {
    expect(() => fillPage('<p>nothing</p>', model, MODULES)).toThrow(
      /__TEST_HUB_MODEL__ exactly once; it has 0/,
    );
    expect(() => fillPage(`${TEMPLATE}<script>${EMBED.logic}</script>`, model, MODULES)).toThrow(
      /__TEST_HUB_LOGIC__\*\/ exactly once; it has 2/,
    );
  });

  it('does not expand a dollar pattern of the model or the logic', () => {
    const tricky = clone(model);
    tricky.sections[0].title = "Rooms $& $1 $' $$";
    expect(readModel(fillPage(TEMPLATE, tricky, MODULES)).sections[0].title).toBe(
      "Rooms $& $1 $' $$",
    );
  });

  it('refuses logic it cannot inline', () => {
    const [schema] = MODULES;
    expect(() => inlineModules([schema, "import { readFileSync } from 'node:fs';\n"])).toThrow(
      /imports "node:fs"; it may import '\.\/schema\.mjs' only/,
    );
    expect(() => inlineModules([schema, 'const a = 1;\nexport default a;\n'])).toThrow(
      /cannot inline: "export default a;"/,
    );
    expect(() => inlineModules([schema, 'const a = 1;\nexport { a };\n'])).toThrow(/cannot inline/);
    expect(() => inlineModules([schema, "import './schema.mjs';\n"])).toThrow(/cannot inline/);
    expect(() => inlineModules([schema, 'export const PHASES = [];\n'])).toThrow(
      /does not parse as one script: .*PHASES/,
    );
  });

  it('keeps what a module does not export to itself', () => {
    // the contract has helpers called section, step and text; the logic and the page may use them
    const logic = [
      'const section = 1;',
      'const text = 2;',
      'export const sum = () => section + text;',
    ];
    const script = inlineModules([MODULES[0], logic.join('\n')]);
    expect(runInNewContext(`${script}\nconst step = 3;\nsum() + step + PHASES.length`)).toBe(15);
    expect(runInNewContext(`${script}\ntypeof section + typeof collector`)).toBe(
      'undefinedundefined',
    );
  });

  it('knows a whole document from a fragment, and wraps a fragment', () => {
    expect(isWholeDocument(TEMPLATE)).toBe(false);
    expect(isWholeDocument('\n<!DOCTYPE html><html></html>')).toBe(true);
    expect(isWholeDocument('<html lang="en"></html>')).toBe(true);
    const whole = wholeDocument(fillPage(TEMPLATE, model, MODULES));
    expect(isWholeDocument(whole)).toBe(true);
    expect(readModel(whole)).toEqual(model);
  });

  it('reads no model from a file that holds none', () => {
    expect(readModel('<p>nothing</p>')).toBeNull();
    expect(readModel('<script id="test-hub-model">not json</script>')).toBeNull();
  });
});

describe('a stale build', () => {
  const built = modelOf({ ledgers: { 'sample-rooms': fixture('ledger-valid') } }).model;
  const fresh = (change) => {
    const model = clone(built);
    change(model);
    return model;
  };

  it('is current against the same model built later', () => {
    expect(staleReasons(built, { ...clone(built), builtAt: '2026-12-01T00:00:00Z' })).toEqual([]);
  });

  it('says what moved', () => {
    expect(
      staleReasons(
        built,
        fresh((m) => (m.facts.commit = 'abc1234')),
      ),
    ).toEqual(['It was built from fbe83c150; the checkout is at abc1234.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.facts.lastPushed = 'fbe83c150')),
      ),
    ).toEqual(['The versions, the branch or what is pushed changed since it was built.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.sections[0].groups[0].steps[0].title = 'New')),
      ),
    ).toEqual(['The steps of sample-rooms changed.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.sections[0].state = 'ready')),
      ),
    ).toEqual(['The steps of sample-rooms changed.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.sections[0].ledger.fixes = [])),
      ),
    ).toEqual(['The results of sample-rooms changed.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.sections[0].retest = [])),
      ),
    ).toEqual(['The retest list of sample-rooms changed.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.flaky = fixture('known-flaky').items)),
      ),
    ).toEqual(['The known occasional failures changed.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.private = true)),
      ),
    ).toEqual(['It is the generic build; a private one is asked for.']);
  });

  it('names a section that came or went', () => {
    const other = { ...clone(built.sections[0]), id: 'other-rooms' };
    expect(
      staleReasons(
        built,
        fresh((m) => m.sections.push(other)),
      ),
    ).toEqual(['The section other-rooms is new.']);
    expect(
      staleReasons(
        built,
        fresh((m) => (m.sections = [])),
      ),
    ).toEqual(['The section sample-rooms is gone.']);
  });
});

// ---- the command, on a made-up checkout --------------------------------------------------------

const GIT = {
  'rev-parse --short HEAD': 'fbe83c150',
  'show -s --format=%cI HEAD': '2026-11-29T08:30:00+00:00',
  'branch --show-current': 'main',
  [`rev-parse --short --verify --quiet ${PUSHED}`]: '3779e46c5',
  [`log --format=%h%x09%s ${PUSHED}..HEAD`]:
    'fbe83c150\tdocs(plans): a permanent test hub for founder testing',
  'diff --name-only fbe83c150..HEAD': '',
  'diff --name-only 112f7b456..HEAD': 'apps/desktop/src/main/jobsStart.ts',
};

/** A git that answers from a table; `ignored` lists the folders `check-ignore` accepts. */
function fakeGit(answers = GIT, ignored = []) {
  return (args) => {
    const key = args.join(' ');
    if (args[0] === 'check-ignore') {
      if (ignored.some((folder) => args.at(-1).startsWith(folder))) return '';
      throw new Error('not ignored');
    }
    if (!Object.hasOwn(answers, key)) throw new Error(`git ${key} failed`);
    return answers[key];
  };
}

/** A checkout with one section, its ledger, the failures file, three labels and the versions. */
function checkout(name) {
  const root = join(dir, name);
  const write = (file, content) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  write(`${PATHS.sections}/sample-rooms.json`, text('section-valid.json'));
  write(`${PATHS.results}/sample-rooms.json`, text('ledger-valid.json'));
  write(PATHS.flaky, text('known-flaky.json'));
  write(`${PATHS.catalogue}/labels.ts`, `export const en = ${JSON.stringify(LABELS)};\n`);
  write(VERSION_FILES.app, '{ "version": "0.32.0" }');
  write(VERSION_FILES.pack, '[project]\nname = "aio-pipelines"\nversion = "0.36.0"\n');
  return root;
}

const STAND_IN = [
  '--page',
  fixturePath('build-page.html'),
  '--logic',
  fixturePath('build-logic.mjs'),
];

/** Runs the command on a checkout; `lines` is what it printed. */
async function run(root, argv = [], { env = {}, git = fakeGit(), now = new Date(BUILT) } = {}) {
  const lines = [];
  const result = await runBuild({
    root,
    argv: [...argv, ...STAND_IN],
    env,
    now,
    git,
    say: (line) => lines.push(line),
  });
  return { ...result, lines };
}

describe('the command', () => {
  it('prints the text hash of every step of one section with --revs, and writes nothing', async () => {
    const root = checkout('revs');
    const { code, files, lines } = await run(root, ['--revs', 'sample-rooms']);
    expect(code).toBe(0);
    expect(files).toEqual([]);
    expect(existsSync(join(root, PATHS.dist))).toBe(false);
    const model = (await run(checkout('revs-model'))).model;
    const steps = model.sections[0].groups.flatMap((group) => group.steps);
    expect(lines).toEqual(steps.map((step) => `${step.id} ${step.rev} ${step.title}`));
    await expect(run(root, ['--revs', 'no-such'])).rejects.toThrow(/no section "no-such"/);
  });

  it('writes the generic build to the ignored dist: the page, and a whole document of it', async () => {
    const root = checkout('generic');
    const { code, model, files, lines } = await run(root);
    expect(code).toBe(0);
    expect(files).toEqual([
      join(root, PATHS.dist, PAGE_FILE),
      join(root, PATHS.dist, DOCUMENT_FILE),
    ]);
    const page = readFileSync(files[0], 'utf8');
    expect(readModel(page)).toEqual(model);
    expect(readFileSync(files[1], 'utf8')).toBe(wholeDocument(page));
    expect(validatePageModel(model)).toEqual([]);
    expect(model).toMatchObject({ builtAt: BUILT, private: false, facts: FACTS });
    expect(model.sections[0].ledger).toEqual(fixture('ledger-valid'));
    expect(model.flaky).toEqual(fixture('known-flaky').items);
    expect(lines.join('\n')).toMatch(/Sample rooms\s+building\s+5 steps, 5 due for a retest/);
    expect(lines.join('\n')).toContain(
      'No private folder: the generic build, safe to show anyone.',
    );
  });

  it('writes one file when the page is a whole document already', async () => {
    const root = checkout('whole');
    const page = join(dir, 'whole-page.html');
    writeFileSync(page, `<!doctype html><html><body>${TEMPLATE}</body></html>`);
    const { files } = await run(root, ['--page', page]);
    expect(files).toEqual([join(root, PATHS.dist, PAGE_FILE)]);
    expect(existsSync(join(root, PATHS.dist, DOCUMENT_FILE))).toBe(false);
  });

  it('merges the private folder and writes that build into the folder, not the checkout', async () => {
    const root = checkout('private');
    const folder = join(dir, 'private-folder');
    mkdirSync(folder, { recursive: true });
    cpSync(fixturePath('build-private.json'), join(folder, 'config.json'));
    const { model, files, lines } = await run(root, ['--private', folder]);
    expect(files[0]).toBe(join(folder, 'dist', PAGE_FILE));
    expect(model.private).toBe(true);
    expect(readFileSync(files[0], 'utf8')).toContain(PRIVATE_WORDS);
    expect(existsSync(join(root, PATHS.dist))).toBe(false);
    expect(lines.join('\n')).toContain('This page is private');
  });

  it('takes the private folder from the environment, and --public leaves it unread', async () => {
    const root = checkout('environment');
    const folder = join(dir, 'private-env');
    mkdirSync(folder, { recursive: true });
    cpSync(fixturePath('build-private.json'), join(folder, 'config.json'));
    const env = { [PRIVATE_ENV]: folder };
    expect((await run(root, [], { env })).files[0]).toBe(join(folder, 'dist', PAGE_FILE));
    // a config that cannot even be parsed: the generic build never opens it
    writeFileSync(join(folder, 'config.json'), '{ not json');
    await expect(run(root, [], { env })).rejects.toThrow(/not valid JSON/);
    const generic = await run(root, ['--public'], { env });
    expect(generic.files[0]).toBe(join(root, PATHS.dist, PAGE_FILE));
    expect(generic.model.private).toBe(false);
    expect(readFileSync(generic.files[0], 'utf8')).not.toContain(PRIVATE_WORDS);
  });

  it('refuses a private folder inside the checkout', async () => {
    const root = checkout('inside');
    await expect(run(root, ['--private', join(root, 'local')])).rejects.toThrow(
      /inside the repository/,
    );
  });

  it('writes a private build inside the checkout only where git ignores it', async () => {
    const root = checkout('ignored');
    const folder = join(dir, 'private-out');
    mkdirSync(folder, { recursive: true });
    const tracked = join(root, 'docs', 'out');
    await expect(run(root, ['--private', folder, '--out', tracked])).rejects.toThrow(
      /A private build cannot go to .*git does not ignore it/,
    );
    expect(existsSync(tracked)).toBe(false);
    const dist = join(root, PATHS.dist);
    const { files } = await run(root, ['--private', folder, '--out', dist], {
      git: fakeGit(GIT, [dist]),
    });
    expect(files[0]).toBe(join(dist, PAGE_FILE));
    // the generic build may go anywhere
    expect((await run(root, ['--out', tracked])).files[0]).toBe(join(tracked, PAGE_FILE));
  });

  it('picks the output folder by the kind of build', () => {
    const git = fakeGit();
    const root = join(dir, 'x');
    expect(outputFolder({ root, folder: null, out: null, git })).toBe(join(root, PATHS.dist));
    expect(outputFolder({ root, folder: join(dir, 'p'), out: null, git })).toBe(
      join(dir, 'p', 'dist'),
    );
    expect(outputFolder({ root, folder: join(dir, 'p'), out: join(dir, 'q'), git })).toBe(
      join(dir, 'q'),
    );
  });

  it('stops on a section the contract does not accept', async () => {
    const root = checkout('broken');
    writeFileSync(join(root, PATHS.sections, 'broken.json'), text('section-broken.json'));
    await expect(run(root)).rejects.toThrow(/docs\/testing\/sections\/.*\.json is not sound:/);
  });

  it('stops when the page or its logic is not there', async () => {
    const root = checkout('no-page');
    await expect(run(root, ['--page', join(dir, 'missing.html')])).rejects.toThrow(
      /missing\.html is not there; the page cannot be built/,
    );
  });

  it('builds without any section, ledger or failures file', async () => {
    const root = checkout('empty');
    rmSync(join(root, 'docs'), { recursive: true });
    const { code, model } = await run(root);
    expect(code).toBe(0);
    expect(model).toMatchObject({ sections: [], flaky: [] });
  });
});

describe('the command with --check', () => {
  it('says a page was never built', async () => {
    const { code, lines } = await run(checkout('check-none'), ['--check']);
    expect(code).toBe(1);
    expect(lines[0]).toMatch(/^Stale: no page was built yet at /);
  });

  it('finds a build current whenever it is asked, and writes nothing', async () => {
    const root = checkout('check-current');
    await run(root);
    const page = join(root, PATHS.dist, PAGE_FILE);
    const before = readFileSync(page, 'utf8');
    const { code, lines, files } = await run(root, ['--check'], {
      now: new Date('2026-12-05T00:00:00Z'),
    });
    expect(lines).toEqual([`Current: ${page} (built ${BUILT} from fbe83c150).`]);
    expect(code).toBe(0);
    expect(files).toEqual([]);
    expect(readFileSync(page, 'utf8')).toBe(before);
  });

  it('finds it stale after a commit, a changed step, a new result or a changed page', async () => {
    const root = checkout('check-stale');
    await run(root);
    const moved = fakeGit({
      ...GIT,
      'rev-parse --short HEAD': 'abc1234',
      'diff --name-only fbe83c150..HEAD': 'docs/NORTH-STAR.md',
    });
    const commit = await run(root, ['--check'], { git: moved });
    expect(commit.code).toBe(1);
    expect(commit.lines[1]).toBe('  It was built from fbe83c150; the checkout is at abc1234.');

    const sectionFile = join(root, PATHS.sections, 'sample-rooms.json');
    const section = readJson(sectionFile);
    section.groups[0].steps[0].do = 'Compare the two commits.';
    writeFileSync(sectionFile, JSON.stringify(section));
    const steps = await run(root, ['--check']);
    expect(steps.code).toBe(1);
    expect(steps.lines.slice(1)).toEqual(['  The steps of sample-rooms changed.']);
    await run(root);
    expect((await run(root, ['--check'])).code).toBe(0);

    const ledgerFile = join(root, PATHS.results, 'sample-rooms.json');
    const ledger = readJson(ledgerFile);
    ledger.fixes = [];
    writeFileSync(ledgerFile, JSON.stringify(ledger));
    expect((await run(root, ['--check'])).lines.slice(1)).toEqual([
      '  The results of sample-rooms changed.',
    ]);
    await run(root);

    const page = join(dir, 'changed-page.html');
    writeFileSync(page, TEMPLATE.replace('(stand-in)', '(changed)'));
    const changed = await run(root, ['--check', '--page', page]);
    expect(changed.code).toBe(1);
    expect(changed.lines.slice(1)).toEqual(['  The page itself or its logic changed.']);
  });

  it('checks the private build in the private folder', async () => {
    const root = checkout('check-private');
    const folder = join(dir, 'private-check');
    mkdirSync(folder, { recursive: true });
    await run(root);
    expect((await run(root, ['--check', '--private', folder])).code).toBe(1);
    await run(root, ['--private', folder]);
    expect((await run(root, ['--check', '--private', folder])).code).toBe(0);
    cpSync(fixturePath('build-private.json'), join(folder, 'config.json'));
    const { code, lines } = await run(root, ['--check', '--private', folder]);
    expect(code).toBe(1);
    expect(lines.slice(1)).toEqual(['  The steps of sample-rooms changed.']);
  });

  it('finds a file without a model stale', async () => {
    const root = checkout('check-empty');
    mkdirSync(join(root, PATHS.dist), { recursive: true });
    writeFileSync(join(root, PATHS.dist, PAGE_FILE), '<p>nothing</p>');
    const { code, lines } = await run(root, ['--check']);
    expect(code).toBe(1);
    expect(lines[0]).toMatch(/holds no page model\.$/);
  });
});

describe('the real page and its modules', () => {
  const page = readFileSync(join(here, 'page.html'), 'utf8');
  const real = [
    readFileSync(join(here, 'schema.mjs'), 'utf8'),
    readFileSync(join(here, 'logic.mjs'), 'utf8'),
  ];
  const tags = (html, pattern) => html.match(pattern)?.length ?? 0;

  it('ends no script element early, whatever the modules and the model spell', () => {
    const closing = '</scr' + 'ipt>';
    const { model } = modelOf();
    model.sections[0].title = `A title with ${closing} and <!-- in it`;
    const spelled = [`// a comment that says ${closing}\n${real[0]}`, real[1]];
    const html = fillPage(page, model, spelled);
    expect(tags(html, /<\/script/gi)).toBe(tags(page, /<\/script/gi));
    expect(tags(html, /<script/gi)).toBe(tags(page, /<script/gi));
    expect(readModel(html).sections[0].title).toBe(model.sections[0].title);
    expect(inlineModules(spelled)).not.toMatch(/<\/script/i);
  });

  it('lets no module open a comment in the script element: "<!--" is written apart', () => {
    // Inside a script element "<!--" followed by "<script" starts a state in which the next
    // closing tag does not end the element. A module may spell both, in a text and in a
    // comment; inlined, neither is left as it was, and the text still reads the same.
    const opener = '<!' + '--';
    const tag = '<scr' + 'ipt>';
    const spelled = [
      real[0],
      `// a comment that says ${opener} and then ${tag}\n${real[1]}\nexport const OPENER = '${opener} ${tag}';\n`,
    ];
    const script = inlineModules(spelled);
    expect(script).not.toContain(opener);
    expect(runInNewContext(`${script}\nOPENER`)).toBe(`${opener} ${tag}`);
    const { model } = modelOf();
    const html = fillPage(page, model, spelled);
    expect(html.slice(html.indexOf(EMBED.modelElementId))).not.toContain(opener);
    expect(tags(html, /<\/script/gi)).toBe(tags(page, /<\/script/gi));
    // the same modules without that text need no such escape: the test above is about it alone
    expect(inlineModules(real)).not.toContain(opener);
  });

  it('holds each mark once and asks no other computer for anything', () => {
    for (const mark of [EMBED.model, EMBED.logic, EMBED.fonts])
      expect(page.split(mark)).toHaveLength(2);
    const html = fillPage(page, modelOf().model, real, "@font-face{font-family:'X'}");
    expect(html).toContain("@font-face{font-family:'X'}");
    // the inlined contract still spells the mark, as a text; the style element no longer has it
    expect(html.slice(0, html.indexOf('</style>'))).not.toContain(EMBED.fonts);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i);
    expect(html).not.toMatch(/@import|url\(\s*["']?https?:/i);
  });

  it('writes the line separators of a text as escapes it builds from their codes', () => {
    const separators = String.fromCharCode(0x2028, 0x2029);
    const { model } = modelOf();
    model.sections[0].title = `Two${separators}lines`;
    const html = fillPage(page, model, real);
    expect(html).not.toContain(separators[0]);
    expect(html).not.toContain(separators[1]);
    expect(readModel(html).sections[0].title).toBe(model.sections[0].title);
    for (const file of ['build.mjs', 'logic.mjs', 'schema.mjs', 'record.mjs', 'page.html']) {
      const source = readFileSync(join(here, file), 'utf8');
      expect(source.includes(separators[0]) || source.includes(separators[1])).toBe(false);
      expect(source).not.toMatch(/\u202[89]/);
    }
  });
});

describe('the fonts of the page', () => {
  it('are written into the page as data, one rule per weight', () => {
    const { css, missing } = fontFaces(join(here, '..', '..'));
    expect(missing).toEqual([]);
    const count = PAGE_FONTS.reduce((n, font) => n + font.weights.length, 0);
    expect(css.match(/@font-face/g)).toHaveLength(count);
    expect(css).toMatch(/font-family:'IBM Plex Sans';font-style:normal;font-weight:400/);
    expect(css).not.toMatch(/https?:/);
  });

  it('are left out where they are not installed, and say so', () => {
    const { css, missing } = fontFaces(dir);
    expect(css).toBe('');
    expect(missing).toHaveLength(7);
  });

  it('go to a page that holds the fonts mark, once, and never close its style', () => {
    const template = TEMPLATE.replace('<script', `<style>${EMBED.fonts}</style><script`);
    const html = fillPage(template, modelOf().model, MODULES, '@font-face{}');
    expect(html).toContain('<style>@font-face{}</style>');
    expect(fillPage(TEMPLATE, modelOf().model, MODULES, '@font-face{}')).not.toContain(
      '@font-face',
    );
    expect(() => fillPage(template, modelOf().model, MODULES, '</style>')).toThrow(/style element/);
    expect(() => fillPage(template + EMBED.fonts, modelOf().model, MODULES)).toThrow(/once/);
  });
});

describe('an archived section in the model', () => {
  const archived = () => ({
    ...fixture('section-valid'),
    state: 'archived',
    note: 'docs/sessions/2026-10-31-1046-a-note.md',
  });

  it('carries its note, and nothing is ever due in it', () => {
    const ledger = fixture('ledger-valid');
    const { model } = modelOf({ sections: [archived()], ledgers: { 'sample-rooms': ledger } });
    expect(model.sections[0]).toMatchObject({
      state: 'archived',
      note: 'docs/sessions/2026-10-31-1046-a-note.md',
      retest: [],
    });
    expect(modelOf({ ledgers: { 'sample-rooms': ledger } }).model.sections[0].retest).not.toEqual(
      [],
    );
  });

  it('may have no steps, and still needs every label it prints', () => {
    const { model } = modelOf({ sections: [{ ...archived(), groups: [] }] });
    expect(model.sections[0].groups).toEqual([]);
    expect(() => modelOf({ sections: [archived()], labels: {} })).toThrow(/no label/);
  });
});

describe('a demo project and the build that introduced it', () => {
  const withDemo = () => ({ ...fixture('section-valid'), demos: { 'Demo tower': '4ea2c11' } });
  const demoNeed = (o) =>
    stepOf(modelOf({ sections: [withDemo()], ...o }).model, 'sr-import-one').needs.at(-1);

  it('names the build on the need when this build holds it', () => {
    expect(demoNeed({ hasCommit: (commit) => commit === '4ea2c11' })).toEqual({
      type: 'demo',
      value: 'Demo tower',
      text: 'The demo project **Demo tower**, in the app since build 4ea2c11.',
      since: '4ea2c11',
      missing: false,
    });
  });

  it('marks the need missing on a build that does not hold that commit', () => {
    expect(demoNeed({ hasCommit: () => false })).toEqual({
      type: 'demo',
      value: 'Demo tower',
      text: 'The demo project **Demo tower**. It arrives with build 4ea2c11, which this build does not hold.',
      since: '4ea2c11',
      missing: true,
    });
  });

  it('leaves the text hash of the step alone, so an answer fits both builds', () => {
    const rev = (o) => stepOf(modelOf(o).model, 'sr-import-one').rev;
    expect(rev({ sections: [withDemo()], hasCommit: () => false })).toBe(rev());
  });
});

describe('the name of the page file', () => {
  it('is test-hub.html, or the plain name asked for', () => {
    expect(pageName([])).toBe(PAGE_FILE);
    expect(pageName(['--name', 'index.html'])).toBe('index.html');
    for (const name of ['../x.html', 'a/b.html', 'page.txt'])
      expect(() => pageName(['--name', name])).toThrow(/--name/);
  });
});

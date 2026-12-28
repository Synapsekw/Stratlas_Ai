/**
 * Old stockpile projects (volumetric parity W3) in the real app: the synthetic tiny project, given
 * two survey dates and a fictional stockpile kit result (`volumes.json`, two piles, and one toe
 * line corrected by hand in `edits/boundaries.json`), opens with each kit pile as a volume
 * measurement in the Stockpiles group showing exactly its old figure, labelled "From an earlier
 * version (kit, Toe surface)", with nothing marked unsaved; the conversion is written once and
 * never again, so a pile deleted afterwards stays deleted; a package of it shows the same figures
 * and writes nothing. A picked pile opens in its pile panel in Selection (founder, 18 Nov
 * 2026); its full card stays the Measure tab's. No pipeline Python: nothing is computed.
 * Off-screen, zero network.
 *
 * Heights (volumetrics redesign A3): the project's origin is 51 m up and the kit left a DSM per
 * survey (`legacy/data/dsm_<epoch>.js`, a tilted plane, the second survey 0.5 m higher), so a
 * converted pile's outline lies on the DSM of the survey it was drawn on. A project converted
 * before heights existed (every vertex at 0) is repaired once; a package is repaired in memory.
 */
import { BoundaryEditsFile, MeasurementsFile, ProjectManifest, VolumesFile } from '@aio/schema';
import type { Locator, Page } from '@playwright/test';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  expect,
  launchApp,
  NetworkGuard,
  openProject,
  test,
  tinyManifest,
  type DataRoot,
} from './fixtures';
import {
  measureRow,
  measureSaved,
  pickGroupTab,
  showSurface,
  stageMode,
  stageModeButton,
  stockpileTree,
  volumesView,
} from './island';
import { focusMeasure } from './measureCard';
import { openSection, panelTab } from './panel';

/**
 * The kit's figures (net on its default base, `tin`), per pile and date: exact at the site's
 * volume precision (one decimal), so the card shows them as they are.
 */
const NORTH_E1 = 10.4;
/** The hand-corrected toe line of the north pile on the second date: its figure wins. */
const NORTH_E2_EDITED = 12.5;
const NORTH_E2_AUTO = 11.8;
const SOUTH_E1 = 4.5;

const fc = (net: number) => ({ fill: net, cut: 0, net });
/** One kit figure on all four bases (the kit's `tin` is the one carried). */
const bases = (net: number) => ({
  tin: fc(net),
  plane: fc(net * 0.9),
  avg: fc(net * 0.8),
  low: fc(net * 1.1),
});

/** Toe lines in the kit's local frame (x east, z south): just north-east of the origin. */
const NORTH_RING: [number, number][] = [
  [0.1, -0.6],
  [0.4, -0.6],
  [0.4, -0.9],
  [0.1, -0.9],
];
/** The north pile's toe line on the first survey: smaller, 5 cm further west (it grew since). */
const NORTH_RING_E1: [number, number][] = [
  [0.05, -0.62],
  [0.32, -0.62],
  [0.32, -0.86],
  [0.05, -0.86],
];
const NORTH_RING_EDITED: [number, number][] = [
  [0.08, -0.58],
  [0.42, -0.58],
  [0.42, -0.92],
  [0.08, -0.92],
];
const SOUTH_RING: [number, number][] = [
  [0.6, -0.1],
  [0.9, -0.1],
  [0.9, -0.4],
  [0.6, -0.4],
];

const epoch = (captureId: string, net: number, ring: [number, number][]) => ({
  captureId,
  areaM2: 0.09,
  topM: 1.2,
  heightM: 0.4,
  ring,
  volumes: bases(net),
});

const VOLUMES = VolumesFile.parse({
  schema: 'aio.volumes/1',
  source: 'Synthetic stockpile kit result (e2e)',
  densityTPerM3: 1.6,
  deadbandM: 0.05,
  defaultBase: 'tin',
  bases: [
    { id: 'tin', label: 'TIN toe' },
    { id: 'plane', label: 'Plane' },
    { id: 'avg', label: 'Average toe' },
    { id: 'low', label: 'Lowest toe' },
  ],
  captures: [
    { epoch: 'e1', captureId: 'capture-1', date: '2026-01-01', label: 'Synthetic capture' },
    { epoch: 'e2', captureId: 'capture-2', date: '2026-02-01', label: 'Second capture' },
  ],
  piles: [
    {
      id: 'p01',
      name: 'Pile North',
      material: null,
      zoneRing: NORTH_RING,
      change: fc(NORTH_E2_AUTO - NORTH_E1),
      epochs: {
        e1: epoch('capture-1', NORTH_E1, NORTH_RING_E1),
        e2: epoch('capture-2', NORTH_E2_AUTO, NORTH_RING),
      },
    },
    {
      // on the first date only: gone by the last, so it has no headline figure
      id: 'p02',
      name: 'Pile South',
      material: null,
      zoneRing: SOUTH_RING,
      change: fc(-SOUTH_E1),
      epochs: { e1: epoch('capture-1', SOUTH_E1, SOUTH_RING) },
    },
  ],
  totals: { e1: { tin: NORTH_E1 + SOUTH_E1 }, e2: { tin: NORTH_E2_AUTO } },
  pileChange: fc(NORTH_E2_AUTO - NORTH_E1 - SOUTH_E1),
  siteChange: fc(NORTH_E2_AUTO - NORTH_E1 - SOUTH_E1),
});

const EDITS = BoundaryEditsFile.parse({
  schema: 'aio.boundaries/1',
  edits: [
    {
      pile: 'p01',
      epoch: 'e2',
      ring: NORTH_RING_EDITED,
      volumes: bases(NORTH_E2_EDITED),
      areaM2: 0.1156,
      topM: 1.25,
      heightM: 0.45,
      autoNet: NORTH_E2_AUTO,
      updatedAt: '2026-02-02T09:00:00Z',
    },
  ],
});

/** The site's origin: 51 m up, so a pile left at height 0 would sit 51 m under the ground. */
const ORIGIN: [number, number, number] = [500000, 3200000, 51];

/**
 * The kit's DSMs (`data/dsm_<epoch>.js`): 10 cm cells from 0.5 m west and 1.5 m north of the
 * origin, heights in cm above `zoff` rising 4 cm per cell east and 2 cm per cell south, the second
 * survey 0.5 m higher. A plane, so the bilinear sample of any point is exact.
 */
const DSM = { w: 30, h: 30, res: 0.1, x0: ORIGIN[0] - 0.5, y1: ORIGIN[1] + 1.5, zoff: 51.5 };
const DSM_BASE_CM: Record<string, number> = { e1: 100, e2: 150 };

/** The height the kit's DSM of `epoch` gives at (e, n). */
const dsmZ = (epoch: string, e: number, n: number): number => {
  const fx = (e - DSM.x0) / DSM.res - 0.5;
  const fy = (DSM.y1 - n) / DSM.res - 0.5;
  return DSM.zoff + ((DSM_BASE_CM[epoch] ?? 0) + 4 * fx + 2 * fy) / 100;
};

/** One kit DSM script, encoded as the kit's `package.py` writes it (row deltas, zlib, base64). */
function dsmScript(epoch: string): string {
  const { w, h } = DSM;
  const deltas = new Int16Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) deltas[j * w + i] = i === 0 ? (DSM_BASE_CM[epoch] ?? 0) + 2 * j : 4;
  const b64 = (bytes: Uint8Array) => deflateSync(bytes).toString('base64');
  const body = {
    ...DSM,
    z: b64(new Uint8Array(deltas.buffer)),
    valid: b64(new Uint8Array(Math.ceil((w * h) / 8)).fill(0xff)),
  };
  return `window.VS_DSM=window.VS_DSM||{};window.VS_DSM["${epoch}"]=${JSON.stringify(body)};`;
}

/** The kit's DSM of each survey, where the kit's viewer left them. */
async function writeKitDsms(dir: string): Promise<void> {
  await mkdir(join(dir, 'legacy', 'data'), { recursive: true });
  for (const epoch of Object.keys(DSM_BASE_CM))
    await writeFile(join(dir, 'legacy', 'data', `dsm_${epoch}.js`), dsmScript(epoch));
}

/** A project converted before heights existed: no kit DSMs on disk at its first open. */
const withoutDsms = (dir: string) => rm(join(dir, 'legacy'), { recursive: true, force: true });

/** The survey (kit epoch) each pile's converted outline was drawn on: its latest toe line. */
const PILE_EPOCH: Record<string, string> = { 'Pile North': 'e2', 'Pile South': 'e1' };

/** How far each vertex of a pile lies from the kit DSM of its survey, m. */
const offDsm = (label: string, points: readonly (readonly number[])[]): number[] =>
  points.map((p) => Math.abs((p[2] ?? 0) - dsmZ(PILE_EPOCH[label] ?? '', p[0] ?? 0, p[1] ?? 0)));

/** Write the old project's kit files and a second survey date into a tiny project folder. */
async function writeOldProject(dir: string): Promise<void> {
  const base = tinyManifest();
  const manifest = ProjectManifest.parse({
    ...base,
    origin: ORIGIN,
    captures: [...base.captures, { id: 'capture-2', label: 'Second capture', date: '2026-02-01' }],
  });
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await writeFile(join(dir, 'volumes.json'), JSON.stringify(VOLUMES, null, 1));
  await mkdir(join(dir, 'edits'), { recursive: true });
  await writeFile(join(dir, 'edits', 'boundaries.json'), JSON.stringify(EDITS, null, 1));
  await writeKitDsms(dir);
  // no measurements.json yet: a project from before the measurements existed
}

const readMeasurements = async (dir: string) =>
  MeasurementsFile.parse(
    JSON.parse(await readFile(join(dir, 'survey', 'measurements.json'), 'utf8')),
  );

/** A number the app shows ("12.500 m³"): its first figure. */
const figure = (text: string): number => {
  const m = /-?[\d ,]*\d(?:\.\d+)?/.exec(text.replaceAll(String.fromCharCode(0xa0), ' '));
  return Number((m?.[0] ?? 'NaN').replace(/[ ,]/g, ''));
};

async function openTiny(win: Page): Promise<void> {
  await win.locator('.sb-nav .nav-item', { hasText: 'Projects' }).first().click();
  await win.getByTestId('project-card').filter({ hasText: 'E2E tiny project' }).first().click();
  await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible();
  await expect.poll(async () => (await openProject(win)).id, { timeout: 30_000 }).toBe('e2e-tiny');
}

/** Open the tiny project again after a reload (the app may come back on it, or on the library). */
async function reopen(win: Page): Promise<void> {
  await win.reload();
  await expect(
    win.locator('[data-testid="project-card"], [data-scene-view] canvas').first(),
  ).toBeVisible();
  if (await win.getByTestId('project-card').first().isVisible()) await openTiny(win);
}

/**
 * The north pile's card: its old figure carried and labelled, no Recompute (no surfaces here),
 * its area split and method left out, and its two dates in the over-time table.
 */
async function expectNorthCarried(win: Page, readOnly = false): Promise<void> {
  let card: Locator;
  if (readOnly) {
    // a package: the name is a heading, not a field. The pile opens in its panel in the Volumes
    // tab; its full card is the Measure tab's
    await measureRow(win, 'Pile North').locator('.tn').click();
    await expect(win.getByTestId('pile-panel')).toHaveAttribute('aria-label', 'Pile North');
    await pickGroupTab(win, 'measure', win.getByTestId('survey-panel').getByTestId('card-name'));
    card = win.getByTestId('survey-panel');
    await expect(card.getByTestId('card-name')).toHaveText('Pile North');
    await expect(card.getByRole('textbox', { name: 'Rename' })).toHaveCount(0);
  } else card = await focusMeasure(win, 'Pile North');
  await expect(card.getByTestId('survey-cmp-status').first()).toHaveText(
    'From an earlier version (kit, Smooth toe surface)',
  );
  // the figure alone: the headline carries its status as a chip beside it
  await expect(card.getByTestId('card-status')).toHaveText('From an earlier version');
  expect(
    figure(await card.getByTestId('card-primary').locator('.mc-value').innerText()),
  ).toBeCloseTo(NORTH_E2_EDITED, 2);
  const result = card.getByTestId('survey-cmp-result');
  await expect(result).toHaveCount(1);
  expect(figure(await result.locator('tr[data-key="net"] td').first().innerText())).toBeCloseTo(
    NORTH_E2_EDITED,
    2,
  );
  await expect(result.locator('td.vd-area')).toHaveCount(0);
  await expect(card.getByTestId('vol-method')).toHaveCount(0);
  await expect(card.getByTestId('survey-recompute')).toHaveCount(0);
  await expect(card.getByTestId('vol-recompute-standard')).toHaveCount(0);
  // both dates, the latest the hand-corrected figure
  const rows = card.getByTestId('vol-time-table').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  expect(figure(await rows.nth(0).locator('td').first().innerText())).toBeCloseTo(NORTH_E1, 2);
  expect(figure(await rows.nth(1).locator('td').first().innerText())).toBeCloseTo(
    NORTH_E2_EDITED,
    2,
  );
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'date');
}

/** The one test that lets the app make the kit DSM surfaces on open. */
const MAKES_SURFACES = 'gets a surface per date from its kit DSMs';

test.beforeEach(async ({ dataRoot }, testInfo) => {
  await writeOldProject(dataRoot.projectDir);
  // the others read the kit figures as carried, before any surface exists: no background
  // preparation, so the kit DSMs are not made into surfaces (and the figures not recomputed)
  if (!testInfo.title.includes(MAKES_SURFACES))
    await writeFile(
      join(dataRoot.userData, 'settings.json'),
      JSON.stringify({ autoPrepareSurfaces: false }),
    );
});

test('an old stockpile project opens with its kit figures labelled and no unsaved mark', async ({
  win,
  dataRoot,
}) => {
  const dir = dataRoot.projectDir;
  const kitBefore = await readFile(join(dir, 'volumes.json'));
  await openTiny(win);
  await stockpileTree(win);

  // both kit piles, in the project's Stockpiles group, counted on the date in focus
  await expect(win.getByTestId('tree-group-stockpiles').locator('.gcount')).toHaveText(
    '2 · 1 Feb 2026',
  );
  await expect(win.getByTestId('measure-row')).toHaveCount(2);
  await expect(measureRow(win, 'Pile North')).toHaveCount(1);
  await expect(measureRow(win, 'Pile South')).toHaveCount(1);

  // nothing to save: the conversion is not an edit
  const saved = await measureSaved(win);
  await expect(saved).toContainText('All saved');
  await expect(saved.getByTestId('survey-list-save')).toBeDisabled();

  await expectNorthCarried(win);

  // the south pile is gone by the last date: no figure on it, its first date kept
  const south = await focusMeasure(win, 'Pile South');
  await expect(south.getByTestId('survey-cmp-status').first()).toHaveText(
    'Not measured on this date',
  );
  await expect(south.getByTestId('survey-cmp-result')).toHaveCount(0);
  const rows = south.getByTestId('vol-time-table').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  expect(figure(await rows.nth(0).locator('td').first().innerText())).toBeCloseTo(SOUTH_E1, 2);
  // the volume over time names the date's surface state: not prepared here (preparing is off)
  await expect(rows.nth(1).locator('td').first()).toHaveText('Not prepared yet');
  await expect(saved).toContainText('All saved');

  // written once, as converted measurements; the kit's own files are left as they were
  await expect
    .poll(async () => (await readMeasurements(dir).catch(() => null))?.kitPilesConverted ?? null)
    .toEqual(['p01', 'p02']);
  const file = await readMeasurements(dir);
  expect(file.measurements.map((m) => [m.label, m.folder, m.tool, m.origin])).toEqual([
    ['Pile North', 'Stockpiles', 'volume', { kind: 'kit-pile', pile: 'p01' }],
    ['Pile South', 'Stockpiles', 'volume', { kind: 'kit-pile', pile: 'p02' }],
  ]);
  const north = file.measurements[0];
  expect(north?.results[0]?.carried).toMatchObject({ from: 'kit', base: 'tin', pile: 'p01' });
  expect(north?.results[0]?.netM3).toBe(NORTH_E2_EDITED);
  // the outline is the corrected toe line, placed through the project origin (z south: N up)
  expect(north?.points.map((p) => [p[0], p[1]])).toEqual(
    NORTH_RING_EDITED.map(([x, z]) => [500000 + x, 3200000 - z]),
  );
  // on the ground of its survey, not at height 0
  for (const d of offDsm('Pile North', north?.points ?? [])) expect(d).toBeLessThan(0.05);
  // one outline per survey date (volumetric report, bug 1): each date's own toe line, the hand
  // corrected one on the second, each draped on that date's DSM
  const toSite = (ring: [number, number][]) => ring.map(([x, z]) => [500000 + x, 3200000 - z]);
  expect(north?.outlines?.map((o) => o.capture)).toEqual(['capture-1', 'capture-2']);
  expect(north?.outlines?.map((o) => o.points.map((p) => [p[0], p[1]]))).toEqual([
    toSite(NORTH_RING_E1),
    toSite(NORTH_RING_EDITED),
  ]);
  for (const [k, ep] of ['e1', 'e2'].entries())
    for (const p of north?.outlines?.[k]?.points ?? [])
      expect(Math.abs(p[2] - dsmZ(ep, p[0], p[1]))).toBeLessThan(0.05);
  expect(file.measurements[1]?.outlines?.map((o) => o.capture)).toEqual(['capture-1']);
  expect(file.measurements[1]?.results).toEqual([]);
  expect(await readFile(join(dir, 'volumes.json'))).toEqual(kitBefore);
});

test('Elevation picked in Map view on a kit project brings the 3D view and says why', async ({
  win,
}) => {
  await openTiny(win);
  await stageMode(win, 'Map');
  await expect(await stageModeButton(win, '3D')).toHaveAttribute('aria-pressed', 'false');
  // the kit drapes its elevation colours on the 3D terrain only: the press brings that view
  await showSurface(win, 'Elevation');
  await expect(await stageModeButton(win, '3D')).toHaveAttribute('aria-pressed', 'true');
  await expect(await stageModeButton(win, 'Map')).toHaveAttribute('aria-pressed', 'false');
  await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible();
  // the notice shows in the stage's foot once that is free (a hint there goes first)
  const notice = win.getByTestId('show-elevation-3d');
  await expect(notice).toContainText('Elevation colours show in 3D', { timeout: 30_000 });
  // the 3D legend is the Elevation one, and it settles: the ramp once the heights are read, or
  // the line that says they could not be read, never "Reading the survey heights" for good
  const legend = win.locator('.vol-stage .vol-legend').first();
  await expect(legend).toContainText('Elevation');
  // the kit left a DSM per survey here, so the heights are read and the ramp shows
  await expect(legend.getByTestId('vol-elev')).toBeVisible({ timeout: 60_000 });
  await expect(legend).not.toContainText('Reading the survey heights');
  await expect(legend.locator('.ends')).toContainText(' m');

  // the notice closed, and Elevation picked again in 3D: the view stays, and nothing more is
  // said (the foot is as free as it was for the first notice)
  await notice.getByRole('button', { name: 'Close' }).click();
  await expect(notice).toHaveCount(0);
  await showSurface(win, 'Photo');
  await expect(win.getByTestId('vol-elev')).toHaveCount(0);
  await showSurface(win, 'Elevation');
  await expect(await stageModeButton(win, '3D')).toHaveAttribute('aria-pressed', 'true');
  await expect(legend.getByTestId('vol-elev')).toBeVisible();
  await win.waitForTimeout(1_500);
  await expect(notice).toHaveCount(0);
});

test('the Stockpiles group and its pile rows follow the date in focus', async ({ win }) => {
  await openTiny(win);
  await stockpileTree(win);
  const head = win.getByTestId('tree-group-stockpiles').locator('.gcount');
  const north = measureRow(win, 'Pile North').locator('.tm');
  const south = measureRow(win, 'Pile South').locator('.tm');
  // the latest survey: the hand-corrected north figure; the south pile is gone by then
  await expect(head).toHaveText('2 · 1 Feb 2026');
  await expect.poll(async () => figure(await north.innerText())).toBeCloseTo(NORTH_E2_EDITED, 1);
  await expect(south).not.toContainText('m³');
  // the first survey, from its marker in the dates strip: both piles with their January figures
  const strip = win.getByRole('region', { name: 'Dates strip' });
  await strip.locator('[data-survey="capture-1"]').click();
  await expect(head).toHaveText('2 · 1 Jan 2026');
  await expect.poll(async () => figure(await north.innerText())).toBeCloseTo(NORTH_E1, 1);
  await expect.poll(async () => figure(await south.innerText())).toBeCloseTo(SOUTH_E1, 1);
  // and back with Alt+Right, the next survey
  await win.locator('[data-scene-view] canvas').first().focus();
  await win.keyboard.press('Alt+ArrowRight');
  await expect(head).toHaveText('2 · 1 Feb 2026');
  await expect.poll(async () => figure(await north.innerText())).toBeCloseTo(NORTH_E2_EDITED, 1);
});

test('converted piles sit on the kit DSM: every vertex within 0.05 m', async ({
  win,
  dataRoot,
}) => {
  const dir = dataRoot.projectDir;
  await openTiny(win);
  await stockpileTree(win);
  await expect
    .poll(async () => (await readMeasurements(dir).catch(() => null))?.kitPilesConverted ?? null)
    .toEqual(['p01', 'p02']);
  const file = await readMeasurements(dir);
  expect(file.measurements.map((m) => m.label)).toEqual(['Pile North', 'Pile South']);
  for (const m of file.measurements) {
    expect(m.points.length).toBeGreaterThan(2);
    for (const d of offDsm(m.label, m.points)) expect(d).toBeLessThan(0.05);
  }
  // draped as they were converted: nothing to repair
  expect(file.kitHeightsRepaired ?? []).toEqual([]);
});

test('an earlier conversion with Z 0 is repaired once: kitHeightsRepaired lists the piles and a second open leaves the file byte-identical', async ({
  win,
  dataRoot,
}) => {
  const dir = dataRoot.projectDir;
  // converted by a build without heights: no DSM to read, every vertex left at 0
  await withoutDsms(dir);
  await openTiny(win);
  await stockpileTree(win);
  await expect
    .poll(async () => (await readMeasurements(dir).catch(() => null))?.kitPilesConverted ?? null)
    .toEqual(['p01', 'p02']);
  const flat = await readMeasurements(dir);
  expect(flat.measurements.flatMap((m) => m.points.map((p) => p[2]))).toEqual(
    flat.measurements.flatMap((m) => m.points.map(() => 0)),
  );
  expect(flat.kitHeightsRepaired ?? []).toEqual([]);

  // the kit's DSMs are there now: the next open repairs both piles once, quietly
  await writeKitDsms(dir);
  await reopen(win);
  await stockpileTree(win);
  await expect
    .poll(async () => [...((await readMeasurements(dir)).kitHeightsRepaired ?? [])].sort())
    .toEqual(flat.measurements.map((m) => m.id).sort());
  const repaired = await readMeasurements(dir);
  for (const m of repaired.measurements)
    for (const d of offDsm(m.label, m.points)) expect(d).toBeLessThan(0.05);
  // a migration, not an edit: the figures and the dates stay as they were
  expect(repaired.measurements.map((m) => [m.id, m.results, m.updatedAt])).toEqual(
    flat.measurements.map((m) => [m.id, m.results, m.updatedAt]),
  );
  await expect(await measureSaved(win)).toContainText('All saved');
  const once = await readFile(join(dir, 'survey', 'measurements.json'));

  // opened again: nothing left to repair, the file untouched
  await reopen(win);
  await stockpileTree(win);
  await expect(win.getByTestId('measure-row')).toHaveCount(2);
  await expect(await measureSaved(win)).toContainText('All saved');
  expect(await readFile(join(dir, 'survey', 'measurements.json'))).toEqual(once);
});

test('reopening adds nothing; a deleted pile stays deleted', async ({ win, dataRoot }) => {
  const dir = dataRoot.projectDir;
  await openTiny(win);
  await stockpileTree(win);
  await expect(win.getByTestId('measure-row')).toHaveCount(2);
  await expect
    .poll(async () => (await readMeasurements(dir).catch(() => null))?.kitPilesConverted ?? null)
    .toEqual(['p01', 'p02']);
  const once = await readFile(join(dir, 'survey', 'measurements.json'));

  // opened again: the same two, the file untouched
  await reopen(win);
  await stockpileTree(win);
  await expect(win.getByTestId('measure-row')).toHaveCount(2);
  await expect(await measureSaved(win)).toContainText('All saved');
  expect(await readFile(join(dir, 'survey', 'measurements.json'))).toEqual(once);

  // delete the south pile and save
  await measureRow(win, 'Pile South').press('Delete');
  await expect(measureRow(win, 'Pile South')).toHaveCount(0);
  await (await measureSaved(win)).getByTestId('survey-list-save').click();
  await expect(win.getByTestId('survey-saved')).toContainText('Measurements saved.');
  await expect
    .poll(async () => (await readMeasurements(dir)).measurements.map((m) => m.label))
    .toEqual(['Pile North']);

  // opened again: the kit still lists it, but it stays deleted
  await reopen(win);
  await stockpileTree(win);
  await expect(win.getByTestId('measure-row')).toHaveCount(1);
  await expect(measureRow(win, 'Pile South')).toHaveCount(0);
  await expect(await measureSaved(win)).toContainText('All saved');
  const file = await readMeasurements(dir);
  expect(file.measurements.map((m) => m.label)).toEqual(['Pile North']);
  expect(file.kitPilesConverted).toEqual(['p01', 'p02']);
  await expectNorthCarried(win);
});

test('in a package the figures show, the heights are repaired in memory and nothing is written', async ({
  app,
  win,
  dataRoot,
}) => {
  test.setTimeout(240_000);
  // converted at Z 0 before the kit's DSMs were found; they travel in the package
  await withoutDsms(dataRoot.projectDir);
  await openTiny(win);
  await stockpileTree(win);
  await expect(win.getByTestId('measure-row')).toHaveCount(2);
  await expect
    .poll(
      async () =>
        (await readMeasurements(dataRoot.projectDir).catch(() => null))?.kitPilesConverted ?? null,
    )
    .toEqual(['p01', 'p02']);
  await writeKitDsms(dataRoot.projectDir);

  // export the package
  const pkg = join(dataRoot.base, 'old-stockpiles.aio');
  await win.locator('.nav-item', { hasText: 'Reports' }).first().click();
  await win.getByTestId('export-package').click();
  const exportDlg = win.getByTestId('package-export');
  await expect(exportDlg.getByTestId('pkg-size')).not.toContainText('...');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: target });
  }, pkg);
  await exportDlg.getByTestId('pkg-export').click();
  await expect(exportDlg.getByTestId('pkg-done')).toBeVisible({ timeout: 120_000 });
  const before = await stat(pkg);
  const bytes = await readFile(pkg);

  // a customer machine: an empty data folder, the package passed as by a double-click
  const customer: DataRoot = {
    base: dataRoot.base,
    root: join(dataRoot.base, 'customer-data'),
    userData: join(dataRoot.base, 'customer-user'),
    projectId: '',
    projectDir: '',
  };
  await mkdir(customer.root, { recursive: true });
  const network = new NetworkGuard();
  const player = await launchApp(customer, {}, [pkg]);
  try {
    await network.attach(player);
    const pw = await player.firstWindow();
    await pw.waitForLoadState('domcontentloaded');
    await expect(pw.getByTestId('readonly-chip')).toHaveText('Read-only package');
    await pw.locator('.sb-nav .nav-item', { hasText: 'Scene' }).first().click();
    await expect(pw.locator('[data-scene-view] canvas').first()).toBeVisible();
    await stockpileTree(pw);
    await expect(pw.getByTestId('measure-row')).toHaveCount(2);
    const saved = await measureSaved(pw);
    await expect(saved.getByTestId('survey-list-readonly')).toBeVisible();
    await expect(saved.getByTestId('survey-list-save')).toHaveCount(0);

    // the same old figures, labelled; no Recompute, no error
    await expectNorthCarried(pw, true);
    await expect(pw.getByTestId('survey-panel').getByRole('alert')).toHaveCount(0);

    // the piles sit on the kit's DSMs in memory; the package keeps its file as it was
    const held = () =>
      pw.evaluate(() => {
        const file = (
          window as unknown as {
            __stratlas: {
              measurements(): {
                measurements: { label?: string; points: number[][] }[];
                kitHeightsRepaired?: string[];
              } | null;
            };
          }
        ).__stratlas.measurements();
        return file
          ? {
              piles: file.measurements.map((m) => ({ label: m.label ?? '', points: m.points })),
              repaired: file.kitHeightsRepaired?.length ?? 0,
            }
          : null;
      });
    await expect.poll(async () => (await held())?.repaired ?? 0).toBe(2);
    for (const p of (await held())?.piles ?? [])
      for (const d of offDsm(p.label, p.points)) expect(d).toBeLessThan(0.05);
    await expect(saved.getByTestId('survey-list-readonly')).toBeVisible();
    expect(await network.outbound()).toEqual([]);
  } finally {
    await player.close();
  }
  // the package is as it was exported
  const after = await stat(pkg);
  expect(after.mtimeMs).toBe(before.mtimeMs);
  expect(await readFile(pkg)).toEqual(bytes);
});

test('the Volumes view lists the kit piles; picking one opens its pile panel with the carried figure', async ({
  win,
}) => {
  await openTiny(win);
  const view = await volumesView(win);
  const piles = view.getByTestId('volumes-pile');
  await expect(piles).toHaveCount(2, { timeout: 30_000 });
  // the inventory table is as tall as its rows: none is clipped away by it
  const heights = await view
    .getByTestId('volumes-inventory-table')
    .locator('tbody')
    .evaluate((body) => ({
      list: body.getBoundingClientRect().height,
      rows: [...body.children].reduce((s, tr) => s + tr.getBoundingClientRect().height, 0),
    }));
  expect(heights.list).toBeGreaterThanOrEqual(heights.rows - 0.5);
  for (const row of await piles.all()) await expect(row).toBeVisible();
  // no site material: the Tonnes column weighs the pile by the kit's site-wide density
  const north = piles.filter({ hasText: 'Pile North' });
  await expect(north.locator('td').nth(1)).not.toHaveText('-');
  expect(figure(await north.locator('td').nth(1).innerText())).toBeCloseTo(
    NORTH_E2_EDITED * VOLUMES.densityTPerM3,
    0,
  );
  await north.click({ timeout: 15_000 });
  // the pile panel opens in Selection (D2): its carried figure in the Volume tile, its status
  // said beside it
  await expect(panelTab(win, 'selection')).toHaveAttribute('aria-selected', 'true');
  const panel = win.locator('#wb-panel-selection').getByTestId('pile-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('pile-name')).toHaveText('Pile North');
  await expect(panel.getByTestId('pile-status')).toContainText('From an earlier version');
  expect(figure(await panel.getByTestId('pile-kpi-volume').innerText())).toBeCloseTo(
    NORTH_E2_EDITED,
    1,
  );
  // History: both dates, newest first, the first marked "first"
  await panel.getByTestId('pile-tab-history').click();
  const rows = panel.getByTestId('pile-history-table').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  expect(figure(await rows.nth(0).locator('td').first().innerText())).toBeCloseTo(
    NORTH_E2_EDITED,
    1,
  );
  expect(figure(await rows.nth(1).locator('td').first().innerText())).toBeCloseTo(NORTH_E1, 1);
  await expect(rows.nth(1).locator('td').last()).toHaveText('first');
  // the kit draws no volume body or base plate of its own any more (retired 18 Nov 2026): the
  // opened pile is shown by its volume measurement, in an older project too
  const kitBodies = await win.evaluate(() => {
    interface Named {
      name: string;
    }
    const app = (
      window as unknown as {
        __stratlas?: { stage?: () => { scene: { traverse(f: (o: Named) => void): void } } | null };
      }
    ).__stratlas;
    let n = 0;
    app?.stage?.()?.scene.traverse((o) => {
      if (o.name === 'body-top' || o.name === 'base-plate') n += 1;
    });
    return n;
  });
  expect(kitBodies, 'kit bodies and base plates in the 3D view').toBe(0);
  // Back to inventory: the pile is let go, and Project > Volumes, in front again, lists both
  await expect(panel.getByTestId('pile-back')).toHaveText('Back to inventory');
  await panel.getByTestId('pile-back').click();
  await expect(panel).toHaveCount(0);
  await expect(panelTab(win, 'project')).toHaveAttribute('aria-selected', 'true');
  const again = win.getByTestId('volumes-view');
  await expect(again).toBeVisible();
  await expect(again.getByTestId('pile-panel')).toHaveCount(0);
  await expect(again.getByTestId('volumes-pile')).toHaveCount(2);
  // the kit's leftovers are retired in Tools > Volumes: no Section tile, no Bodies switch, no
  // second cut and fill From and To; Draw volume and Swipe are what is left
  const tools = await openSection(win, 'tools', 'tools.volumes');
  await expect(tools.getByTestId('tool-volumes.draw')).toBeVisible();
  await expect(tools.getByTestId('tool-volumes.swipe')).toBeVisible();
  await expect(tools.locator('[data-testid^="tool-volumes."]')).toHaveCount(2);
  await expect(tools.getByRole('group', { name: 'Bodies', exact: true })).toHaveCount(0);
  await expect(tools.getByTestId('vol-change-from')).toHaveCount(0);
});

test('a kit project without a DSM or cloud layer gets a surface per date from its kit DSMs: the pile Profile charts both dates', async ({
  win,
}) => {
  test.setTimeout(180_000);
  await openTiny(win);
  // made quietly on open, with no pipeline Python: one kit-dsm surface per survey date
  const kitDates = () =>
    win.evaluate(async () => {
      const w = window as unknown as {
        aio: { invoke(c: string, r: unknown): Promise<unknown> };
      };
      const r = (await w.aio.invoke('survey:surfaces', { projectId: 'e2e-tiny' })) as {
        surfaces?: { capture?: string; source: { kind: string } }[];
      };
      return (r.surfaces ?? [])
        .filter((s) => s.source.kind === 'kit-dsm')
        .map((s) => s.capture ?? '')
        .sort();
    });
  await expect.poll(kitDates, { timeout: 60_000 }).toEqual(['capture-1', 'capture-2']);
  const view = await volumesView(win);
  await view
    .getByTestId('volumes-pile')
    .filter({ hasText: 'Pile North' })
    .click({ timeout: 15_000 });
  const panel = win.locator('#wb-panel-selection').getByTestId('pile-panel');
  await expect(panel).toBeVisible();
  await panel.getByTestId('pile-tab-profile').click();
  const profile = panel.getByTestId('pile-profile');
  await expect(profile.getByTestId('pile-chips').locator('[data-chip]')).toHaveCount(2, {
    timeout: 60_000,
  });
  await expect(profile.getByTestId('pile-profile-chart')).toBeVisible({ timeout: 60_000 });
});

test('a pile that gets a surface per date from its kit DSMs is moved to the current calculation, listed with its old figures, and accepted with Undo', async ({
  win,
  dataRoot,
}, testInfo) => {
  test.setTimeout(180_000);
  const dir = dataRoot.projectDir;
  await openTiny(win);
  const view = await volumesView(win);
  const notice = view.getByTestId('volumes-method');
  await expect(notice).toContainText('1 pile moved to the current calculation', {
    timeout: 90_000,
  });
  // written by the app on its own, both old figures kept, nobody's acceptance
  const review = async () =>
    (await readMeasurements(dir)).measurements.find((m) => m.label === 'Pile North')?.methodReview;
  await expect.poll(async () => (await review())?.rows.length ?? 0).toBe(2);
  expect((await review())?.rows.map((r) => [r.capture, r.netM3, r.base])).toEqual([
    ['capture-1', NORTH_E1, 'tin'],
    ['capture-2', NORTH_E2_EDITED, 'tin'],
  ]);
  expect((await review())?.acceptedAt).toBeUndefined();
  const north = view.getByTestId('volumes-pile').filter({ hasText: 'Pile North' });
  await expect(north.getByTestId('volumes-pile-review')).toBeVisible();

  // the list: old, new and difference on both dates
  await notice.getByTestId('volumes-method-review').click();
  const pile = notice.getByTestId('volumes-method-pile');
  await expect(pile).toContainText('Old: Smooth toe surface');
  await expect(pile).toContainText('New: Toe surface');
  const rows = pile.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('td')).toHaveCount(3, { timeout: 60_000 });
  await expect(rows.nth(1).locator('td')).toHaveCount(3, { timeout: 60_000 });
  expect(figure(await rows.nth(0).locator('td').first().innerText())).toBeCloseTo(
    NORTH_E2_EDITED,
    1,
  );
  expect(figure(await rows.nth(1).locator('td').first().innerText())).toBeCloseTo(NORTH_E1, 1);
  // nothing is cut off in the docked panel
  const over = await notice.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
  await notice.scrollIntoViewIfNeeded();
  await win.screenshot({ path: testInfo.outputPath('method-review.png') });

  // accept, take it back, accept again and save
  await pile.getByTestId('volumes-method-accept').click();
  await expect(notice).toHaveCount(0);
  await win.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(notice).toBeVisible();
  await north.click({ timeout: 15_000 });
  const panel = win.locator('#wb-panel-selection').getByTestId('pile-panel');
  await expect(panel.getByTestId('pile-method')).toContainText('waiting for review');
  await win.screenshot({ path: testInfo.outputPath('method-pile.png') });
  await panel.getByTestId('pile-method-accept').click();
  await expect(panel.getByTestId('pile-method')).toHaveCount(0);
  await (await measureSaved(win)).getByTestId('survey-list-save').click();
  await expect.poll(async () => (await review())?.acceptedAt ?? null).not.toBeNull();
});

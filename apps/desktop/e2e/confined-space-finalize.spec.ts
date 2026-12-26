/**
 * Confined spaces, finalized (confined-space finalize, T9): the routes of the founder's test list
 * that had unit tests only, driven in the real app in the order a person works: import, switch,
 * inside a space, tools, report, housekeeping.
 *
 * Data, all generated (no client data):
 * - the Demo chamber (tools/demo/chamber-demo.mjs): a Confined space inspection of two spaces with
 *   their own frames, "North room" (with two flight videos) and "South room" (none), each with
 *   three point clouds, two flight lines, twelve pictures and three findings. Opened as the bundled
 *   demo, or copied into the data root where a case needs another project type or older tools;
 * - exports written by python/tests/flyability_synth.py where an import is driven.
 *
 * The import cases need the pipeline Python, PDAL and (for the videos) ffmpeg, and skip with the
 * reason without them. Run the file the CI way (CONTRIBUTING.md, "End to end the way CI runs it")
 * with QUADRION_E2E_PYTHON set to the venv Python. The last case reads a real export and skips
 * unless one is on the machine (realData.ts, which alone knows where).
 */
import { toWgs84 } from '@aio/geo';
import { withExif } from '@aio/project/builder/testing';
import { ProjectManifest } from '@aio/schema';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { producerItem } from './changeRun';
import {
  activeClip,
  answerOpenDialogs,
  answerSaveDialogs,
  atWork,
  BUSY,
  cancelRunningJob,
  closeSummary,
  evidence,
  isHidden,
  closeNotice,
  dropFolders,
  exists,
  jobsSettled,
  openPicker,
  projectMenuItem,
  recordSpaceNotices,
  setToolPoints,
  spaceNotices,
  startImport,
  windowMeasurements,
  withApp,
  crumb,
  crumbAction,
  crumbSpaces,
  jobsOf,
  NEEDS_MAP,
  notice,
  openByCard,
  cardTime,
  type ChamberFixtures,
  CHAMBER,
  expectGreyedRow,
  hasChamber,
  confirmChamberFinding,
  issueRegister,
  issueRowIn,
  issuesOf,
  layersIn,
  makeChamber,
  manifestOf,
  nav,
  NO_CHAMBER,
  NORTH,
  OWN_FRAME,
  openChamber,
  pinnedFindings,
  rowMenu,
  selectInWorkspace,
  showSpace,
  SOUTH,
  spaceNamed,
  treeRow,
  unfoldDatasets,
} from './confinedSpace';
import {
  closeProcessing,
  DEMO_FOLDER,
  expect,
  test as base,
  hasPdal,
  hasPipelinePython,
  PIPELINE_ENV,
  tinyManifest,
  VENV_PYTHON,
  type DataRoot,
} from './fixtures';
import { backToTools, measureControl, measureSaved, measureTree, siteDataButton } from './island';
import { openBench, openSection } from './panel';
import { pdfText } from './pdf';
import { packEnv } from './photoPack';
import { NO_REAL_INSPECTOR_EXPORT, REALDATA, realInspectorExport } from './realData';
import { ffmpegReady } from './walkFixture';

const REPO = join(import.meta.dirname, '..', '..', '..');
const SYNTH = join(REPO, 'python', 'tests', 'flyability_synth.py');
const ROOM_A = 'Room A';
const ROOM_B = 'Room B';
const FILMED = 'Filmed room';
const SHORT = 'Short reading room';

/** What the generator prints of an export it wrote. */
interface Synth {
  root: string;
  inspection_id: string;
  flight_ids: string[];
  poi_ids: string[];
}

/**
 * The gate of the flight video copies (QUADRION_TEST_VIDEO_HOLD, CONTRIBUTING.md): while this file
 * is there, a copy job waits before its last copy, so a case sees it at work without racing it.
 */
const VIDEO_HOLD = join(tmpdir(), `cs-video-hold-${String(process.pid)}`);
const holdVideos = () => writeFile(VIDEO_HOLD, 'hold');
const releaseVideos = () => rm(VIDEO_HOLD, { force: true });

/** A manifest-only pack older than Clean up in a space needs (0.37.0). */
const OLD_PACK = join(tmpdir(), `cs-old-pack-${String(process.pid)}`);

/** The workspace as the docked video case drives it. */
interface StratlasProbeLite {
  __stratlas: {
    workspace: {
      getState(): {
        activeClip: string | null;
        playing: boolean;
        play(): void;
        select(s: unknown): void;
      };
    };
  };
}

interface GlobeProbe {
  __aioGlobe?: { inspect(): { sites: string[]; issuePins: string[] } };
}

/** What the Globe draws: the sites it placed and the issue pins of the open project. */
const globeDraws = (win: Page) =>
  win.evaluate(() => {
    const el = document.querySelector('[data-testid="globe-canvas"]') as GlobeProbe | null;
    return el?.__aioGlobe?.inspect() ?? null;
  });

/** The rows of an RFC 4180 CSV file (quoted cells, CRLF rows, a byte order mark first). */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let k = 0; k < body.length; k++) {
    const c = body.charAt(k);
    if (quoted) {
      if (c === '"' && body[k + 1] === '"') {
        cell += '"';
        k++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows;
}

/** The suite's fixtures plus `chamber`: a copy of the Demo chamber made before the app starts. */
const test = base.extend<ChamberFixtures>({
  copyAs: [null, { option: true }],
  chamber: async ({ dataRoot, copyAs }, use) => {
    await use(await makeChamber(dataRoot, copyAs));
  },
});

test.describe('Confined spaces, finalized', () => {
  test.skip(!hasChamber(), NO_CHAMBER);

  test.describe('in the Demo chamber', () => {
    test.use({ appEnv: { QUADRION_DEMO: DEMO_FOLDER } });

    test('each space lists and pins only its own findings, and a finding card names its flight, its thermal picture and both distances', async ({
      win,
    }) => {
      test.setTimeout(180_000);
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const south = spaceNamed(m, SOUTH);
      const all = await issuesOf(root);
      const of = (space: string) => all.filter((i) => i.space === space);
      expect(of(north.id)).toHaveLength(3);
      expect(of(south.id)).toHaveLength(3);
      const placed = (space: string) =>
        of(space)
          .filter((i) => i.sightings.some((s) => s.on === 'pointcloud'))
          .map((i) => i.id)
          .sort();

      // the space on screen first is the north room: its pins in 3D, and no pin of the other room
      await expect(win.getByTestId('crumb-space')).toHaveText(NORTH);
      expect(placed(north.id)).toHaveLength(2);
      await expect.poll(() => pinnedFindings(win), { timeout: 60_000 }).toEqual(placed(north.id));

      // Issues lists the three findings of the room on screen and none of the other room
      const register = await issueRegister(win);
      for (const i of of(north.id)) await expect(issueRowIn(register, i.code)).toBeVisible();
      for (const i of of(south.id)) await expect(issueRowIn(register, i.code)).toHaveCount(0);

      // the finding the location check agrees with: flight and time, space, local place, pictures
      const agreed = of(north.id).find((i) => i.external?.locationCheck === 'agrees');
      const marked = of(north.id).find((i) => i.external?.locationCheck === 'disagrees');
      if (!agreed || !marked)
        throw new Error('the Demo chamber has no agreeing and marked finding');
      await issueRowIn(register, agreed.code).click();
      const card = win.getByTestId('issue-card');
      await expect(card).toHaveAttribute('data-issue', agreed.id);
      const flightLayer = m.layers.find(
        (l) =>
          l.kind === 'flightline' && l.id.includes((agreed.external?.flight ?? '-').slice(0, 8)),
      );
      if (!flightLayer) throw new Error('no flight line of the finding');
      // the flight by the name the import recorded ("Flight #1"), not its line's ("Flight #1 path")
      const recorded = (
        north as { source?: { summary?: { flights?: { id: string; name: string }[] } } }
      ).source?.summary?.flights?.find((f) => f.id === agreed.external?.flight)?.name;
      if (!recorded) throw new Error('the import recorded no name for the flight');
      expect(flightLayer.name).not.toBe(recorded);
      await expect(card.getByTestId('issue-card-flight')).toHaveText(
        `${recorded}, ${cardTime(agreed.external?.capturedAt ?? '')}`,
      );
      await expect(card.getByTestId('issue-card-space')).toHaveText(`Space${NORTH}`);
      const place = card.getByTestId('issue-card-place');
      await expect(place.locator('dt')).toHaveText(`Local frame of ${NORTH}`);
      await expect(place.locator('dd')).toHaveText(
        /^X -?\d+\.\d\d\s+Y -?\d+\.\d\d\s+Z -?\d+\.\d\d$/,
      );
      await expect(card).not.toContainText('UTM');
      // the caption Thermal is under the thermal picture and under no other
      const thermal = agreed.sightings.filter((s) => s.photo?.endsWith('-thermal')).length;
      const pictures = agreed.sightings.filter((s) => s.on === 'image').length;
      expect(thermal).toBe(1);
      expect(pictures).toBe(3);
      await expect(card.locator('.ic-cap')).toHaveCount(pictures);
      const captions = await card.locator('.ic-cap').allTextContents();
      expect(captions.filter((c) => c.startsWith('Thermal'))).toHaveLength(thermal);
      await expect(card.locator('.ic-cap', { hasText: 'Thermal' })).toHaveCount(thermal);
      // both distances, and nothing more, where the check agrees
      const [aWall, aHit] = [agreed.external?.wallDistanceM, agreed.external?.hitDistanceM];
      if (typeof aWall !== 'number' || typeof aHit !== 'number')
        throw new Error('the agreeing finding has no two distances');
      const plain = card.getByTestId('fly-location-check');
      await expect(plain).toHaveAttribute('data-tone', 'plain');
      await expect(plain).toHaveText(
        `Wall distance ${aWall.toFixed(1)} m, point cloud ${aHit.toFixed(1)} m away`,
      );

      // the marked finding: the same two distances, marked, with what is wrong
      const [wall, hit] = [marked.external?.wallDistanceM, marked.external?.hitDistanceM];
      if (typeof wall !== 'number' || typeof hit !== 'number')
        throw new Error('the marked finding has no two distances');
      expect(hit).toBeLessThan(wall);
      await issueRowIn(register, marked.code).click();
      await expect(card).toHaveAttribute('data-issue', marked.id);
      const warn = card.getByTestId('fly-location-check');
      await expect(warn).toHaveAttribute('data-tone', 'warn');
      await expect(warn).toHaveText(
        `Wall distance ${wall.toFixed(1)} m, point cloud ${hit.toFixed(1)} m away The recorded location does not match the point cloud here.`,
      );

      // the other room: its findings and pins, none of the first room's
      await showSpace(win, south);
      for (const i of of(south.id)) await expect(issueRowIn(register, i.code)).toBeVisible();
      for (const i of of(north.id)) await expect(issueRowIn(register, i.code)).toHaveCount(0);
      await nav(win, 'Scene').click();
      await expect.poll(() => pinnedFindings(win), { timeout: 60_000 }).toEqual(placed(south.id));
    });

    test('the Issues eye hides the issues that are no drafts, the Drafts eye the drafts, and the Annotations eye both, in 3D and back', async ({
      win,
    }) => {
      test.setTimeout(120_000);
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const placedIssues = (await issuesOf(root)).filter(
        (i) => i.space === north.id && i.sightings.some((s) => s.on === 'pointcloud'),
      );
      const ids = (keep: (status: string) => boolean) =>
        placedIssues
          .filter((i) => keep(i.status))
          .map((i) => i.id)
          .sort();
      const every = ids(() => true);
      const drafts = ids((st) => st === 'draft');
      const others = ids((st) => st !== 'draft');
      // an import brings its findings as drafts
      expect(drafts.length).toBeGreaterThan(0);
      await expect(win.getByTestId('crumb-space')).toHaveText(NORTH);
      const pins = () => pinnedFindings(win).then((x) => [...x].sort());
      await expect.poll(pins, { timeout: 60_000 }).toEqual(every);

      const head = win.getByTestId('tree-group-eye-annotations');
      const rows = win.getByTestId('tree-annotations-row');
      await expect(head).toHaveAttribute('data-visibility', 'all');
      await expect(rows).toHaveCount(2);

      // the heading's eye: every pin leaves the 3D view, both rows read hidden
      await head.click();
      await expect(head).toHaveAttribute('data-visibility', 'none');
      await expect(win.locator('[data-testid="tree-annotations-row"].hidden')).toHaveCount(2);
      await expect.poll(pins, { timeout: 30_000 }).toEqual([]);
      await head.click();
      await expect.poll(pins, { timeout: 30_000 }).toEqual(every);

      // the Drafts eye hides the drafts alone; the heading is mixed
      await win.getByRole('button', { name: 'Hide Drafts' }).click();
      await expect(head).toHaveAttribute('data-visibility', 'mixed');
      await expect.poll(pins, { timeout: 30_000 }).toEqual(others);
      await win.getByRole('button', { name: 'Show Drafts' }).click();
      await expect.poll(pins, { timeout: 30_000 }).toEqual(every);

      // the Issues eye hides the issues that are no drafts alone
      await win.getByRole('button', { name: 'Hide Issues' }).click();
      await expect(head).toHaveAttribute('data-visibility', 'mixed');
      await expect.poll(pins, { timeout: 30_000 }).toEqual(drafts);
      await win.getByRole('button', { name: 'Show Issues' }).click();
      await expect(head).toHaveAttribute('data-visibility', 'all');
      await expect.poll(pins, { timeout: 30_000 }).toEqual(every);
    });

    test('a picture of a space prints its place in the local frame of the space, never on the site grid', async ({
      win,
    }) => {
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const photos = layersIn(m, north.id, 'photos')[0];
      const item = photos?.items?.[0];
      if (!photos || !item?.pos) throw new Error('the north room has no placed picture');
      await selectInWorkspace(win, { kind: 'photo', id: item.id, layer: photos.id });
      // a picked picture opens in Inspect; its card is in Scene's Selection tab
      await nav(win, 'Scene').click();
      const card = await openSection(win, 'selection');
      const own = card.getByTestId('card-own-frame');
      await expect(own).toBeVisible();
      await expect(card.locator('dt', { hasText: 'Local frame of' })).toHaveText(
        `Local frame of ${NORTH}`,
      );
      // scene metres (x east, y up, z south) are the room's X, Y (north) and Z (up)
      const [x, y, z] = [item.pos[0], -item.pos[2], item.pos[1]];
      const text = ((await own.textContent()) ?? '').replace(/\s+/g, ' ').trim();
      expect(text).toBe(`X ${x.toFixed(2)} Y ${y.toFixed(2)} Z ${z.toFixed(2)}`);
      // no site frame, no map grid and no height above the ellipsoid for a picture of a room
      await expect(card.locator('dt', { hasText: 'Site frame' })).toHaveCount(0);
      await expect(card).not.toContainText('UTM');
      await expect(card).not.toContainText('EL ');
    });

    test('video tools that need a map are greyed with the reason as text, and the footage strip and the video belong to the space on screen', async ({
      win,
    }) => {
      test.setTimeout(180_000);
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const south = spaceNamed(m, SOUTH);
      const videos = layersIn(m, north.id, 'video');
      expect(videos.map((v) => v.name).sort()).toEqual([
        'Flight #1 thermal video',
        'Flight #1 video',
      ]);
      expect(layersIn(m, south.id, 'video')).toHaveLength(0);

      // the north room: the footage strip, with its two videos and no other
      const strip = win.getByTestId('bottom-strip').locator('.tl-wrap');
      await expect(strip).toHaveAttribute('data-bottom', 'footage', { timeout: 30_000 });
      const clips = strip.locator('.seg-c');
      await expect(clips).toHaveCount(2);
      const titles = await clips.evaluateAll((els) =>
        els.map((e) => e.getAttribute('title') ?? ''),
      );
      expect(titles.sort()).toEqual(videos.map((v) => v.name).sort());
      // the clip on open is a video of this room
      await expect.poll(() => activeClip(win)).not.toBeNull();
      expect(videos.map((v) => v.id)).toContain(await activeClip(win));
      // and the video tile shows that clip
      const tile = win.locator('[data-video-window]');
      await expect(tile).toHaveCount(1);
      await expect(tile).toHaveAttribute('data-video-window', (await activeClip(win)) ?? '');

      // right-click a flight video: the two tools that need a map are greyed, each with its reason
      await unfoldDatasets(win);
      const main = videos.find((v) => v.name === 'Flight #1 video');
      if (!main) throw new Error('no main camera video');
      const menu = await rowMenu(win, main.id);
      await expectGreyedRow(menu.getByTestId('ctx-item-video.calibrate'), OWN_FRAME);
      await evidence(win, 'greyed-video-tools');
      await expectGreyedRow(menu.getByTestId('ctx-item-video.alignCamera'), OWN_FRAME);
      await expect(menu.getByTestId('ctx-item-video.calibrate')).toContainText(
        'Calibrate video...',
      );
      await expect(menu.getByTestId('ctx-item-video.alignCamera')).toContainText(
        'Align camera to map...',
      );
      // a row that works carries no reason
      await expect(menu.getByTestId('menu-delete')).not.toHaveAttribute('aria-disabled', 'true');
      await expect(menu.getByTestId('menu-delete').locator('.dmenu-note')).toHaveCount(0);
      // a greyed row does nothing: the menu stays and no tool opens
      await menu.getByTestId('ctx-item-video.calibrate').click({ force: true });
      await expect(win.getByRole('dialog')).toHaveCount(0);
      await win.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);

      // the south room has no video: no footage strip at all, no clip, no video row
      await showSpace(win, south);
      await expect(strip).toHaveAttribute('data-bottom', 'none');
      await expect(win.locator('.seg-c')).toHaveCount(0);
      await expect.poll(() => activeClip(win)).toBeNull();
      await expect(tile).toHaveCount(0);
      for (const v of videos) await expect(treeRow(win, v.id)).toHaveCount(0);

      // back in the north room the strip and the clip are back
      await showSpace(win, north);
      await expect(strip).toHaveAttribute('data-bottom', 'footage');
      await expect(clips).toHaveCount(2);
      await expect.poll(() => activeClip(win)).not.toBeNull();
      expect(videos.map((v) => v.id)).toContain(await activeClip(win));
      await expect(tile).toHaveAttribute('data-video-window', (await activeClip(win)) ?? '');
    });

    test('the Globe shows one pin for the project and no pin of a finding of a room', async ({
      win,
    }) => {
      test.setTimeout(240_000);
      const root = await openChamber(win);
      const findings = await issuesOf(root);
      expect(findings.filter((i) => i.sightings.some((s) => s.on === 'pointcloud'))).toHaveLength(
        4,
      );
      await nav(win, 'Globe').click();
      await expect(win.getByTestId('globe-canvas').locator('canvas')).toBeVisible({
        timeout: 120_000,
      });
      await expect
        .poll(async () => (await globeDraws(win))?.sites ?? [], { timeout: 120_000 })
        .toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`^${CHAMBER.id}`))]));
      const drawn = await globeDraws(win);
      expect(drawn?.sites.filter((id) => id.startsWith(CHAMBER.id))).toHaveLength(1);
      expect(drawn?.issuePins).toEqual([]);
    });

    test('the right-click menu of a cloud of a room greys Create engineering model with the reason as text, offers Clean up and never Drop to ground', async ({
      win,
    }) => {
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const merged = layersIn(m, north.id, 'pointcloud').find((l) => l.name === 'Merged cloud');
      if (!merged) throw new Error('the north room has no merged cloud');
      await unfoldDatasets(win);
      const menu = await rowMenu(win, merged.id);
      const model = menu.getByTestId('menu-create-engineering');
      await expectGreyedRow(model, OWN_FRAME);
      await evidence(win, 'greyed-engineering-model');
      await expect(model).toContainText('Create engineering model...');
      // Drop to ground has no meaning in a room: it is not offered at all
      await expect(menu.getByTestId('menu-drop-to-ground')).toHaveCount(0);
      await expect(menu).not.toContainText('Drop to ground');
      // Clean up works in a space: offered, not greyed, no reason line
      const clean = menu.getByTestId('menu-pointcloud-cleanup');
      await expect(clean).toBeVisible();
      await expect(clean).not.toHaveAttribute('aria-disabled', 'true');
      await expect(clean.locator('.dmenu-note')).toHaveCount(0);
      // names start in one column: Clean up has no icon, so it keeps an empty icon slot, and its
      // name starts where the greyed row's name (above its reason) starts
      await expect(clean.locator('.dmenu-ico')).toHaveCount(1);
      const left = async (l: Locator) => (await l.boundingBox())?.x ?? Number.NaN;
      const cleanName = clean.locator(':scope > span:not(.dmenu-ico):not(.sw)');
      await expect(cleanName).toHaveCount(1);
      await expect(cleanName).toContainText('Clean up');
      expect(
        Math.abs((await left(cleanName)) - (await left(model.locator('.dmenu-name')))),
      ).toBeLessThan(0.5);
      // the greyed row starts nothing
      await model.click({ force: true });
      await expect(win.getByRole('dialog')).toHaveCount(0);
      await clean.click();
      const panel = win.getByTestId('cleanup-panel');
      await expect(panel).toBeVisible();
      // the panel lists the clouds of the space on screen and no cloud of the other room
      const listed = panel.getByTestId('cleanup-layer').locator('option');
      await expect(listed).toHaveText(layersIn(m, north.id, 'pointcloud').map((l) => l.name));
      const values = await listed.evaluateAll((els) =>
        els.map((e) => (e as HTMLOptionElement).value),
      );
      expect(values).toEqual(layersIn(m, north.id, 'pointcloud').map((l) => l.id));
    });

    test('What arrived opens from the crumb, and Show on each of its five lines leads to where the things are', async ({
      win,
    }) => {
      test.setTimeout(180_000);
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const summary = win.getByTestId('import-summary');
      const openSummary = async () => {
        await crumbAction(win, 'summary');
        await expect(summary).toBeVisible();
      };
      await openSummary();
      await expect(summary).toContainText(`What arrived in ${NORTH}`);
      const counts = { clouds: 3, flightLines: 2, findings: 3, pictures: 12, videos: 2 };
      for (const [kind, n] of Object.entries(counts))
        await expect(
          summary.getByTestId(`import-summary-row-${kind}`).locator('td').first(),
        ).toHaveText(String(n));
      // both videos have their copy: nothing is said of preparing, and nothing is offered
      await expect(summary.getByTestId('import-summary-videos')).toHaveCount(0);
      await expect(summary.getByTestId('import-summary-videos-retry')).toHaveCount(0);

      const app = win.locator('.app');
      // findings: the Issues screen
      await summary.getByTestId('import-summary-show-findings').click();
      await expect(summary).toHaveCount(0);
      await expect(app).toHaveAttribute('data-screen', 'issues');
      await expect(win.getByTestId('issue-register')).toBeVisible();

      // point clouds: the Scene with Datasets open, also when the list was folded away
      await nav(win, 'Scene').click();
      if ((await app.getAttribute('data-sb')) !== 'collapsed')
        await win.getByTestId('layers-toggle').click();
      await expect(app).toHaveAttribute('data-sb', 'collapsed');
      await win.getByTestId('rail-issues').click();
      await expect(app).toHaveAttribute('data-screen', 'issues');
      await openSummary();
      await summary.getByTestId('import-summary-show-clouds').click();
      await expect(summary).toHaveCount(0);
      await expect(app).toHaveAttribute('data-screen', 'scene');
      await expect(app).toHaveAttribute('data-sb', 'expanded');
      await expect(win.getByTestId('tree-group-toggle-pointclouds')).toBeVisible();

      // pictures: Issues again
      await openSummary();
      await summary.getByTestId('import-summary-show-pictures').click();
      await expect(summary).toHaveCount(0);
      await expect(app).toHaveAttribute('data-screen', 'issues');

      // flight lines: the Scene, with the Flight lines group of Datasets
      await openSummary();
      await summary.getByTestId('import-summary-show-flightLines').click();
      await expect(summary).toHaveCount(0);
      await expect(app).toHaveAttribute('data-screen', 'scene');
      await expect(win.getByTestId('tree-group-flightlines')).toBeVisible();

      // videos: the Scene with the footage strip
      await nav(win, 'Issues').click();
      await openSummary();
      await summary.getByTestId('import-summary-show-videos').click();
      await expect(summary).toHaveCount(0);
      await expect(app).toHaveAttribute('data-screen', 'scene');
      await expect(win.getByTestId('bottom-strip').locator('.tl-wrap')).toHaveAttribute(
        'data-bottom',
        'footage',
      );
      await expect(win.getByTestId('bottom-strip').locator('.seg-c')).toHaveCount(
        layersIn(m, north.id, 'video').length,
      );
    });

    test('a space cannot be renamed to the name of another space, and a free name shows in the crumb and is saved', async ({
      win,
    }) => {
      const root = await openChamber(win);
      const north = spaceNamed(await manifestOf(root), NORTH);
      expect(await crumbSpaces(win)).toEqual([NORTH, SOUTH]);
      await crumbAction(win, 'rename');
      const dialog = win.getByTestId('space-rename-dialog');
      const input = dialog.getByTestId('space-rename-input');
      await expect(input).toHaveValue(NORTH);
      // a name another space has, whatever its case: said under the field, and Rename is off
      await input.fill(SOUTH.toUpperCase());
      await expect(dialog.getByTestId('space-rename-taken')).toHaveText(
        'Another space of this project has that name.',
      );
      await expect(dialog.getByTestId('space-rename-save')).toBeDisabled();
      await input.press('Enter');
      await expect(dialog).toBeVisible();
      expect(spaceNamed(await manifestOf(root), NORTH).id).toBe(north.id);
      // a free name
      await input.fill('North hall');
      await expect(dialog.getByTestId('space-rename-taken')).toHaveCount(0);
      await dialog.getByTestId('space-rename-save').click();
      await expect(dialog).toHaveCount(0);
      await expect(notice(win, 'Renamed to North hall.')).toBeVisible();
      await expect(crumb(win)).toHaveText('North hall');
      expect(await crumbSpaces(win)).toEqual(['North hall', SOUTH]);
      await expect
        .poll(async () => (await manifestOf(root)).spaces?.map((s) => s.name))
        .toEqual(['North hall', SOUTH]);
      // everything goes by id: the space is the same one, and What arrived is headed by the new name
      expect(spaceNamed(await manifestOf(root), 'North hall').id).toBe(north.id);
      await crumbAction(win, 'summary');
      await expect(win.getByTestId('import-summary')).toContainText('What arrived in North hall');
    });

    test('the issue register is offered for this space or all spaces, starting on all spaces, and the project report lists the findings under each space', async ({
      dataRoot,
      app,
      win,
    }) => {
      test.setTimeout(480_000);
      const out = join(dataRoot.base, 'out');
      await mkdir(out, { recursive: true });
      await answerSaveDialogs(app, out);
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const south = spaceNamed(m, SOUTH);
      const findings = await issuesOf(root);
      const codes = (space: string) => findings.filter((i) => i.space === space).map((i) => i.code);
      for (const room of [south, north]) {
        await showSpace(win, room);
        const list = await issueRegister(win);
        for (const code of codes(room.id)) await confirmChamberFinding(win, list, code);
      }

      await nav(win, 'Reports').click();
      const register = win.getByTestId('register-report');
      const scope = register.getByTestId('register-scope');
      await expect(scope).toHaveValue('all');
      await expect(scope.locator('option')).toHaveText([
        `This space: ${NORTH} · 3 confirmed defects`,
        'All spaces · 6 confirmed defects',
      ]);
      await expect(scope.locator('option:disabled')).toHaveCount(0);

      const saved = async (text: string | RegExp, timeout: number) => {
        const msg = win.getByTestId('export-toast-message').last();
        await expect(msg).toContainText(text, { timeout });
        await win.getByRole('button', { name: 'Dismiss' }).last().click();
        await expect(win.getByTestId('export-toast-message')).toHaveCount(0);
      };
      const everyPage = Array.from({ length: 80 }, (_, i) => i + 1);
      // the reports set some letters apart: texts are compared without spaces
      const flat = (text: string) => text.replace(/\s+/g, '');
      const textOf = async (file: string) =>
        flat([...(await pdfText(join(out, file), everyPage)).text.values()].join(' '));
      const head = (name: string) => flat(`Space: ${name}`);

      // this space: the three findings of the room on screen, under its heading, and no other room
      await scope.selectOption(north.id);
      await register.getByRole('button', { name: 'Export issue register PDF' }).click();
      await saved('3 issues saved to', 240_000);
      const one = await textOf('Demo-chamber-issue-register.pdf');
      expect(one).toContain(head(NORTH));
      expect(one).not.toContain(head(SOUTH));
      for (const c of codes(north.id)) expect(one).toContain(c);
      for (const c of codes(south.id)) expect(one).not.toContain(c);

      // the project report: its register lists the findings of each room under the room's heading
      await win.getByRole('button', { name: 'Export project report PDF' }).click();
      await saved('saved to', 300_000);
      const report = await pdfText(join(out, 'Demo-chamber-report.pdf'), everyPage);
      const page = [...report.text.values()]
        .map(flat)
        // The findings map also names both rooms. Check their rows on the register page.
        .find(
          (t) => /findingsregister/i.test(t) && t.includes(head(NORTH)) && t.includes(head(SOUTH)),
        );
      if (page === undefined) throw new Error('no register page heads both spaces');
      const at = (text: string) => page.indexOf(text);
      expect(at(head(NORTH))).toBeLessThan(at(head(SOUTH)));
      for (const c of codes(north.id)) {
        expect(at(c)).toBeGreaterThan(at(head(NORTH)));
        expect(at(c)).toBeLessThan(at(head(SOUTH)));
      }
      for (const c of codes(south.id)) expect(page.lastIndexOf(c)).toBeGreaterThan(at(head(SOUTH)));
    });

    test('Inspect lists and counts only the pictures of the space on screen, and follows the crumb to the other room', async ({
      win,
    }) => {
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const south = spaceNamed(m, SOUTH);
      const pictures = (space: string) =>
        layersIn(m, space, 'photos').flatMap((l) => (l.items ?? []).map((i) => i.id));
      expect(pictures(north.id).length).toBeGreaterThan(0);
      expect(pictures(south.id).length).toBeGreaterThan(0);
      for (const [space, other] of [
        [north, south],
        [south, north],
      ] as const) {
        await showSpace(win, space);
        await nav(win, 'Inspect').click();
        const mine = pictures(space.id);
        // the heading and the All chip count the pictures of this room, and its tiles are those
        await expect(win.locator('.insp-photos-h h2')).toHaveText(
          new RegExp(`^Photos\\s*${String(mine.length)}$`),
        );
        await expect(win.getByTestId('inspect-chip-all-count')).toHaveText(String(mine.length));
        const tiles = win.locator('.m-card.sq[data-photo]');
        await expect(tiles).toHaveCount(mine.length);
        const shown = await tiles.evaluateAll((els) =>
          els.map((e) => (e as HTMLElement).dataset.photo ?? ''),
        );
        expect([...shown].sort()).toEqual([...mine].sort());
        // no tile of a picture of the other room
        for (const id of pictures(other.id))
          await expect(win.locator(`.m-card.sq[data-photo="${id}"]`)).toHaveCount(0);
      }
    });

    test('Issues, Export in a space greys GeoJSON with "Needs map coordinates" as text, and the Issues CSV gives each finding its X, Y and Z in the frame of its space', async ({
      dataRoot,
      app,
      win,
    }) => {
      test.setTimeout(180_000);
      const out = join(dataRoot.base, 'out');
      await mkdir(out, { recursive: true });
      await answerSaveDialogs(app, out);
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const findings = await issuesOf(root);
      const nameOf = (space: string | undefined) =>
        (m.spaces ?? []).find((s) => s.id === space)?.name ?? '-';

      // the place each finding's card prints, X, Y and Z in the frame of its space
      const shown = new Map<string, [string, string, string]>();
      for (const space of [spaceNamed(m, NORTH), spaceNamed(m, SOUTH)]) {
        await showSpace(win, space);
        const register = await issueRegister(win);
        for (const i of findings.filter((f) => f.space === space.id)) {
          if (!i.sightings.some((s) => s.on === 'pointcloud')) continue;
          await issueRowIn(register, i.code).click();
          const card = win.getByTestId('issue-card');
          await expect(card).toHaveAttribute('data-issue', i.id);
          const dd = card.getByTestId('issue-card-place').locator('dd');
          await expect(dd).toHaveText(/^X -?\d+\.\d\d\s+Y -?\d+\.\d\d\s+Z -?\d+\.\d\d$/);
          const xyz = /^X (\S+)\s+Y (\S+)\s+Z (\S+)$/.exec((await dd.textContent()) ?? '');
          if (!xyz) throw new Error(`no place on the card of ${i.code}`);
          shown.set(i.code, [xyz[1] ?? '', xyz[2] ?? '', xyz[3] ?? '']);
        }
      }
      expect(shown.size).toBe(4);

      // Issues, Export: GeoJSON greyed, its reason as the row's own text, never a tooltip
      await nav(win, 'Issues').click();
      await win.getByRole('button', { name: 'Export', exact: true }).click();
      const geojson = win.getByRole('menuitem', { name: /GeoJSON/ });
      await expect(geojson).toHaveAttribute('aria-disabled', 'true');
      await expect(geojson).toContainText(NEEDS_MAP);
      await expect(geojson.getByText(NEEDS_MAP)).toBeVisible();
      await expect(geojson).not.toHaveAttribute('title');
      // the greyed row writes nothing
      await geojson.click({ force: true });
      await expect(win.getByTestId('export-toast')).toHaveCount(0);

      // Issues CSV: written where the save dialog said, and read back
      const csvRow = win.getByRole('menuitem', { name: /Issues CSV/ });
      await expect(csvRow).not.toHaveAttribute('aria-disabled', 'true');
      await csvRow.click();
      await expect(win.getByTestId('export-toast-message').last()).toContainText('saved to', {
        timeout: 60_000,
      });
      const files = (await readdir(out)).filter((f) => f.endsWith('-issues.csv'));
      expect(files).toHaveLength(1);
      expect((await readdir(out)).filter((f) => f.endsWith('.geojson'))).toEqual([]);
      const [head, ...rows] = csvRows(await readFile(join(out, files[0] ?? ''), 'utf8'));
      if (!head) throw new Error('the CSV is empty');
      expect(head.slice(head.indexOf('local_x'), head.indexOf('local_x') + 3)).toEqual([
        'local_x',
        'local_y',
        'local_z',
      ]);
      expect(head).toEqual(
        expect.arrayContaining(['component', 'landmark', 'station', 'location_check']),
      );
      const col = (name: string) => head.indexOf(name);
      expect(rows).toHaveLength(findings.length);
      for (const i of findings) {
        const row = rows.find((r) => r[col('code')] === i.code);
        if (!row) throw new Error(`no row of ${i.code} in the CSV`);
        expect(row).toHaveLength(head.length);
        expect(row[col('crs')]).toBe(`Local frame of ${nameOf(i.space)}`);
        for (const c of ['easting', 'northing', 'height', 'lon', 'lat'])
          expect(row[col(c)], `${i.code} ${c}`).toBe('');
        const local = ['local_x', 'local_y', 'local_z'].map((key) => row[col(key)]);
        const place = shown.get(i.code);
        if (place) {
          // three decimals in the file; the card prints the same X, Y and Z to two decimals
          for (const [k, v] of local.entries()) {
            expect(v).toMatch(/^-?\d+\.\d{3}$/);
            expect(Math.abs(Number(v) - Number(place[k]))).toBeLessThanOrEqual(0.0051);
          }
        } else {
          // a finding without a point on the cloud has no place to write
          expect(local).toEqual(['', '', '']);
        }
      }
    });
  });

  test.describe('in the Demo chamber, in a window wide enough for the docked video', () => {
    test.use({ appEnv: { QUADRION_DEMO: DEMO_FOLDER, QUADRION_WINDOW_SIZE: '1440x900' } });

    test('a finding picked brings its video to its moment, a second one moves it again, and Open in video opens it there, also while it plays', async ({
      win,
    }) => {
      test.setTimeout(180_000);
      const root = await openChamber(win);
      const m = await manifestOf(root);
      const north = spaceNamed(m, NORTH);
      const south = spaceNamed(m, SOUTH);
      const main = layersIn(m, north.id, 'video').find((v) => v.name === 'Flight #1 video');
      if (!main) throw new Error('the north room has no main camera video');
      // the findings of flight #1, each with its moment in the video (0:39 and 0:49)
      const filmed = (await issuesOf(root))
        .flatMap((i) => {
          const at = (i.external as { video?: { layer: string; t: number } } | undefined)?.video;
          return i.space === north.id && at ? [{ id: i.id, code: i.code, t: at.t }] : [];
        })
        .sort((a, b) => a.t - b.t);
      expect(filmed.map((f) => f.t)).toEqual([39, 49]);
      const workspaceNow = () =>
        win.evaluate(() => {
          const s = (window as unknown as StratlasProbeLite).__stratlas.workspace.getState();
          return { clip: s.activeClip, playing: s.playing };
        });
      // the docked tile: at 1440 x 900 the footage strip has room for it
      const tile = win.getByTestId('video-tile');
      const player = tile.locator(`[data-video-window="${main.id}"] video`);
      const restsAt = async (second: number) => {
        await expect(player).toBeVisible({ timeout: 30_000 });
        await expect
          .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 })
          .toBeCloseTo(second, 0);
        expect(await player.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
        expect(await workspaceNow()).toEqual({ clip: main.id, playing: false });
      };
      // as after the second import: the south room on screen, then back to the north room
      await showSpace(win, south);
      await showSpace(win, north);

      // a row of the Issues list: the video goes to the finding's moment, and Issues stays
      for (const f of filmed) {
        const register = await issueRegister(win);
        await issueRowIn(register, f.code).click();
        await expect(win.getByTestId('issue-card')).toHaveAttribute('data-issue', f.id);
        await expect(register).toBeVisible();
        await nav(win, 'Scene').click();
        await restsAt(f.t);
      }

      // a pin picked in 3D (the evidence opens beside it): the video follows the finding
      for (const f of [...filmed].reverse()) {
        await selectInWorkspace(win, null);
        await win.evaluate((id) => {
          document
            .querySelector('.pane-3d')
            ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          (window as unknown as StratlasProbeLite).__stratlas.workspace
            .getState()
            .select({ kind: 'issue', id });
        }, f.id);
        await restsAt(f.t);
      }

      // Open in video on the card, while the video plays from elsewhere: it opens at the moment
      const [first] = filmed;
      if (!first) throw new Error('no finding with a moment');
      await win.evaluate(() => {
        (window as unknown as StratlasProbeLite).__stratlas.workspace.getState().play();
      });
      await expect.poll(async () => (await workspaceNow()).playing).toBe(true);
      const register = await issueRegister(win);
      await issueRowIn(register, first.code).click();
      const open = win.getByTestId('fly-video-open').first();
      await expect(open).toHaveText(`Open in video0:${String(first.t)}`);
      await open.click();
      await restsAt(first.t);
    });
  });

  test.describe('in a copy of the Demo chamber whose south room has no findings', () => {
    test.use({
      copyAs: {
        id: 'e2e-chamber-one-empty',
        name: 'E2E chamber, one room empty',
        noFindingsIn: SOUTH,
      },
    });

    test('a space without issues is greyed with "No issues to report here" on Reports and in the Export menu', async ({
      chamber,
      win,
    }) => {
      const m = await manifestOf(chamber.dir);
      const north = spaceNamed(m, NORTH);
      const south = spaceNamed(m, SOUTH);
      expect((await issuesOf(chamber.dir)).map((i) => i.space)).toEqual([
        north.id,
        north.id,
        north.id,
      ]);
      await openByCard(win, chamber.name, chamber.id);
      await showSpace(win, south);

      // Reports: the empty space is listed greyed with the reason, and the choice stays on all
      await nav(win, 'Reports').click();
      const scope = win.getByTestId('register-report').getByTestId('register-scope');
      await expect(scope).toHaveValue('all');
      const empty = scope.locator(`option[value="${south.id}"]`);
      await expect(empty).toHaveText(`This space: ${SOUTH}. No issues to report here`);
      await expect(empty).toHaveJSProperty('disabled', true);
      await expect(scope.locator('option[value="all"]')).toHaveText(
        'All spaces · 0 confirmed defects',
      );
      await expect(scope.locator('option[value="all"]')).toHaveJSProperty('disabled', false);

      // Issues, Export: the same two choices, the empty one greyed with the reason as its text
      const openScopes = async () => {
        await nav(win, 'Issues').click();
        await win.getByRole('button', { name: 'Export', exact: true }).click();
        await win.getByRole('menuitem', { name: /Issue register report/ }).click();
      };
      await openScopes();
      const off = win.getByTestId(`export-scope-${south.id}`);
      await expect(off).toHaveAttribute('aria-disabled', 'true');
      await expect(off).toContainText(`This space: ${SOUTH}`);
      await expect(off).toContainText('No issues to report here');
      await expect(off).not.toHaveAttribute('title');
      const allSpaces = win.getByTestId('export-scope-all');
      await expect(allSpaces).toContainText('All spaces');
      await expect(allSpaces).toContainText('0 confirmed defects');
      await expect(allSpaces).not.toHaveAttribute('aria-disabled', 'true');
      // the greyed choice exports nothing
      await off.click({ force: true });
      await expect(win.getByTestId('export-toast')).toHaveCount(0);
      await win.keyboard.press('Escape');
      await win.keyboard.press('Escape');
      await expect(allSpaces).toHaveCount(0);

      // with the room that has the findings on screen, its choice is on and counts them
      await showSpace(win, north);
      await openScopes();
      const on = win.getByTestId(`export-scope-${north.id}`);
      await expect(on).toContainText(`This space: ${NORTH}`);
      await expect(on).toContainText('0 confirmed defects');
      await expect(on).not.toHaveAttribute('aria-disabled', 'true');
      await expect(win.getByTestId(`export-scope-${south.id}`)).toHaveCount(0);
    });
  });

  test.describe('in a copy of the Demo chamber made a survey project with two dates', () => {
    test.use({
      copyAs: {
        id: 'e2e-chamber-survey',
        name: 'E2E chamber, survey tools',
        purpose: 'survey',
        datedClouds: true,
      },
    });

    test('in a project with the survey tools, Terrain analysis, Survey checks and cloud change say that a room needs map coordinates and grey its clouds with the reason', async ({
      chamber,
      win,
    }) => {
      test.setTimeout(180_000);
      const m = await manifestOf(chamber.dir);
      const north = spaceNamed(m, NORTH);
      await openByCard(win, chamber.name, chamber.id);
      await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(crumb(win)).toHaveText(NORTH);

      // the Tools tab: each group that works in map coordinates leads with a greyed row and the reason
      for (const group of ['terrain', 'checks'] as const) {
        const body = await openSection(win, 'tools', `tools.${group}`);
        const row = body.getByTestId(`tool-${group}.local`);
        await expect(row).toHaveAttribute('aria-disabled', 'true');
        await expect(row.locator('.meb-hint')).toHaveText(NEEDS_MAP);
        await expect(row).not.toHaveAttribute('title');
      }

      // Terrain analysis: the panel says why, and nothing can be started
      await (await siteDataButton(win, 'Hydrology')).click();
      const hydro = win.getByTestId('hydro-panel');
      await expect(hydro).toBeVisible();
      await expect(hydro.getByTestId('hydro-why')).toHaveText(NEEDS_MAP);
      await expect(hydro.getByRole('button', { name: 'Prepare surfaces' })).toBeDisabled();

      // Survey checks: both dates hold only clouds of rooms, so each is greyed with the reason
      await (await siteDataButton(win, 'Survey QA and cleanup')).click();
      await win.getByTestId('survey-qa-open-qa').click();
      const qa = win.getByTestId('qa-panel');
      await expect(qa).toBeVisible();
      const dates = qa.getByTestId('qa-capture').locator('option');
      await expect(dates).toHaveCount(2);
      for (const o of await dates.all()) {
        await expect(o).toHaveJSProperty('disabled', true);
        await expect(o).toContainText(`(${OWN_FRAME})`);
      }
      await expect(qa.getByTestId('qa-run')).toBeDisabled();
      await expect(qa.getByTestId('qa-run-why')).toHaveText(NEEDS_MAP);

      // Cleanup and crop: the clouds of the room are listed greyed with the reason, never picked
      await (await siteDataButton(win, 'Survey QA and cleanup')).click();
      await win.getByTestId('survey-qa-open-cleanup').click();
      const filter = win.getByTestId('dtm-filter-layer').locator('option');
      for (const c of layersIn(m, north.id, 'pointcloud'))
        await expect(
          filter.filter({ hasText: `${c.name} (${OWN_FRAME})` }).first(),
        ).toHaveJSProperty('disabled', true);
      await expect(win.getByTestId('dtm-filter-layer').locator('option:enabled')).toHaveCount(0);
      await expect(win.getByTestId('dtm-filter-why')).toHaveText(NEEDS_MAP);

      // cloud change between the two dates: greyed, with the reason
      await openBench(win, 'changes');
      const cloud = await producerItem(win, 'cloud');
      await expect(cloud).toHaveAttribute('aria-disabled', 'true');
      // the reason is a line of text in the entry, not only a description for a screen reader
      const why = cloud.locator('.menu-note');
      await expect(why).toBeVisible();
      await expect(why).toHaveText(`Not available for these dates: ${NEEDS_MAP}`);
      await expect(cloud).toHaveAttribute(
        'aria-description',
        new RegExp(NEEDS_MAP.replace(/\./g, '\\.')),
      );
      await expect(cloud).not.toHaveAttribute('title');
      // no job was started by any of it
      expect(await jobsOf(win, 'change.cloud')).toEqual([]);
    });
  });

  test.describe('in a copy of the Demo chamber', () => {
    test.describe('on processing tools older than 0.37.0', () => {
      test.use({
        appEnv: { QUADRION_PIPELINE_PACK: OLD_PACK, QUADRION_PIPELINE_PYTHON: '' },
        copyAs: { id: 'e2e-chamber-old-tools', name: 'E2E chamber, old tools' },
      });
      test.beforeAll(async () => {
        await packEnv(OLD_PACK, '0.36.0');
      });
      test.afterAll(async () => {
        await rm(OLD_PACK, { recursive: true, force: true });
      });

      test('Clean up on a cloud of a space is refused with the version needed and the version found, and nothing is made', async ({
        chamber,
        win,
      }) => {
        test.setTimeout(180_000);
        const dir = chamber.dir;
        const m = await manifestOf(dir);
        const north = spaceNamed(m, NORTH);
        const merged = layersIn(m, north.id, 'pointcloud').find((l) => l.name === 'Merged cloud');
        if (!merged) throw new Error('the north room has no merged cloud');
        await openByCard(win, chamber.name, chamber.id);
        await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({
          timeout: 60_000,
        });
        await unfoldDatasets(win);
        const menu = await rowMenu(win, merged.id);
        await menu.getByTestId('menu-pointcloud-cleanup').click();
        const panel = win.getByTestId('cleanup-panel');
        await expect(panel).toBeVisible();
        // the noise run is a job of the processing tools: refused before it starts
        await panel.getByTestId('cleanup-noise-run').click();
        const refused = panel.getByTestId('cleanup-error');
        await expect(refused).toHaveText(
          'Clean up on a point cloud in a space needs processing tools 0.37.0 or later (these are 0.36.0). Update them in Settings, Processing tools.',
          { timeout: 30_000 },
        );
        expect(await jobsOf(win, 'pointcloud.clean')).toEqual([]);
        expect((await manifestOf(dir)).layers.map((l) => l.id)).toEqual(m.layers.map((l) => l.id));
      });
    });
  });
  test.describe('in a copy of the Demo chamber, with more data added', () => {
    test.use({ copyAs: { id: 'e2e-chamber-more', name: 'E2E chamber, more data' } });

    test('photos with a GPS position imported while a room is on screen stay outside it: a notice says so and the crumb lists Outside the spaces last', async ({
      chamber,
      dataRoot,
      app,
      win,
    }) => {
      test.setTimeout(180_000);
      const m = await manifestOf(chamber.dir);
      const north = spaceNamed(m, NORTH);
      // two photos taken over the project's place, with their GPS position in the Exif block
      const jpeg = await sharp({
        create: { width: 64, height: 48, channels: 3, background: '#808080' },
      })
        .jpeg()
        .toBuffer();
      const origin = (m as unknown as { origin: [number, number, number] }).origin;
      const ll = toWgs84([origin[0], origin[1], 0], 32631);
      const files: string[] = [];
      for (const [i, time] of ['10:00:00', '10:00:05'].entries()) {
        const file = join(dataRoot.base, `IMG_000${String(i + 1)}.JPG`);
        await writeFile(
          file,
          withExif(
            {
              lat: ll[1] + i * 0.00001,
              lon: ll[0],
              alt: 420,
              focal35: 24,
              width: 64,
              height: 48,
              dateTimeOriginal: `2026:04:15 ${time}`,
            },
            jpeg,
          ),
        );
        files.push(file);
      }
      await openByCard(win, chamber.name, chamber.id);
      await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(crumb(win)).toHaveText(NORTH);
      expect(await crumbSpaces(win)).toEqual([NORTH, SOUTH]);

      await answerOpenDialogs(app, files);
      await projectMenuItem(win, 'project.addData');
      const panel = win.getByTestId('import-panel');
      await expect(panel).toContainText('Imported 2 of 2 files', { timeout: 60_000 });
      await expect(win.getByTestId('import-outside-space')).toContainText(
        `1 dataset has map coordinates and stays outside ${NORTH}, which has its own frame. Find it under Outside the spaces in the title bar.`,
      );
      // the room stays on screen, and the crumb lists what is outside the spaces last
      await expect(crumb(win)).toHaveText(NORTH);
      expect(await crumbSpaces(win)).toEqual([NORTH, SOUTH, 'Outside the spaces']);
      const after = await manifestOf(chamber.dir);
      const added = after.layers.filter((l) => !m.layers.some((x) => x.id === l.id));
      expect(added).toHaveLength(1);
      expect(added[0]?.kind).toBe('photos');
      expect(added[0]?.space ?? 'main').toBe('main');
      expect(added[0]?.items).toHaveLength(2);
      // the photos are not listed in the room, and are listed outside the spaces
      await panel.getByRole('button', { name: 'Close' }).click();
      await unfoldDatasets(win);
      await expect(treeRow(win, layersIn(m, north.id, 'photos')[0]?.id ?? '')).toBeVisible();
      await expect(treeRow(win, added[0]?.id ?? '')).toHaveCount(0);
      await crumb(win).click();
      await win.getByTestId('crumb-space-main').click();
      await expect(crumb(win)).toHaveText('Outside the spaces');
      await unfoldDatasets(win);
      await expect(treeRow(win, added[0]?.id ?? '')).toBeVisible();
      await expect(treeRow(win, layersIn(m, north.id, 'photos')[0]?.id ?? '')).toHaveCount(0);
    });

    test('photos without a GPS position imported while a room is on screen go into that room: the crumb keeps it, its Datasets list shows them and the other room does not', async ({
      chamber,
      dataRoot,
      app,
      win,
    }) => {
      test.setTimeout(180_000);
      const m = await manifestOf(chamber.dir);
      const north = spaceNamed(m, NORTH);
      const south = spaceNamed(m, SOUTH);
      // two photos with a camera and a time but no GPS position, as an inside camera takes them
      const jpeg = await sharp({
        create: { width: 64, height: 48, channels: 3, background: '#606060' },
      })
        .jpeg()
        .toBuffer();
      const files: string[] = [];
      for (const [i, time] of ['11:00:00', '11:00:05'].entries()) {
        const file = join(dataRoot.base, `ROOM_000${String(i + 1)}.JPG`);
        await writeFile(
          file,
          withExif(
            { focal35: 24, width: 64, height: 48, dateTimeOriginal: `2026:04:15 ${time}` },
            jpeg,
          ),
        );
        files.push(file);
      }
      await openByCard(win, chamber.name, chamber.id);
      await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(crumb(win)).toHaveText(NORTH);

      await answerOpenDialogs(app, files);
      await projectMenuItem(win, 'project.addData');
      const panel = win.getByTestId('import-panel');
      await expect(panel).toContainText('Imported 2 of 2 files', { timeout: 60_000 });
      // nothing stays outside: no notice of it, the room stays on screen, no Outside the spaces
      await expect(win.getByTestId('import-outside-space')).toHaveCount(0);
      await expect(crumb(win)).toHaveText(NORTH);
      expect(await crumbSpaces(win)).toEqual([NORTH, SOUTH]);
      const after = await manifestOf(chamber.dir);
      const added = after.layers.filter((l) => !m.layers.some((x) => x.id === l.id));
      expect(added).toHaveLength(1);
      expect(added[0]?.kind).toBe('photos');
      expect(added[0]?.space).toBe(north.id);
      expect(added[0]?.items).toHaveLength(2);
      // the room's Datasets list shows them beside its own photos; the other room's does not
      await panel.getByRole('button', { name: 'Close' }).click();
      await unfoldDatasets(win);
      await expect(treeRow(win, added[0]?.id ?? '')).toBeVisible();
      await expect(treeRow(win, layersIn(m, north.id, 'photos')[0]?.id ?? '')).toBeVisible();
      await showSpace(win, south);
      await unfoldDatasets(win);
      await expect(treeRow(win, layersIn(m, south.id, 'photos')[0]?.id ?? '')).toBeVisible();
      await expect(treeRow(win, added[0]?.id ?? '')).toHaveCount(0);
    });
  });

  test.describe('housekeeping in the Demo chamber', () => {
    test('a space with a tool open is neither left nor deleted; a deleted space goes with its datasets, findings, measurements and folders, and the space left keeps saving after the project is opened again', async ({
      dataRoot,
    }) => {
      test.setTimeout(600_000);
      const env = { QUADRION_DEMO: DEMO_FOLDER };
      let root = '';
      const measured = async (): Promise<{ id: string; space?: string }[]> =>
        (
          JSON.parse(
            await readFile(join(root, 'survey', 'measurements.json'), 'utf8').catch(
              () => '{"measurements":[]}',
            ),
          ) as { measurements: { id: string; space?: string }[] }
        ).measurements;
      /** Draw a line of two points on the cloud, finish it and save the measurements. */
      const saveLine = async (win: Page, from = 0): Promise<void> => {
        await setToolPoints(win, 2, from);
        await win.keyboard.press('Enter');
        await win.keyboard.press('Escape');
        await expect(win.getByTestId('survey-drawbar')).toHaveCount(0);
        await (await measureSaved(win)).getByTestId('survey-list-save').click();
      };
      const armLine = async (win: Page): Promise<void> => {
        await nav(win, 'Scene').click();
        await (await measureControl(win, 'survey-tool-distance')).click();
        await expect(win.getByTestId('survey-drawbar')).toBeVisible();
      };

      await withApp(dataRoot, env, async (_app, win) => {
        root = await openChamber(win);
        const m = await manifestOf(root);
        const north = spaceNamed(m, NORTH);
        const south = spaceNamed(m, SOUTH);
        const findings = await issuesOf(root);

        // a line with one point set, in the north room
        await armLine(win);
        await setToolPoints(win, 1);
        // a pick in the crumb changes nothing and says why
        await crumb(win).click();
        await win.getByTestId(`crumb-space-${south.id}`).click();
        await expect(notice(win, BUSY)).toBeVisible();
        await expect(crumb(win)).toHaveText(NORTH);
        await closeNotice(win, BUSY);
        // Delete space says the same and asks nothing
        await crumbAction(win, 'delete');
        await expect(notice(win, BUSY)).toBeVisible();
        await expect(win.getByTestId('space-delete-dialog')).toHaveCount(0);
        await expect(crumb(win)).toHaveText(NORTH);
        expect((await manifestOf(root)).spaces?.map((s) => s.name)).toEqual([NORTH, SOUTH]);
        await closeNotice(win, BUSY);
        // the line is still being drawn: finish and save it
        await expect(win.getByTestId('survey-drawbar')).toContainText('1 point');
        await saveLine(win, 1);
        await expect.poll(measured).toHaveLength(1);
        expect((await measured())[0]?.space).toBe(north.id);

        // the measurement is listed in its room only
        await measureTree(win);
        await expect(win.getByTestId('measure-row')).toHaveCount(1);
        await expect(win.locator('.sv-label')).toHaveCount(1);
        // in the other room it is neither listed nor drawn, though the window still holds it
        await showSpace(win, south);
        await expect(win.getByTestId('measure-row')).toHaveCount(0);
        await expect(win.locator('.sv-label')).toHaveCount(0);
        expect(await windowMeasurements(win)).toHaveLength(1);
        // a line of the south room
        await armLine(win);
        await saveLine(win);
        await expect.poll(measured).toHaveLength(2);
        expect((await measured()).map((x) => x.space)).toEqual([north.id, south.id]);
        await measureTree(win);
        await expect(win.getByTestId('measure-row')).toHaveCount(1);

        // delete the north room: the dialog counts what goes with it
        await showSpace(win, north);
        await crumbAction(win, 'delete');
        const dialog = win.getByTestId('space-delete-dialog');
        await expect(dialog.getByTestId('space-delete-title')).toHaveText(`Delete ${NORTH}?`);
        await expect(dialog).toContainText(
          'The space goes with everything in it. Its files move to the project trash.',
        );
        const datasets = m.layers.filter((l) => l.space === north.id).length;
        await expect(dialog.getByTestId('space-delete-lines').locator('li')).toHaveText([
          `${String(datasets)} datasets`,
          '3 inspection records',
          '1 measurement',
        ]);
        await dialog.getByTestId('space-delete-confirm').click();
        await expect(dialog).toHaveCount(0, { timeout: 60_000 });
        await expect(notice(win, `Deleted ${NORTH}.`)).toBeVisible();
        await expect(crumb(win)).toHaveText(SOUTH);
        expect(await crumbSpaces(win)).toEqual([SOUTH]);

        // on disk: the room's two folders are gone, the other room's are there
        for (const folder of ['imports', 'video'])
          expect(await exists(join(root, folder, 'flyability', north.id))).toBe(false);
        expect(await exists(join(root, 'imports', 'flyability', south.id))).toBe(true);
        const after = await manifestOf(root);
        expect(after.spaces?.map((s) => s.id)).toEqual([south.id]);
        expect(after.layers.map((l) => l.id)).toEqual(
          m.layers.filter((l) => l.space === south.id).map((l) => l.id),
        );
        const left = findings.filter((i) => i.space === south.id).map((i) => i.id);
        expect((await issuesOf(root)).map((i) => i.id).sort()).toEqual(left.sort());
        expect((await measured()).map((x) => x.space)).toEqual([south.id]);

        // a save after the delete goes through, and brings nothing of the deleted room back
        await armLine(win);
        await saveLine(win);
        await expect.poll(measured).toHaveLength(2);
        expect((await measured()).map((x) => x.space)).toEqual([south.id, south.id]);
        expect((await issuesOf(root)).map((i) => i.id).sort()).toEqual(left.sort());
      });

      // opened again: the deleted room is gone from the crumb and from disk, the other is whole
      await withApp(dataRoot, env, async (_app, win) => {
        expect(await openChamber(win)).toBe(root);
        const m = await manifestOf(root);
        expect(m.spaces?.map((s) => s.name)).toEqual([SOUTH]);
        const south = spaceNamed(m, SOUTH);
        await expect(crumb(win)).toHaveText(SOUTH);
        expect(await crumbSpaces(win)).toEqual([SOUTH]);
        expect(await exists(join(root, 'imports', 'flyability'))).toBe(true);
        expect(
          (await readdir(join(root, 'imports', 'flyability'))).filter((n) => n !== south.id),
        ).toEqual([]);
        expect(
          (await readdir(join(root, 'video', 'flyability')).catch(() => [])).filter(
            (n) => n !== south.id,
          ),
        ).toEqual([]);
        await measureTree(win);
        await expect(win.getByTestId('measure-row')).toHaveCount(2);
        const register = await issueRegister(win);
        const findings = await issuesOf(root);
        expect(findings).toHaveLength(3);
        for (const i of findings) {
          expect(i.space).toBe(south.id);
          await expect(issueRowIn(register, i.code)).toBeVisible();
        }
        await expect(register.getByRole('row')).toHaveCount(3);
      });
    });
  });

  test.describe('imports of generated exports', () => {
    test.skip(!hasPipelinePython(), `no Python with aio_pipelines at ${VENV_PYTHON}`);
    test.skip(!hasPdal(), 'the clouds need PDAL (AIO_PDAL)');
    test.skip(!ffmpegReady(), 'the videos need ffmpeg with libx264 on the PATH');
    // the copies of the videos are made on the CPU, as on a computer without a graphics card
    const ENV = {
      ...PIPELINE_ENV,
      QUADRION_VIDEO_ENCODER: 'libx264',
      // no file there unless a case makes it: no job waits
      QUADRION_TEST_VIDEO_HOLD: VIDEO_HOLD,
    };
    test.use({ appEnv: ENV });

    let scratch = '';
    let rooms = '';
    let roomA: Synth;
    let filmed: Synth;
    let short: Synth;

    test.beforeAll(async () => {
      scratch = await mkdtemp(join(tmpdir(), 'aio-cs-final-'));
      rooms = join(scratch, 'rooms');
      await mkdir(rooms, { recursive: true });
      const synth = (dir: string, ...more: string[]): Synth =>
        JSON.parse(
          execFileSync(VENV_PYTHON, ['-I', SYNTH, dir, ...more], {
            cwd: REPO,
            encoding: 'utf8',
          }).trim(),
        ) as Synth;
      // two rooms side by side: a folder of two exports
      roomA = synth(join(rooms, ROOM_A), '--points', '100000', '--seed', '4101', '--name', ROOM_A);
      synth(join(rooms, ROOM_B), '--points', '100000', '--seed', '4102', '--name', ROOM_B);
      // a room whose main camera video is large enough for its copy to be watched being made
      filmed = synth(
        join(scratch, 'filmed'),
        '--seed',
        '4103',
        '--name',
        FILMED,
        '--videos',
        '--video-size',
        '1280x720',
        '--video-rate',
        '30',
      );
      // a room whose first finding has a wall reading shorter than the point cloud's distance
      short = synth(
        join(scratch, 'short'),
        '--points',
        '100000',
        '--seed',
        '4104',
        '--name',
        SHORT,
        '--short-reading',
      );
    });

    test.afterAll(async () => {
      await releaseVideos();
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    });

    /** The tiny project emptied: the first import makes its first space. */
    const emptyTiny = async (dataRoot: DataRoot): Promise<void> => {
      const m = ProjectManifest.parse({ ...tinyManifest(), layers: [] });
      await writeFile(join(dataRoot.projectDir, 'manifest.json'), JSON.stringify(m, null, 2));
    };
    const openTiny = (win: Page) => openByCard(win, 'E2E tiny project', 'e2e-tiny');

    test.describe('into a project that holds the two rooms of the Demo chamber', () => {
      test.use({ copyAs: { id: 'e2e-chamber-import', name: 'E2E chamber, one more room' } });

      test('an import that ends while a measuring tool is open leaves the space on screen and offers Show it, which waits over unsaved work and switches once the tool is closed', async ({
        chamber,
        app,
        win,
      }) => {
        test.setTimeout(600_000);
        const m = await manifestOf(chamber.dir);
        const north = spaceNamed(m, NORTH);
        await openByCard(win, chamber.name, chamber.id);
        await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({
          timeout: 60_000,
        });
        await expect(crumb(win)).toHaveText(NORTH);

        // a line with one point set, left open
        await (await measureControl(win, 'survey-tool-distance')).click();
        const drawbar = win.getByTestId('survey-drawbar');
        await expect(drawbar).toBeVisible();
        await setToolPoints(win, 1);

        // import another room meanwhile
        await openPicker(app, win, [roomA.root]);
        await startImport(win);
        await expect(drawbar).toContainText('1 point');
        const offer = win.getByTestId('fly-import-space');
        await expect(offer.locator('.q-toast-msg')).toHaveText(`Imported ${ROOM_A}.`, {
          timeout: 420_000,
        });
        // the space on screen stayed, and the line is still being drawn
        await expect(crumb(win)).toHaveText(NORTH);
        await expect(drawbar).toContainText('1 point');
        await expect(offer.locator('.q-toast-detail')).toHaveCount(0);
        const show = offer.getByTestId('fly-import-show');
        await expect(show).toHaveText('Show it');

        // Show it over unsaved work: the space still stays, and the notice says what to do first
        await show.click();
        await expect(offer.locator('.q-toast-detail')).toHaveText(BUSY);
        await expect(offer.locator('.q-toast-msg')).toHaveText(`Imported ${ROOM_A}.`);
        await expect(crumb(win)).toHaveText(NORTH);
        await expect(drawbar).toContainText('1 point');

        // the tool put away: Show it switches, and the crumb and Datasets follow
        await backToTools(win).click();
        await expect(drawbar).toHaveCount(0);
        await offer.getByTestId('fly-import-show').click();
        await expect(crumb(win)).toHaveText(ROOM_A);
        await expect(offer).toHaveCount(0);
        const after = await manifestOf(chamber.dir);
        const room = spaceNamed(after, ROOM_A);
        expect(await crumbSpaces(win)).toEqual([NORTH, SOUTH, ROOM_A]);
        await unfoldDatasets(win);
        const mine = layersIn(after, room.id, 'pointcloud');
        expect(mine).toHaveLength(3);
        for (const l of mine) await expect(treeRow(win, l.id)).toBeVisible();
        for (const l of layersIn(after, north.id, 'pointcloud'))
          await expect(treeRow(win, l.id)).toHaveCount(0);
      });
    });

    test('a finding whose wall reading is shorter than the point cloud distance shows both distances unmarked, then says why the two can differ', async ({
      dataRoot,
      app,
      win,
    }) => {
      test.setTimeout(600_000);
      await emptyTiny(dataRoot);
      const dir = dataRoot.projectDir;
      await openTiny(win);
      await openPicker(app, win, [short.root]);
      await startImport(win);
      await expect.poll(async () => (await issuesOf(dir)).length, { timeout: 420_000 }).toBe(3);
      await jobsSettled(win);
      await expect(crumb(win)).toHaveText(SHORT);

      // the import found the cloud farther away than the reading: not marked, the check unchecked
      const finding = (await issuesOf(dir)).find((i) => i.external?.poi === short.poi_ids[0]);
      if (!finding) throw new Error('no finding of the first point of interest');
      const [wall, hit] = [finding.external?.wallDistanceM, finding.external?.hitDistanceM];
      if (typeof wall !== 'number' || typeof hit !== 'number')
        throw new Error('the finding has no two distances');
      expect(hit).toBeGreaterThan(wall);
      expect(finding.external?.locationCheck).toBe('unchecked');

      // its card: the two distances, plain and without the warning mark, then the sentence on the sensor
      const register = await issueRegister(win);
      await issueRowIn(register, finding.code).click();
      const card = win.getByTestId('issue-card');
      await expect(card).toHaveAttribute('data-issue', finding.id);
      const line = card.getByTestId('fly-location-check');
      await expect(line).toHaveAttribute('data-tone', 'plain');
      await expect(line.locator('svg')).toHaveCount(0);
      await expect(line).toHaveText(
        `Wall distance ${wall.toFixed(1)} m, point cloud ${hit.toFixed(1)} m away The two distances differ. The drone's distance sensor reads the nearest thing in a wide cone, reaches about 4 m and is often unsure of its reading; the point is where the centre of the picture meets the point cloud.`,
      );
      await expect(line).not.toContainText('does not match');
    });

    test('a project made by dropping an export on the Projects screen refuses photos, with or without a GPS position: only Inspector exports go into it', async ({
      dataRoot,
      app,
      win,
    }) => {
      test.setTimeout(180_000);
      // the drop makes the project, and the picker it opens is cancelled
      await expect(win.getByTestId('project-card').first()).toBeVisible({ timeout: 30_000 });
      await dropFolders(win, [roomA.root], 'Add to the library');
      await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 60_000 });
      await win.getByTestId('inspector-cancel').click();
      await expect(win.getByTestId('inspector-list')).toHaveCount(0);
      await expect(win.getByTestId('crumb-project')).toBeVisible({ timeout: 30_000 });
      const made = (await readdir(join(dataRoot.root, 'projects'))).filter((n) => n !== 'e2e-tiny');
      expect(made).toHaveLength(1);
      const dir = join(dataRoot.root, 'projects', made[0] ?? '');
      const before = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as {
        crs: unknown;
        layers: unknown[];
      };
      expect(before.crs).toEqual({ local: 'flyability' });

      // a photo with a GPS position and one without, imported from Add data
      const jpeg = await sharp({
        create: { width: 64, height: 48, channels: 3, background: '#707070' },
      })
        .jpeg()
        .toBuffer();
      const exif = { focal35: 24, width: 64, height: 48, dateTimeOriginal: '2026:04:15 12:00:00' };
      const withGps = join(dataRoot.base, 'WITH_GPS.JPG');
      const noGps = join(dataRoot.base, 'NO_POSITION.JPG');
      await writeFile(withGps, withExif({ ...exif, lat: 12.3456, lon: 45.6789, alt: 300 }, jpeg));
      await writeFile(noGps, withExif(exif, jpeg));
      await answerOpenDialogs(app, [withGps, noGps]);
      await projectMenuItem(win, 'project.addData');

      // each is refused with the reason, and nothing is added to the project
      const rows = win.getByTestId('import-panel').getByTestId('import-row');
      await expect(rows).toHaveCount(2, { timeout: 60_000 });
      for (const name of ['WITH_GPS.JPG', 'NO_POSITION.JPG']) {
        const row = rows.filter({ hasText: name });
        await expect(row).toHaveCount(1);
        await expect(row).toHaveClass(/\berror\b/);
        await expect(row.getByTestId('import-where')).toHaveText(
          'Failed: Only Flyability Inspector exports can go into this project.',
        );
      }
      const after = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as {
        layers: unknown[];
      };
      expect(after.layers).toEqual(before.layers);
    });

    test('an export and a folder inside it dropped together are listed once and imported once', async ({
      dataRoot,
      win,
    }) => {
      test.setTimeout(420_000);
      await expect(win.getByTestId('project-card').first()).toBeVisible({ timeout: 30_000 });
      await dropFolders(win, [roomA.root, join(roomA.root, 'inspections')], 'Add to the library');
      await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 60_000 });
      await expect(win.getByTestId('inspector-picker')).toHaveCount(1);
      await expect(win.getByTestId('inspector-summary')).toContainText('1 space');
      await expect(win.locator('[data-testid^="inspector-row-"]')).toHaveCount(1);
      // the picker names the folder inside the export, and says it is brought once
      await expect(win.locator('[data-testid^="inspector-same-export-"]')).toHaveCount(1);
      await expect(win.getByTestId('inspector-same-export-0')).toHaveText(
        `inspections belongs to the same export as ${basename(roomA.root)}; it is imported once.`,
      );
      const made = (await readdir(join(dataRoot.root, 'projects'))).filter((n) => n !== 'e2e-tiny');
      expect(made).toHaveLength(1);
      const dir = join(dataRoot.root, 'projects', made[0] ?? '');
      await startImport(win);
      await expect.poll(async () => (await issuesOf(dir)).length, { timeout: 300_000 }).toBe(3);
      await jobsSettled(win);
      const m = await manifestOf(dir);
      expect(m.spaces).toHaveLength(1);
      expect(m.layers.filter((l) => l.kind === 'pointcloud')).toHaveLength(3);
      expect(m.layers.filter((l) => l.kind === 'flightline')).toHaveLength(2);
      expect(await jobsOf(win, 'flyability.import')).toHaveLength(1);
    });

    test('an import stopped by closing the app is named after the restart, resumes from Processing, and the room that waited is imported again from the notice', async ({
      dataRoot,
    }) => {
      test.setTimeout(900_000);
      await emptyTiny(dataRoot);
      const dir = dataRoot.projectDir;
      const IMPORT = 'flyability.import';
      const pendingLine =
        'This space is still being imported. What arrived is listed here when its import ends.';
      const summary = (win: Page) => win.getByTestId('import-summary');
      await withApp(dataRoot, ENV, async (app, win) => {
        await openTiny(win);
        await openPicker(app, win, [rooms]);
        await expect(win.getByTestId('inspector-summary')).toContainText('2 spaces');
        await startImport(win);
        await expect.poll(() => atWork(win, IMPORT), { timeout: 60_000 }).toBe(1);
        // both rooms have their space already, and the second waits for the first
        const m = await manifestOf(dir);
        expect(m.spaces?.map((x) => x.name)).toEqual([ROOM_A, ROOM_B]);
        expect(await crumbSpaces(win)).toEqual([ROOM_A, ROOM_B]);
        const rows = win.getByTestId('import-panel').getByTestId('import-row');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(1)).toContainText(ROOM_B);
        await expect(rows.nth(1)).toContainText('Waits for the import before it, then converts.');
        // What arrived of the room that waits says so, and lists nothing yet
        await showSpace(win, spaceNamed(m, ROOM_B));
        await crumbAction(win, 'summary');
        await expect(summary(win).getByTestId('import-summary-pending')).toHaveText(pendingLine);
        await expect(summary(win).locator('[data-testid^="import-summary-row-"]')).toHaveCount(0);
        await closeSummary(win);
        // the app is closed while the first room converts
        expect(await atWork(win, IMPORT)).toBe(1);
        expect(layersIn(await manifestOf(dir), spaceNamed(m, ROOM_A).id, 'pointcloud')).toEqual([]);
      });

      await withApp(dataRoot, ENV, async (_app, win) => {
        await openTiny(win);
        await recordSpaceNotices(win);
        // the job that ran is kept as interrupted; the room that only waited had no job, and its
        // empty space is tidied away until it is imported again
        await expect
          .poll(async () => (await jobsOf(win, IMPORT)).map((j) => j.status))
          .toEqual(['interrupted']);
        await expect
          .poll(async () => (await manifestOf(dir)).spaces?.map((x) => x.name))
          .toEqual([ROOM_A]);
        expect(await crumbSpaces(win)).toEqual([ROOM_A]);
        // one notice names the import that stopped and the room that waited
        const note = win.getByTestId('fly-restart');
        await expect(note).toHaveCount(1, { timeout: 30_000 });
        await expect(note).toContainText(
          `The import of ${ROOM_A} stopped when the app closed. Resume it in Processing.`,
        );
        await expect(note).toContainText(`An import that was waiting did not start: ${ROOM_B}.`);
        // the room whose import stopped still says it is being imported
        await crumbAction(win, 'summary');
        await expect(summary(win).getByTestId('import-summary-pending')).toHaveText(pendingLine);
        await closeSummary(win);

        // Open Processing on the notice opens the drawer on the interrupted import, which resumes
        await note.getByTestId('fly-restart-processing').click();
        const drawer = win.getByTestId('processing-drawer');
        await expect(drawer).toBeVisible();
        const detail = drawer.locator('.job-detail');
        await expect(detail).toContainText('Flyability Inspector import');
        await expect(detail).toContainText('The app closed while the job ran.');
        // the drawer opens on the job's detail, its state Interrupted
        await expect(detail.locator('.jd-h .job-state')).toHaveText('Interrupted');
        await detail.getByRole('button', { name: 'Resume' }).click();
        await closeProcessing(win);

        // the notice stays for the room that waited: Import it again puts it back in the line
        await expect(note).toBeVisible();
        const again = note.getByTestId('fly-restart-again');
        await expect(again).toHaveText('Import it again');
        await again.click();
        await expect(note).toHaveCount(0);
        // its space is made again (the resumed room A may already have ended, so it may not wait)
        await expect
          .poll(async () => (await manifestOf(dir)).spaces?.map((x) => x.name), { timeout: 60_000 })
          .toEqual([ROOM_A, ROOM_B]);
        await expect
          .poll(async () => (await jobsOf(win, IMPORT)).map((j) => j.status), { timeout: 600_000 })
          .toEqual(['done', 'done']);

        // both rooms arrived whole: clouds, flight lines and findings, and none is pending
        const after = await manifestOf(dir);
        expect(after.spaces?.map((x) => x.name)).toEqual([ROOM_A, ROOM_B]);
        for (const name of [ROOM_A, ROOM_B]) {
          const room = spaceNamed(after, name);
          expect(room.source?.pending, name).toBeUndefined();
          expect(layersIn(after, room.id, 'pointcloud'), name).toHaveLength(3);
          expect(layersIn(after, room.id, 'flightline'), name).toHaveLength(2);
        }
        expect(await issuesOf(dir)).toHaveLength(6);
        await expect(crumb(win)).toHaveText(ROOM_B);
        await crumbAction(win, 'summary');
        await expect(summary(win).getByTestId('import-summary-pending')).toHaveCount(0);
        await expect(
          summary(win).getByTestId('import-summary-row-clouds').locator('td').first(),
        ).toHaveText('3');
        await closeSummary(win);
        // the room imported again was followed on screen, and one notice said so
        expect(await spaceNotices(win)).toEqual([
          `Imported: now showing ${ROOM_B}. Switch spaces in the title bar.`,
        ]);
      });

      // the notice is shown once: the project opened again has none
      await withApp(dataRoot, ENV, async (_app, win) => {
        await openTiny(win);
        await expect(crumb(win)).toBeVisible({ timeout: 30_000 });
        await expect(win.getByTestId('fly-restart')).toHaveCount(0);
        expect((await jobsOf(win, IMPORT)).map((j) => j.status)).toEqual(['done', 'done']);
      });
    });

    test.describe('in a room of a copy of the Demo chamber', () => {
      test.use({ copyAs: { id: 'e2e-chamber-clean', name: 'E2E chamber, clean up' } });

      test('Clean up in a room saves the cleaned copy in the same room, and the original is saved switched off and hidden in the window at once and after the project is opened again', async ({
        chamber,
        win,
      }) => {
        test.setTimeout(420_000);
        const m = await manifestOf(chamber.dir);
        const north = spaceNamed(m, NORTH);
        const merged = layersIn(m, north.id, 'pointcloud').find((l) => l.name === 'Merged cloud');
        if (!merged) throw new Error('the north room has no merged cloud');
        await openByCard(win, chamber.name, chamber.id);
        await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({
          timeout: 60_000,
        });
        await unfoldDatasets(win);
        await (await rowMenu(win, merged.id)).getByTestId('menu-pointcloud-cleanup').click();
        const panel = win.getByTestId('cleanup-panel');
        await expect(panel).toBeVisible();
        await panel.getByTestId('cleanup-layer').selectOption(merged.id);
        // a lasso over the middle of the view, then Delete
        await win.getByTestId('cleanup-select-lasso').click();
        const box = await win.locator('[data-scene-view] canvas').first().boundingBox();
        if (!box) throw new Error('no 3D view');
        const at = (fx: number, fy: number) =>
          [box.x + box.width * fx, box.y + box.height * fy] as const;
        const path = [at(0.3, 0.4), at(0.7, 0.4), at(0.7, 0.65), at(0.3, 0.65)];
        await win.mouse.move(...at(0.3, 0.4));
        await win.mouse.down();
        for (const q of path.slice(1)) await win.mouse.move(...q, { steps: 6 });
        await win.mouse.up();
        await expect(win.getByTestId('cleanup-selection-count')).toContainText(
          'loaded points selected',
        );
        await win.getByTestId('cleanup-delete').click();
        await panel.getByTestId('cleanup-save-name').fill('North room cleaned');
        await panel.getByTestId('cleanup-save').click();
        const made = async () =>
          (await manifestOf(chamber.dir)).layers.filter(
            (l) => !m.layers.some((x) => x.id === l.id),
          );
        await expect.poll(async () => (await made()).length, { timeout: 300_000 }).toBe(1);
        await expect(panel.getByTestId('cleanup-error')).toHaveCount(0);
        const [copy] = await made();
        expect(copy?.kind).toBe('pointcloud');
        expect(copy?.name).toBe('North room cleaned (cleaned)');
        // the copy is filed in the room the cloud is in, and is listed there with the original off
        expect(copy?.space).toBe(north.id);
        await expect(treeRow(win, copy?.id ?? '')).toBeVisible({ timeout: 60_000 });
        // the original stays in the project, saved as switched off; the copy shows
        const saved = (await manifestOf(chamber.dir)).layers.find((l) => l.id === merged.id);
        expect(saved?.visible).toBe(false);
        expect(copy?.visible).toBe(true);
        expect(await isHidden(win, copy?.id ?? '')).toBe(false);
        // the window hides the original at once: its row greyed, its eye button offers Show
        await expect.poll(() => isHidden(win, merged.id)).toBe(true);
        const original = treeRow(win, merged.id);
        await expect(original).toHaveClass(/\bhidden\b/);
        const eye = original.getByRole('button', { name: `Show ${merged.name}`, exact: true });
        await expect(eye).toHaveAttribute('aria-pressed', 'false');
        await expect(treeRow(win, copy?.id ?? '')).not.toHaveClass(/\bhidden\b/);
        await expect(crumb(win)).toHaveText(NORTH);
        expect((await jobsOf(win, 'pointcloud.clean')).map((j) => j.status)).toEqual(['done']);

        // opened again from disk (the window loaded afresh): the original stays hidden, the copy shows
        await win.reload();
        await expect(win.getByTestId('project-card').first()).toBeVisible({ timeout: 30_000 });
        await openByCard(win, chamber.name, chamber.id);
        await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({
          timeout: 60_000,
        });
        await expect(crumb(win)).toHaveText(NORTH);
        await unfoldDatasets(win);
        await expect(treeRow(win, merged.id)).toHaveClass(/\bhidden\b/);
        await expect(treeRow(win, copy?.id ?? '')).toBeVisible();
        await expect(treeRow(win, copy?.id ?? '')).not.toHaveClass(/\bhidden\b/);
        expect(await isHidden(win, merged.id)).toBe(true);
        expect(await isHidden(win, copy?.id ?? '')).toBe(false);
      });
    });

    test('the flight videos of a space: a delete is refused while they are prepared, Prepare the videos makes the copies after a cancel, and a deleted space takes its copies from disk', async ({
      dataRoot,
      app,
      win,
    }) => {
      test.setTimeout(900_000);
      await emptyTiny(dataRoot);
      const dir = dataRoot.projectDir;
      const VIDEOS = 'flyability.videos';
      const states = async () =>
        ((await manifestOf(dir)).spaces?.[0]?.source?.summary?.videos?.copies ?? []).map(
          (c) => c.state,
        );
      const videoLayers = async () =>
        (await manifestOf(dir)).layers.filter((l) => l.kind === 'video');
      const refusal = `Preparing the flight videos of "${FILMED}" is still running. Cancel it first.`;
      await win.reload();
      await win.waitForLoadState('domcontentloaded');
      await openTiny(win);
      await openPicker(app, win, [filmed.root]);
      // the copies wait before their last one until the case lets them go
      await holdVideos();
      await startImport(win, true);

      // the import ends and the copies start: while they are made, the space cannot be deleted
      await expect.poll(() => atWork(win, VIDEOS), { timeout: 420_000 }).toBe(1);
      await expect(crumb(win)).toHaveText(FILMED);
      await crumbAction(win, 'delete');
      const del = win.getByTestId('space-delete-dialog');
      await expect(del.getByTestId('space-delete-refused')).toContainText(refusal);
      await expect(del.getByTestId('space-delete-confirm')).toHaveCount(0);
      await del.getByTestId('space-delete-close').click();
      await expect(del).toHaveCount(0);
      // the job was still at work when the delete was refused
      expect(await atWork(win, VIDEOS)).toBe(1);
      expect((await manifestOf(dir)).spaces).toHaveLength(1);

      // cancelled in Processing: What arrived says the videos are not prepared, and offers to
      // (held before its last copy: once the first is made, the last waits)
      await expect.poll(states, { timeout: 420_000 }).toEqual(['ready', 'waiting']);
      expect(await atWork(win, VIDEOS)).toBe(1);
      await cancelRunningJob(win, 'Flight videos');
      await expect.poll(() => atWork(win, VIDEOS)).toBe(0);
      expect(await states()).toEqual(['ready', 'waiting']);
      expect((await videoLayers()).map((l) => l.name)).toEqual(['Flight #1 video']);
      const summary = win.getByTestId('import-summary');
      const stopped = summary.getByTestId('import-summary-videos-stopped');
      const retry = summary.getByTestId('import-summary-videos-retry');
      await crumbAction(win, 'summary');
      await expect(stopped).toHaveText(
        '1 video is not prepared yet, and nothing is preparing it now.',
      );
      await expect(retry).toHaveText('Prepare the videos');
      // Prepare the videos starts the copies again, and (let go) they end ready
      await releaseVideos();
      await retry.click();
      await expect.poll(() => atWork(win, VIDEOS), { timeout: 60_000 }).toBe(1);
      await expect(stopped).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      await expect.poll(states, { timeout: 420_000 }).toEqual(['ready', 'ready']);
      await expect.poll(() => atWork(win, VIDEOS), { timeout: 60_000 }).toBe(0);
      await expect(summary.getByTestId('import-summary-videos')).toHaveCount(0);
      await closeSummary(win);
      const videos = await videoLayers();
      const main = videos.find((v) => v.name === 'Flight #1 video');
      const thermal = videos.find((v) => v.name === 'Flight #1 thermal video');
      if (!main || !thermal) throw new Error('the two videos have no layer');
      const space = (await manifestOf(dir)).spaces?.[0];
      if (!space) throw new Error('no space');
      for (const v of videos) expect(await exists(join(dir, v.src?.path ?? '-'))).toBe(true);

      // one video dataset deleted: What arrived says at once that one video is not prepared
      await unfoldDatasets(win);
      await (await rowMenu(win, main.id)).getByTestId('menu-delete').click();
      const remove = win.getByTestId('remove-dialog');
      await expect(remove.getByTestId('remove-dialog-refused')).toHaveCount(0);
      await remove.getByTestId('remove-dialog-confirm').click();
      await expect(remove).toHaveCount(0, { timeout: 60_000 });
      await expect(treeRow(win, main.id)).toHaveCount(0);
      await expect(treeRow(win, thermal.id)).toBeVisible();
      await crumbAction(win, 'summary');
      await expect(stopped).toHaveText(
        '1 video is not prepared yet, and nothing is preparing it now.',
      );
      await expect(summary.getByTestId('import-summary-videos-preparing')).toHaveCount(0);
      await expect(summary).not.toContainText('ready');

      // prepared again: while that copy is made (held: it is the last one), the other video
      // dataset cannot be deleted
      await holdVideos();
      await retry.click();
      await expect.poll(() => atWork(win, VIDEOS), { timeout: 60_000 }).toBe(1);
      await closeSummary(win);
      await (await rowMenu(win, thermal.id)).getByTestId('menu-delete').click();
      await expect(remove.getByTestId('remove-dialog-refused')).toContainText(refusal);
      await expect(remove.getByTestId('remove-dialog-confirm')).toHaveCount(0);
      await remove.getByTestId('remove-dialog-close').click();
      await expect(remove).toHaveCount(0);
      expect(await atWork(win, VIDEOS)).toBe(1);
      await expect(treeRow(win, thermal.id)).toBeVisible();

      // let go, the copies end: both videos are datasets again
      await releaseVideos();
      await expect.poll(() => atWork(win, VIDEOS), { timeout: 420_000 }).toBe(0);
      await expect.poll(async () => (await videoLayers()).length, { timeout: 60_000 }).toBe(2);
      expect(await states()).toEqual(['ready', 'ready']);
      expect(await exists(join(dir, 'video', 'flyability', space.id))).toBe(true);

      // now the space can be deleted, and its copies and its import folder leave the disk
      await crumbAction(win, 'delete');
      await expect(del.getByTestId('space-delete-title')).toHaveText(`Delete ${FILMED}?`);
      await expect(del.getByTestId('space-delete-refused')).toHaveCount(0);
      await del.getByTestId('space-delete-confirm').click();
      await expect(del).toHaveCount(0, { timeout: 60_000 });
      await expect(notice(win, `Deleted ${FILMED}.`)).toBeVisible();
      await expect(crumb(win)).toHaveCount(0);
      for (const folder of ['imports', 'video'])
        expect(await exists(join(dir, folder, 'flyability', space.id))).toBe(false);
      const after = await manifestOf(dir);
      expect(after.spaces ?? []).toEqual([]);
      expect(after.layers).toEqual([]);
      expect(await issuesOf(dir)).toEqual([]);
    });
  });
});

test.describe(`${REALDATA} Confined spaces, finalized, on a real export`, () => {
  const real = realInspectorExport();
  test.skip(real === null, NO_REAL_INSPECTOR_EXPORT);
  test.skip(!hasPipelinePython(), `no Python with aio_pipelines at ${VENV_PYTHON}`);
  test.skip(!hasPdal(), 'the clouds need PDAL (AIO_PDAL)');
  test.use({ appEnv: PIPELINE_ENV });

  test(`${REALDATA} a real export dropped on the Projects screen imports, and What arrived counts what the project then holds`, async ({
    dataRoot,
    win,
  }) => {
    test.setTimeout(3_600_000);
    // the export is only read: it is the picker's input, the project is made in the temp data root
    await expect(win.getByTestId('project-card').first()).toBeVisible({ timeout: 30_000 });
    await dropFolders(win, [real ?? ''], 'Add to the library');
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 300_000 });
    const made = (await readdir(join(dataRoot.root, 'projects'))).filter((n) => n !== 'e2e-tiny');
    expect(made).toHaveLength(1);
    const dir = join(dataRoot.root, 'projects', made[0] ?? '');
    // everything the picker offers, the flight videos too
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    const imported = async () => {
      const spaces = (await manifestOf(dir)).spaces ?? [];
      return (
        spaces.length > 0 &&
        spaces.every((s) => s.source?.pending !== true && s.source?.summary !== undefined)
      );
    };
    await expect.poll(imported, { timeout: 3_000_000, intervals: [5000] }).toBe(true);
    await expect.poll(() => atWork(win, 'flyability.import'), { timeout: 600_000 }).toBe(0);
    await expect(win.getByTestId('inspector-import-failed')).toHaveCount(0);
    expect((await jobsOf(win, 'flyability.import')).map((j) => j.status)).not.toContain('failed');

    const m = await manifestOf(dir);
    const findings = await issuesOf(dir);
    const spaces = m.spaces ?? [];
    expect(spaces.length).toBeGreaterThan(0);
    for (const s of spaces) {
      expect(s.source?.kind).toBe('flyability');
      const sum = s.source?.summary;
      if (!sum) throw new Error('a space has no summary');
      // the summary counts what the manifest and the issues file hold for the space
      const clouds = layersIn(m, s.id, 'pointcloud').length;
      const lines = layersIn(m, s.id, 'flightline').length;
      const found = findings.filter((i) => i.space === s.id).length;
      expect(sum.clouds.flights + sum.clouds.merged).toBe(clouds);
      expect(sum.flightLines).toBe(lines);
      expect(sum.findings.total).toBe(found);
      // and What arrived shows those numbers
      if (spaces.length > 1) await showSpace(win, s);
      await crumbAction(win, 'summary');
      const summary = win.getByTestId('import-summary');
      for (const [kind, n] of [
        ['clouds', clouds],
        ['flightLines', lines],
        ['findings', found],
      ] as const)
        await expect(
          summary.getByTestId(`import-summary-row-${kind}`).locator('td').first(),
        ).toHaveText(String(n));
      await closeSummary(win);
    }
  });
});

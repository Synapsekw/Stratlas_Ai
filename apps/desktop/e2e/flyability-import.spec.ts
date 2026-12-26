import { ProjectManifest } from '@aio/schema';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import {
  expect,
  hasPdal,
  hasPipelinePython,
  PIPELINE_ENV,
  processingChip,
  test,
  tinyManifest,
  VENV_PYTHON,
} from './fixtures';
import { stageModeButton } from './island';
import { packEnv } from './photoPack';
import { NO_REAL_INSPECTOR_EXPORT, REALDATA, realInspectorExport } from './realData';

/**
 * The Flyability Inspector import end to end, on a synthetic export (python/tests/flyability_synth.py,
 * a 10 x 6 x 4 m room with two flights and three findings, one of them placed where the cloud
 * disagrees; no client data) against the development pipeline runtime (Python with aio_pipelines
 * and PDAL, as the Bentley import spec). The project starts empty, so the first inspection is its
 * only space: the crumb names it, the Layers column holds the clouds and the Flight lines group, and
 * the Issues list holds the findings. Move point survives a re-import of the same export, and a
 * second inspection makes a second space (the crumb, one space's layers at a time, no Map).
 *
 * The picker (29 Nov 2026): it says it is reading while the folder is read; each inspection lists
 * what will arrive in the words and numbers of the summary, and the lists are checked against what
 * the import then brings; one line says what is never read; a name the project already has is
 * shown made distinct, and the space gets that name; several folders dropped together, on the
 * Projects screen or in a project, open one picker that lists them all.
 *
 * After the batch was put together (29 Nov 2026): the card and the summary after an import show
 * the picker's numbers, the thermal pictures and what was left out; the `inspections` folder of an
 * export is taken as that export; processing tools older than the import needs are refused, also
 * for a project a drop made.
 *
 * Without the pipeline Python or PDAL the specs skip with the reason. Run them the CI way
 * (CONTRIBUTING.md, "End to end the way CI runs it") with QUADRION_E2E_PYTHON set to the venv
 * Python. The real-data case needs a real export on the machine: the folder `inspector-export`
 * under the real data root, or the one QUADRION_REAL_INSPECTOR_EXPORT names (realData.ts, which
 * alone reads either). It is only read, as the picker's input.
 */
const SYNTH = join(import.meta.dirname, '..', '..', '..', 'python', 'tests', 'flyability_synth.py');
const REPO = join(import.meta.dirname, '..', '..', '..');
const SPACE_NAME = 'Synthetic room';

interface Synth {
  root: string;
  inspection_id: string;
  flight_ids: string[];
  poi_ids: string[];
}

interface IssueLite {
  id: string;
  code: string;
  sightings: { on: string; layer: string; geom: { type: string; p?: number[] } }[];
  external?: {
    locationCheck: string;
    poi: string;
    wallDistanceM?: number | null;
    hitDistanceM?: number | null;
  };
}

/** A manifest-only pack older than the import needs (`FLYABILITY_MIN_PACK`, 0.39.0). */
const OLD_PACK = join(tmpdir(), `fly-old-pack-${String(process.pid)}`);

let scratch = '';
let first: Synth;

/** Same-length replacement of every id of the export, so a second inspection can sit beside it. */
async function cloneAsSecond(src: string, dst: string): Promise<string> {
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
  const swap = (id: string) => (id.startsWith('f') ? 'e' : 'f') + id.slice(1);
  const walk = async (from: string, to: string): Promise<void> => {
    await mkdir(to, { recursive: true });
    for (const e of await readdir(from, { withFileTypes: true })) {
      const target = join(to, e.name.replace(uuid, swap));
      if (e.isDirectory()) {
        await walk(join(from, e.name), target);
        continue;
      }
      const bytes = (await readFile(join(from, e.name))).toString('latin1').replace(uuid, swap);
      const text = /\.(json|backup)$/.test(e.name)
        ? bytes.replaceAll(SPACE_NAME, 'Second chamber')
        : bytes;
      await writeFile(target, Buffer.from(text, 'latin1'));
    }
  };
  await walk(src, dst);
  return dst;
}

test.describe('Flyability Inspector import', () => {
  test.skip(!hasPipelinePython(), `no Python with aio_pipelines at ${VENV_PYTHON}`);
  test.skip(!hasPdal(), 'the clouds need PDAL (AIO_PDAL)');
  test.use({ appEnv: PIPELINE_ENV });

  test.beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'aio-fly-'));
    first = JSON.parse(
      // as dense as the pipeline tests' cloud: sparser, no camera ray meets a wall (all "no-hit")
      execFileSync(VENV_PYTHON, ['-I', SYNTH, join(scratch, 'one'), '--points', '100000'], {
        cwd: REPO,
        encoding: 'utf8',
      }).trim(),
    ) as Synth;
  });

  test.afterAll(async () => {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test.beforeEach(async ({ dataRoot }) => {
    // an empty project: the inspection will be its only space
    const m = ProjectManifest.parse({ ...tinyManifest(), layers: [] });
    await writeFile(join(dataRoot.projectDir, 'manifest.json'), JSON.stringify(m, null, 2));
  });

  const manifestOf = async (dir: string) =>
    ProjectManifest.parse(JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')));

  const issuesOf = async (dir: string): Promise<IssueLite[]> => {
    try {
      const raw = JSON.parse(await readFile(join(dir, 'issues.json'), 'utf8')) as
        { issues: IssueLite[] } | IssueLite[];
      return Array.isArray(raw) ? raw : raw.issues;
    } catch {
      return [];
    }
  };
  const flyIssues = async (dir: string) => (await issuesOf(dir)).filter((i) => i.external);

  /** Every open dialog answers with this folder. */
  async function answerFolder(app: ElectronApplication, folder: string): Promise<void> {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, folder);
  }

  async function openTinyProject(win: Page): Promise<void> {
    await win.getByTestId('project-card').filter({ hasText: 'E2E tiny project' }).first().click();
    await expect(win.getByTestId('crumb-project')).toBeVisible({ timeout: 30_000 });
  }

  /** The project's right-click menu (the Layers header), "Flyability Inspector export...". */
  async function openPicker(win: Page): Promise<void> {
    await win.locator('.sb-tree .tree-h .caps').click({ button: 'right' });
    await win.getByTestId('ctx-item-project.addInspector').click();
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 30_000 });
  }

  /** The jobs of the open project have run to the end (the chip is back to idle or hidden). */
  async function jobsSettled(win: Page): Promise<void> {
    const running = ['one', 'many'];
    await expect
      .poll(
        async () => running.includes((await processingChip(win).getAttribute('data-state')) ?? ''),
        {
          timeout: 20_000,
        },
      )
      .toBe(true)
      .catch(() => undefined);
    await expect
      .poll(
        async () => {
          if ((await processingChip(win).count()) === 0) return true;
          return !running.includes((await processingChip(win).getAttribute('data-state')) ?? '');
        },
        { timeout: 180_000 },
      )
      .toBe(true);
  }

  /**
   * Keep the text of the picker's reading state from now on: the read of a small export is over
   * in a moment, so the state is caught as it is drawn, not looked for afterwards.
   */
  async function watchReading(win: Page): Promise<void> {
    await win.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { pickerReading: string[] }).pickerReading = seen;
      const look = () => {
        const el = document.querySelector('[data-testid="inspector-reading"]');
        if (!el) return;
        const text = el.textContent;
        // Import is off while the folder is read
        const off =
          document.querySelector<HTMLButtonElement>('[data-testid="inspector-import"]')
            ?.disabled === true;
        const said = `${text}${off ? '' : ' (Import was on)'}`;
        if (!seen.includes(said)) seen.push(said);
      };
      new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
      look();
    });
  }
  const readingSeen = (win: Page): Promise<string[]> =>
    win.evaluate(() => (window as unknown as { pickerReading: string[] }).pickerReading);

  /** What the export folder holds, counted from its files: the picker is checked against it. */
  async function exportHolds(root: string): Promise<{ snapshots: number; lonePois: number }> {
    const json = async (path: string): Promise<Record<string, unknown> | null> => {
      try {
        return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
      } catch {
        return null;
      }
    };
    const named = new Set<string>();
    let snapshots = 0;
    for (const s of await readdir(join(root, 'snapshots'))) {
      const rec = await json(join(root, 'snapshots', s, 'snapshot.json'));
      if (!rec) continue;
      snapshots++;
      if (typeof rec.poi_id === 'string') named.add(rec.poi_id);
    }
    let lonePois = 0;
    for (const p of await readdir(join(root, 'pois'))) {
      const rec = await json(join(root, 'pois', p, 'poi.json'));
      if (rec && !named.has(typeof rec.id === 'string' ? rec.id : p)) lonePois++;
    }
    return { snapshots, lonePois };
  }

  /** The lines of an inspection's "What will arrive" list. */
  const arriveLines = (win: Page, inspectionId: string): Promise<string[]> =>
    win.getByTestId(`inspector-arrive-${inspectionId}`).locator('li').allTextContents();

  /** Pick the folder, import everything the picker offers, wait for the job to finish. */
  async function importFolder(app: ElectronApplication, win: Page, folder: string): Promise<void> {
    await answerFolder(app, folder);
    await openPicker(win);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await jobsSettled(win);
  }

  /**
   * Keep every "Imported: now showing ..." notice the window shows from now on, so a spec can say
   * how many there were and what they named after the notices themselves are gone.
   */
  async function recordSpaceNotices(win: Page): Promise<void> {
    await win.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { spaceNotices: string[] }).spaceNotices = seen;
      let last: string | null = null;
      const look = () => {
        const text =
          document.querySelector('[data-testid="fly-import-space"]')?.textContent ?? null;
        const said =
          text === null ? null : (/Imported: now showing .+?\. Switch/.exec(text)?.[0] ?? text);
        if (said !== null && said !== last) seen.push(said);
        last = said;
      };
      new MutationObserver(look).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      look();
    });
  }
  const spaceNotices = (win: Page): Promise<string[]> =>
    win.evaluate(() => (window as unknown as { spaceNotices: string[] }).spaceNotices);

  /** Unfold the Point clouds group (kind groups start folded) so the cloud rows are drawn. */
  async function openCloudGroup(win: Page): Promise<void> {
    const group = win.getByTestId('tree-group-toggle-pointclouds');
    await expect(group).toBeVisible({ timeout: 30_000 });
    if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
    await expect(group).toHaveAttribute('aria-expanded', 'true');
  }

  /** The Issues screen's register filtered to one code; its row. */
  async function issueRow(win: Page, code: string) {
    await win.locator('.sb-nav .nav-item', { hasText: 'Issues' }).first().click();
    const register = win.getByTestId('issue-register');
    await register.getByRole('searchbox', { name: 'Search issues' }).fill(code);
    return register.getByRole('row', { name: new RegExp(`^(Select ${code} )?${code} `) });
  }

  test('imports a synthetic export as a space with clouds, paths and findings', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(300_000);
    await openTinyProject(win);
    await answerFolder(app, first.root);
    await watchReading(win);
    await openPicker(win);
    // the picker opened at once and said it was reading, with Import off, before it listed anything
    expect(await readingSeen(win)).toEqual(['Reading the export...']);
    await expect(win.getByTestId('inspector-reading')).toHaveCount(0);

    // one inspection with its two flights and its three findings
    const row = win.getByTestId(`inspector-row-${first.inspection_id}`);
    await expect(row).toBeVisible();
    await expect(row).toContainText('3 observations');

    // what will arrive, in the words and numbers of the summary: the clouds of the two flights and
    // the merged one, a flight line per flight, the findings, and the pictures by kind (the
    // original and the annotated one of each snapshot, and the thermal original where there is
    // one), never one photo per snapshot
    const holds = await exportHolds(first.root);
    await expect(row).toContainText('What will arrive');
    const lines = await arriveLines(win, first.inspection_id);
    expect(lines.slice(0, 3)).toEqual(['3 point clouds', '2 flight lines', '3 observations']);
    const pic = /^(\d+) pictures: (\d+) original, (\d+) annotated, (\d+) thermal$/.exec(
      lines[3] ?? '',
    );
    if (!pic) throw new Error(`the pictures line reads "${lines[3] ?? ''}"`);
    const [total, original, annotated, thermal] = pic.slice(1).map(Number);
    expect(original).toBe(holds.snapshots);
    expect(annotated).toBe(holds.snapshots);
    expect(total).toBe((original ?? 0) + (annotated ?? 0) + (thermal ?? 0));
    expect(thermal).toBeLessThanOrEqual(holds.snapshots);
    // the flight videos: flight A's one video file is listed and offered with its size (it is
    // empty in this export; flyability-videos.spec.ts imports real ones)
    expect(lines).toHaveLength(5);
    expect(lines[4]).toMatch(/^1 video: 1 main camera, 0 thermal, [\d.]+ [KMGT]?B$/);
    await expect(win.getByTestId(`inspector-videos-${first.inspection_id}`)).toBeChecked();
    // a flight taken off takes its cloud and its flight line off the list
    const lastFlight = win.getByTestId(`inspector-flight-${first.flight_ids[1] ?? ''}`);
    await lastFlight.uncheck();
    expect((await arriveLines(win, first.inspection_id)).slice(0, 2)).toEqual([
      '2 point clouds',
      '1 flight line',
    ]);
    await lastFlight.check();
    // the summary line counts the same things for the whole folder
    await expect(win.getByTestId('inspector-summary')).toContainText(
      `1 space, 3 point clouds, 2 flight lines, 3 observations, ${String(total)} pictures`,
    );
    // what is never read is said once; what is left out is counted, and only when there is any
    await expect(win.getByTestId('inspector-never-read')).toHaveText(
      'Never read: flight logs and raw sensor files. Never brought: the adjusted pictures and the extra camera frames, which repeat the originals.',
    );
    // the synthetic export holds a point of interest that no snapshot names
    expect(holds.lonePois, 'points of interest without a snapshot').toBeGreaterThan(0);
    await expect(win.getByTestId('inspector-leftout-0')).toContainText(
      new RegExp(
        `^Left out: ${String(holds.lonePois)} points? of interest without a snapshot, counted for the whole export$`,
      ),
    );
    // the lists read whole in the CI window: nothing of the row is cut off sideways
    const fits = await win
      .getByTestId('inspector-list')
      .evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits, 'the picker list does not scroll sideways').toBe(true);
    for (const id of first.flight_ids)
      await expect(win.getByTestId(`inspector-flight-${id}`)).toBeVisible();
    await expect(win.getByTestId(`inspector-imported-${first.inspection_id}`)).toHaveCount(0);

    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();

    // the job finishes: the space, its clouds and flight lines, and the findings are on disk
    await expect
      .poll(async () => (await flyIssues(dataRoot.projectDir)).length, { timeout: 240_000 })
      .toBe(3);
    await expect
      .poll(
        async () => {
          const m = await manifestOf(dataRoot.projectDir);
          return m.layers.some((l) => l.kind === 'flightline');
        },
        { timeout: 240_000 },
      )
      .toBe(true);
    await jobsSettled(win);
    const m = await manifestOf(dataRoot.projectDir);
    expect(m.spaces).toHaveLength(1);
    expect(m.spaces?.[0]?.source).toMatchObject({
      kind: 'flyability',
      inspectionId: first.inspection_id,
    });
    const clouds = m.layers.filter((l) => l.kind === 'pointcloud');
    expect(clouds.length).toBeGreaterThan(0);
    for (const l of m.layers) expect(l.space).toBe(m.spaces?.[0]?.id);
    // what the picker said will arrive is what arrived
    expect(clouds).toHaveLength(3);
    expect(m.layers.filter((l) => l.kind === 'flightline')).toHaveLength(2);
    const arrived = m.layers.flatMap((l) => (l.kind === 'photos' ? l.items : []));
    expect(arrived, 'the pictures the picker counted are the pictures that arrived').toHaveLength(
      total ?? -1,
    );

    // one space: the crumb names it (its menu renames it and opens What arrived)
    await expect(win.getByTestId('crumb-space')).toContainText(SPACE_NAME);

    // what arrived: the card left behind names the numbers the picker promised
    const card = win.getByTestId('import-arrived');
    await expect(card).toBeVisible({ timeout: 30_000 });
    const counts = card.getByTestId('import-counts');
    for (const part of ['3 point clouds', '2 flight lines', '3 observations'])
      await expect(counts).toContainText(part);
    await expect(counts).toContainText(`${String(total)} pictures`);
    // and the summary lists them per kind, with the thermal pictures and what was left out
    await card.getByTestId('import-what-arrived').click();
    const summary = win.getByTestId('import-summary');
    await expect(summary).toBeVisible();
    await expect(summary.getByTestId('import-summary-row-clouds')).toContainText('point clouds');
    await expect(summary.getByTestId('import-summary-row-clouds').locator('td').first()).toHaveText(
      '3',
    );
    await expect(
      summary.getByTestId('import-summary-row-flightLines').locator('td').first(),
    ).toHaveText('2');
    await expect(
      summary.getByTestId('import-summary-row-findings').locator('td').first(),
    ).toHaveText('3');
    const pictures = summary.getByTestId('import-summary-row-pictures');
    await expect(pictures.locator('td').first()).toHaveText(String(total));
    await expect(pictures).toContainText(
      `${String(original)} original, ${String(annotated)} annotated, ${String(thermal)} thermal`,
    );
    expect(thermal, 'the synthetic export has a thermal picture').toBeGreaterThan(0);
    await expect(summary.getByTestId('import-summary-leftout')).toContainText(
      new RegExp(
        `${String(holds.lonePois)} points? of interest without a snapshot, counted for the whole export`,
      ),
    );
    // the video the picker counted is listed; its file is empty, so its copy cannot be made, and
    // the summary says that instead of promising it
    await expect(summary.getByTestId('import-summary-row-videos').locator('td').first()).toHaveText(
      '1',
    );
    await expect(summary.getByTestId('import-summary-videos-failed')).toHaveText(
      'The copy of 1 video could not be made. The original stays in the export.',
    );
    await win.keyboard.press('Escape');
    await expect(summary).toBeHidden();
    await card.getByTestId('import-arrived-close').click();
    await expect(card).toBeHidden();

    // the Layers column holds the Flight lines group and the clouds
    await expect(win.getByTestId('tree-group-flightlines')).toBeVisible({ timeout: 30_000 });
    await openCloudGroup(win);
    for (const c of clouds) await expect(win.getByTestId(`tree-row-${c.id}`)).toBeVisible();

    // three findings, one flagged by the location check
    const found = await flyIssues(dataRoot.projectDir);
    const flagged = found.filter((i) => i.external?.locationCheck === 'disagrees');
    expect(flagged).toHaveLength(1);
    const flaggedRow = await issueRow(win, flagged[0]?.code ?? '');
    await expect(flaggedRow).toBeVisible();
    for (const i of found) {
      await win
        .getByTestId('issue-register')
        .getByRole('searchbox', { name: 'Search issues' })
        .fill(i.code);
      await expect(
        win
          .getByTestId('issue-register')
          .getByRole('row', { name: new RegExp(`^(Select ${i.code} )?${i.code} `) }),
      ).toBeVisible();
    }
    await win
      .getByTestId('issue-register')
      .getByRole('searchbox', { name: 'Search issues' })
      .fill(flagged[0]?.code ?? '');
    await flaggedRow.click();
    const line = win.getByTestId('fly-location-check').first();
    await expect(line).toHaveAttribute('data-tone', 'warn');
    // the line states both distances as the import recorded them, then says what is wrong: the
    // point cloud lies nearer than the drone's reading
    const wall = flagged[0]?.external?.wallDistanceM;
    const hit = flagged[0]?.external?.hitDistanceM;
    if (typeof wall !== 'number' || typeof hit !== 'number')
      throw new Error('the flagged finding has no two distances');
    expect(hit).toBeLessThan(wall);
    await expect(line).toHaveText(
      `Wall distance ${wall.toFixed(1)} m, point cloud ${hit.toFixed(1)} m away The recorded location does not match the point cloud here.`,
    );
    // a finding the check agrees with states its two distances and nothing more
    const agreed = found.find((i) => i.external?.locationCheck === 'agrees');
    if (!agreed) throw new Error('no finding agrees with the cloud in the synthetic export');
    const aWall = agreed.external?.wallDistanceM;
    const aHit = agreed.external?.hitDistanceM;
    if (typeof aWall !== 'number' || typeof aHit !== 'number')
      throw new Error('the agreeing finding has no two distances');
    await win
      .getByTestId('issue-register')
      .getByRole('searchbox', { name: 'Search issues' })
      .fill(agreed.code);
    await (await issueRow(win, agreed.code)).click();
    const plain = win.getByTestId('fly-location-check').first();
    await expect(plain).toHaveAttribute('data-tone', 'plain');
    await expect(plain).toHaveText(
      `Wall distance ${aWall.toFixed(1)} m, point cloud ${aHit.toFixed(1)} m away`,
    );
  });

  test('the inspections folder of an export is taken as that export, and imports', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(300_000);
    await openTinyProject(win);
    // a folder inside the export: the picker reads the export above it and says so
    await answerFolder(app, join(first.root, 'inspections'));
    await openPicker(win);
    const readFrom = win.getByTestId('inspector-read-from');
    await expect(readFrom).toContainText('the folder you picked is inside it');
    await expect(readFrom).toContainText(basename(first.root));
    await expect(win.getByTestId(`inspector-row-${first.inspection_id}`)).toContainText(
      '3 observations',
    );
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await expect
      .poll(async () => (await flyIssues(dataRoot.projectDir)).length, { timeout: 240_000 })
      .toBe(3);
    await jobsSettled(win);
    const m = await manifestOf(dataRoot.projectDir);
    expect(m.spaces).toHaveLength(1);
    expect(m.spaces?.[0]?.source).toMatchObject({ inspectionId: first.inspection_id });
    expect(m.layers.filter((l) => l.kind === 'pointcloud')).toHaveLength(3);
    expect(m.layers.filter((l) => l.kind === 'flightline')).toHaveLength(2);
  });

  test('moving a finding point survives a re-import', async ({ dataRoot, app, win }) => {
    test.setTimeout(360_000);
    await openTinyProject(win);
    await importFolder(app, win, first.root);
    await expect
      .poll(async () => (await flyIssues(dataRoot.projectDir)).length, { timeout: 60_000 })
      .toBe(3);
    const target = (await flyIssues(dataRoot.projectDir)).find(
      (i) => i.external?.locationCheck === 'agrees',
    );
    if (!target) throw new Error('no finding agrees with the cloud in the synthetic export');
    const before = target.sightings.find((s) => s.on === 'pointcloud');

    // right-click the row, Move point, then click the cloud until the point lands on it
    const row = await issueRow(win, target.code);
    await row.click({ button: 'right' });
    await win.getByTestId('finding-move-point').click();
    await expect(win.getByTestId('fly-move-prompt')).toBeVisible();
    const canvas = win.locator('[data-scene-view] canvas').first();
    await expect(canvas).toBeVisible({ timeout: 60_000 });
    const box = await canvas.boundingBox();
    if (!box) throw new Error('no 3D view');
    const spots = [
      [0.5, 0.5],
      [0.42, 0.5],
      [0.58, 0.5],
      [0.5, 0.42],
      [0.5, 0.58],
      [0.35, 0.35],
      [0.65, 0.65],
      [0.35, 0.65],
      [0.65, 0.35],
    ] as const;
    const undo = win.getByTestId('fly-move-undo');
    let moved = false;
    for (let round = 0; round < 3 && !moved; round++) {
      for (const [fx, fy] of spots) {
        await win.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
        if (await undo.isVisible().catch(() => false)) {
          moved = true;
          break;
        }
        try {
          await expect(undo).toBeVisible({ timeout: 800 });
          moved = true;
          break;
        } catch {
          // no cloud under that spot: the session stays open, try the next
        }
      }
    }
    expect(moved, 'a click on the cloud moved the point').toBe(true);

    const movedIssue = async () =>
      (await flyIssues(dataRoot.projectDir)).find((i) => i.id === target.id);
    await expect
      .poll(async () => (await movedIssue())?.external?.locationCheck, { timeout: 30_000 })
      .toBe('moved');
    const after = (await movedIssue())?.sightings.find((s) => s.on === 'pointcloud');
    expect(after?.geom.p).not.toEqual(before?.geom.p);

    // the same export again: the picker says it merges, and the moved point is kept
    await answerFolder(app, first.root);
    await openPicker(win);
    await expect(win.getByTestId(`inspector-imported-${first.inspection_id}`)).toBeVisible();
    // an imported inspection starts unticked (pickerModel initialChoice): tick it to merge again
    const tick = win.getByTestId(`inspector-tick-${first.inspection_id}`);
    await expect(tick).not.toBeChecked();
    await expect(win.getByTestId('inspector-import')).toBeDisabled();
    await tick.check();
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await jobsSettled(win);
    const kept = (await flyIssues(dataRoot.projectDir)).find((i) => i.id === target.id);
    expect(kept?.external?.locationCheck).toBe('moved');
    expect(kept?.sightings.find((s) => s.on === 'pointcloud')?.geom.p).toEqual(after?.geom.p);
    expect(await flyIssues(dataRoot.projectDir)).toHaveLength(3);
    expect((await manifestOf(dataRoot.projectDir)).spaces).toHaveLength(1);
  });

  test('a second inspection is a second space, with its own layers and no map', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(420_000);
    const second = await cloneAsSecond(first.root, join(scratch, 'two'));
    await openTinyProject(win);
    await recordSpaceNotices(win);
    await importFolder(app, win, first.root);
    await answerFolder(app, second);
    await openPicker(win);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    // the second import ends: a notice says its space is the one on screen now
    await expect(win.getByTestId('fly-import-space')).toContainText(
      /Imported: now showing .+\. Switch spaces in the title bar\./,
      { timeout: 240_000 },
    );
    await jobsSettled(win);
    await expect
      .poll(async () => (await manifestOf(dataRoot.projectDir)).spaces?.length, {
        timeout: 120_000,
      })
      .toBe(2);
    const m = await manifestOf(dataRoot.projectDir);
    const spaces = m.spaces ?? [];
    const cloudsOf = (id: string) =>
      m.layers.filter((l) => l.kind === 'pointcloud' && l.space === id).map((l) => l.id);
    for (const s of spaces) expect(cloudsOf(s.id).length).toBeGreaterThan(0);

    // the second import shows by itself, no click on the crumb: the crumb reads its space and
    // the Layers column lists its clouds, not the first space's
    const fresh = spaces.find((s) => s.source?.inspectionId !== first.inspection_id);
    const earlier = spaces.find((s) => s.source?.inspectionId === first.inspection_id);
    if (!fresh || !earlier) throw new Error('the two imports made no two spaces');
    // one notice in all, for the second import: the first had one space and nothing to switch
    expect(await spaceNotices(win)).toEqual([`Imported: now showing ${fresh.name}. Switch`]);
    await expect(win.getByTestId('crumb-space')).toContainText(fresh.name, { timeout: 30_000 });
    await openCloudGroup(win);
    for (const id of cloudsOf(fresh.id)) {
      await expect(win.getByTestId(`tree-row-${id}`)).toBeVisible();
    }
    for (const id of cloudsOf(earlier.id)) {
      await expect(win.getByTestId(`tree-row-${id}`)).toHaveCount(0);
    }

    // two spaces: the crumb is there, and the Layers column follows the space picked
    await expect(win.getByTestId('crumb-space')).toBeVisible();
    for (const [i, s] of spaces.entries()) {
      const other = spaces[1 - i];
      await win.getByTestId('crumb-space').click();
      await win.getByTestId(`crumb-space-${s.id}`).click();
      await openCloudGroup(win);
      for (const id of cloudsOf(s.id))
        await expect(win.getByTestId(`tree-row-${id}`)).toBeVisible();
      for (const id of cloudsOf(other?.id ?? '')) {
        await expect(win.getByTestId(`tree-row-${id}`)).toHaveCount(0);
      }
      // a space with its own frame has no map: Map is greyed and says why
      await win.locator('.sb-nav .nav-item', { hasText: 'Scene' }).first().click();
      const map = await stageModeButton(win, 'Map');
      await expect(map).toHaveAttribute('aria-disabled', 'true');
      await expect(map).toContainText('No map: this space has its own frame');
    }
  });

  test('a mission folder picked whole imports its two chambers as two spaces', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(600_000);
    // a mission folder as a field team leaves it: raw drone data, a report, a note, and the two
    // chambers' exports two levels down
    const mission = join(scratch, 'Mission 1');
    await rm(mission, { recursive: true, force: true });
    await cp(first.root, join(mission, 'Drone', 'Exports', 'Chamber A'), { recursive: true });
    await cloneAsSecond(first.root, join(mission, 'Drone', 'Exports', 'Chamber B'));
    await mkdir(join(mission, 'Raw drone data', 'Flight 1'), { recursive: true });
    await writeFile(join(mission, 'Raw drone data', 'Flight 1', 'clip.mov'), 'x');
    await mkdir(join(mission, 'Reports'), { recursive: true });
    await writeFile(join(mission, 'Reports', 'report.pdf'), 'x');
    await writeFile(join(mission, 'notes.txt'), 'x');

    await openTinyProject(win);
    await answerFolder(app, mission);
    await openPicker(win);
    // both chambers, named after their folders, ticked; what was found and what was left out
    await expect(win.getByTestId('inspector-summary')).toContainText('2 spaces');
    await expect(win.getByTestId('inspector-summary')).toContainText('point clouds');
    await expect(win.getByTestId('inspector-skipped')).toContainText(
      'Skipped 2 other folders, Skipped 1 loose file',
    );
    for (const [k, name] of ['Chamber A', 'Chamber B'].entries()) {
      await expect(win.getByTestId(`inspector-chamber-${String(k)}`)).toContainText(name);
      await expect(win.getByTestId(`inspector-chamber-${String(k)}`)).toContainText(
        '3 observations',
      );
      await expect(win.getByTestId(`inspector-chamber-tick-${String(k)}`)).toBeChecked();
    }
    await recordSpaceNotices(win);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();

    // the chambers run one after the other; each lands in its own space with its clouds
    const cloudsIn = (m: ProjectManifest, id: string) =>
      m.layers.filter((l) => l.kind === 'pointcloud' && l.space === id).length;
    await expect
      .poll(
        async () => {
          const m = await manifestOf(dataRoot.projectDir);
          return (m.spaces ?? []).filter((s) => cloudsIn(m, s.id) > 0).length;
        },
        { timeout: 540_000 },
      )
      .toBe(2);
    await jobsSettled(win);
    const m = await manifestOf(dataRoot.projectDir);
    expect((m.spaces ?? []).map((s) => s.name).sort()).toEqual(['Chamber A', 'Chamber B']);
    expect(await flyIssues(dataRoot.projectDir)).toHaveLength(6);
    // the line switched once, to the last chamber imported: the crumb names it, and the one
    // notice of the whole line names it too (a switch per chamber would have said Chamber A first)
    await expect(win.getByTestId('crumb-space')).toContainText('Chamber B', { timeout: 30_000 });
    await expect
      .poll(() => spaceNotices(win), { timeout: 30_000 })
      .toEqual(['Imported: now showing Chamber B. Switch']);
  });

  /**
   * A folder dropped from the file manager on the Projects screen (no project open), as the
   * system drops it: a Chromium drag that carries the folder's path.
   */
  async function dropOnLibrary(win: Page, folder: string | readonly string[]): Promise<void> {
    // the Projects screen, with no project open
    await expect(win.getByTestId('project-card').first()).toBeVisible({ timeout: 30_000 });
    await dropFolders(win, typeof folder === 'string' ? [folder] : folder, 'Add to the library');
  }

  /** Folders dropped on the window together; `says` is the heading the drop target shows. */
  async function dropFolders(win: Page, folders: readonly string[], says: string): Promise<void> {
    const cdp = await win.context().newCDPSession(win);
    const box = await win.locator('body').boundingBox();
    const x = Math.round((box?.width ?? 800) / 2);
    const y = Math.round((box?.height ?? 600) / 2);
    const data = { items: [], files: [...folders], dragOperationsMask: 1 };
    await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data });
    await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data });
    await expect(win.locator('.b-drop')).toContainText(says);
    await cdp.send('Input.dispatchDragEvent', { type: 'drop', x, y, data });
    await cdp.detach();
  }

  /** The projects in the data folder that a drop made (the tiny project left out). */
  const madeProjects = async (dataRoot: { root: string }) =>
    (await readdir(join(dataRoot.root, 'projects'))).filter((n) => n !== 'e2e-tiny');

  test('an export dropped on the Projects screen makes its project and opens the picker', async ({
    dataRoot,
    win,
  }) => {
    await dropOnLibrary(win, first.root);
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 60_000 });
    await expect(win.getByTestId('inspector-summary')).toContainText('1 space');
    await expect(win.getByTestId('inspector-list')).toContainText(SPACE_NAME);
    expect(await madeProjects(dataRoot)).toHaveLength(1);
    // no import was asked of a project that is not open
    await expect(win.getByText('Open or create a project first')).toHaveCount(0);
  });

  test('a folder of exports dropped on the Projects screen lists its chambers', async ({
    dataRoot,
    win,
  }) => {
    const mission = join(scratch, 'Mission 2');
    await rm(mission, { recursive: true, force: true });
    await cp(first.root, join(mission, 'Chamber A'), { recursive: true });
    await cloneAsSecond(first.root, join(mission, 'Chamber B'));
    await dropOnLibrary(win, mission);
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 60_000 });
    await expect(win.getByTestId('inspector-summary')).toContainText('2 spaces');
    for (const [k, name] of ['Chamber A', 'Chamber B'].entries())
      await expect(win.getByTestId(`inspector-chamber-${String(k)}`)).toContainText(name);
    expect(await madeProjects(dataRoot)).toEqual(['mission-2']);
    await expect(win.getByTestId('crumb-project')).toContainText('Mission 2');
  });

  /** Two exports side by side, as two rooms of one job, and a folder that holds no export. */
  async function twoRooms(name: string): Promise<{ a: string; b: string; other: string }> {
    const base = join(scratch, name);
    await rm(base, { recursive: true, force: true });
    const a = join(base, 'Room A');
    await cp(first.root, a, { recursive: true });
    const b = await cloneAsSecond(first.root, join(base, 'Room B'));
    const other = join(base, 'Site photos');
    await mkdir(other, { recursive: true });
    await writeFile(join(other, 'note.txt'), 'x');
    return { a, b, other };
  }

  /**
   * The one picker of several dropped folders: both rooms as spaces. `other`: the dropped folder
   * without an export is named in the picker (on the Projects screen; in a project the import
   * card reports what is not an export).
   */
  async function expectBothRooms(win: Page, other: boolean): Promise<void> {
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 60_000 });
    await expect(win.getByTestId('inspector-picker')).toHaveCount(1);
    await expect(win.getByTestId('inspector-summary')).toContainText('2 spaces');
    for (const [k, name] of ['Room A', 'Room B'].entries()) {
      const room = win.getByTestId(`inspector-chamber-${String(k)}`);
      await expect(room.locator('.fly-chamber-name')).toHaveText(name);
      await expect(win.getByTestId(`inspector-chamber-tick-${String(k)}`)).toBeChecked();
      // each lists what will arrive for itself
      await expect(room).toContainText('What will arrive');
      await expect(room).toContainText('3 point clouds');
    }
    await expect(win.getByTestId('inspector-chamber-2')).toHaveCount(0);
    if (other) {
      // the folder without an export is not dropped in silence: it is named as left out
      await expect(win.getByTestId('inspector-skipped')).toContainText('Skipped 1 other folder');
      await win.getByTestId('inspector-skipped').locator('summary').click();
      await expect(win.getByTestId('inspector-skipped')).toContainText('Site photos');
    }
    // no notice asks for a second drop
    await expect(win.getByTestId('flyability-more')).toHaveCount(0);
  }

  test('several folders dropped on the Projects screen open one picker and import as spaces', async ({
    dataRoot,
    win,
  }) => {
    test.setTimeout(600_000);
    const { a, b, other } = await twoRooms('Drop 1');
    await dropOnLibrary(win, [a, b, other]);
    await expectBothRooms(win, true);
    // one project for the whole drop, not one per export
    const made = await madeProjects(dataRoot);
    expect(made).toHaveLength(1);
    const dir = join(dataRoot.root, 'projects', made[0] ?? '');

    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    const cloudsIn = (m: ProjectManifest, id: string) =>
      m.layers.filter((l) => l.kind === 'pointcloud' && l.space === id).length;
    await expect
      .poll(
        async () => {
          const m = await manifestOf(dir);
          return (m.spaces ?? []).filter((s) => cloudsIn(m, s.id) > 0).length;
        },
        { timeout: 540_000 },
      )
      .toBe(2);
    await jobsSettled(win);
    // each room is a space under the name the picker showed, with its own findings
    const m = await manifestOf(dir);
    expect((m.spaces ?? []).map((s) => s.name).sort()).toEqual(['Room A', 'Room B']);
    expect(await flyIssues(dir)).toHaveLength(6);
    expect(await madeProjects(dataRoot)).toHaveLength(1);
  });

  test('several folders dropped into an open project open one picker', async ({ win }) => {
    const { a, b } = await twoRooms('Drop 2');
    await openTinyProject(win);
    await watchReading(win);
    await dropFolders(win, [a, b], 'Import into E2E tiny project');
    await expectBothRooms(win, false);
    expect(await readingSeen(win)).toEqual(['Reading the export...']);
    // one room taken off: the other alone is still an import
    await win.getByTestId('inspector-chamber-tick-0').uncheck();
    await expect(win.getByTestId('inspector-import')).toBeEnabled();
    await win.getByTestId('inspector-chamber-tick-1').uncheck();
    await expect(win.getByTestId('inspector-import')).toBeDisabled();
    await win.getByTestId('inspector-cancel').click();
    await expect(win.getByTestId('inspector-picker')).toHaveCount(0);
  });

  test('an export without point clouds says its observations get no location check', async ({
    app,
    win,
  }) => {
    // the same export with every cloud file taken out; the flight lines are still there
    const bare = join(scratch, 'bare');
    await rm(bare, { recursive: true, force: true });
    await cp(first.root, bare, { recursive: true });
    for (const m of await readdir(join(bare, 'maps')))
      for (const f of await readdir(join(bare, 'maps', m)))
        if (/\.la[sz]$/i.test(f)) await rm(join(bare, 'maps', m, f));
    await openTinyProject(win);
    await answerFolder(app, bare);
    await openPicker(win);
    const row = win.getByTestId(`inspector-row-${first.inspection_id}`);
    await expect(row).toContainText('No merged model in this export');
    await expect(win.getByTestId(`inspector-nocloud-${first.inspection_id}`)).toHaveText(
      'No point cloud: observations will have no location check',
    );
    expect((await arriveLines(win, first.inspection_id)).slice(0, 3)).toEqual([
      '0 point clouds',
      '2 flight lines',
      '3 observations',
    ]);
    // it can still be imported: the flight lines and the findings come in
    await expect(win.getByTestId('inspector-import')).toBeEnabled();
    // the whole export has its clouds: no such line there
    await win.getByTestId('inspector-cancel').click();
    await answerFolder(app, first.root);
    await openPicker(win);
    await expect(win.getByTestId(`inspector-nocloud-${first.inspection_id}`)).toHaveCount(0);
  });

  test('a name the project already has is shown made distinct, and the space gets it', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(300_000);
    // the project already holds a space of the inspection's name, from another inspection
    const m0 = ProjectManifest.parse({
      ...tinyManifest(),
      layers: [],
      spaces: [
        {
          id: 'fly-earlier',
          name: SPACE_NAME.toUpperCase(),
          crs: { local: 'flyability' },
          origin: [0, 0, 0],
          source: { kind: 'flyability', inspectionId: 'an-earlier-inspection' },
        },
      ],
    });
    await writeFile(join(dataRoot.projectDir, 'manifest.json'), JSON.stringify(m0, null, 2));
    await openTinyProject(win);
    await answerFolder(app, first.root);
    await openPicker(win);
    // the export's folder tells the two apart (its name is `one`)
    const wanted = `${SPACE_NAME} (one)`;
    const row = win.getByTestId(`inspector-row-${first.inspection_id}`);
    await expect(row.locator('.fly-insp-name')).toHaveText(wanted);
    await expect(win.getByTestId(`inspector-renamed-${first.inspection_id}`)).toHaveText(
      `Will be named ${wanted}: this project already has a space of that name.`,
    );
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await expect
      .poll(async () => (await flyIssues(dataRoot.projectDir)).length, { timeout: 240_000 })
      .toBe(3);
    await jobsSettled(win);
    const m = await manifestOf(dataRoot.projectDir);
    const made = (m.spaces ?? []).find((s) => s.source?.inspectionId === first.inspection_id);
    expect(made?.name).toBe(wanted);
  });

  test.describe('on processing tools older than the import needs', () => {
    test.use({ appEnv: { QUADRION_PIPELINE_PACK: OLD_PACK, QUADRION_PIPELINE_PYTHON: '' } });
    test.beforeAll(async () => {
      await packEnv(OLD_PACK, '0.36.0');
    });
    test.afterAll(async () => {
      await rm(OLD_PACK, { recursive: true, force: true });
    });

    test('an export dropped on the Projects screen is refused with the version, and no project is made', async ({
      dataRoot,
      win,
    }) => {
      await dropOnLibrary(win, first.root);
      // refused before anything is made: the notice names the version needed and the one found
      await expect(
        win.getByText('needs processing tools 0.39.0 or later (these are 0.36.0)').first(),
      ).toBeVisible({ timeout: 60_000 });
      await expect(win.getByTestId('inspector-list')).toHaveCount(0);
      expect(await madeProjects(dataRoot)).toEqual([]);
    });
  });
});

test.describe(`${REALDATA} Flyability Inspector real export`, () => {
  const real = realInspectorExport();
  test.skip(real === null, NO_REAL_INSPECTOR_EXPORT);
  test.skip(!hasPipelinePython(), `no Python with aio_pipelines at ${VENV_PYTHON}`);
  test.skip(!hasPdal(), 'the clouds need PDAL (AIO_PDAL)');
  test.use({ appEnv: PIPELINE_ENV });

  test(`${REALDATA} imports a real export`, async ({ dataRoot, app, win }) => {
    test.setTimeout(900_000);
    const m0 = ProjectManifest.parse({ ...tinyManifest(), layers: [] });
    await writeFile(join(dataRoot.projectDir, 'manifest.json'), JSON.stringify(m0, null, 2));
    await win.getByTestId('project-card').filter({ hasText: 'E2E tiny project' }).first().click();
    await expect(win.getByTestId('crumb-project')).toBeVisible({ timeout: 30_000 });
    // the export is only read: the folder is the picker's input, the project is the temp one
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, real ?? '');
    await win.locator('.sb-tree .tree-h .caps').click({ button: 'right' });
    await win.getByTestId('ctx-item-project.addInspector').click();
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 60_000 });
    await win.getByTestId('inspector-import').click();
    await expect
      .poll(
        async () =>
          (
            ProjectManifest.parse(
              JSON.parse(await readFile(join(dataRoot.projectDir, 'manifest.json'), 'utf8')),
            ).spaces ?? []
          ).filter((s) => s.source?.kind === 'flyability').length,
        { timeout: 840_000 },
      )
      .toBeGreaterThan(0);
    // the spec does not look at the content, only that the import left a space and no error
    await expect(win.getByTestId('inspector-import-failed')).toHaveCount(0);
  });
});

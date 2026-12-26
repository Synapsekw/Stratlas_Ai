/**
 * The hand-over of a confined-space project in the real app (confined-space finalize, T8), on a
 * hand-written project of three spaces with their own frames: Tank A holds a point cloud
 * (`packages/pointcloud/test-data/synthetic.copc.laz`, a 40 m square 10 m high), two findings and
 * a measured wall; Tank B holds one finding and no point cloud; Tank C is empty.
 *
 * - The issue register for all spaces: each finding of Tank A gets a 3D view drawn from the point
 *   cloud (two pictures in the PDF, and its caption says the cloud is cut open); the finding of
 *   Tank B has no view and its page says why. Read back in the app's own PDF viewer.
 * - The Export menu greys the register of the space on screen when it holds no issue, with the
 *   reason as the row's text.
 * - The project report prints on the same project (its register is grouped by space).
 * - **Export survey data** in Tank A: the map formats, WGS 84 and an EPSG code are greyed with the
 *   reason as a line of text, and the wall exports as DXF and CSV in local metres under
 *   `_local_m`, each naming "Local frame of Tank A" (pipeline Python needed for this case).
 *
 * Off-screen, zero network.
 */
import { ProjectManifest, SCHEMA_VERSION, type Issue } from '@aio/schema';
import type { ElectronApplication, Page } from '@playwright/test';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  expect,
  hasPipelinePython,
  launchApp,
  PIPELINE_ENV,
  test,
  VENV_PYTHON,
  type DataRoot,
} from './fixtures';
import { measureControl } from './island';

const PROJECT = 'e2e-confined-report';
const NAME = 'E2E tank farm';
const CLOUD = join(
  import.meta.dirname,
  '../../../packages/pointcloud/test-data/synthetic.copc.laz',
);
const LOCAL = { local: 'flyability' };
// the cloud's file coordinates start here: Tank A's frame is metres from this corner
const CORNER: [number, number, number] = [500000, 3200000, 0];

async function writeProject(dataRoot: string): Promise<string> {
  const dir = join(dataRoot, 'projects', PROJECT);
  await mkdir(join(dir, 'clouds'), { recursive: true });
  await mkdir(join(dir, 'report'), { recursive: true });
  await mkdir(join(dir, 'survey'), { recursive: true });
  const space = (id: string, name: string, origin: [number, number, number]) => ({
    id,
    name,
    crs: LOCAL,
    origin,
    source: { kind: 'flyability', inspectionId: `insp-${id}` },
  });
  const manifest = ProjectManifest.parse({
    schema: SCHEMA_VERSION,
    id: PROJECT,
    name: NAME,
    customer: 'E2E',
    site: 'Synthetic site',
    crs: { epsg: 32639 },
    origin: CORNER,
    captures: [],
    spaces: [
      space('tank-a', 'Tank A', CORNER),
      space('tank-b', 'Tank B', [0, 0, 0]),
      space('tank-c', 'Tank C', [0, 0, 0]),
    ],
    layers: [
      {
        kind: 'pointcloud',
        id: 'cloud-a',
        name: 'Merged cloud',
        src: { path: 'clouds/merged.copc.laz' },
        format: 'copc',
        pointCount: 16000,
        space: 'tank-a',
      },
    ],
    severityModels: [
      {
        id: 'sev',
        name: 'Severity',
        levels: [
          { value: 1, label: 'Minor', color: '#fad34b', criteria: 'Monitor' },
          { value: 3, label: 'Severe', color: '#ee3f4b', criteria: 'Act' },
        ],
      },
    ],
    classCatalogues: [
      {
        id: 'cat',
        name: 'Classes',
        assetType: 'tank',
        classes: [{ id: 'pit', label: 'Pitting', color: '#ee3f4b', severityModel: 'sev' }],
      },
    ],
  });
  const issue = (
    code: string,
    severity: number,
    spaceId: string,
    p: [number, number, number],
  ): Issue => ({
    id: code.toLowerCase(),
    code,
    classId: 'pit',
    severityModelId: 'sev',
    severity,
    status: 'approved',
    inspectionReview: { classification: 'confirmed' },
    title: `Pitting ${code}`,
    note: '',
    author: 'E2E',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    source: 'human',
    space: spaceId,
    sightings:
      spaceId === 'tank-a'
        ? [{ on: 'pointcloud', layer: 'cloud-a', geom: { type: 'point3', p } }]
        : [{ on: 'pointcloud', layer: 'gone', geom: { type: 'point3', p } }],
  });
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await copyFile(CLOUD, join(dir, 'clouds', 'merged.copc.laz'));
  await writeFile(
    join(dir, 'issues.json'),
    JSON.stringify({
      schema: 'aio.issues/1',
      issues: [
        // scene metres from Tank A's corner: x east, y up, z south
        issue('F01', 3, 'tank-a', [6, 1, -20]),
        issue('F02', 1, 'tank-a', [30, 0.5, -8]),
        issue('F03', 1, 'tank-b', [1, 1, -1]),
      ],
    }),
  );
  await writeFile(
    join(dir, 'survey', 'measurements.json'),
    JSON.stringify({
      schema: 'aio.measurements/1',
      measurements: [
        {
          id: 'm-wall',
          family: 'line',
          tool: 'distance',
          label: 'Wall',
          scope: { kind: 'site' },
          // the tank's own X, Y, Z in metres
          points: [
            [1.5, 2.25, 0.5],
            [4.5, 2.25, 0.5],
          ],
          items: [],
          results: [],
          createdAt: '2026-11-29T00:00:00Z',
          space: 'tank-a',
        },
      ],
    }),
  );
  return dir;
}

/** Answer every save dialog with `<dir>/<default name>`. */
async function answerSaveDialogs(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate(
    ({ dialog }, folder) => {
      dialog.showSaveDialog = (...args: unknown[]) => {
        const opts = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string };
        const name = String(opts.defaultPath).split(/[\\/]/).pop() ?? 'export';
        return Promise.resolve({ canceled: false, filePath: `${folder}/${name}` });
      };
    },
    dir.replace(/\\/g, '/'),
  );
}

async function openProject(win: Page): Promise<void> {
  await win.getByTestId('project-card').filter({ hasText: NAME }).click();
  await expect(win.getByTestId('crumb-space')).toBeVisible({ timeout: 30_000 });
}

async function showSpace(win: Page, id: string): Promise<void> {
  await win.getByTestId('crumb-space').click();
  await win.getByTestId(`crumb-space-${id}`).click();
}

/** How many 3D views (800 by 600 JPEG pictures) a PDF holds. */
const pictures = (pdf: Buffer) =>
  (pdf.toString('latin1').match(/\/Width\s+800\s+\/Height\s+600[^>]*\/DCTDecode/g) ?? []).length;

async function withApp(
  dataRoot: DataRoot,
  env: Record<string, string>,
  body: (app: ElectronApplication, win: Page) => Promise<void>,
): Promise<void> {
  const app = await launchApp(dataRoot, env);
  try {
    await body(app, await app.firstWindow());
  } finally {
    await app.close();
  }
}

test('the register draws each finding of a space in its point cloud, and says why one has no view', async ({
  dataRoot,
  network,
}, testInfo) => {
  test.setTimeout(240_000);
  const dir = await writeProject(dataRoot.root);
  const reports = join(dir, 'report');
  await withApp(dataRoot, {}, async (app, win) => {
    await network.attach(app);
    await answerSaveDialogs(app, reports);
    await openProject(win);

    // Tank C holds no issue: its register is greyed, the reason in place of the count
    await showSpace(win, 'tank-c');
    await win.locator('.sb-nav .nav-item', { hasText: 'Issues' }).click();
    await win.getByRole('button', { name: 'Export', exact: true }).click();
    await win.getByRole('menuitem', { name: /Issue register report/ }).click();
    const empty = win.getByTestId('export-scope-tank-c');
    await expect(empty).toHaveAttribute('aria-disabled', 'true');
    await expect(empty).toContainText('No issues to report here');
    await expect(empty).not.toHaveAttribute('title');

    // all spaces: three findings, two of them in the space with the point cloud
    await win.getByTestId('export-scope-all').click();
    const msg = win.getByTestId('export-toast-message').last();
    await expect(msg).toContainText('3 issues saved to', { timeout: 120_000 });
    await win.getByRole('button', { name: 'Dismiss' }).last().click();
    const pdfPath = join(reports, 'E2E-tank-farm-issue-register.pdf');
    const pdf = await readFile(pdfPath);
    // kept with the run, to look at the views
    await testInfo.attach('issue-register.pdf', { path: pdfPath, contentType: 'application/pdf' });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // no photo in this project: the two pictures are the views from the cloud
    expect(pictures(pdf)).toBe(2);

    // read the report back in the app's PDF viewer
    await win.locator('.sb-nav .nav-item', { hasText: 'Reports' }).click();
    await win.locator('.rep-file', { hasText: 'issue-register' }).click();
    // cover, summary, register and one page per finding
    await expect(win.getByTestId('pdf-page-count')).toHaveText('/ 6', { timeout: 30_000 });
    const expectHits = async (text: string, pages: string): Promise<void> => {
      await win.getByLabel('Search in the PDF').fill(text);
      await win.getByLabel('Search in the PDF').press('Enter');
      await expect(win.getByTestId('pdf-hits')).toHaveText(pages, { timeout: 30_000 });
    };
    // the two findings of Tank A, each on its own page, with the view from the cloud
    await expectHits('cut open in front of the finding', '1 of 2 pages');
    // the finding of Tank B, whose space holds no point cloud
    await expectHits('Tank B has no point cloud', '1 of 1 pages');
    // local places, never a made-up latitude
    await expectHits('in the local frame of Tank A', '1 of 2 pages');
    await expectHits('WGS84', 'No match');

    // the project report prints on the same project, its views drawn from the cloud too
    await win.locator('.sb-nav .nav-item', { hasText: 'Issues' }).click();
    await win.getByRole('button', { name: 'Export', exact: true }).click();
    await win.getByRole('menuitem', { name: /Project report/ }).click();
    await expect(win.getByTestId('export-toast-message').last()).toContainText('saved to', {
      timeout: 180_000,
    });
    expect(await network.outbound()).toEqual([]);
  });
});

test.describe('exports of a space with its own frame', () => {
  test.skip(!hasPipelinePython(), `no Python with aio_pipelines at ${VENV_PYTHON}`);

  test('measurements leave as DXF and CSV in local metres, and the map choices are greyed', async ({
    dataRoot,
    network,
  }) => {
    test.setTimeout(300_000);
    await writeProject(dataRoot.root);
    const out = join(dataRoot.base, 'exports');
    await mkdir(out, { recursive: true });
    await withApp(dataRoot, PIPELINE_ENV, async (app, win) => {
      await network.attach(app);
      await answerSaveDialogs(app, out);
      await openProject(win);
      await showSpace(win, 'tank-a');
      await (await measureControl(win, 'survey-export-open')).click();
      const dlg = win.getByTestId('survey-export-dialog');
      await expect(dlg).toBeVisible();

      // it opens on the measurements, in the space's own frame
      await expect(dlg.getByTestId('survey-export-what')).toHaveValue('measurements');
      const crs = dlg.getByTestId('survey-export-crs');
      await expect(crs.locator('option[value="site"]')).toHaveText('Local frame of Tank A');
      await expect(crs.locator('option[value="wgs84"]')).toHaveAttribute('disabled', '');
      await expect(crs.locator('option[value="epsg"]')).toHaveAttribute('disabled', '');
      const format = dlg.getByTestId('survey-export-format');
      for (const f of ['geojson', 'shp', 'kml'])
        await expect(format.locator(`option[value="${f}"]`)).toHaveAttribute('disabled', '');
      await expect(
        dlg.getByTestId('survey-export-what').locator('option[value="surface"]'),
      ).toHaveAttribute('disabled', '');
      await expect(dlg.getByTestId('survey-export-local')).toContainText(
        "exports its measurements as CSV or DXF, in the space's own coordinates and the unit chosen here",
      );
      await expect(dlg.locator('[title]')).toHaveCount(0);

      const exportAs = async (name: string): Promise<string> => {
        await expect(dlg.getByTestId('survey-export-name')).toHaveText(name);
        await dlg.getByTestId('survey-export-run').click();
        await expect(dlg.getByTestId('survey-export-note')).toContainText('Saved', {
          timeout: 120_000,
        });
        return readFile(join(out, name), 'utf8');
      };

      await format.selectOption('dxf');
      const dxf = await exportAs('Measurements_local_m.dxf');
      expect(dxf).toContain('Local frame of Tank A');
      expect(dxf).not.toContain('EPSG');

      await format.selectOption('csv');
      const csv = await exportAs('Measurements_local_m.csv');
      // the wall's two ends in the tank's own metres
      expect(csv).toContain('1.5');
      expect(csv).toContain('4.5');
      expect(csv).toContain('2.25');
      const note = await readFile(join(out, 'Measurements_local_m.txt'), 'utf8').catch(() => csv);
      expect(`${csv}\n${note}`).toContain('Local frame of Tank A');
      expect(await network.outbound()).toEqual([]);
    });
  });
});

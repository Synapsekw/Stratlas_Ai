// @vitest-environment jsdom
import type { PackagePlan } from '@aio/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = {
  rasterPacks: undefined as PackagePlan['rasterPacks'],
  sent: [] as { channel: string; payload: unknown }[],
};

const basePlan = {
  layers: [],
  baseBytes: 10,
  totalBytes: 10,
  totalFiles: 1,
} as unknown as PackagePlan;

function answer(channel: string, payload: unknown): unknown {
  app.sent.push({ channel, payload });
  if (channel === 'package:plan')
    return {
      ok: true,
      value: {
        ok: true,
        plan: { ...basePlan, ...(app.rasterPacks ? { rasterPacks: app.rasterPacks } : {}) },
      },
    };
  if (channel === 'package:export') return { ok: true, value: { ok: true, path: null } };
  if (channel === 'dialog:savePath') return { ok: true, value: { path: 'C:/out/project.aio' } };
  return { ok: false, error: 'none' };
}

const prepare = vi.hoisted(() =>
  vi.fn(() =>
    Promise.resolve({ ok: true, value: '9'.repeat(64) } as
      { ok: true; value: string } | { ok: false; error: string }),
  ),
);
vi.mock('../exports/savedIssues', () => ({ prepareIssueExport: prepare }));
const { textFlush } = vi.hoisted(() => ({ textFlush: vi.fn<() => Promise<void>>() }));
vi.mock('../report/volumetric/textOutputs', () => ({ flushVolumetricText: textFlush }));
const flushData = vi.hoisted(() =>
  vi.fn(
    (): Promise<
      | { ok: true; value: { measurementRevision: string; changeRevisions: [] } }
      | { ok: false; error: string }
    > =>
      Promise.resolve({
        ok: true,
        value: { measurementRevision: 'a'.repeat(64), changeRevisions: [] },
      }),
  ),
);
vi.mock('../exports/savedProjectData', () => ({
  captureProjectData: () => ({ ok: true, value: {} }),
  flushProjectData: flushData,
  verifyProjectData: () => null,
}));
vi.mock('@aio/workspace', () => {
  const state = () => ({ project: { id: 'p1', manifest: { name: 'Quarry' } } });
  return {
    useWorkspace: (selector: (s: ReturnType<typeof state>) => unknown) => selector(state()),
  };
});
vi.mock('../shell', () => ({
  bridge: {
    call: (channel: string, payload: unknown) => Promise.resolve(answer(channel, payload)),
  },
  shell: { getState: () => ({ setExportFor: () => undefined }) },
  useShell: (selector: (s: { exportFor: string }) => unknown) => selector({ exportFor: 'p1' }),
}));
vi.mock('@aio/ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useFocusTrap: () => undefined,
}));

import { PackageExportDialog } from './PackageExport';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IMAGERY = {
  kind: 'imagery',
  id: 'ortho-a',
  label: 'Regional ortho',
  licence: 'Provider terms 2026',
  attribution: 'Provider',
  customerLicence: true,
  ok: true,
  bytes: 2048,
  tiles: 12,
  maxZoom: 17,
} as const;
const TERRAIN = {
  kind: 'terrain',
  id: 'dem-a',
  label: 'National DEM',
  licence: 'Open',
  attribution: 'Agency',
  customerLicence: false,
  ok: false,
  reason: 'Does not cover this site.',
} as const;

let host: HTMLDivElement;
let root: Root | undefined;
const flush = () => act(() => Promise.resolve());
beforeEach(() => {
  textFlush.mockReset().mockResolvedValue(undefined);
  prepare.mockClear();
  app.sent = [];
  (window as unknown as { aio: object }).aio = { on: () => () => undefined };
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
});
async function open() {
  root = createRoot(host);
  await act(() => {
    root?.render(<PackageExportDialog />);
    return Promise.resolve();
  });
  await flush();
}
const planCalls = () => app.sent.filter((s) => s.channel === 'package:plan');

it('updates the size report for working and customer packages', async () => {
  app.rasterPacks = [];
  await open();
  const toggle = document.querySelector<HTMLButtonElement>('[aria-label="Read-only player"]');
  expect(planCalls().at(-1)?.payload).toMatchObject({ readOnly: true });
  act(() => toggle?.click());
  await flush();
  expect(planCalls().at(-1)?.payload).toMatchObject({ readOnly: false });
  act(() => toggle?.click());
  await flush();
  expect(planCalls().at(-1)?.payload).toMatchObject({ readOnly: true });
});

it('keeps a failed save out of the archive and displays the reason', async () => {
  prepare.mockResolvedValueOnce({ ok: false, error: 'Could not save the latest edits.' });
  await open();
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="pkg-export"]')?.click();
    await Promise.resolve();
  });
  expect(app.sent.some((s) => s.channel === 'package:export')).toBe(false);
  expect(document.body.textContent).toContain('Could not save the latest edits.');
});

it('refuses delivery when a retained report draft cannot reach disk', async () => {
  textFlush.mockRejectedValueOnce(new Error('The report text could not be saved.'));
  await open();
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="pkg-export"]')?.click();
    await Promise.resolve();
  });
  expect(textFlush).toHaveBeenCalledWith('p1');
  expect(prepare).not.toHaveBeenCalled();
  expect(app.sent.some((s) => s.channel === 'package:export')).toBe(false);
  expect(document.body.textContent).toContain('The report text could not be saved.');
});

it('does not dispatch a package after a failed measurement or change save', async () => {
  flushData.mockResolvedValueOnce({ ok: false, error: 'Measurements changed. Export again.' });
  await open();
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="pkg-export"]')?.click();
    await Promise.resolve();
  });
  expect(app.sent.some((s) => s.channel === 'package:export')).toBe(false);
  expect(document.body.textContent).toContain('Measurements changed');
});

describe('PackageExport imagery and terrain', () => {
  it('lists a customer pack unticked with the licence reminder, and a refused pack without a checkbox', async () => {
    app.rasterPacks = [IMAGERY, TERRAIN];
    await open();
    const section = document.querySelector('[data-testid="pkg-raster"]');
    expect(section?.textContent).toContain('Imagery and terrain');
    const box = document.querySelector<HTMLInputElement>(
      '[data-testid="pkg-raster-imagery-ortho-a"]',
    );
    expect(box?.checked).toBe(false);
    expect(section?.textContent).toContain('Provider terms 2026');
    expect(section?.textContent).toContain('Does not cover this site.');
    expect(document.querySelector('[data-testid="pkg-raster-terrain-dem-a"]')).toBeNull();
  });

  it('asks for a new plan and exports with the ticked pack', async () => {
    app.rasterPacks = [IMAGERY, TERRAIN];
    await open();
    const box = document.querySelector<HTMLInputElement>(
      '[data-testid="pkg-raster-imagery-ortho-a"]',
    );
    await act(() => {
      box?.click();
      return Promise.resolve();
    });
    await flush();
    expect(planCalls().at(-1)?.payload).toMatchObject({
      rasterPacks: [{ kind: 'imagery', id: 'ortho-a' }],
    });
    await act(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="pkg-export"]')?.click();
      return Promise.resolve();
    });
    const exp = app.sent.find((s) => s.channel === 'package:export');
    expect(exp?.payload).toMatchObject({
      issueRevision: '9'.repeat(64),
      options: { rasterPacks: [{ kind: 'imagery', id: 'ortho-a' }] },
    });
  });

  it('says so when no pack covers the site', async () => {
    app.rasterPacks = [];
    await open();
    expect(document.querySelector('[data-testid="pkg-raster"]')?.textContent).toContain(
      'No installed imagery or terrain pack covers this site.',
    );
  });
});

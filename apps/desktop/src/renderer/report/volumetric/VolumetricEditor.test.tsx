// @vitest-environment jsdom
import { volumetricModel, type VolumetricInput, type VolumetricModel } from '@aio/project/export';
import {
  MeasurementsFile,
  ProjectManifest,
  type ReportTextFile,
  type SurveyMeasurement,
} from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetMeasureWrites, measureStore } from '../../survey/measureStore';
import { editText } from './editorModel';
import { exportRun, picturesFingerprint, volumetricView } from './editorView';
import { VolumetricEditor } from './VolumetricEditor';
import { flushVolumetricText } from './textOutputs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../../shell', () => ({ bridge: { call } }));
vi.mock('../../author', () => ({ authorName: () => 'Surveyor' }));
vi.mock('../../diskChanged', () => ({
  diskChanged: { getState: () => ({ reloads: 0 }) },
  CHANGED_ON_DISK_PHRASE: 'was changed by someone else since you opened it.',
  reportIfChangedOnDisk: vi.fn(),
  useDiskChanged: (pick: (s: { reloads: number }) => unknown) => pick({ reloads: 0 }),
}));
interface Source {
  model?: VolumetricModel;
  measurements?: readonly SurveyMeasurement[];
  flush?: () => Promise<void>;
}
const { exportVolumetric, takePicturesNow } = vi.hoisted(() => ({
  exportVolumetric: vi.fn(),
  takePicturesNow: vi.fn(),
}));
vi.mock('./exportRun', () => ({ exportVolumetric, takePicturesNow }));

const pileDate = (capture: string, volumeM3: number) => ({
  capture,
  volumeM3,
  densityTPerM3: 1.6,
  areaM2: 100,
  peakM: 4,
  plusMinusM3: null,
  outline: [
    [0, 0],
    [10, 0],
    [10, 10],
  ] as [number, number][],
});
const input: VolumetricInput = {
  captures: [
    { id: 'c1', label: 'June', date: '2026-06-01' },
    { id: 'c2', label: 'July', date: '2026-07-01' },
  ],
  piles: [
    {
      id: 'm1',
      label: 'SP1',
      material: null,
      base: 'Lowest point',
      dates: [pileDate('c1', 1000), pileDate('c2', 1200)],
    },
  ],
  project: { name: 'Demo yard', customer: 'Yard owner', site: null, crs: 'EPSG:32639' },
  method: { cellM: 0.1, gsdCm: 3, siteDensityTPerM3: null },
  frame: null,
};
const twoDates = volumetricModel(input);
const oneDate = volumetricModel({
  ...input,
  captures: input.captures.slice(1),
  piles: input.piles.map((p) => ({ ...p, dates: p.dates.slice(1) })),
});

const measurementFile = MeasurementsFile.parse({
  schema: 'aio.measurements/1',
  measurements: [
    {
      id: 'm1',
      tool: 'volume',
      family: 'polygon',
      label: 'SP1',
      scope: { kind: 'site' },
      points: [
        [0, 0, 0],
        [10, 0, 0],
        [10, 10, 0],
      ],
      items: [
        {
          id: 'volume',
          from: { kind: 'reference', mode: 'interior-min' },
          to: { kind: 'current' },
          useDeadband: false,
        },
      ],
      results: [],
      createdAt: '2026-01-01T00:00:00Z',
    },
  ],
});
const measurements = measurementFile.measurements;
const manifest = ProjectManifest.parse({
  schema: 'aio.project/1',
  id: 'p1',
  name: input.project.name,
  crs: { epsg: 32639 },
  origin: [0, 0, 0],
  captures: input.captures,
  layers: [],
  severityModels: [],
  classCatalogues: [],
});
const originalWorkspace = workspace.getState();
const originalMeasurements = measureStore.getState();

const frameOf = (fingerprint: string): VolumetricModel['frame'] => ({
  schema: 'aio.report-views/1',
  extent: [0, 0, 10, 10],
  widthPx: 100,
  heightPx: 100,
  mPerPx: 0.1,
  views: [],
  markers3d: {},
  fingerprint,
});

let model: VolumetricModel = twoDates;
let saved: ReportTextFile | null = null;
let readOnly = false;
const writes: ReportTextFile[] = [];

let host: HTMLDivElement;
let root: Root | undefined;

async function mount(props: { exportsAllowed?: boolean } = {}) {
  measureStore.setState({ readOnly });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <VolumetricEditor
        projectId="p1"
        customer="Yard owner"
        companyName="Survey company"
        measurements={measurements}
        exportsAllowed={props.exportsAllowed ?? true}
        onClose={() => undefined}
      />,
    );
  });
  // the saved edits, then the model
  for (let i = 0; i < 4; i++)
    await act(async () => {
      await Promise.resolve();
    });
}

const field = (label: string) =>
  host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`);
const preview = () => host.querySelector('[data-testid="volumetric-preview"]');
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === text);

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const blur = (el: HTMLElement) => {
  act(() => {
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
};

beforeEach(() => {
  forgetMeasureWrites();
  workspace.setState({ project: { id: 'p1', root: 'C:/p1', manifest } });
  measureStore.setState({
    projectId: 'p1',
    status: 'ready',
    file: measurementFile,
    savedText: JSON.stringify(measurementFile),
    saving: false,
    readOnly: false,
    autosave: false,
    resultsUnwritten: false,
  });
  model = twoDates;
  saved = null;
  readOnly = false;
  writes.length = 0;
  exportVolumetric.mockReset();
  // the run writes the editor's pending text first, as the real one does
  exportVolumetric.mockImplementation(async (_format: string, src: Source) => {
    await src.flush?.();
    return 'done';
  });
  takePicturesNow.mockReset();
  takePicturesNow.mockResolvedValue('done');
  call.mockReset();
  call.mockImplementation((channel: string, req: Record<string, unknown>) => {
    if (channel === 'survey:readMeasurements')
      return Promise.resolve({
        ok: true,
        value: {
          ok: true,
          file: measurementFile,
          readOnly,
          revision: 'a'.repeat(64),
        },
      });
    if (channel === 'report:readText')
      return Promise.resolve({ ok: true, value: { ok: true, file: saved, readOnly } });
    if (channel === 'report:writeText') {
      writes.push(req.file as ReportTextFile);
      return Promise.resolve({ ok: true, value: { ok: true } });
    }
    if (channel === 'report:volumetricModel')
      return Promise.resolve({ ok: true, value: { ok: true, model } });
    return Promise.resolve({ ok: false, error: `unexpected ${channel}` });
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  volumetricView.setState({ openFor: null, taken: {} });
  exportRun.setState({ phase: 'idle', format: null, error: null });
  workspace.setState(originalWorkspace, true);
  measureStore.setState(originalMeasurements, true);
  forgetMeasureWrites();
});

describe('the volumetric report editor', () => {
  it('flushes an unblurred field before an output outside the editor toolbar', async () => {
    await mount();
    const title = field('Title');
    if (!title) throw new Error('Title field missing');
    type(title, 'Menu export title');
    expect(writes).toHaveLength(0);
    await act(async () => flushVolumetricText('p1'));
    expect(writes.at(-1)?.parts.title?.versions.at(-1)?.text).toBe('Menu export title');
  });
  it('shows the fields with their defaults and the preview pages', async () => {
    await mount();
    expect(field('Title')?.value).toBe('Volumetric report');
    expect(field('Prepared for')?.value).toBe('Yard owner');
    expect(field('Prepared by')?.value).toBe('Survey company');
    expect(field('In short')?.value).not.toBe('');
    expect(field('Method note')?.value).not.toBe('');
    expect(field('Intro')?.value).toBe('');
    expect(field('Closing remarks')?.value).toBe('');
    expect(field('Note on SP1')).not.toBeNull();
    expect(host.querySelector('[aria-label="Compare with"]')).not.toBeNull();
    const pages = preview()?.querySelectorAll('.vr-page') ?? [];
    expect(pages.length).toBeGreaterThan(0);
    expect(preview()?.textContent).toContain('Volumetric report');
  });

  it('updates the preview as the person types, and saves the edit', async () => {
    await mount();
    const summary = field('In short');
    if (!summary) throw new Error('no summary field');
    type(summary, 'Edited summary for the demo yard.');
    expect(preview()?.textContent).toContain('Edited summary for the demo yard.');
    blur(summary);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    expect(writes.at(-1)?.parts.summary?.versions.at(-1)).toMatchObject({
      text: 'Edited summary for the demo yard.',
      source: 'user',
    });
  });

  /** A finished background job swaps the manifest; the model read again waits for `finish`. */
  function jobFinishes() {
    let finish: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const original = call.getMockImplementation();
    call.mockImplementation((channel: string, req: Record<string, unknown>): unknown =>
      channel === 'report:volumetricModel' ? pending : original?.(channel, req),
    );
    act(() => {
      workspace.getState().replaceManifest({ ...manifest });
    });
    return (value: unknown) =>
      act(async () => {
        finish({ ok: true, value });
        await Promise.resolve();
      });
  }

  it('keeps the field, its focus and a cleared text while a finished job refreshes the preview', async () => {
    await mount();
    const summary = field('In short');
    if (!summary) throw new Error('no summary field');
    summary.focus();
    type(summary, '');
    const finish = jobFinishes();
    await act(() => new Promise((r) => setTimeout(r, 550)));
    // the old figures are gone and nothing can be exported, but the person keeps typing
    expect(preview()).toBeNull();
    expect(button('Export PDF')?.disabled).toBe(true);
    expect(field('In short')).toBe(summary);
    expect(document.activeElement).toBe(summary);
    expect(summary.value).toBe('');
    await finish({ ok: true, model });
    await act(() => new Promise((r) => setTimeout(r, 700)));
    expect(preview()).not.toBeNull();
    expect(field('In short')).toBe(summary);
    expect(summary.value).toBe('');
    expect(writes.at(-1)?.parts.summary?.versions.at(-1)).toMatchObject({
      text: '',
      source: 'user',
    });
  });

  it('does not save an unchanged generated text as an edit while the preview refreshes', async () => {
    await mount();
    const summary = field('In short');
    if (!summary) throw new Error('no summary field');
    const generated = summary.value;
    type(summary, 'x');
    type(summary, generated);
    const finish = jobFinishes();
    await act(() => new Promise((r) => setTimeout(r, 550)));
    await finish({ ok: true, model });
    await act(() => new Promise((r) => setTimeout(r, 700)));
    expect(writes).toHaveLength(0);
    expect(field('In short')?.value).toBe(generated);
  });

  it('hides the old fields and says why when the refreshed figures cannot be read', async () => {
    await mount();
    const finish = jobFinishes();
    await finish({ ok: false, error: 'no figures' });
    expect(field('In short')).toBeNull();
    expect(preview()).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('no figures');
  });

  it('puts the generated sentence back with Reset to generated', async () => {
    saved = editText(null, 'summary', 'Written by hand.');
    await mount();
    expect(field('In short')?.value).toBe('Written by hand.');
    const reset = host.querySelector<HTMLButtonElement>(
      '[aria-label="Reset to generated: In short"]',
    );
    act(() => reset?.click());
    expect(field('In short')?.value).not.toBe('Written by hand.');
    expect(preview()?.textContent).not.toContain('Written by hand.');
  });

  it('asks for unsaved edits to be saved, and Save and continue brings the preview and exports', async () => {
    const [first] = measurementFile.measurements;
    if (!first) throw new Error('no measurement');
    const edited = { ...measurementFile, measurements: [{ ...first, label: 'Renamed pile' }] };
    let onDisk: unknown = measurementFile;
    let refuse = true;
    const original = call.getMockImplementation();
    call.mockImplementation((channel: string, req: Record<string, unknown>): unknown => {
      if (channel === 'survey:writeMeasurements') {
        if (refuse) return Promise.resolve({ ok: true, value: { ok: false, error: 'Disk full' } });
        onDisk = req.file;
        return Promise.resolve({ ok: true, value: { ok: true } });
      }
      if (channel === 'survey:readMeasurements')
        return Promise.resolve({
          ok: true,
          value: { ok: true, file: onDisk, readOnly: false, revision: 'b'.repeat(64) },
        });
      return original?.(channel, req);
    });
    measureStore.setState({ file: edited });
    await mount();
    const ask = () => host.querySelector('[data-testid="volumetric-save-first"]');
    expect(ask()?.textContent).toContain('unsaved changes');
    expect(host.textContent).not.toContain('The preview could not be made');
    expect(host.querySelector('.vre-preview-empty')?.textContent).toBe(
      'The preview shows here once the measurements are saved.',
    );
    expect(button('Export PDF')?.disabled).toBe(true);
    const save = async () => {
      await act(async () => {
        button('Save and continue')?.click();
        await new Promise((r) => setTimeout(r, 20));
      });
    };
    await save();
    expect(ask()?.textContent).toContain('Disk full');
    expect(preview()).toBeNull();
    refuse = false;
    await save();
    expect(ask()).toBeNull();
    expect(preview()).not.toBeNull();
    expect(button('Export PDF')?.disabled).toBe(false);
    expect(button('Export HTML')?.disabled).toBe(false);
  });

  const note = () => host.querySelector('[data-testid="volumetric-pictures"]');

  it('has no Take pictures step: it says the export takes them, with a quiet link', async () => {
    await mount();
    expect(note()?.textContent).toContain('Pictures are taken when you export.');
    expect(button('Take pictures')).toBeUndefined();
    // the line sits with the preview, not among the fields
    expect(note()?.closest('.vre-preview')).not.toBeNull();
    await act(async () => {
      button('Take them now')?.click();
      await Promise.resolve();
    });
    expect(takePicturesNow).toHaveBeenCalledTimes(1);
    const src = takePicturesNow.mock.calls[0]?.[0] as Source;
    expect(src.model?.dates.map((d) => d.id)).toEqual(['c1', 'c2']);
    expect(src.measurements).toBe(measurements);
    expect(exportVolumetric).not.toHaveBeenCalled();
  });

  it('says when the pictures are stale, with the same link', async () => {
    model = { ...twoDates, frame: frameOf('v1-old') };
    await mount();
    expect(note()?.textContent).toContain('The data changed since the pictures were taken.');
    expect(button('Take pictures again')).toBeUndefined();
    expect(button('Take them now')).toBeDefined();
  });

  it('in a package says the pictures may not match, with no link', async () => {
    readOnly = true;
    model = { ...twoDates, frame: frameOf('v1-old') };
    await mount();
    expect(note()?.textContent).toContain('may not match its data');
    expect(button('Take them now')).toBeUndefined();
  });

  it('in a package without pictures says it carries none', async () => {
    readOnly = true;
    model = { ...twoDates, frame: null };
    await mount();
    expect(note()?.textContent).toContain('carries no report pictures');
    expect(button('Take them now')).toBeUndefined();
  });

  it('in a package says nothing about pictures while they are current', async () => {
    readOnly = true;
    const pair = { from: 'c1', to: 'c2' };
    model = { ...twoDates, frame: frameOf(picturesFingerprint(measurements, ['c1', 'c2'], pair)) };
    await mount();
    expect(note()).toBeNull();
  });

  it('says nothing about pictures while they are current', async () => {
    const pair = { from: 'c1', to: 'c2' };
    model = { ...twoDates, frame: frameOf(picturesFingerprint(measurements, ['c1', 'c2'], pair)) };
    await mount();
    expect(note()).toBeNull();
  });

  it('exports through the one flow, which writes pending edits first', async () => {
    await mount();
    const title = field('Title');
    if (!title) throw new Error('no title field');
    type(title, 'Monthly stock');
    await act(async () => {
      button('Export PDF')?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(exportVolumetric).toHaveBeenCalledTimes(1);
    expect(exportVolumetric.mock.calls[0]?.[0]).toBe('volumetric-pdf');
    const src = exportVolumetric.mock.calls[0]?.[1] as Source;
    expect(src.model?.piles.map((p) => p.id)).toEqual(['m1']);
    expect(src.measurements).toBe(measurements);
    expect(writes.at(-1)?.parts.title?.versions.at(-1)?.text).toBe('Monthly stock');
    await act(async () => {
      button('Export HTML')?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(exportVolumetric.mock.calls[1]?.[0]).toBe('volumetric-html');
  });

  it('waits for a run that is going before it offers another', async () => {
    await mount();
    act(() => {
      exportRun.setState({ phase: 'pictures', format: 'volumetric-pdf', error: null });
    });
    expect(button('Export PDF')?.disabled).toBe(true);
    expect(button('Export HTML')?.disabled).toBe(true);
    expect(button('Take them now')?.disabled).toBe(true);
    act(() => {
      exportRun.setState({ phase: 'done', format: null, error: null });
    });
    expect(button('Export PDF')?.disabled).toBe(false);
  });

  it('writes the last words at once when the editor closes mid-sentence', async () => {
    await mount();
    const summary = field('In short');
    if (!summary) throw new Error('no summary field');
    type(summary, 'Stock is up since 3');
    type(summary, 'Stock is up since 3 March.');
    // closed before the pause that would have saved the draft
    act(() => root?.unmount());
    await act(async () => {
      await Promise.resolve();
    });
    expect(writes).toHaveLength(1);
    const versions = writes[0]?.parts.summary?.versions ?? [];
    expect(versions.at(-1)).toMatchObject({ text: 'Stock is up since 3 March.', source: 'user' });
    // the half-typed sentence was never a version of its own
    expect(versions.some((v) => v.text === 'Stock is up since 3')).toBe(false);
  });

  it('turns pages on and off, keeping one on', async () => {
    await mount();
    const page = (name: string) =>
      [...host.querySelectorAll<HTMLLabelElement>('.vre-pages-on label')]
        .find((l) => l.textContent.includes(name))
        ?.querySelector('input');
    const before = preview()?.querySelectorAll('.vr-page').length ?? 0;
    act(() => page('B. Site overview and pile pages')?.click());
    expect(preview()?.querySelectorAll('.vr-page').length).toBeLessThan(before);
    act(() => page('C. What changed')?.click());
    // only A is on now: it cannot be turned off
    expect(page('A. Cover and summary')?.disabled).toBe(true);
  });

  it('leaves page C and the comparison out with one date', async () => {
    model = oneDate;
    await mount();
    expect(host.textContent).toContain('Only one survey date has figures');
    expect(host.querySelector('[aria-label="Compare with"]')).toBeNull();
  });

  it('opens a package read only, and still exports', async () => {
    readOnly = true;
    await mount();
    expect(host.textContent).toContain('This package is read only.');
    expect(field('In short')?.readOnly).toBe(true);
    expect(button('Export PDF')?.disabled).toBe(false);
  });

  it('says so when the package does not allow report exports', async () => {
    await mount({ exportsAllowed: false });
    expect(button('Export PDF')).toBeUndefined();
  });
});

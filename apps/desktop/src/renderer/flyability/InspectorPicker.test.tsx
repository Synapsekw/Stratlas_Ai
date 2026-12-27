// @vitest-environment jsdom
import type { InspectorMission, InspectorScan } from '@aio/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({ importFiles: vi.fn(() => Promise.resolve()) }));
vi.mock('../shell', () => ({ bridge: { call: vi.fn() } }));
vi.mock('../builder/state', () => ({
  builder: { getState: () => ({ importFiles: h.importFiles }) },
}));
vi.mock('@aio/workspace', () => ({ workspace: { getState: () => ({ project: null }) } }));

import { InspectorPickerHost } from './InspectorPicker';
import { flatScan, initialChoice, mergeMissions } from './pickerModel';
import { closeInspectorPicker, picker } from './pickerStore';

const many = (n: number) =>
  Array.from({ length: n }, (_, k) => ({
    id: `f${k}`,
    name: `Flight ${k + 1}`,
    cloud: true,
    path: true,
    aligned: 'relocalised' as const,
  }));
const scan: InspectorScan = {
  root: '/exp',
  generation: '2024-bag',
  asset: 'Chamber',
  inspections: [
    {
      id: 'a',
      name: 'First',
      mergedCloud: true,
      findings: 95,
      photos: 99,
      importedAs: null,
      flights: many(6),
    },
    {
      id: 'b',
      name: 'Second',
      mergedCloud: false,
      findings: 1,
      photos: 1,
      importedAs: 's-b',
      flights: [{ id: 'g0', name: 'Solo', cloud: true, path: false, aligned: 'reference' }],
    },
  ],
};

const second = scan.inspections.find((i) => i.id === 'b');
if (!second) throw new Error('fixture');

let root: Root;
let host: HTMLElement;
const byId = (id: string) => host.ownerDocument.querySelector<HTMLElement>(`[data-testid="${id}"]`);
/** The lines of a list, one text per item. */
const texts = (id: string) =>
  [...(byId(id)?.querySelectorAll('li') ?? [])].map((x) => x.textContent);
const open = () => {
  act(() => {
    picker.setState({ path: '/exp', scan, choice: initialChoice(scan) });
  });
};

beforeEach(() => {
  h.importFiles.mockClear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => {
    root.render(<InspectorPickerHost />);
  });
});
afterEach(() => {
  act(() => {
    closeInspectorPicker();
    root.unmount();
  });
  host.remove();
});

describe('inspector picker', () => {
  it('shows nothing while closed', () => {
    expect(byId('inspector-picker')).toBeNull();
  });

  it('lists inspections with flights, merged cloud and findings', () => {
    open();
    expect(byId('inspector-row-a')?.textContent).toContain('Merged model');
    expect(byId('inspector-row-a')?.textContent).toContain('95 observations');
    // two pictures of each snapshot arrive, not one
    expect(texts('inspector-arrive-a')).toContain(
      '198 pictures: 99 original, 99 annotated, 0 thermal',
    );
    expect(byId('inspector-row-b')?.textContent).toContain('No merged model');
    expect(byId('inspector-row-b')?.textContent).toContain('1 observation');
    expect(byId('inspector-flight-f5')).not.toBeNull();
    expect(byId('inspector-imported-a')).toBeNull();
    expect(byId('inspector-imported-b')?.textContent).toBe('Already imported, will merge');
    expect(byId('inspector-list')).not.toBeNull();
    expect((byId('inspector-tick-b') as HTMLInputElement).checked).toBe(false);
    // the flight with a cloud only still ticks
    expect((byId('inspector-flight-g0') as HTMLInputElement).disabled).toBe(false);
  });

  it('says why a flight cannot be ticked, and ties the merge note to its tick', () => {
    picker.setState({
      path: '/exp',
      scan: {
        ...scan,
        inspections: [
          {
            ...second,
            flights: [{ id: 'g0', name: 'Empty', cloud: false, path: false, aligned: 'transform' }],
          },
        ],
      },
      choice: initialChoice(scan),
    });
    act(() => {
      root.render(<InspectorPickerHost />);
    });
    expect((byId('inspector-flight-g0') as HTMLInputElement).disabled).toBe(true);
    expect(byId('inspector-note-g0')?.textContent).toBe('No point cloud or flight line');
    // the reason is tied to its checkbox for screen readers
    expect(byId('inspector-flight-g0')?.getAttribute('aria-describedby')).toBe('inspector-note-g0');
    expect(byId('inspector-tick-b')?.getAttribute('aria-describedby')).toBe('inspector-merge-b');
    expect(document.getElementById('inspector-merge-b')?.textContent).toBe(
      'Already imported, will merge',
    );
  });

  it('Import is off with nothing ticked, and sends the choice when on', () => {
    open();
    const imp = byId('inspector-import') as HTMLButtonElement;
    expect(imp.disabled).toBe(false);
    act(() => {
      byId('inspector-tick-a')?.click();
    });
    expect((byId('inspector-import') as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      byId('inspector-flight-f2')?.click();
    });
    expect((byId('inspector-import') as HTMLButtonElement).disabled).toBe(false);
    act(() => {
      byId('inspector-import')?.click();
    });
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a', flights: ['f2'] }] },
    });
    expect(byId('inspector-picker')).toBeNull();
  });

  it('Escape closes without importing', () => {
    open();
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(byId('inspector-picker')).toBeNull();
    expect(h.importFiles).not.toHaveBeenCalled();
  });

  const mission: InspectorMission = {
    root: '/m',
    exports: [
      {
        path: '/m/x/Chamber A',
        name: 'Chamber A',
        scan: { ...scan, inspections: scan.inspections.slice(0, 1) },
      },
      { path: '/m/x/Chamber B', name: 'Chamber B', scan: { ...scan, inspections: [second] } },
    ],
    skipped: { folders: ['Raw drone data', 'Reports'], files: 3 },
    capped: false,
  };
  const openMission = (m: InspectorMission) => {
    act(() => {
      picker.setState({
        path: m.root === '' ? '/drops' : m.root,
        mission: m,
        scan: flatScan(m),
        choice: initialChoice(flatScan(m)),
      });
    });
  };

  it('lists a mission folder as chambers with counts, the summary and what was skipped', () => {
    openMission(mission);
    // Only A is selected on opening. B is already imported.
    expect(byId('inspector-summary')?.textContent).toBe(
      '1 space, 7 point clouds, 6 flight lines, 95 observations, 198 pictures',
    );
    expect(byId('inspector-skipped')?.textContent).toContain(
      'Skipped 2 other folders, Skipped 3 loose files',
    );
    expect(byId('inspector-skipped')?.textContent).toContain('Raw drone data');
    expect(byId('inspector-chamber-0')?.textContent).toContain('Chamber A');
    expect(byId('inspector-chamber-0')?.textContent).toContain('1 inspection · 6 flights');
    // what each space brings is counted once, in its own list
    expect(texts('inspector-arrive-a')).toEqual([
      '7 point clouds',
      '6 flight lines',
      '95 observations',
      '198 pictures: 99 original, 99 annotated, 0 thermal',
    ]);
    expect((byId('inspector-chamber-tick-0') as HTMLInputElement).checked).toBe(true);
    // B is already imported: unticked, and says it will merge
    expect((byId('inspector-chamber-tick-1') as HTMLInputElement).checked).toBe(false);
    expect(byId('inspector-imported-b')).not.toBeNull();
    act(() => {
      byId('inspector-chamber-tick-1')?.click();
    });
    expect(byId('inspector-summary')?.textContent).toBe(
      '2 spaces, 8 point clouds, 6 flight lines, 96 observations, 200 pictures',
    );
    act(() => {
      byId('inspector-import')?.click();
    });
    expect(h.importFiles).toHaveBeenCalledWith(['/m/x/Chamber A', '/m/x/Chamber B'], undefined, {
      inspector: { inspections: [{ id: 'a', space: 'Chamber A' }, { id: 'b' }] },
    });
  });

  it('says it is reading while the folder is read: nothing to tick, Import off', () => {
    act(() => {
      picker.setState({ path: '/exp', reading: true });
    });
    expect(byId('inspector-picker')).not.toBeNull();
    expect(byId('inspector-reading')?.textContent).toBe('Reading the export...');
    expect(byId('inspector-reading')?.getAttribute('role')).toBe('status');
    expect(byId('inspector-list')).toBeNull();
    expect(byId('inspector-none-found')).toBeNull();
    expect((byId('inspector-import') as HTMLButtonElement).disabled).toBe(true);
    // Cancel leaves the read
    act(() => {
      byId('inspector-cancel')?.click();
    });
    expect(byId('inspector-picker')).toBeNull();
  });

  const rich: InspectorScan = {
    ...scan,
    inspections: [
      {
        id: 'a',
        name: 'First',
        mergedCloud: true,
        findings: 95,
        photos: 96,
        importedAs: null,
        description: 'North tank, after cleaning',
        pictures: { original: 96, annotated: 96, thermal: 96 },
        videos: { main: 2, thermal: 1, bytes: 5 * 1024 ** 3 },
        poisWithoutSnapshot: 26,
        flights: [
          {
            id: 'f0',
            name: 'Flight 1',
            cloud: true,
            path: true,
            aligned: 'reference',
            startedAt: '2024-11-27T05:16:53.000Z',
            durationS: 62,
            videos: 2,
          },
          { id: 'f1', name: 'Flight 2', cloud: true, path: true, aligned: 'transform', videos: 1 },
        ],
      },
    ],
  };
  const openRich = (sc: InspectorScan = rich, taken: string[] = []) => {
    act(() => {
      picker.setState({ path: '/exp', scan: sc, choice: initialChoice(sc), taken });
    });
  };

  it('lists per inspection what will arrive, in the words and numbers of the summary', () => {
    openRich();
    expect(byId('inspector-row-a')?.textContent).toContain('What will arrive');
    expect(texts('inspector-arrive-a')).toEqual([
      '3 point clouds',
      '2 flight lines',
      '95 observations',
      '288 pictures: 96 original, 96 annotated, 96 thermal',
      '3 videos: 2 main camera, 1 thermal, 5.0 GB',
    ]);
    expect(byId('inspector-summary')?.textContent).toBe(
      '1 space, 3 point clouds, 2 flight lines, 95 observations, 288 pictures, 3 videos',
    );
  });

  it('the flight videos are offered with their size and say how they come', () => {
    openRich();
    const tick = byId('inspector-videos-a') as HTMLInputElement | null;
    expect(tick?.checked).toBe(true);
    expect(tick?.closest('label')?.textContent).toBe('Flight videos, 5.0 GB');
    expect(byId('inspector-row-a')?.textContent).toContain(
      'The app makes a smaller copy of each video in the background. The originals stay in the export.',
    );
    expect(byId('inspector-row-a')?.textContent).not.toContain('do not bring videos');
    act(() => {
      byId('inspector-import')?.click();
    });
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a' }] },
    });
  });

  it('the videos tick taken off leaves them out of the list and of the import', () => {
    openRich();
    act(() => {
      byId('inspector-videos-a')?.click();
    });
    expect(texts('inspector-arrive-a').join(' ')).not.toMatch(/video/i);
    act(() => {
      byId('inspector-import')?.click();
    });
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a', videos: false }] },
    });
  });

  it('the list follows the ticked flights', () => {
    openRich();
    act(() => {
      byId('inspector-flight-f0')?.click();
    });
    expect(texts('inspector-arrive-a')).toEqual([
      '2 point clouds',
      '1 flight line',
      '95 observations',
      '288 pictures: 96 original, 96 annotated, 96 thermal',
      // of the flights still ticked, one has a main camera video
      '1 video',
    ]);
  });

  it('says what is never read, and counts what is left out', () => {
    openRich();
    // the adjusted pictures and the extra camera frames are left out on purpose (D16)
    expect(byId('inspector-never-read')?.textContent).toBe(
      'Never read: flight logs and raw sensor files. Never brought: the adjusted pictures and the extra camera frames, which repeat the originals.',
    );
    expect(byId('inspector-leftout-0')?.textContent).toBe(
      'Left out: 26 points of interest without a snapshot, counted for the whole export',
    );
    // nothing left out, nothing said
    openRich(scan);
    expect(byId('inspector-leftout-0')).toBeNull();
    expect(byId('inspector-never-read')).not.toBeNull();
  });

  it('an export without a flight video says so, and offers no videos tick', () => {
    const first = rich.inspections[0];
    if (!first) throw new Error('fixture');
    openRich({
      ...rich,
      inspections: [{ ...first, videos: { main: 0, thermal: 0, bytes: 0 } }],
    });
    expect(texts('inspector-arrive-a').at(-1)).toBe('No flight video in this export');
    expect(byId('inspector-videos-a')).toBeNull();
  });

  it('shows the description and when each flight was flown', () => {
    openRich();
    expect(byId('inspector-description-a')?.textContent).toBe(
      'Description: North tank, after cleaning',
    );
    expect(byId('inspector-flight-f0')?.parentElement?.textContent).toBe(
      'Flight 1, 27 Nov 2024, 05:16:53 UTC, flown for 1:02',
    );
    expect(byId('inspector-flight-f1')?.parentElement?.textContent).toBe('Flight 2');
  });

  it('an inspection that brings no point cloud says its findings get no location check', () => {
    const first = rich.inspections[0];
    if (!first) throw new Error('fixture');
    const bare: InspectorScan = {
      ...rich,
      inspections: [
        {
          ...first,
          mergedCloud: false,
          flights: first.flights.map((f) => ({ ...f, cloud: false })),
        },
      ],
    };
    openRich(bare);
    expect(byId('inspector-nocloud-a')?.textContent).toBe(
      'No point cloud: observations will have no location check',
    );
    expect(byId('inspector-nocloud-a')?.getAttribute('role')).toBe('note');
    // with a cloud it says nothing
    openRich();
    expect(byId('inspector-nocloud-a')).toBeNull();
  });

  it('shows the name the space will get when the project already has that name', () => {
    openRich(rich, ['first']);
    expect(byId('inspector-row-a')?.querySelector('.fly-insp-name')?.textContent).toBe(
      'First (exp)',
    );
    expect(byId('inspector-renamed-a')?.textContent).toBe(
      'Will be named First (exp): this project already has a space of that name.',
    );
    act(() => {
      byId('inspector-import')?.click();
    });
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a', space: 'First (exp)' }] },
    });
    openRich(rich, []);
    expect(byId('inspector-renamed-a')).toBeNull();
  });

  it('several dropped exports are one list of spaces, each under its folder name', () => {
    const two = mergeMissions([
      {
        path: '/drops/Room A',
        mission: {
          ...mission,
          root: '/drops/Room A',
          exports: [{ path: '/drops/Room A', name: 'First', scan: rich }],
        },
      },
      {
        path: '/drops/Room B',
        mission: {
          ...mission,
          root: '/drops/Room B',
          exports: [
            {
              path: '/drops/Room B',
              name: 'First',
              scan: { ...rich, inspections: rich.inspections.map((i) => ({ ...i, id: 'z' })) },
            },
          ],
        },
      },
    ]);
    openMission(two);
    expect(byId('inspector-chamber-0')?.querySelector('.fly-chamber-name')?.textContent).toBe(
      'Room A',
    );
    expect(byId('inspector-chamber-1')?.querySelector('.fly-chamber-name')?.textContent).toBe(
      'Room B',
    );
    expect(byId('inspector-leftout-1')?.textContent).toContain('26 points of interest');
    act(() => {
      byId('inspector-import')?.click();
    });
    expect(h.importFiles).toHaveBeenCalledWith(['/drops/Room A', '/drops/Room B'], undefined, {
      inspector: {
        inspections: [
          { id: 'a', space: 'Room A' },
          { id: 'z', space: 'Room B' },
        ],
      },
    });
  });

  it('an export and a folder inside it dropped together: one export, and a quiet line per merged folder', () => {
    const exp = {
      ...mission,
      root: '/drops/Room A',
      exports: [{ path: '/drops/Room A', name: 'First', scan: rich }],
    };
    openMission(
      mergeMissions([
        { path: '/drops/Room A', mission: exp },
        {
          path: '/drops/Room A/inspections',
          mission: { ...exp, root: '/drops/Room A/inspections', exportAbove: '/drops/Room A' },
        },
      ]),
    );
    expect(host.ownerDocument.querySelectorAll('[data-testid^="inspector-row-"]')).toHaveLength(1);
    expect(byId('inspector-same-export-0')?.textContent).toBe(
      'inspections belongs to the same export as Room A; it is imported once.',
    );
    expect(byId('inspector-same-export-1')).toBeNull();
  });

  it('a folder picked inside an export says which export was read', () => {
    openMission({
      root: '/exp/inspections',
      exportAbove: '/exp',
      exports: [{ path: '/exp', name: 'First', scan: rich }],
      skipped: { folders: [], files: 0 },
      capped: false,
    });
    expect(byId('inspector-read-from')?.textContent).toBe(
      'Read the export in /exp: the folder you picked is inside it.',
    );
    expect(byId('inspector-none-found')).toBeNull();
    expect(byId('inspector-row-a')).not.toBeNull();
  });

  it('a folder with no export says so, with a hint, and cannot import', () => {
    openMission({ ...mission, exports: [] });
    expect(byId('inspector-none-found')?.textContent).toContain(
      'No Flyability Inspector export found in this folder',
    );
    expect(byId('inspector-list')).toBeNull();
    expect((byId('inspector-import') as HTMLButtonElement).disabled).toBe(true);
  });
});

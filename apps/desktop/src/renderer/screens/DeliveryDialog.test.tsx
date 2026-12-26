// @vitest-environment jsdom
import { inspectionSubject } from '@aio/project/export';
import type { InspectionDeliveryRevision, Issue } from '@aio/schema';
import { assetUrl } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  forPrint,
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { bridge } from '../shell';
import { prepareIssueExport } from '../exports/savedIssues';
import { DeliveryDialog } from './DeliveryDialog';

vi.mock('../exports/savedIssues', () => ({ prepareIssueExport: vi.fn() }));
const unavailable = vi.hoisted(() => ({
  missingPhotos: new Set<string>(),
  missingUrls: new Set<string>(),
}));
vi.mock('../inspectionReview/availability', () => ({
  useInspectionAvailability: () => ({
    checking: false,
    refresh: vi.fn(),
    ...unavailable,
    unavailableVideos: new Set<string>(),
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const key = 'b1bb64c9-cd1f-494c-a89c-89c36af618ba';
const details = {
  reportId: 'INV-1',
  preparedBy: 'Technician',
  reviewedBy: 'Supervisor',
  approvedBy: 'Lead',
  reason: 'Initial issue',
};
const revision: InspectionDeliveryRevision = {
  ...details,
  key,
  issuedAt: '2026-11-02T10:00:00Z',
  state: 'current',
  revision: 1,
  spaceIds: ['tank-a'],
  issueIds: ['fly-1'],
  files: ['INV-1-R1.pdf', 'INV-1-R1-register.pdf', 'INV-1-R1.csv'],
  exceptions: ['F01 · No flight video'],
};
const manifest = spacesManifest();
function findings() {
  const items = spacesIssues();
  const [a, b] = items;
  if (!a || !b) throw new Error('fixture');
  a.status = 'approved';
  b.status = 'closed';
  b.severity = 2;
  a.sightings = forPrint(a).sightings;
  b.sightings = forPrint(b).sightings;
  b.inspectionReview = { classification: 'confirmed' };
  a.inspectionReview = {
    classification: 'confirmed',
    decisions: [
      {
        kind: 'video',
        outcome: 'deferred',
        reason: 'Video unavailable at the time of review',
        subject: inspectionSubject(a, 'video'),
        at: revision.issuedAt,
      },
    ],
  };
  return items;
}
let root: Root;
let host: HTMLElement;
const sent: { channel: string; request: unknown }[] = [];
const requests = (name: string) =>
  sent.filter((s) => s.channel === 'delivery:' + name).map((s) => s.request);
let records: InspectionDeliveryRevision[];
let missing: string[];
const read = (name: string) => {
  const el = document.querySelector<HTMLInputElement>('[data-testid="delivery-' + name + '"]');
  if (!el) throw new Error('No delivery-' + name);
  return el;
};
const click = async (name: string) => {
  await act(async () => {
    read(name).click();
    await Promise.resolve();
  });
};
const type = (name: string, value: string) => {
  act(() => {
    const el = read(name);
    Reflect.set(Object.getPrototypeOf(el) as object, 'value', value, el);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
    );
  });
};
const fill = () => {
  for (const [name, value] of Object.entries(details)) type(name, value);
};
const open = async (issues: Issue[] = findings()) => {
  await act(async () => {
    root.render(
      <DeliveryDialog
        projectId="tanks"
        manifest={manifest}
        issues={issues}
        scope="tank-a"
        onClose={vi.fn()}
      />,
    );
    await Promise.resolve();
  });
};
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  sent.length = 0;
  records = [];
  missing = [];
  unavailable.missingPhotos.clear();
  unavailable.missingUrls.clear();
  vi.mocked(prepareIssueExport).mockResolvedValue({ ok: true, value: 'a'.repeat(64) });
  vi.spyOn(bridge, 'call').mockImplementation((channel: string, request: unknown) => {
    sent.push({ channel, request });
    const result: Record<string, unknown> = {
      'delivery:list': { revisions: records },
      'delivery:issue': { revision },
      'delivery:preview': {
        files: [{ path: 'report/INV-1-R1.pdf', bytes: 1024 }],
        omitted: ['Video excluded'],
        missing,
        token: 'b'.repeat(64),
      },
      'delivery:export': { canceled: false, path: 'out.aio', bytes: 1024 },
      'delivery:save': { canceled: false, path: 'saved.pdf', bytes: 123 },
    };
    return Promise.resolve({ ok: true, value: { ok: true, ...(result[channel] as object) } });
  });
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  vi.restoreAllMocks();
});

describe('Prepare delivery', () => {
  it('starts from the register scope, keeps draft findings out and confirms the reviewed scope before issuing', async () => {
    await open();
    expect(read('room-tank-a').checked).toBe(true);
    expect(read('room-tank-b').checked).toBe(false);
    expect(read('finding-fly-1').checked).toBe(true);
    expect(document.querySelector('[data-testid="delivery-finding-fly-3"]')).toBeNull();
    expect(read('panel').textContent).toContain('Video unavailable at the time of review');
    fill();
    expect(read('issue').disabled).toBe(true);
    await click('confirm-issue');
    await click('room-tank-b');
    expect(read('confirm-issue').checked).toBe(false);
    expect(read('finding-fly-2').checked).toBe(true);
    expect(read('issue').disabled).toBe(true);
    await click('room-tank-b');
    await click('confirm-issue');
    await click('issue');
    expect(prepareIssueExport).toHaveBeenCalledWith('tanks', ['fly-1']);
    expect(requests('issue')).toEqual([
      {
        ...details,
        projectId: 'tanks',
        issueRevision: 'a'.repeat(64),
        spaceIds: ['tank-a'],
        issueIds: ['fly-1'],
      },
    ]);
    expect(read('revision').value).toBe(key);
    await click('save-0');
    expect(requests('save')).toEqual([{ projectId: 'tanks', key, file: revision.files[0] }]);
    await click('new');
    expect(read('reportId').value).toBe('INV-1');
    expect(read('reason').value).toBe('');
    expect(read('confirm-issue').checked).toBe(false);
  });

  it('rechecks confirmation after bulk selection and continues numbering the same report ID regardless of case', async () => {
    records = [{ ...revision, reportId: 'inv-1' }];
    await open();
    fill();
    expect(read('panel').textContent).toContain('Next revision 2');
    await click('confirm-issue');
    await click('clear');
    await click('select-all');
    expect(read('confirm-issue').checked).toBe(false);
    expect(read('issue').disabled).toBe(true);
  });

  it.each([
    ['snap-1', true],
    ['snap-1-thermal', false],
  ] as const)('checks whether unavailable %s is actually printed', async (photo, blocked) => {
    const issues = findings();
    const a = issues[0];
    if (!a?.inspectionReview) throw new Error('fixture');
    a.inspectionReview.photos = [{ layer: 'photos-a', photo: 'snap-1' }];
    unavailable.missingPhotos.add(a.id);
    unavailable.missingUrls.add(assetUrl(manifest.id, { path: 'photos/' + photo + '.jpg' }));
    await open(issues);
    fill();
    await click('confirm-issue');
    expect(read('issue').disabled).toBe(blocked);
  });

  it('blocks a failed save without sending a request and leaves the operator a retry', async () => {
    vi.mocked(prepareIssueExport).mockResolvedValue({ ok: false, error: 'Disk full' });
    await open();
    fill();
    await click('confirm-issue');
    await click('issue');
    expect(read('error').textContent).toContain('Disk full');
    expect(requests('issue')).toHaveLength(0);
    expect(read('issue').disabled).toBe(false);
  });

  it('invalidates the preview after an option changes and never previews the passphrase', async () => {
    records = [revision];
    await open();
    type('revision', key);
    await click('videos');
    await click('encrypted');
    type('passphrase', 'sample123');
    type('confirm', 'sample123');
    await click('preview');
    expect(read('files').textContent).toContain('report/INV-1-R1.pdf');
    expect(read('panel').textContent).toContain('Video excluded');
    expect(requests('preview')[0]).toMatchObject({
      key,
      options: { videos: false, encrypted: true },
    });
    expect(JSON.stringify(requests('preview'))).not.toContain('sample123');
    await click('photos');
    expect(read('export').disabled).toBe(true);
    await click('preview');
    await click('export');
    expect(requests('export')).toHaveLength(1);
    expect(requests('export')[0]).toMatchObject({
      key,
      passphrase: 'sample123',
      token: 'b'.repeat(64),
      options: { photos: false },
    });
    expect(read('status').textContent).toContain('out.aio');
  });

  it('shows missing files separately and prevents delivery of incomplete, stale or superseded revisions', async () => {
    missing = ['Missing photo F01'];
    records = [
      revision,
      { ...revision, state: 'stale', key: 'old' },
      { ...revision, state: 'superseded', key: 'prior' },
    ];
    await open();
    type('revision', key);
    await click('preview');
    expect(read('panel').textContent).toContain('Missing photo F01');
    expect(read('export').disabled).toBe(true);
    for (const id of ['old', 'prior']) {
      type('revision', id);
      expect(document.querySelector('[data-testid="delivery-preview"]')).toBeNull();
      expect(document.querySelector('[data-testid="delivery-export"]')).toBeNull();
    }
  });
});

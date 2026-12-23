// @vitest-environment jsdom
import { issueEditor } from '@aio/annotate';
import { emptyMeasurements, type SurveyMeasurement } from '@aio/schema';
import { useWorkspace, workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { bridge } from '../shell';
import { measureStore } from '../survey/measureStore';
import { InspectionEvidence } from './InspectionEvidence';
import { lightbox } from './state';

const missingUrls = new Set<string>();
// The background file probe needs Electron. Use real workspace, survey and undo state.
vi.mock('../inspectionReview/availability', () => ({
  useInspectionAvailability: () => ({
    checking: false,
    missingPhotos: new Set(),
    missingUrls,
    unavailableVideos: new Set(['fly-1']),
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const saved = (id: string, space: string): SurveyMeasurement => ({
  id,
  space,
  family: 'line',
  tool: 'distance',
  label: id,
  scope: { kind: 'site' },
  points: [
    [0, 0, 0],
    [3, 4, 0],
  ],
  items: [],
  results: [],
  createdAt: '2026-11-01T08:15:30Z',
});
const fixture = measureStore.getState();
let host: HTMLDivElement;
let root: Root;

function Card({ id, readOnly }: { id: string; readOnly: boolean }) {
  const issue = useWorkspace((s) => s.issues.find((i) => i.id === id));
  return issue ? (
    <InspectionEvidence
      issue={issue}
      readOnly={readOnly}
      color="red"
      Preview={({ ev }) => <span>{ev.photo}</span>}
    />
  ) : null;
}
const show = (id = 'fly-1', readOnly = false) => {
  act(() => {
    root.render(<Card id={id} readOnly={readOnly} />);
  });
};
const current = () => workspace.getState().issues.find((i) => i.id === 'fly-1')?.inspectionReview;
function get(testId: string, within: ParentNode = host) {
  const el = within.querySelector<HTMLElement>('[data-testid="' + testId + '"]');
  if (!el) throw new Error('Missing ' + testId);
  return el;
}
function clickPicture(photo: string, control: 'lead' | 'include') {
  const row = host.querySelector('[data-photo="' + photo + '"]');
  if (!row) throw new Error('Missing ' + photo);
  act(() => {
    get('inspection-' + control, row).click();
  });
}
function actionInput() {
  const input = get('inspection-action');
  if (!(input instanceof HTMLTextAreaElement)) throw new Error('Missing action field');
  return input;
}
function changeAction(value: string) {
  const action = actionInput();
  act(() => {
    action.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
      action,
      value,
    );
    action.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return action;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const issues = spacesIssues();
  const issue = issues[0];
  const manifest = spacesManifest();
  const layer = manifest.layers.find((l) => l.kind === 'photos');
  if (!issue?.external || !layer) throw new Error('Missing inspection');
  issue.external.video = { layer: 'v', t: 65.25 };
  issue.external.snapshots.push('later');
  issue.sightings.push({
    on: 'image',
    layer: layer.id,
    photo: 'later',
    geom: { type: 'point', x: 2, y: 3 },
  });
  layer.items.push({
    id: 'later',
    takenAt: '2026-11-01T08:20:00Z',
    src: { path: 'photos/later.jpg' },
  });
  issue.inspectionReview = {
    decisions: [
      {
        kind: 'video',
        outcome: 'deferred',
        reason: 'Check flight log',
        subject: 'clip',
        at: '2026-11-03T00:00:00Z',
      },
    ],
  };
  workspace.getState().openProject({ id: 'p', root: '/p', manifest }, issues);
  const file = {
    ...emptyMeasurements(),
    measurements: [
      saved('seam', 'tank-a'),
      saved('other', 'tank-b'),
      { ...saved('orphan', 'tank-a'), source: { layer: 'gone' } },
      { ...saved('wrong-layer', 'tank-a'), source: { layer: 'cloud-b' } },
    ],
  };
  measureStore.setState({
    projectId: 'p',
    status: 'ready',
    savedText: JSON.stringify(file),
    file: { ...file, measurements: [...file.measurements, saved('unsaved', 'tank-a')] },
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  missingUrls.clear();
  vi.restoreAllMocks();
  workspace.getState().closeProject();
  measureStore.setState(fixture);
  lightbox.setState({ state: null });
});

describe('inspection evidence in the card', () => {
  it('previews a fallback for a missing lead without rewriting the selection', () => {
    missingUrls.add('aio://project/p/photos/snap-1.jpg');
    show();
    expect(get('issue-card-photo').parentElement?.dataset.photo).toBe('snap-1-annotated');
    expect(host.textContent).toMatch(/lead picture unavailable/i);
    expect(current()?.photos).toBeUndefined();
    act(() => {
      get('issue-card-photo').click();
    });
    expect(lightbox.getState().state?.index).toBe(1);
  });
  it('changes the lead, opens the correct original sighting and restores defaults independently of decisions', () => {
    show();
    clickPicture('snap-1-thermal', 'lead');
    expect(current()?.photos?.map((p) => p.photo)).toEqual([
      'snap-1-thermal',
      'snap-1',
      'snap-1-annotated',
    ]);
    act(() => {
      get('issue-card-photo').click();
    });
    expect(lightbox.getState().state?.index).toBe(2);
    clickPicture('snap-1-annotated', 'include');
    clickPicture('later', 'include');
    expect(current()?.photos?.map((p) => p.photo)).toEqual(['snap-1-thermal', 'snap-1', 'later']);
    act(() => {
      get('inspection-defaults').click();
    });
    expect(current()?.photos).toBeUndefined();
    expect(current()?.decisions?.[0]?.reason).toBe('Check flight log');
    act(() => {
      issueEditor.undo();
    });
    expect(current()?.photos?.[0]?.photo).toBe('snap-1-thermal');
  });

  it('retains an in-progress action on navigation and shows the current value after undo', () => {
    show();
    changeAction('Recheck the plate');
    show('fly-3');
    expect(current()?.action).toBe('Recheck the plate');
    expect(actionInput().value).toBe('');
    show();
    expect(actionInput().value).toBe('Recheck the plate');
    act(() => {
      issueEditor.undo();
    });
    expect(actionInput().value).toBe('');
    expect(current()?.decisions?.[0]?.kind).toBe('video');
  });

  it('offers only saved measurements from this space and keeps a removed link visible until cleared', () => {
    show();
    const select = get('inspection-measurement');
    if (!(select instanceof HTMLSelectElement)) throw new Error('Missing measurement selector');
    expect([...select.options].map((o) => o.value)).toEqual(['', 'seam']);
    act(() => {
      select.value = 'seam';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(current()?.measurementId).toBe('seam');
    act(() => {
      measureStore.setState({ savedText: JSON.stringify(emptyMeasurements()) });
    });
    expect(select.value).toBe('seam');
    expect(select.selectedOptions[0]?.textContent).toMatch(/unavailable/i);
    act(() => {
      select.value = '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(current()?.measurementId).toBeUndefined();
  });

  it('can open in Issues before the scene loads the survey file', async () => {
    measureStore.setState({ projectId: null, status: 'idle' });
    vi.spyOn(bridge, 'call').mockImplementation((channel) =>
      Promise.resolve(
        channel === 'survey:readMeasurements'
          ? {
              ok: true,
              value: {
                ok: true,
                readOnly: false,
                file: { ...emptyMeasurements(), measurements: [saved('first', 'tank-a')] },
              },
            }
          : { ok: false, error: 'No other survey files' },
      ),
    );
    await act(async () => {
      root.render(<Card id="fly-1" readOnly={false} />);
      await Promise.resolve();
    });
    expect(get('inspection-measurement').textContent).toContain('first');
  });

  it('an unavailable explicit lead stays visible until another picture is chosen', () => {
    const ws = workspace.getState();
    const issues = ws.issues.map((i) =>
      i.id === 'fly-1'
        ? { ...i, inspectionReview: { photos: [{ layer: 'photos-a', photo: 'removed' }] } }
        : i,
    );
    workspace.setState({ issues });
    show();
    expect(get('issue-card-photo').parentElement?.dataset.photo).toBe('snap-1');
    expect(host.querySelector('[data-photo="removed"]')?.textContent).toMatch(/unavailable/i);
    expect(current()?.photos?.map((p) => p.photo)).toEqual(['removed']);
    clickPicture('later', 'lead');
    expect(current()?.photos?.map((p) => p.photo)).toEqual(['later', 'removed']);
    clickPicture('removed', 'include');
    expect(current()?.photos?.map((p) => p.photo)).toEqual(['later']);
    expect(host.textContent).toContain('08:20:00 UTC');
    expect(get('issue-card-flight').textContent).toContain('08:15:30 UTC');
  });

  it('keeps flight provenance on a picture-free finding', () => {
    show('fly-2', true);
    expect(get('issue-card-flight').textContent).toMatch(/Flight/);
    expect(host.querySelector('.ic-photo')).toBeNull();
  });

  it('shows the source flight, exact video offset and action without exposing edit controls in a package', () => {
    show();
    const action = changeAction('Inspect again');
    act(() => {
      action.blur();
    });
    show('fly-1', true);
    expect(host.textContent).toContain('Flight 1, 1 Nov 2026, 08:15:30 UTC');
    expect(host.textContent).toContain('1:05.25');
    expect(host.textContent).toContain('Inspect again');
    expect(
      host.querySelector(
        'select,textarea,input,[data-testid="inspection-lead"],[data-testid="inspection-defaults"]',
      ),
    ).toBeNull();
    expect(host.querySelectorAll('.ic-ev .ic-photo')).toHaveLength(4);
    act(() => {
      get('issue-card-photo').click();
    });
    expect(lightbox.getState().state).toMatchObject({ issueId: 'fly-1', index: 0 });
  });
});

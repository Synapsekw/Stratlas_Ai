// @vitest-environment jsdom
import { issueEditor } from '@aio/annotate';
import type { EngineStage } from '@aio/engine';
import { emptyMeasurements, type SurveyMeasurement } from '@aio/schema';
import type * as Video from '@aio/video';
import { useWorkspace, workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { bridge, shell } from '../shell';
import { setActiveSpace } from '../spaces/activeSpace';
import { measureStore } from '../survey/measureStore';
import { requestFindingMeasure, saveAndLink, useFindingMeasureRequest } from './findingMeasureTool';
import { InspectionEvidence } from './InspectionEvidence';
import { lightbox } from './state';

const missingUrls = new Set<string>();
// There is no WebGL camera in this test of the register-to-scene handoff.
vi.mock('@aio/video', async (original) => ({
  ...(await original<typeof Video>()),
  setCameraMode: vi.fn(),
}));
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
  it.each([true, false])(
    'checks scan visibility after entering the requested room (visible: %s)',
    (visible) => {
      const screen = shell.getState().screen;
      const stage = { tool: 'select' } as EngineStage;
      function SceneRequest() {
        useFindingMeasureRequest(stage);
        return null;
      }
      try {
        shell.setState({ screen: 'issues' });
        setActiveSpace('p', 'tank-b');
        // The register switched rooms while Scene was unmounted. Its prior scope still hides B.
        workspace.getState().setLayerVisible('cloud-b', false);
        const file = emptyMeasurements();
        measureStore.setState({ space: null, file, savedText: JSON.stringify(file) });
        requestFindingMeasure('fly-2', 'distance');
        expect(shell.getState().screen).toBe('scene');
        act(() => {
          root.render(<SceneRequest />);
        });
        expect(measureStore.getState().tool).toBeNull();
        act(() => {
          workspace.getState().setLayerVisible('cloud-b', visible);
          measureStore.setState({ space: 'tank-b' });
        });
        expect(measureStore.getState().tool?.tool).toBe(visible ? 'distance' : undefined);
      } finally {
        shell.setState({ screen });
        setActiveSpace('p', 'tank-a');
      }
    },
  );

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

  it('pairs by layer and picture, keeps the pair on reorder and never inherits it on a new measurement', () => {
    show();
    const choose = (testId: string, value: string) => {
      const select = get(testId);
      if (!(select instanceof HTMLSelectElement)) throw new Error('missing selector');
      act(() => {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    choose('inspection-measurement', 'seam');
    const select = get('inspection-measurement-photo') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(select.options).toHaveLength(4);
    const value = JSON.stringify(['photos-a', 'snap-1-annotated']);
    choose('inspection-measurement-photo', value);
    expect(current()?.measurementPhoto).toEqual({ layer: 'photos-a', photo: 'snap-1-annotated' });
    clickPicture('snap-1-thermal', 'lead');
    expect(select.value).toBe(value);
    expect(select.selectedOptions[0]?.textContent).toMatch(/3.*Inspector copy/i);
    clickPicture('snap-1-annotated', 'include');
    expect(current()?.measurementPhoto).toBeUndefined();
    expect(current()?.measurementId).toBe('seam');
    act(() => {
      issueEditor.undo();
    });
    expect(current()?.measurementPhoto?.photo).toBe('snap-1-annotated');
    show('fly-1', true);
    expect(host.textContent).toMatch(/3.*Inspector copy/i);
    expect(host.querySelector('select')).toBeNull();
    show();
    choose('inspection-measurement', '');
    expect(current()?.measurementPhoto).toBeUndefined();
  });
  it('does not substitute a missing measurement picture with the displayed fallback', () => {
    const { issues } = workspace.getState();
    workspace.setState({
      issues: issues.map((i) =>
        i.id === 'fly-1'
          ? {
              ...i,
              inspectionReview: {
                measurementId: 'seam',
                measurementPhoto: { layer: 'photos-a', photo: 'snap-1' },
              },
            }
          : i,
      ),
    });
    missingUrls.add('aio://project/p/photos/snap-1.jpg');
    show();
    const choice = get('inspection-measurement-photo') as HTMLSelectElement;
    expect(choice.selectedOptions[0]?.textContent).toMatch(/unavailable/i);
    expect(current()?.measurementPhoto?.photo).toBe('snap-1');
    act(() => {
      choice.value = '';
      choice.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(current()?.measurementId).toBe('seam');
    expect(current()?.measurementPhoto).toBeUndefined();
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

  it('preserves the old picture if saving fails and ignores a late link after a new choice', async () => {
    const old = {
      measurementId: 'seam',
      measurementPhoto: { layer: 'photos-a', photo: 'snap-1' },
    };
    expect(issueEditor.update('fly-1', { inspectionReview: old }).ok).toBe(true);
    const request = {
      projectId: 'p',
      seq: workspace.getState().openSeq,
      room: 'tank-a',
      issueId: 'fly-1',
      previous: old.measurementId,
      task: 'distance' as const,
    };
    const fresh = saved('unsaved', 'tank-a');
    measureStore.setState({ autosave: false });
    const write = vi.spyOn(bridge, 'call').mockResolvedValue({ ok: false, error: 'Disk full' });
    await saveAndLink(request, fresh);
    expect(write).toHaveBeenCalledOnce();
    expect(current()).toEqual(old);
    write.mockResolvedValue({ ok: true, value: { ok: true } });
    const saving = saveAndLink(request, fresh);
    expect(issueEditor.update('fly-1', { inspectionReview: {} }).ok).toBe(true);
    await saving;
    expect(current()?.measurementId).toBeUndefined();
    measureStore.setState({ autosave: true });
    await saveAndLink({ ...request, previous: undefined }, fresh);
    expect(current()?.measurementId).toBe('unsaved');
    expect(current()?.measurementPhoto).toBeUndefined();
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

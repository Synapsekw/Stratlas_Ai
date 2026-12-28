// @vitest-environment jsdom
/**
 * The issue card of a finding in a space: it names the space, gives the place in the space's own
 * frame (never a grid position or a latitude), says the flight and the capture time, and shows
 * every picture of the finding, the thermal one with the others.
 */
import type * as Annotate from '@aio/annotate';
import { t, TIP_DELAY_MS } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleIssues, sampleManifest } from '../../../../../packages/project/src/export/fixtures';
import {
  SHORTENED_THERMAL,
  shortenedThermal,
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { IssueCard } from './IssueCard';
import { setActiveSpace } from '../spaces/activeSpace';
import { videoDock } from '../workspace/video/videoDockStore';
import { clearIssueEditing } from './state';
import { workbench } from '../workspace/workbench/workbenchStore';

vi.mock('@aio/annotate', async (importOriginal) => ({
  ...(await importOriginal<typeof Annotate>()),
  IssueDetail: () => <div data-testid="issue-detail" />,
  useAnnotateReadOnly: () => true,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | undefined;
beforeEach(() => {
  setActiveSpace('p', 'tank-a');
  host = document.createElement('div');
  document.body.append(host);
  Element.prototype.scrollTo = () => undefined;
  // jsdom decodes no image: the pictures stay in their loading state
  HTMLImageElement.prototype.decode = () => new Promise<void>(() => undefined);
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  workspace.setState({ project: null, issues: [] });
  clearIssueEditing();
});

const show = (manifest: object, issues: readonly { id: string }[], issueId: string) => {
  workspace.setState({
    project: { id: 'p', root: '/p', manifest } as never,
    issues: issues as never,
  });
  root = createRoot(host);
  act(() => root?.render(<IssueCard issueId={issueId} place="issues" />));
};
const q = (testId: string) => host.querySelector(`[data-testid="${testId}"]`);

describe('the card of a finding in a space', () => {
  it('keeps exactly one decision for the visible record while stepping between findings', () => {
    const [first, , third] = spacesIssues();
    if (!first || !third) throw new Error('fixture');
    third.inspectionReview = { classification: 'reference' };
    show(spacesManifest(), [first, third], first.id);
    for (const issue of [third, first, third]) {
      act(() => root?.render(<IssueCard issueId={issue.id} place="issues" />));
      expect(host.querySelectorAll('[data-testid="inspection-classification"]')).toHaveLength(1);
      expect(q('record-kind')?.textContent).toBe(
        issue === third ? t('inspection.reference') : t('inspection.observation'),
      );
    }
  });

  it('shows a human finding measurement link beside its ordinary photo evidence only once', () => {
    const [issue] = spacesIssues();
    if (!issue) throw new Error('fixture');
    delete issue.external;
    issue.source = 'human';
    issue.inspectionReview = {
      measurementId: 'm1',
      measurementPhoto: { layer: 'photos-a', photo: 'snap-1-thermal' },
    };
    show(spacesManifest(), [issue], issue.id);
    expect(host.querySelectorAll('[data-testid="issue-card-photo"]')).toHaveLength(1);
    expect(host.textContent).toContain('Saved measurement');
    expect(host.textContent).toContain('Measurement picture');
  });
  it.each(['new', 'imported'])(
    'Jump to restores the marked camera and frame for %s findings',
    (kind) => {
      const manifest = spacesManifest();
      manifest.layers.push({
        kind: 'video',
        id: 'thermal',
        name: 'Thermal',
        visible: true,
        space: 'tank-a',
        src: { path: 'video/thermal.mp4' },
        flight: { src: { path: 'flights/thermal.json' }, startUtcMs: 50_000 },
        lens: { model: 'ftheta', hfovDeg: 114, aspect: 4 / 3 },
        offsetMs: -1_500,
      });
      const [issue] = spacesIssues();
      if (!issue) throw new Error('Missing fixture issue');
      if (kind === 'new') {
        delete issue.external;
        issue.source = 'human';
        issue.sightings = [];
      }
      issue.sightings = [
        ...issue.sightings,
        {
          on: 'video',
          layer: 'thermal',
          track: [{ t: 5.125, geom: { type: 'box', x: 10, y: 20, w: 15, h: 10 } }],
        },
      ];
      workspace.getState().openProject({ id: 'p', root: '/p', manifest }, [issue]);
      workspace.getState().setLayerVisible('thermal', false);
      workspace.getState().play();
      videoDock.getState().popOut('p');
      videoDock.getState().close('p');
      root = createRoot(host);
      act(() => root?.render(<IssueCard issueId={issue.id} place="issues" />));
      const jump = host.querySelector<HTMLButtonElement>('.ic-video button');
      expect(jump?.textContent).toContain('Thermal');
      act(() => jump?.click());
      expect(workspace.getState()).toMatchObject({
        activeClip: 'thermal',
        playing: false,
        nowMs: 53_625,
      });
      expect(workspace.getState().hidden.thermal).toBeFalsy();
      expect(videoDock.getState().byProject.p).toBe('floating');
    },
  );

  it('offers the recorded photo view after a pan and uses it for Fly to the issue', () => {
    const manifest = spacesManifest();
    const photo = manifest.layers.find((l) => l.kind === 'photos')?.items[0];
    if (!photo) throw new Error('missing fixture photo');
    photo.pos = [4.5, 0, -2.25];
    workspace.getState().openProject({ id: 'p', root: '/p', manifest }, spacesIssues());
    root = createRoot(host);
    act(() => root?.render(<IssueCard issueId="fly-1" place="scene" />));
    const fly = host.querySelector<HTMLButtonElement>(`[aria-label="${t('card.flyTo')}"]`);
    act(() => fly?.click());
    const target = workspace.getState().camera?.target;
    expect(target).toMatchObject({ p: [1.5, 4, -2.25], dir: [3, -4, 0], distance: 5 });
    const button = host.querySelector<HTMLButtonElement>('[data-testid="issue-photo-position"]');
    expect(button?.textContent).toMatch(/photo position/i);
    act(() => {
      workspace.getState().flyTo({ kind: 'point', p: [17, -8, 24] });
    });
    act(() => button?.click());
    expect(workspace.getState().camera?.target).toEqual(target);
  });

  it('keeps photo evidence available but disables a 3D flight for an unplaced finding', () => {
    workspace
      .getState()
      .openProject({ id: 'p', root: '/p', manifest: spacesManifest() }, spacesIssues());
    root = createRoot(host);
    act(() => root?.render(<IssueCard issueId="fly-3" place="scene" />));
    expect(q('issue-card-photo')).not.toBeNull();
    expect(q('issue-photo-position')).toBeNull();
    expect(
      host.querySelector<HTMLButtonElement>(`[aria-label="${t('card.flyTo')}"]`)?.disabled,
    ).toBe(true);
    expect(host.textContent).toMatch(/no 3D position/i);
  });

  it('walks the scene’s active space in code order and drops a card left behind', () => {
    workspace
      .getState()
      .openProject({ id: 'p', root: '/p', manifest: spacesManifest() }, spacesIssues());
    root = createRoot(host);
    act(() => root?.render(<IssueCard issueId="fly-1" place="scene" />));
    const next = host.querySelector<HTMLButtonElement>(`[aria-label="${t('card.next')}"]`);
    act(() => next?.click());
    expect(workspace.getState().selection).toEqual({ kind: 'issue', id: 'fly-3' });
    expect(q('issue-card-pos')?.textContent).toBe(t('card.position', { index: 1, total: 2 }));
    act(() => {
      setActiveSpace('p', 'tank-b');
    });
    expect(q('issue-card')).toBeNull();
  });

  it('keeps the code in view and follows the chosen section when stepping through photos', () => {
    const issues = spacesIssues();
    show(spacesManifest(), issues, 'fly-1');
    const header = () => host.querySelector('.ic-h h2')?.textContent;
    expect(header()).toBe(issues.find((i) => i.id === 'fly-1')?.code);
    expect(q('finding-jump-edit')).toBeNull();
    expect(q('finding-jump-measure')).toBeNull();
    const photos = q('finding-jump-photos') as HTMLButtonElement;
    expect(photos).toBeTruthy();
    const scroll = vi.fn();
    const body = host.querySelector<HTMLElement>('.ic-body');
    if (!body) throw Error('Missing body');
    body.scrollTo = scroll;
    act(() => {
      photos.click();
    });
    expect(scroll).toHaveBeenCalledOnce();
    act(() => root?.render(<IssueCard issueId="fly-3" place="issues" />));
    expect(header()).toBe(issues.find((i) => i.id === 'fly-3')?.code);
    expect(scroll).toHaveBeenCalledTimes(2);
    // The old keyed photo section was removed. Keep the app's focus recovery
    // from jumping back to the first control at the top of the card.
    expect(document.activeElement).toBe(host.querySelector('.ic-ev'));
    act(() => {
      (q('finding-jump-review') as HTMLButtonElement).click();
    });
    expect(scroll).toHaveBeenLastCalledWith({ top: 0 });
  });

  it('shows the finding in Selection when returning from Issues with Measure in front', () => {
    show(spacesManifest(), spacesIssues(), 'fly-1');
    const bench = workbench.getState();
    try {
      bench.open('measure');
      expect(workbench.getState().front).toBe('measure');
      const button = host.querySelector<HTMLButtonElement>(
        `[aria-label="${t('card.showInScene')}"]`,
      );
      act(() => {
        button?.click();
      });
      expect(workbench.getState().front).toBe('selection');
    } finally {
      bench.reset();
    }
  });

  it('names the space', () => {
    show(spacesManifest(), spacesIssues(), 'fly-1');
    const space = q('issue-card-space');
    expect(space?.querySelector('dt')?.textContent).toBe(t('fly.space.menu'));
    expect(space?.querySelector('dd')?.textContent).toBe('Tank A');
  });

  it('gives the place in the local frame of the space, never a grid position', () => {
    setActiveSpace('p', 'tank-b');
    show(spacesManifest(), spacesIssues(), 'fly-2');
    const place = q('issue-card-place');
    expect(place?.querySelector('dt')?.textContent).toBe(
      t('fly.local.frameOf', { space: 'Tank B' }),
    );
    // read against tank B's own origin, as its point cloud's coordinates
    expect(place?.querySelector('dd')?.textContent).toBe('X 11.00  Y 23.00  Z 7.00');
    expect(host.textContent).not.toMatch(/EPSG|UTM|\bE \d/);
  });

  it('says the flight and when the finding was taken', () => {
    show(spacesManifest(), spacesIssues(), 'fly-1');
    expect(q('issue-card-flight')?.textContent).toBe('Flight 1, 1 Nov 2026, 08:15:30 UTC');
  });

  it('has no flight line and no place for a finding without them', () => {
    show(spacesManifest(), spacesIssues(), 'fly-3');
    expect(q('issue-card-flight')).toBeNull();
    expect(q('issue-card-place')).toBeNull();
    expect(q('issue-card-space')?.querySelector('dd')?.textContent).toBe('Tank A');
  });

  it('shows the thermal picture with the original and the annotated one', () => {
    show(spacesManifest(), spacesIssues(), 'fly-1');
    const photos = [...host.querySelectorAll('.ic-ev .ic-photo')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(photos).toEqual(
      ['snap-1', 'snap-1-annotated', 'snap-1-thermal'].map((photo) =>
        t('card.openPhoto', { photo }),
      ),
    );
  });

  it('keeps long photo identifiers in the details and pairs the two short captions', () => {
    const id = 'abdc9cc7-df83-4fa0-a0c4-d484f5ce5038';
    const replace = (value: object) => JSON.stringify(value).replaceAll('snap-1', id);
    show(
      JSON.parse(replace(spacesManifest())) as object,
      JSON.parse(replace(spacesIssues())) as { id: string }[],
      'fly-1',
    );
    const photos = [...host.querySelectorAll<HTMLButtonElement>('.ic-ev .ic-photo')];
    expect(photos.map((p) => p.querySelector('.ic-cap')?.textContent)).toEqual([
      'Original 1 · 1/3',
      'Inspector copy 1',
      'Thermal',
    ]);
    const marked = photos[1];
    if (!marked) throw new Error('Missing marked picture');
    vi.useFakeTimers();
    try {
      act(() => {
        marked.dispatchEvent(
          new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
        );
      });
      act(() => {
        vi.advanceTimersByTime(TIP_DELAY_MS);
      });
      const tip = document.body.querySelector('[role="tooltip"]');
      expect(tip?.textContent).toContain(id);
      expect(marked.getAttribute('aria-describedby')).toBe(tip?.id);
    } finally {
      vi.useRealTimers();
    }
    expect(photos[1]?.getAttribute('aria-label')).toContain('Inspector copy 1');
  });

  it('captions the thermal picture Thermal, the other pictures by their names', () => {
    show(spacesManifest(), spacesIssues(), 'fly-1');
    const captions = [...host.querySelectorAll('.ic-ev .ic-photo .ic-cap')].map(
      (c) => c.textContent,
    );
    expect(captions).toEqual(['snap-1 · 1/3', 'snap-1-annotated', t('fly.card.thermal')]);
    expect(t('fly.card.thermal')).toBe('Thermal');
  });

  it('captions a thermal picture that leads the card Thermal as well', () => {
    const [f1] = spacesIssues();
    if (!f1) throw new Error('fixture');
    const only = {
      ...f1,
      sightings: f1.sightings.filter((s) => s.on !== 'image' || s.photo === 'snap-1-thermal'),
    };
    show(spacesManifest(), [only], 'fly-1');
    const lead = host.querySelector('[data-testid="issue-card-photo"] .ic-cap');
    expect(lead?.textContent).toBe(t('fly.card.thermal'));
  });

  it('captions a thermal picture Thermal when its id was shortened and no longer says so', () => {
    const { manifest, issues } = shortenedThermal();
    show(manifest, issues, 'fly-1');
    const captions = [...host.querySelectorAll('.ic-ev .ic-photo .ic-cap')].map(
      (c) => c.textContent,
    );
    expect(captions).toEqual(['snap-1 · 1/3', 'snap-1-annotated', t('fly.card.thermal')]);
    expect(captions.join(' ')).not.toContain(SHORTENED_THERMAL);
  });
});

describe('the card of an issue in a project without spaces', () => {
  it('has no space row and keeps its grid position', () => {
    show(sampleManifest(), sampleIssues(), 'i-glass');
    expect(q('issue-card-space')).toBeNull();
    expect(q('issue-card-flight')).toBeNull();
    const place = q('issue-card-place');
    expect(place?.querySelector('dt')?.textContent).toBe('UTM 39N');
    expect(place?.querySelector('dd')?.textContent).toMatch(/^E [\d\s.]+N [\d\s.]+EL 102\.00 m$/);
  });
});

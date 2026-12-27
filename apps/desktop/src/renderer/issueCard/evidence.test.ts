// @vitest-environment jsdom
import type { Issue, ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shell } from '../shell';
import { setActiveSpace } from '../spaces/activeSpace';
import { setSpaceBusyProbe, switchSpace } from '../spaces/switchGuard';
import { stagePrefs } from '../workspace/stagePrefs';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { focusIssue } from '@aio/annotate';

(window as unknown as { aio: object }).aio = { on: () => () => undefined };
const { closeEvidence, evidence, openEvidence, startEvidenceSplit, stepEvidence } =
  await import('./evidence');

const manifest = {
  schema: 'aio.project/1',
  id: 'p',
  name: 'P',
  crs: { epsg: 32639 },
  origin: [0, 0, 0],
  captures: [
    {
      id: 'd1',
      label: 'd1',
      date: '2025-01-01',
      lineUp: { eastM: 2, northM: 1, with: 'd0', at: '2026-01-01T00:00:00Z' },
    },
  ],
  layers: [
    {
      kind: 'mesh',
      id: 'm',
      name: 'M',
      visible: true,
      capture: 'd1',
      src: { path: 'm.glb' },
      transform: [],
    },
    {
      kind: 'photos',
      id: 'ph',
      name: 'P',
      visible: true,
      items: [{ id: 'a', src: { path: 'a.jpg' } }],
    },
  ],
  severityModels: [],
  classCatalogues: [],
} as unknown as ProjectManifest;

const issue = {
  id: 'i1',
  code: 'D1',
  title: 't',
  severity: 1,
  status: 'open',
  sightings: [
    { on: 'mesh', layer: 'm', geom: { type: 'spoint', p: [10, 4, 20] } },
    { on: 'image', layer: 'ph', photo: 'a', geom: { type: 'point', x: 1, y: 1 } },
  ],
} as unknown as Issue;

describe('openEvidence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeEvidence();
    workspace.getState().closeProject();
  });

  it('opens the photo of the finding moment and uses the photo now on screen when refocusing', () => {
    const m = spacesManifest();
    const issues = spacesIssues();
    const first = issues[0];
    const photos = m.layers.find((l) => l.kind === 'photos');
    const [original, marked] = photos?.items ?? [];
    if (!first?.external?.capturedAt || !original || !marked) throw new Error('missing finding');
    original.pos = [1.5, 4, 0.75];
    marked.takenAt = first.external.capturedAt;
    marked.pos = [4.5, 0, -2.25];
    workspace.getState().openProject({ id: 'p', root: '/p', manifest: m }, issues);
    setActiveSpace('p', 'tank-a');
    const stop = startEvidenceSplit();
    try {
      expect(openEvidence(first.id)).toBe(true);
      expect(evidence.getState().open?.index).toBe(1);
      expect(workspace.getState().camera?.target).toEqual({
        kind: 'point',
        p: [1.5, 4, -2.25],
        dir: [3, -4, 0],
        distance: 5,
        inspection: {
          issueId: 'fly-1',
          layer: 'photos-a',
          photo: 'snap-1-annotated',
          flight: 'flight-a1',
        },
      });
      stepEvidence(-1, 3);
      focusIssue(first);
      const current = workspace.getState().camera;
      expect(current?.target).toMatchObject({
        dir: [0, 0, 3],
        distance: 3,
        inspection: { photo: 'snap-1' },
      });
      setActiveSpace('p', 'tank-b');
      // Leaving the room cancels the queued photo flight, and a stale card
      // must not queue it again while the new room is active.
      expect(workspace.getState().camera).toBeNull();
      focusIssue(first);
      expect(workspace.getState().camera).toBeNull();
      expect(workspace.getState().selection).toBeNull();
    } finally {
      stop();
    }
  });

  it('flies to the pin where its lined-up date is drawn', () => {
    workspace.getState().openProject({ id: 'p', root: 'C:/p', manifest }, [issue]);
    const flyTo = vi.spyOn(workspace.getState(), 'flyTo');
    expect(openEvidence('i1')).toBe(true);
    expect(flyTo).toHaveBeenCalledWith({ kind: 'point', p: [12, 4, 19], distance: 4 });
  });

  it('shows the new register selection on return to Scene without replacing its requested view', () => {
    const issues = spacesIssues();
    const first = issues[0];
    if (!first) throw new Error('missing finding');
    const empty = {
      ...first,
      id: 'empty',
      sightings: first.sightings.filter((s) => s.on !== 'image'),
    };
    const original = shell.getState();
    const ws = workspace.getState();
    ws.openProject({ id: 'p', root: '/p', manifest: spacesManifest() }, [...issues, empty]);
    setActiveSpace('p', 'tank-a');
    shell.setState({ screen: 'scene', stageMode: '3d' });
    const stop = startEvidenceSplit();
    try {
      ws.select({ kind: 'issue', id: first.id });
      expect(openEvidence(first.id)).toBe(true);
      stepEvidence(1, 3);
      shell.setState({ screen: 'issues' });
      shell.setState({ screen: 'scene' });
      expect(evidence.getState().open).toMatchObject({ issueId: first.id, index: 1 });
      shell.setState({ screen: 'issues' });
      ws.select({ kind: 'issue', id: 'fly-3' });
      ws.flyTo({ kind: 'point', p: [7, 3, 5], distance: 2 });
      const requestedView = workspace.getState().camera;
      shell.setState({ screen: 'scene' });
      expect(evidence.getState().open).toMatchObject({ issueId: 'fly-3', index: 0 });
      expect(workspace.getState().camera).toBe(requestedView);
      shell.setState({ screen: 'issues' });
      ws.select({ kind: 'issue', id: empty.id });
      shell.setState({ screen: 'scene' });
      expect(evidence.getState().open).toBeNull();
      expect(shell.getState().stageMode).toBe('3d');
    } finally {
      stop();
      closeEvidence();
      shell.setState(original);
    }
  });
});
it.each(['3d', 'split'] as const)('restores the %s layout only when the room changes', (mode) => {
  closeEvidence();
  const rooms = ['a', 'b'];
  const multi = {
    ...manifest,
    spaces: rooms.map((id) => ({ id, name: id, crs: manifest.crs, origin: manifest.origin })),
    layers: rooms.flatMap((space) =>
      manifest.layers.map((l) => ({ ...l, space, id: l.id + space })),
    ),
  } as ProjectManifest;
  const issues = rooms.map((space) => ({
    ...issue,
    id: space,
    sightings: issue.sightings.map((s) => ({ ...s, layer: s.layer + space })),
  })) as Issue[];
  workspace.getState().openProject({ id: 'p', root: '/p', manifest: multi }, issues);
  setActiveSpace('p', 'a');
  shell.getState().setStageMode(mode);
  const split = { left: '3d', right: 'video' } as const;
  stagePrefs.getState().update('p', { split });
  const stop = startEvidenceSplit();
  try {
    for (const [room, next] of [
      ['a', 'b'],
      ['b', 'a'],
    ] as const) {
      expect(openEvidence(room)).toBe(true);
      switchSpace('p', room);
      setSpaceBusyProbe(() => 'annotate');
      expect(switchSpace('p', next)).toBe(false);
      expect(evidence.getState().open?.issueId).toBe(room);
      setSpaceBusyProbe(null);
      switchSpace('p', next);
      expect(evidence.getState().open).toBeNull();
      expect(shell.getState().stageMode).toBe(mode);
      expect(stagePrefs.getState().byProject.p?.split).toEqual(split);
      expect(openEvidence(room)).toBe(false);
    }
  } finally {
    stop();
    setSpaceBusyProbe(null);
    closeEvidence();
    workspace.getState().closeProject();
  }
});

describe('mixed-room evidence', () => {
  const clip = {
    kind: 'video',
    id: 'clip',
    name: 'C',
    src: { path: 'c.mp4' },
    offsetMs: 50,
    flight: { startUtcMs: 100 },
  } as ProjectManifest['layers'][number];
  const rooms = ['a', 'b'];
  const multi = {
    ...manifest,
    spaces: rooms.map((id) => ({ id, name: id, crs: manifest.crs, origin: manifest.origin })),
    layers: rooms.flatMap((space) =>
      [...manifest.layers, clip].map((l) => ({ ...l, id: l.id + space, space })),
    ),
  };
  const mesh: Issue['sightings'][number] = {
    on: 'mesh',
    layer: 'ma',
    geom: { type: 'spoint', p: [10, 4, 20], n: [0, 1, 0] },
  };
  const pic = (space: string): Issue['sightings'][number] => ({
    on: 'image',
    photo: 'a',
    geom: { type: 'point', x: 1, y: 1 },
    layer: 'ph' + space,
  });
  const vid = (space: string) =>
    ({
      on: 'video',
      layer: 'clip' + space,
      track: [{ t: 2, geom: { type: 'box', x: 0, y: 0, w: 1, h: 1 } }],
    }) as Issue['sightings'][number];
  let stop: () => void;
  function start(sightings: Issue['sightings']) {
    closeEvidence();
    workspace
      .getState()
      .openProject({ id: 'p', root: '/p', manifest: multi }, [{ ...issue, sightings }]);
    setActiveSpace('p', 'a');
    shell.getState().setStageMode('3d');
    stop = startEvidenceSplit();
  }
  afterEach(() => {
    stop();
    closeEvidence();
    workspace.getState().closeProject();
  });
  it('opens the local clip when the photos and the first clip belong to another room', () => {
    start([mesh, pic('b'), vid('b'), vid('a')]);
    expect(openEvidence(issue.id)).toBe(true);
    expect(evidence.getState().open?.kind).toBe('video');
    expect(workspace.getState().activeClip).toBe('clipa');
  });
  it('keeps the layout when all media belong to a different room', () => {
    start([mesh, pic('b'), vid('b')]);
    expect(openEvidence(issue.id)).toBe(false);
    expect(shell.getState().stageMode).toBe('3d');
  });
  it.each(['deleted', 'reassigned', 'layer moved'] as const)(
    'revalidates open evidence and selection when %s',
    (change) => {
      start([mesh, pic('a')]);
      workspace.getState().select({ kind: 'issue', id: issue.id });
      expect(openEvidence(issue.id)).toBe(true);
      if (change === 'layer moved')
        workspace.getState().replaceManifest({
          ...multi,
          layers: multi.layers.map((l) => (l.id === 'pha' ? { ...l, space: 'b' } : l)),
        });
      else
        workspace.setState({
          issues: change === 'deleted' ? [] : [{ ...issue, sightings: [pic('b')] }],
        });
      expect(evidence.getState().open).toBeNull();
      expect(shell.getState().stageMode).toBe('3d');
      if (change !== 'layer moved') expect(workspace.getState().selection).toBeNull();
    },
  );
});

// @vitest-environment jsdom
import type { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setActiveSpace } from '../spaces/activeSpace';
import { FramesPane } from './FramesPane';

/*
 * The Frames pane pairs views by where their cameras stood, so it reads the views of the space on
 * screen only (29 Nov 2026): the metres of one space say nothing about another. Here the site and
 * a tank each hold a photo set on two dates; the site's sets stand first in the manifest, so a
 * pane that read every layer would always start on a site photo.
 */
const Q = [0, 0, 0, 1];
const photos = (id: string, capture: string, photo: string, space?: string) => ({
  kind: 'photos',
  id,
  name: id,
  visible: true,
  capture,
  items: [{ id: photo, src: { path: `${id}/${photo}.jpg` }, pos: [1, 2, 3], q: Q }],
  ...(space ? { space } : {}),
});
const manifest = {
  schema: 'aio.project/1',
  id: 'p-frames',
  name: 'Site',
  crs: { epsg: 32640 },
  origin: [0, 0, 0],
  captures: [
    { id: 'c1', date: '2026-01-10' },
    { id: 'c2', date: '2026-02-10' },
  ],
  severityModels: [],
  classCatalogues: [],
  spaces: [{ id: 's-a', name: 'Tank 4', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
  layers: [
    photos('site-jan', 'c1', 'site-1'),
    photos('site-feb', 'c2', 'site-2'),
    photos('tank-jan', 'c1', 'tank-1', 's-a'),
    photos('tank-feb', 'c2', 'tank-2', 's-a'),
  ],
} as unknown as ProjectManifest;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | undefined;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  workspace.getState().openProject({ id: manifest.id, root: '/p', manifest });
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  workspace.getState().closeProject();
});
const label = () => host.querySelector('[data-testid="frames-a-label"]')?.textContent;
const show = (space: string) => {
  act(() => {
    setActiveSpace(manifest.id, space);
  });
  act(() => root?.render(<FramesPane />));
};

describe('the Frames pane in a project with spaces', () => {
  it('starts on a view of the space on screen, never on one of another space', () => {
    show('s-a');
    expect(label()).toBe('tank-1');
    // the space changes under the open pane: its view follows
    act(() => {
      setActiveSpace(manifest.id, 'main');
    });
    expect(label()).toBe('site-1');
  });

  it('a photo selected in another space is not taken as the view to compare', () => {
    show('s-a');
    act(() => {
      workspace.getState().select({ kind: 'photo', id: 'site-2', layer: 'site-feb' });
    });
    expect(label()).toBe('tank-1');
    act(() => {
      workspace.getState().select({ kind: 'photo', id: 'tank-2', layer: 'tank-feb' });
    });
    expect(label()).toBe('tank-2');
  });
});

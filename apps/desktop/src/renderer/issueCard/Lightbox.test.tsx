// @vitest-environment jsdom
import { keepFocusAlive } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { setActiveSpace } from '../spaces/activeSpace';
import { Lightbox } from './Lightbox';
import { lightbox, lightboxDispatch, openLightbox } from './state';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('keeps arrow keys and Escape in the lightbox when stepping replaces the focused photo', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  const host = document.body.appendChild(document.createElement('div'));
  const button = document.body.appendChild(document.createElement('button'));
  const root = createRoot(host);
  const stop = keepFocusAlive(document, () => button);
  workspace
    .getState()
    .openProject({ id: 'p', root: '/p', manifest: spacesManifest() }, spacesIssues());
  setActiveSpace('p', 'tank-a');
  const press = async (key: string) => {
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    });
    // Match the app's deferred focus recovery when a focused node disappears.
    await new Promise((resolve) => setTimeout(resolve, 10));
  };
  try {
    button.focus();
    act(() => {
      openLightbox('fly-1', 0);
      root.render(<Lightbox />);
    });
    host.querySelector<HTMLElement>('[data-testid="photo-viewer"]')?.focus();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('photo-viewer');
    await press('ArrowRight');
    expect(lightbox.getState().state?.index).toBe(1);
    expect(host.contains(document.activeElement)).toBe(true);
    await press('ArrowRight');
    expect(lightbox.getState().state?.index).toBe(2);
    await press('ArrowLeft');
    expect(lightbox.getState().state?.index).toBe(1);
    await press('Escape');
    expect(lightbox.getState().state).toBeNull();
    expect(document.activeElement).toBe(button);
  } finally {
    vi.unstubAllGlobals();
    stop();
    act(() => {
      root.unmount();
      lightboxDispatch({ type: 'close' });
    });
    host.remove();
    button.remove();
    workspace.getState().closeProject();
  }
});

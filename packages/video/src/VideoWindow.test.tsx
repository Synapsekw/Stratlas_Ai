// @vitest-environment jsdom
import type { ProjectManifest } from '@aio/schema';
import { nowOf, workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureVideo, type VideoLayer } from './runtime';
import { VideoWindow } from './VideoWindow';

const start = 1_700_000_000_000;
const layer = (id: string): VideoLayer => ({
  kind: 'video',
  id,
  name: id,
  visible: true,
  src: { path: id + '.mp4' },
  flight: { src: { path: id + '.json' }, startUtcMs: start },
  offsetMs: 0,
  lens: { model: 'pinhole', hfovDeg: 60, aspect: 1.5 },
});

describe('VideoWindow controls', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        url.endsWith('bad.json')
          ? new Response('', { status: 404 })
          : new Response(
              JSON.stringify({
                schema: 'aio.flight/1',
                startUtcMs: start,
                lens: layer('good').lens,
                samples: [{ t: 0, pos: [0, -5, 0], q: [0, 0, 0, 1] }],
              }),
            ),
      ),
    );
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(10);
    configureVideo({
      store: workspace,
      resolveUrl: (_p, ref) => ('path' in ref ? ref.path : ref.hash),
    });
    workspace.getState().openProject({
      id: 'p',
      root: 'x',
      manifest: { layers: [layer('good'), layer('bad')] } as unknown as ProjectManifest,
    });
    host = document.createElement('div');
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => {
      root.unmount();
    });
    workspace.getState().closeProject();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function render(id: string) {
    await act(async () => {
      root.render(
        <VideoWindow layerId={id}>
          <input />
          <div role="dialog">
            <span />
          </div>
        </VideoWindow>,
      );
      await Promise.resolve();
    });
  }

  it('leaves editing shortcuts to annotation fields and dialogs and bounds video rewind', async () => {
    await render('good');
    const press = (selector: string) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'j' });
      act(() => {
        host.querySelector(selector)?.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    act(() => {
      workspace.getState().setTime(start + 300);
    });
    expect(press('input')).toBe(false);
    expect(press('[role=dialog] span')).toBe(false);
    expect(nowOf(workspace)).toBe(start + 300);
    expect(press('[data-video-window]')).toBe(true);
    expect(nowOf(workspace)).toBe(start);
  });

  it('drops the previous flight error and telemetry when switching cameras', async () => {
    await render('good');
    expect(host.querySelector('[data-hud=telemetry]')).not.toBeNull();
    await render('bad');
    expect(host.querySelector('[role=status]')?.textContent).toContain('404');
    expect(host.querySelector('[data-hud=telemetry]')).toBeNull();
    await render('good');
    expect(host.querySelector('[role=status]')).toBeNull();
    expect(host.querySelector('[data-hud=telemetry]')).not.toBeNull();
  });
});

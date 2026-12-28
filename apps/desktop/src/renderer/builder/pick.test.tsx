// @vitest-environment jsdom
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useStagePick } from './pick';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('consumes a surface pick even on a miss, without reselecting the finding or blocking orbit', async () => {
  const pane = document.body.appendChild(document.createElement('div'));
  pane.className = 'pane-3d';
  const canvas = pane.appendChild(document.createElement('canvas'));
  const root = createRoot(pane.appendChild(document.createElement('div')));
  const pick = vi.fn();
  function Tool() {
    useStagePick(true, pick, () => null);
    return null;
  }
  const press = (type: string, x: number) =>
    canvas.dispatchEvent(new MouseEvent(type, { clientX: x, bubbles: true, cancelable: true }));
  workspace.getState().select({ kind: 'issue', id: 'current' });
  const select = vi.spyOn(workspace.getState(), 'select');
  try {
    act(() => {
      root.render(<Tool />);
    });
    press('pointerdown', 20);
    expect(press('pointerup', 50)).toBe(true);
    expect(pick).not.toHaveBeenCalled();
    press('pointerdown', 20);
    expect(press('pointerup', 20)).toBe(false);
    expect(pick).toHaveBeenCalledWith(null, { x: 20, y: 0 });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(select).not.toHaveBeenCalled();
  } finally {
    select.mockRestore();
    act(() => {
      root.unmount();
    });
    pane.remove();
    workspace.getState().select(null);
  }
});

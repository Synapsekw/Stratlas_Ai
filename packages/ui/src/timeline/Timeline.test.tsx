// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClock } from '@aio/workspace';
import type { TimelineModel } from './model';
import { dragKeyframe } from './testPointer';
import { tickLabel } from './parts';
import { Timeline, type TimelineProps } from './Timeline';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => {
  // jsdom has no ResizeObserver; the timeline only needs it to exist
  if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
      observe() {
        // no-op
      }
      disconnect() {
        // no-op
      }
      unobserve() {
        // no-op
      }
    };
  }
});
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const T0 = Date.UTC(2026, 0, 5, 7, 0, 0);
const model: TimelineModel = {
  clips: [
    { layerId: 'a', name: 'Clip A', startMs: T0, endMs: T0 + 60_000, estimated: false, group: 'a' },
    {
      layerId: 'b',
      name: 'Clip B',
      startMs: T0 + 120_000,
      endMs: T0 + 180_000,
      estimated: true,
      group: 'b',
    },
  ],
  groups: [
    { id: 'a', name: 'Clip A', startMs: T0, endMs: T0 + 60_000, clips: ['a'] },
    { id: 'b', name: 'Clip B', startMs: T0 + 120_000, endMs: T0 + 180_000, clips: ['b'] },
  ],
  issues: [],
  photos: [],
  captures: [],
  range: [T0 - 3_600, T0 + 183_600],
};
const props = (over: Partial<TimelineProps> = {}): TimelineProps => ({
  model,
  clock: createClock(T0),
  playing: false,
  rate: 1,
  activeClip: 'a',
  onSeek: vi.fn(),
  onTogglePlay: vi.fn(),
  onRate: vi.fn(),
  onClip: vi.fn(),
  onStep: vi.fn(),
  ...over,
});
const render = (p: TimelineProps) => {
  root = createRoot(host);
  act(() => root?.render(<Timeline {...p} />));
};
const button = (name: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

describe('Timeline', () => {
  it('draws a bar per clip, the active one pressed and the estimated one dashed', () => {
    render(props());
    const bars = [...host.querySelectorAll<HTMLButtonElement>('.seg-c')];
    expect(bars.map((b) => b.title)).toEqual(['Clip A', 'Clip B (length not known yet)']);
    expect(bars[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(bars[1]?.classList.contains('est')).toBe(true);
  });
  it('shows the clock, the rate and the active clip', () => {
    render(props());
    expect(host.querySelector('[data-testid="timecode"]')?.textContent).toBe('07:00:00.00');
    expect(button('Playback rate 1x')?.textContent).toBe('1.0×');
    expect(host.querySelector('.tl-h .tag')?.textContent).toBe('Clip A');
  });
  it('steps clips, plays and cycles the rate through its callbacks', () => {
    const p = props();
    render(p);
    act(() => button('Next clip')?.click());
    act(() => button('Previous clip')?.click());
    act(() => button('Play')?.click());
    act(() => button('Playback rate 1x')?.click());
    expect(p.onStep).toHaveBeenNthCalledWith(1, 1);
    expect(p.onStep).toHaveBeenNthCalledWith(2, -1);
    expect(p.onTogglePlay).toHaveBeenCalledTimes(1);
    expect(p.onRate).toHaveBeenCalledWith(2);
  });
  it('a keyboard click on a clip chooses it without a time', () => {
    const p = props();
    render(p);
    act(() => {
      host
        .querySelectorAll('.seg-c')[1]
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    expect(p.onClip).toHaveBeenCalledWith('b');
  });
  it('seeks inside a short clip, including its last frame, without falling into the next one', () => {
    const clips = model.clips.map((c, i) => ({
      ...c,
      startMs: T0 + i * 100,
      endMs: T0 + (i + 1) * 100,
      estimated: false,
    }));
    const p = props({ model: { ...model, clips, groups: [], range: [T0, T0 + 1000] } });
    render(p);
    const tracks = host.querySelector('[data-testid="timeline-tracks"]');
    if (!tracks) throw new Error('no tracks');
    vi.spyOn(tracks, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 40));
    const bars = host.querySelectorAll('.seg-c');
    const click = (index: number, clientX: number) => {
      act(() => {
        bars[index]?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX }));
      });
    };
    click(0, 80);
    click(0, 100);
    click(1, 100);
    expect(p.onClip).toHaveBeenNthCalledWith(1, 'a', T0 + 80);
    expect(p.onClip).toHaveBeenNthCalledWith(2, 'a', T0 + 99);
    expect(p.onClip).toHaveBeenNthCalledWith(3, 'b', T0 + 100);
  });
  it('a grouped flight picks the new clip at the exact boundary between two segments', () => {
    const clips = model.clips.map((c, i) => ({
      ...c,
      group: 'g',
      startMs: T0 + i * 100,
      endMs: T0 + (i + 1) * 100,
      estimated: false,
    }));
    const groups = [{ id: 'g', name: 'Flight', startMs: T0, endMs: T0 + 200, clips: ['a', 'b'] }];
    const p = props({ model: { ...model, clips, groups, range: [T0, T0 + 1000] } });
    render(p);
    const tracks = host.querySelector('[data-testid="timeline-tracks"]');
    if (!tracks) throw new Error('no tracks');
    vi.spyOn(tracks, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 40));
    act(() => {
      host
        .querySelector('.seg-c.grp')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 100 }));
    });
    expect(p.onClip).toHaveBeenCalledWith('b', T0 + 100);
  });
  it('draws a playhead and a ruler, and offers hide only with onHide', () => {
    render(props());
    expect(host.querySelector('[data-testid="playhead"]')).not.toBeNull();
    expect(host.querySelectorAll('.tl-ruler .tk').length).toBeGreaterThan(0);
    expect(host.querySelector('.tl-hide')).toBeNull();
  });
  it('says so when nothing carries time', () => {
    render(props({ model: { ...model, clips: [], groups: [], range: null } }));
    expect(host.querySelector('.tl-empty')).not.toBeNull();
    expect(host.querySelector('[data-testid="timecode"]')?.textContent).toBe('--:--:--');
  });
});

describe('Timeline clock', () => {
  it('a tick moves the playhead and the timecode without rendering the tracks', () => {
    const clock = createClock(T0);
    let reads = 0;
    const counted = { ...model };
    Object.defineProperty(counted, 'clips', {
      get() {
        reads += 1;
        return model.clips;
      },
    });
    render(props({ model: counted, clock }));
    const head = host.querySelector<HTMLElement>('[data-testid="playhead"]');
    const before = head?.style.transform;
    const rendered = reads;
    act(() => {
      clock.setState({ nowMs: T0 + 40_000 });
    });
    expect(host.querySelector('[data-testid="timecode"]')?.textContent).toBe('07:00:40.00');
    expect(head?.style.transform).not.toBe(before);
    expect(head?.style.transform).toMatch(/^translateX\(\d+\.\d{3}%\)$/);
    expect(reads).toBe(rendered);
  });
  it('keeps the playhead in view while playing', () => {
    const clock = createClock(T0);
    render(props({ clock, playing: true }));
    act(() => {
      clock.setState({ nowMs: T0 + 10 * 3_600_000 });
    });
    // the view jumped so the head sits a tenth of the way in
    expect(host.querySelector<HTMLElement>('[data-testid="playhead"]')?.style.transform).toBe(
      'translateX(10.000%)',
    );
  });
  it('does not follow while paused', () => {
    const clock = createClock(T0);
    render(props({ clock }));
    act(() => {
      clock.setState({ nowMs: T0 + 10 * 3_600_000 });
    });
    const tf = host.querySelector<HTMLElement>('[data-testid="playhead"]')?.style.transform ?? '';
    expect(Number(/translateX\((.*)%\)/.exec(tf)?.[1])).toBeGreaterThan(100);
  });
});

describe('Timeline keyframe drag', () => {
  it('keeps the drag while the binding moves the key live: move, move, end', () => {
    const phases: string[] = [];
    function Live() {
      const [key, setKey] = useState(T0 + 30_000);
      const clips = model.clips.map((c) => (c.layerId === 'a' ? { ...c, keys: [key] } : c));
      return (
        <Timeline
          {...props({ model: { ...model, clips } })}
          onKeyframeMove={(_id, _i, tMs, phase) => {
            phases.push(phase);
            if (phase === 'move') setKey(tMs);
          }}
        />
      );
    }
    root = createRoot(host);
    act(() => root?.render(<Live />));
    dragKeyframe(host, [0, 10, 20]);
    expect(phases).toEqual(['move', 'move', 'end']);
  });
});

describe('tickLabel', () => {
  it('labels days, minutes, seconds and tenths', () => {
    expect(tickLabel(Date.UTC(2026, 0, 5), 86_400_000)).toBe('5/1');
    expect(tickLabel(T0, 60_000)).toBe('07:00');
    expect(tickLabel(T0 + 5_000, 1_000)).toBe('07:00:05');
    expect(tickLabel(T0 + 500, 100)).toBe('07:00:00.5');
  });
});

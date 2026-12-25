import { getActiveScene, onActiveScene } from '@aio/engine';
import { useMemo, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { ColourMode, PointcloudSettingsState } from './settings';

/** The change field of the shown change clouds (cloud change, M8). */
export interface ScalarSummary {
  label: string;
  unit: string;
  /** The value that gets the full colour (the half range when diverging). */
  range: number;
  diverging: boolean;
}

export interface CloudCounts {
  /** Local inspection room and the linked finding's Y, per view. */
  indoor?: boolean;
  inspectionHeight?: number | null;
  /** Points on screen (visible layers). */
  loaded: number;
  /** Source points across visible scans indoors, or every layer in a survey. */
  total: number;
  /** Chunks being decoded. */
  loading: number;
  layers: number;
  /** Some cloud carries RGB colour (png-packed ones are assumed to before they decode). */
  rgb: boolean;
  /**
   * Automatic elevation range of the visible clouds in the local frame (Y up), metres: the 1st to
   * 99th percentile of their point heights.
   */
  heightRange: readonly [number, number] | null;
  /** Lowest and highest sampled point height of the visible clouds, local Y, metres. */
  heightExtent?: readonly [number, number] | null;
  /** Points per ASPRS class among the loaded, visible points; null when no cloud has classes. */
  classes?: Readonly<Record<number, number>> | null;
  /** The change field of the loaded, visible change clouds; null when none shows. */
  scalar?: ScalarSummary | null;
}

interface StatsState {
  byScene: Map<object, CloudCounts>;
  errors: string[];
  setCounts(scene: object, c: CloudCounts): void;
  forget(scene: object): void;
  addError(message: string): void;
}

function sameRange(a: CloudCounts['heightRange'], b: CloudCounts['heightRange']): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[1] - b[1]) < 1e-3;
}

function sameScalar(a: CloudCounts['scalar'], b: CloudCounts['scalar']): boolean {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return (
    a.label === b.label && a.unit === b.unit && a.range === b.range && a.diverging === b.diverging
  );
}

function sameClasses(a: CloudCounts['classes'], b: CloudCounts['classes']): boolean {
  if (!a || !b) return (a ?? null) === (b ?? null);
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[Number(k)] === b[Number(k)]);
}

/** Live point-cloud counters for the controls and status bars. */
export const pointcloudStats = createStore<StatsState>()((set) => ({
  byScene: new Map(),
  errors: [],
  setCounts: (scene, c) => {
    set((s) => {
      const prev = s.byScene.get(scene);
      if (
        prev?.loaded === c.loaded &&
        prev.total === c.total &&
        prev.loading === c.loading &&
        prev.layers === c.layers &&
        prev.rgb === c.rgb &&
        prev.indoor === c.indoor &&
        prev.inspectionHeight === c.inspectionHeight &&
        sameRange(prev.heightRange, c.heightRange) &&
        sameRange(prev.heightExtent ?? null, c.heightExtent ?? null) &&
        sameClasses(prev.classes, c.classes) &&
        sameScalar(prev.scalar, c.scalar)
      ) {
        return s;
      }
      const byScene = new Map(s.byScene);
      byScene.set(scene, c);
      return { byScene };
    });
  },
  forget: (scene) => {
    set((s) => {
      const byScene = new Map(s.byScene);
      byScene.delete(scene);
      return { byScene };
    });
  },
  addError: (message) => {
    set((s) => ({ errors: [...s.errors.slice(-9), message] }));
  },
}));

export function totalCounts(byScene: Map<object, CloudCounts>): CloudCounts {
  const out: CloudCounts = {
    loaded: 0,
    total: 0,
    loading: 0,
    layers: 0,
    rgb: false,
    heightRange: null,
    heightExtent: null,
    classes: null,
    scalar: null,
  };
  for (const c of byScene.values()) {
    if (c.indoor) {
      out.indoor = true;
      out.inspectionHeight ??= c.inspectionHeight ?? null;
    }
    if (c.scalar)
      out.scalar = out.scalar
        ? {
            ...out.scalar,
            range: Math.max(out.scalar.range, c.scalar.range),
            diverging: out.scalar.diverging || c.scalar.diverging,
          }
        : c.scalar;
    out.loaded += c.loaded;
    out.total += c.total;
    out.loading += c.loading;
    out.layers += c.layers;
    out.rgb ||= c.rgb;
    const h = c.heightRange;
    if (h)
      out.heightRange = out.heightRange
        ? [Math.min(out.heightRange[0], h[0]), Math.max(out.heightRange[1], h[1])]
        : h;
    const e = c.heightExtent;
    if (e)
      out.heightExtent = out.heightExtent
        ? [Math.min(out.heightExtent[0], e[0]), Math.max(out.heightExtent[1], e[1])]
        : e;
    if (c.classes) {
      const merged: Record<number, number> = { ...(out.classes ?? {}) };
      for (const [k, n] of Object.entries(c.classes)) merged[+k] = (merged[+k] ?? 0) + n;
      out.classes = merged;
    }
  }
  return out;
}

/** Preserve the saved colour preference for RGB surveys and for other projects. */
export function cloudColourMode(mode: ColourMode, indoor: boolean, rgb: boolean): ColourMode {
  if (mode !== 'rgb' || rgb) return mode;
  return indoor ? 'height' : 'intensity';
}

/** Shader, legend and controls all use this range in local Y metres. */
export function elevationRange(
  settings: Pick<PointcloudSettingsState, 'heightRange' | 'elevationScope'>,
  room: CloudCounts['heightRange'],
  y: number | null | undefined,
): CloudCounts['heightRange'] {
  if (settings.heightRange) return settings.heightRange;
  if (settings.elevationScope === 'finding' && y != null && Number.isFinite(y))
    return [y - 3, y + 3];
  return room;
}

/**
 * The counts of one 3D view (`view`: its scene handle; null while it is not there yet), or of
 * every view together when none is named.
 */
export function countsOf(byScene: Map<object, CloudCounts>, view?: object | null): CloudCounts {
  if (view === undefined) return totalCounts(byScene);
  const own = view ? byScene.get(view) : undefined;
  return totalCounts(new Map(own && view ? [[view, own]] : []));
}

/** Colour controls reflect the primary scene, even if another date has different channels. */
export function useActiveCloudCounts(): CloudCounts {
  const active = useSyncExternalStore(onActiveScene, getActiveScene, getActiveScene);
  return usePointcloudCounts(active ?? undefined);
}

/** A legend drawn on one view of several reads that view's clouds only. */
export function usePointcloudCounts(view?: object | null): CloudCounts {
  const byScene = useStore(pointcloudStats, (s) => s.byScene);
  return useMemo(() => countsOf(byScene, view), [byScene, view]);
}

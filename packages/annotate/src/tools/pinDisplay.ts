import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  defaultSpaceId,
  isLocalSpace,
  spaceOfLayer,
  type Issue,
  type ProjectManifest,
} from '@aio/schema';
import { parsePinFilter, type PinFilter } from './declutter';

/** The room shared by both 3D overlays and their pin controls. */
export const pinSpace = createStore<string | null>()(() => null);

export function hasLocalScan(manifest: ProjectManifest | undefined, space: string | null): boolean {
  if (!manifest) return false;
  const id = space ?? defaultSpaceId(manifest);
  return (
    isLocalSpace(manifest, id) &&
    manifest.layers.some(
      (layer) => layer.kind === 'pointcloud' && spaceOfLayer(layer, manifest) === id,
    )
  );
}

/** The two kinds of issue the sidebar's Annotations rows switch apart: drafts, and the others. */
export type StatusKind = 'issues' | 'drafts';
/** The kinds whose pins are hidden (none listed: both show). */
export type HiddenStatus = Partial<Record<StatusKind, true>>;

/** The kind an issue status falls under: a draft, or one of the other issues. */
export const statusKind = (status: Issue['status']): StatusKind =>
  status === 'draft' ? 'drafts' : 'issues';

/** Whether an issue of this status is drawn under `hidden`. */
export function statusPasses(status: Issue['status'], hidden: HiddenStatus): boolean {
  return hidden[statusKind(status)] !== true;
}

/** How issues are drawn over the 3D scene and the map (a per-machine view preference). */
export interface PinDisplayState {
  /** Pins: all, none, or severity at or above a level. */
  filter: PinFilter;
  /** Severity density heat map on surfaces (3D) and ground (map). */
  heat: boolean;
  /** Use point depths from the settled camera to hide pins behind scanned walls. */
  hideBehindScans: boolean;
  setHideBehindScans(on: boolean): void;
  /** The filter the one-click toggle turns the pins back on to. */
  lastOn: ShownFilter;
  /** Drafts or the other issues hidden on their own (the Annotations rows' eyes). */
  hiddenStatus: HiddenStatus;
  /**
   * Show or hide these kinds. Showing a kind while the pins are off turns the pins back on for
   * the kinds asked for alone: the others stay hidden.
   */
  setStatusShown(kinds: readonly StatusKind[], shown: boolean): void;
  setFilter(f: PinFilter): void;
  setHeat(on: boolean): void;
  /** Pins off, or back on to the last filter that showed them (toolbar button, I). */
  togglePins(): void;
}

export type ShownFilter = Exclude<PinFilter, 'off'>;

/** The one-click toggle: off, or back to the filter that last showed pins. */
export function togglePinFilter(filter: PinFilter, lastOn: ShownFilter): PinFilter {
  return filter === 'off' ? lastOn : 'off';
}

type KeyValue = Pick<Storage, 'getItem' | 'setItem'>;

const KEY = 'aio.annotate.pins';

type Saved = Pick<
  PinDisplayState,
  'filter' | 'heat' | 'lastOn' | 'hiddenStatus' | 'hideBehindScans'
>;

const KINDS: readonly StatusKind[] = ['issues', 'drafts'];

function readHidden(v: unknown): HiddenStatus {
  const out: HiddenStatus = {};
  if (Array.isArray(v)) for (const k of KINDS) if (v.includes(k)) out[k] = true;
  return out;
}

const asText = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? String(v) : null);

function read(storage: KeyValue | null): Saved {
  try {
    const raw = storage?.getItem(KEY);
    const v = raw
      ? (JSON.parse(raw) as {
          filter?: unknown;
          heat?: unknown;
          hideBehindScans?: unknown;
          lastOn?: unknown;
          hiddenStatus?: unknown;
        })
      : {};
    const filter = parsePinFilter(asText(v.filter));
    const last = parsePinFilter(asText(v.lastOn));
    const lastOn = filter !== 'off' ? filter : last === 'off' ? 'all' : last;
    return {
      filter,
      heat: v.heat === true,
      hideBehindScans: v.hideBehindScans === true,
      lastOn,
      hiddenStatus: readHidden(v.hiddenStatus),
    };
  } catch {
    return { filter: 'all', heat: false, hideBehindScans: false, lastOn: 'all', hiddenStatus: {} };
  }
}

/** A pin display store over `storage` (null: nothing is remembered). */
export function createPinDisplay(storage: KeyValue | null): StoreApi<PinDisplayState> {
  const save = (s: Saved) => {
    try {
      storage?.setItem(
        KEY,
        JSON.stringify({
          filter: s.filter,
          heat: s.heat,
          hideBehindScans: s.hideBehindScans,
          lastOn: s.lastOn,
          hiddenStatus: KINDS.filter((k) => s.hiddenStatus[k] === true),
        }),
      );
    } catch {
      // private window or blocked storage: the setting lasts for the session only
    }
  };
  return createStore<PinDisplayState>()((set, get) => ({
    ...read(storage),
    setFilter: (filter) => {
      set(filter === 'off' ? { filter } : { filter, lastOn: filter });
      save(get());
    },
    togglePins: () => {
      const s = get();
      s.setFilter(togglePinFilter(s.filter, s.lastOn));
    },
    setStatusShown: (kinds, shown) => {
      const s = get();
      const next: HiddenStatus = { ...s.hiddenStatus };
      if (shown && s.filter === 'off') {
        // the pins come back for the kinds asked for alone
        for (const k of KINDS) next[k] = true;
        set({ filter: s.lastOn });
      }
      for (const k of kinds) {
        if (shown) Reflect.deleteProperty(next, k);
        else next[k] = true;
      }
      set({ hiddenStatus: next });
      save(get());
    },
    setHeat: (heat) => {
      set({ heat });
      save(get());
    },
    setHideBehindScans: (hideBehindScans) => {
      set({ hideBehindScans });
      save(get());
    },
  }));
}

function browserStorage(): KeyValue | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The app-wide pin display, remembered in the renderer's local storage. */
export const pinDisplay = createPinDisplay(browserStorage());

export function usePinDisplay<T>(selector: (s: PinDisplayState) => T): T {
  return useStore(pinDisplay, selector);
}

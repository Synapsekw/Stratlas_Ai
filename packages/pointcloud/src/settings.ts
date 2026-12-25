import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

export type ColourMode = 'rgb' | 'intensity' | 'height' | 'flight' | 'classification' | 'change';

/** Colour modes as the UI names them ('height' colours by elevation). */
export const COLOUR_MODES: readonly { id: ColourMode; label: string; hint: string }[] = [
  { id: 'rgb', label: 'RGB', hint: 'True colour from the survey' },
  { id: 'height', label: 'Elevation', hint: 'Height ramp, low blue to high red' },
  { id: 'intensity', label: 'Intensity', hint: 'Return intensity, or brightness without it' },
  {
    id: 'classification',
    label: 'Classification',
    hint: 'ASPRS class: ground, vegetation, buildings, water and more',
  },
  { id: 'flight', label: 'Flight', hint: 'One colour per capture flight' },
  {
    id: 'change',
    label: 'Change',
    hint: 'Distance to the earlier date: grey where nothing moved, red where it did',
  },
];

export const BUDGETS = [
  1_000_000, 2_000_000, 4_000_000, 6_000_000, 8_000_000, 12_000_000, 16_000_000,
] as const;
export const DEFAULT_BUDGET = 6_000_000;
export const SIZE_RANGE = [0.25, 4] as const;
const KEY = 'stratlas.pointcloud.settings';

export interface PointcloudSettingsState {
  colourMode: ColourMode;
  /** Multiplier on each cloud's base point size. */
  sizeScale: number;
  /** Global point budget across every cloud in the scene. */
  budget: number;
  /**
   * Most points the graphics preset allows whatever the budget says (memory limit of the tier,
   * lowered under memory pressure); Infinity for none. Not remembered.
   */
  budgetCap: number;
  edl: boolean;
  edlStrength: number;
  /** Largest on-screen point, CSS pixels. */
  maxPixels: number;
  /** ASPRS class codes not drawn (any colour mode), ascending. */
  hiddenClasses: number[];
  /**
   * Elevation ramp range set by hand, [bottom, top] in local Y metres; null follows the clouds
   * (1st to 99th percentile of their heights). Kept for the session only: it belongs to a site.
   */
  heightRange: readonly [number, number] | null;
  /** When a finding is in view, follow its elevation or keep the entire room. Session only. */
  elevationScope: 'room' | 'finding';
  /**
   * Change colour mode: points of a change cloud closer than this to the earlier date are hidden,
   * metres (0 shows every point). Kept for the session only.
   */
  changeThreshold: number;
  /** Change colour mode: the distance that gets the full colour, metres; null follows the cloud. */
  changeRange: number | null;
}

export interface PointcloudSettingsActions {
  setColourMode(mode: ColourMode): void;
  setSizeScale(scale: number): void;
  setBudget(points: number): void;
  setBudgetCap(points: number): void;
  setEdl(on: boolean): void;
  setEdlStrength(strength: number): void;
  /** Hide or show one class. */
  toggleClass(code: number): void;
  showAllClasses(): void;
  /** Set the elevation ramp range by hand (ordered, at least 1 cm apart), or null for automatic. */
  setHeightRange(range: readonly [number, number] | null): void;
  setElevationScope(scope: 'room' | 'finding'): void;
  /** Hide change points closer than this, metres (0 or less shows them all). */
  setChangeThreshold(metres: number): void;
  /** Full colour from this distance, metres; null (or 0 or less) follows the cloud. */
  setChangeRange(metres: number | null): void;
}

export type PointcloudSettings = PointcloudSettingsState & PointcloudSettingsActions;

const defaults: PointcloudSettingsState = {
  colourMode: 'rgb',
  sizeScale: 1,
  budget: DEFAULT_BUDGET,
  budgetCap: Infinity,
  edl: true,
  edlStrength: 1,
  maxPixels: 24,
  hiddenClasses: [],
  heightRange: null,
  elevationScope: 'finding',
  changeThreshold: 0,
  changeRange: null,
};

const isClass = (c: unknown): c is number =>
  typeof c === 'number' && Number.isInteger(c) && c >= 0 && c < 256;

function restore(storage: Storage | null): Partial<PointcloudSettingsState> {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<PointcloudSettingsState> = {};
    // a change colouring belongs to a change cloud of this session
    if (v.colourMode !== 'change' && COLOUR_MODES.some((m) => m.id === v.colourMode))
      out.colourMode = v.colourMode as ColourMode;
    if (typeof v.sizeScale === 'number') out.sizeScale = clampSize(v.sizeScale);
    if (typeof v.budget === 'number') out.budget = snapBudget(v.budget);
    if (typeof v.edl === 'boolean') out.edl = v.edl;
    if (typeof v.edlStrength === 'number') out.edlStrength = clampStrength(v.edlStrength);
    if (Array.isArray(v.hiddenClasses)) out.hiddenClasses = v.hiddenClasses.filter(isClass);
    return out;
  } catch {
    return {};
  }
}

const clampSize = (s: number) => Math.min(SIZE_RANGE[1], Math.max(SIZE_RANGE[0], s));
const clampStrength = (s: number) => Math.min(4, Math.max(0.1, s));

/** [lo, hi] ordered and at least 1 cm apart; null for non-finite input. */
function orderedRange(r: readonly [number, number]): readonly [number, number] | null {
  const [a, b] = r;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const lo = Math.min(a, b);
  return [lo, Math.max(a, b, lo + 0.01)];
}

function snapBudget(n: number): number {
  let best: number = DEFAULT_BUDGET;
  for (const b of BUDGETS) if (Math.abs(b - n) < Math.abs(best - n)) best = b;
  return best;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Point-cloud display settings. Remembered per machine in localStorage; the graphics quality
 * preset (Settings) sets the budget and EDL when it changes.
 */
export function createPointcloudSettings(
  storage: Storage | null = browserStorage(),
): StoreApi<PointcloudSettings> {
  const store = createStore<PointcloudSettings>()((set) => ({
    ...defaults,
    ...restore(storage),
    setColourMode: (colourMode) => {
      set({ colourMode });
    },
    setSizeScale: (s) => {
      set({ sizeScale: clampSize(s) });
    },
    setBudget: (n) => {
      set({ budget: snapBudget(n) });
    },
    setBudgetCap: (n) => {
      set({ budgetCap: n > 0 ? n : Infinity });
    },
    setEdl: (edl) => {
      set({ edl });
    },
    setEdlStrength: (s) => {
      set({ edlStrength: clampStrength(s) });
    },
    toggleClass: (code) => {
      if (!isClass(code)) return;
      set((s) => ({
        hiddenClasses: s.hiddenClasses.includes(code)
          ? s.hiddenClasses.filter((c) => c !== code)
          : [...s.hiddenClasses, code].sort((a, b) => a - b),
      }));
    },
    showAllClasses: () => {
      set({ hiddenClasses: [] });
    },
    setHeightRange: (r) => {
      set({ heightRange: r ? orderedRange(r) : null });
    },
    setElevationScope: (elevationScope) => {
      set({ elevationScope, heightRange: null });
    },
    setChangeThreshold: (m) => {
      set({ changeThreshold: Number.isFinite(m) && m > 0 ? m : 0 });
    },
    setChangeRange: (m) => {
      set({ changeRange: m !== null && Number.isFinite(m) && m > 0 ? m : null });
    },
  }));
  store.subscribe((s) => {
    try {
      storage?.setItem(
        KEY,
        JSON.stringify({
          colourMode: s.colourMode,
          sizeScale: s.sizeScale,
          budget: s.budget,
          edl: s.edl,
          edlStrength: s.edlStrength,
          hiddenClasses: s.hiddenClasses,
        }),
      );
    } catch {
      // private window or blocked storage: the choice is just not remembered
    }
  });
  return store;
}

/** The points actually drawn at most: the chosen budget within the graphics preset's cap. */
export function effectiveBudget(s: Pick<PointcloudSettingsState, 'budget' | 'budgetCap'>): number {
  return Math.min(s.budget, s.budgetCap);
}

/** The app-wide settings store shared by every scene and the controls. */
export const pointcloudSettings = createPointcloudSettings();

export function usePointcloudSettings<T>(selector: (s: PointcloudSettings) => T): T {
  return useStore(pointcloudSettings, selector);
}

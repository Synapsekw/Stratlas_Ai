import { defaultRoutes } from '@aio/ai';
import { isInspectorUiOn } from './flyability/flag';
import { setAnnotateReadOnly } from '@aio/annotate';
import { volumetric } from '@aio/volumetric';
import type { LabelMode, SavedView } from '@aio/engine';
import {
  type LibraryEntry,
  type LibraryFolder,
  type PackageInfo,
  type PackageOrigin,
  type Settings,
} from '@aio/schema';
import { t } from '@aio/ui';
import type { Workspace } from '@aio/workspace';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { createBridge, type Bridge } from './bridge';
import {
  browserStorage,
  readPanelPrefs,
  writePanelPrefs,
  type PanelPrefs,
  type PanelStorage,
} from './panelPrefs';
import { isPlayer } from './player';
import { bandOf, layersState } from './shell/layoutBands';
import { samePathText } from './screens/projectMenuModel';
import { resolveSettingsTarget } from './screens/settings/settingsPages';
import { videoFirst } from './stageDefault';

export type Screen =
  'projects' | 'welcome' | 'scene' | 'issues' | 'inspect' | 'reports' | 'settings' | 'globe';
export type StageMode = '3d' | 'map' | 'split';

/** Used until main answers settings:get. Offline first: cloud AI is off. */
export const DEFAULT_SETTINGS: Settings = {
  cloudAi: false,
  theme: 'dark',
  sidebarCollapsed: false,
  dataRoot: '',
  routes: defaultRoutes(),
  direction: 'ltr',
  offlineOnly: false,
  updateCheck: false,
  websiteAutoUpdate: true,
  updateUrl: '',
};

/**
 * A Settings field or section to focus when Settings opens: the agent panel's "Open AI settings",
 * "Offline maps" of the map type picker (Imagery and terrain, where packs are imported), and the
 * sections that moved when Settings was grouped by topic (`screens/settings/settingsPages.ts`).
 */
export type SettingsFocus =
  | 'anthropic-workspace'
  | 'raster-packs'
  | 'processing-engine'
  | 'detection-models'
  | 'detector-library'
  | 'analytics-pack'
  | 'geoid'
  | 'project-privacy'
  | 'project-maps';

/** The pages of the Settings screen (their order, groups and icons: `settingsPages.ts`). */
export type SettingsPage =
  | 'ai'
  | 'local-model'
  | 'models'
  | 'usage'
  | 'privacy'
  | 'identity'
  | 'data'
  | 'tools'
  | 'maps'
  | 'map-sources'
  | 'datums'
  | 'severity'
  | 'classes'
  | 'branding'
  | 'graphics'
  | 'appearance'
  | 'keyboard'
  | 'about'
  | 'project';

export interface ShellState {
  screen: Screen;
  /** Focus this field when Settings opens; cleared once focused. */
  settingsFocus: SettingsFocus | null;
  /**
   * The Settings page something outside Settings asked for (the title bar's Download maps); null
   * once the person picks a page there or leaves Settings, which opens on AI providers.
   */
  settingsPage: SettingsPage | null;
  settings: Settings;
  settingsError: string | null;
  /** null until the first library:list answer. */
  library: LibraryEntry[] | null;
  libraryError: string | null;
  /** The folders of the library, in the order they were made; empty until the first answer. */
  folders: LibraryFolder[];
  /** One sentence after a project was removed from the library; the Projects screen shows it. */
  libraryNotice: string | null;
  /** Path of the project being opened. */
  opening: string | null;
  openError: string | null;
  paletteOpen: boolean;
  stageMode: StageMode;
  /**
   * The stage mode was chosen by opening a video-first project (3D and map side by side), not by
   * the person: the next project that is not video-first goes back to the 3D view.
   */
  stageAuto: boolean;
  /** The right panel of the Scene is folded away (remembered on this machine, panelPrefs.ts). */
  rightCollapsed: boolean;
  /** Temporary scan view. Keep the right panel's previous state, never its temporary fold. */
  scanFocus: { rightCollapsed: boolean } | null;
  /**
   * The agent column of Issues, Media, Detections and Reports is folded away (remembered on this
   * machine, panelPrefs.ts). Folded until the person asks for it.
   */
  agentDockCollapsed: boolean;
  /**
   * The person reopened the left sidebar the window had folded on its own (remembered on this
   * machine, panelPrefs.ts): it stays open in the mid band from then on (shell/layoutBands.ts).
   */
  sidebarReopened: boolean;
  /**
   * The open project's layout preset folds the Layers column in the wide band too (a road
   * project, layout/presets.ts); opening it by hand clears this for the project.
   */
  layersFoldWide: boolean;
  /**
   * Below 1280 px the Layers column is an overlay over the stage: opened by hand, closed again by
   * Escape, a click on the stage or the window crossing into another band (shell/layoutBands.ts).
   */
  layersOverlayOpen: boolean;
  /** The window's width in CSS px, whose band places the Layers column (shell/layoutBands.ts). */
  windowWidth: number;
  /** The left sidebar may fold on its own; false where e2e pins it open (`aio.flags.autoFold`). */
  autoFold: boolean;
  videoDocked: boolean;
  videoHidden: boolean;
  /** Component callouts in 3D: off, one per group, or all. */
  labelMode: LabelMode;
  /** Annotation tools shown under the stage toolbar. */
  annotating: boolean;
  /** Last 3D view per project id, so leaving and returning to Scene keeps the camera. */
  views: Record<string, SavedView>;
  /**
   * A cover-sized JPEG of the 3D view per library id, taken as its scene was left: Change
   * thumbnail offers it as "Use the last 3D view". In memory only.
   */
  lastViews: Record<string, Uint8Array<ArrayBuffer>>;
  /** The point cloud panel (colour, size, budget, EDL) under the stage toolbar is open. */
  cloudPanelOpen: boolean;
  /** The open project came from a `.aio` package (never written to). */
  pkg: PackageInfo | null;
  /** An encrypted package waits for its passphrase. */
  unlock: { path: string; error: string } | null;
  /** The package export dialog is open for this project id. */
  exportFor: string | null;
  /** The open folder project was extracted from a package (`package-origin.json`). */
  origin: PackageOrigin | null;
}

export interface ShellActions {
  init: () => Promise<void>;
  go: (screen: Screen) => void;
  /** Open Settings (AI providers) and focus a field there. */
  openSettings: (focus?: SettingsFocus) => void;
  clearSettingsFocus: () => void;
  /** Open Settings on this page. */
  openSettingsPage: (page: SettingsPage) => void;
  /** The person picked a page in Settings: the page asked for from outside no longer holds. */
  clearSettingsPage: () => void;
  loadLibrary: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<string | null>;
  /**
   * Run a call that changes settings in main and answers with them (the report logo): its
   * settings replace the local ones only if no other change started meanwhile, as for
   * `updateSettings`. Returns the call's answer.
   */
  settingsCall: <T>(
    start: () => Promise<T>,
    settingsOf: (answer: T) => Settings | null,
  ) => Promise<T>;
  /**
   * Ctrl+B: folds the left sidebar (the `sidebarCollapsed` setting) or opens it. A sidebar the
   * window folded on its own opens and stays open (`sidebarReopened`) without a setting change.
   */
  toggleSidebar: () => Promise<void>;
  /** Escape or a click on the stage: the narrow band's Layers overlay closes. */
  closeLayersOverlay: () => void;
  setWindowWidth: (width: number) => void;
  openProject: (path: string, passphrase?: string) => Promise<void>;
  cancelUnlock: () => void;
  /** Pick a `.aio` file and open it. */
  openPackageFile: () => Promise<void>;
  setExportFor: (projectId: string | null) => void;
  closeProject: () => void;
  addProjectFolder: () => Promise<void>;
  /**
   * Folders (or packages) dropped on the library with no project open: each is added as Add
   * project folder adds it, in turn, until one opens a project (an Inspector export, whose picker
   * then asks what to bring in). The folders after that one are read by the same picker: further
   * exports are listed with the first, anything else is named there as left out.
   */
  addFolders: (paths: readonly string[]) => Promise<void>;
  /**
   * The menu of one project on the Projects screen. Each answers null when it worked, else the
   * sentence to show; the library is read again after a rename or a delete.
   */
  revealProject: (entry: LibraryEntry) => Promise<string | null>;
  renameProject: (entry: LibraryEntry, name: string) => Promise<string | null>;
  /** Moves the project folder to the recycle bin; refused while the project is open. */
  deleteProject: (entry: LibraryEntry) => Promise<string | null>;
  /** Takes the project out of the library; its files stay. Sets `libraryNotice` on success. */
  removeProject: (entry: LibraryEntry) => Promise<string | null>;
  dismissLibraryNotice: () => void;
  /** A JPEG for the card, or null to go back to the project's own picture. */
  setThumbnail: (projectId: string, data: Uint8Array<ArrayBuffer> | null) => Promise<string | null>;
  createFolder: (name: string) => Promise<string | null>;
  renameFolder: (folderId: string, name: string) => Promise<string | null>;
  deleteFolder: (folderId: string) => Promise<string | null>;
  /** Puts the project in a folder, or in none (null). */
  moveToFolder: (entry: LibraryEntry, folderId: string | null) => Promise<string | null>;
  chooseDataRoot: () => Promise<void>;
  setPalette: (open: boolean) => void;
  setStageMode: (mode: StageMode) => void;
  toggleRight: () => void;
  /**
   * Fold the right panel away or bring it back. `setRight(false)` is what an action that needs
   * the panel calls (a picked issue's card, Show changes); a selection that merely changes never
   * unfolds it.
   */
  setRight: (collapsed: boolean) => void;
  setScanFocus: (active: boolean) => void;
  toggleAgentDock: () => void;
  /** Fold the agent column away or bring it back. */
  setAgentDock: (collapsed: boolean) => void;
  setVideoDocked: (docked: boolean) => void;
  setVideoHidden: (hidden: boolean) => void;
  setLabelMode: (mode: LabelMode) => void;
  setAnnotating: (on: boolean) => void;
  saveView: (projectId: string, view: SavedView) => void;
  setLastView: (projectId: string, data: Uint8Array<ArrayBuffer>) => void;
  setCloudPanel: (open: boolean) => void;
  /** Show the point cloud panel from anywhere: the scene, in a mode with the 3D view. */
  openCloudPanel: () => void;
  dismissOpenError: () => void;
}

export type Shell = ShellState & ShellActions;

export interface ShellOptions {
  /** Player mode on or off (annotation read-only); called on every project open and close. */
  onReadOnly?: (on: boolean) => void;
  /**
   * Where the folded state of the right panel and of the agent column is kept; the window's local
   * storage by default.
   */
  storage?: PanelStorage | null;
  /** May the left sidebar fold on its own in a narrow window? `window.aio.flags.autoFold` by default. */
  autoFold?: boolean;
  /**
   * The scene of this project is being left (another screen, another project, closed) while its
   * 3D view is still on screen. Called synchronously, before the view goes; must not block.
   */
  onLeaveView?: (projectId: string) => void;
}

/** `window.aio.flags.autoFold` from the preload; off where there is no bridge (unit tests). */
function autoFoldFlag(): boolean {
  if (typeof window === 'undefined') return false;
  const aio = (window as { aio?: { flags?: { autoFold?: boolean } } }).aio;
  return aio?.flags?.autoFold === true;
}

type LayersInputs = Pick<
  ShellState,
  | 'settings'
  | 'windowWidth'
  | 'screen'
  | 'autoFold'
  | 'sidebarReopened'
  | 'layersOverlayOpen'
  | 'layersFoldWide'
  | 'scanFocus'
>;

function layersOf(s: LayersInputs) {
  return layersState({
    setting: s.settings.sidebarCollapsed,
    windowWidth: s.windowWidth,
    screen: s.screen,
    autoFold: s.autoFold,
    reopened: s.sidebarReopened,
    overlayOpen: s.layersOverlayOpen,
    foldWide: s.layersFoldWide,
  });
}

/**
 * Whether the Layers column is out of sight (the rail alone shows): the person's choice, or the
 * window's band (shell/layoutBands.ts).
 */
export function isSidebarFolded(s: LayersInputs): boolean {
  return Boolean(s.scanFocus) || !layersOf(s).shown;
}

/** Whether the Layers column opens over the stage (below 1280 px, shell/layoutBands.ts). */
export function isLayersOverlay(s: LayersInputs): boolean {
  return layersOf(s).overlay;
}

/** The answer of a library change: null when it worked, else the sentence to show. */
function failure(
  answer: { ok: true; value: { ok: boolean; error?: string } } | { ok: false; error: string },
): string | null {
  if (!answer.ok) return answer.error;
  return answer.value.ok ? null : (answer.value.error ?? t('library.failed'));
}

/** A folder path compared as Windows does: either slash, no trailing one, any case. */
const folderKey = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function createShellStore(
  bridge: Bridge,
  workspace: StoreApi<Workspace>,
  options: ShellOptions = {},
): StoreApi<Shell> {
  /**
   * Counts settings changes started here. A whole settings object from main replaces the local
   * one only when no change started after it was asked for: the startup read (which waits for the
   * library, slow with the demo copies) and the answer to an older change must not undo a newer
   * one (a local model chosen meanwhile went back to the default address, localhost:11434).
   */
  let settingsRev = 0;
  /** Counts library reads started here; only the answer to the latest one is kept. */
  let libraryRev = 0;
  let acceptedLibraryRev = 0;
  // Folder size is secondary information. Never hold up project cards or renderer readiness.
  async function readSizes(entries: LibraryEntry[], rev: number): Promise<void> {
    for (const entry of entries) {
      if (rev !== acceptedLibraryRev) return;
      if (entry.sizeState !== 'pending') continue;
      const reply = await bridge.call('library:size', { projectId: entry.id });
      if (rev !== acceptedLibraryRev) return;
      const size = reply.ok ? reply.value : null;
      const library = store.getState().library;
      if (!library) return;
      store.setState({
        library: library.map((e): LibraryEntry => {
          if (e.id !== entry.id || e.path !== entry.path) return e;
          if (!size || (size.partial && !size.sizeBytes)) return { ...e, sizeState: 'unavailable' };
          return { ...e, sizeBytes: size.sizeBytes, sizeState: size.partial ? 'partial' : 'ready' };
        }),
      });
    }
  }
  /** A project being left: its Flyability chambers still waiting their turn are not imported. */
  const dropWaitingChambers = (projectId: string) => {
    void bridge.call('builder:cancelInspectorQueue', { projectId }).catch(() => undefined);
  };
  const setReadOnly = (on: boolean) => {
    options.onReadOnly?.(on);
  };
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const panels = readPanelPrefs(storage);
  // the panels are stored as one value: write them all, so none forgets the others
  const savePanels = (s: PanelPrefs & Pick<ShellState, 'scanFocus'>) => {
    writePanelPrefs(storage, {
      rightCollapsed: s.scanFocus?.rightCollapsed ?? s.rightCollapsed,
      agentDockCollapsed: s.agentDockCollapsed,
      sidebarReopened: s.sidebarReopened,
    });
  };
  /**
   * A folder (or package) into the library, as Add project folder adds it. An Inspector export or
   * folder of exports makes its project, which opens, and the picker (one read of the folder,
   * against that project) asks what to bring in: true then. `rest` are the folders dropped with it
   * and not added yet: the same one picker reads them too, so several exports dropped together
   * make one project and one choice, and a folder among them that holds no export is named in the
   * picker as left out. None is dropped in silence.
   */
  async function addFolder(path: string, rest: readonly string[] = []): Promise<boolean> {
    const { getState: get, setState: set } = store;
    const added = await bridge.call('library:add', { path });
    if (!added.ok) {
      set({ libraryError: added.error });
      return false;
    }
    if (!added.value.ok) {
      set({ libraryError: added.value.error });
      return false;
    }
    await get().loadLibrary();
    const made = added.value.entry;
    if (
      !isInspectorUiOn() ||
      made.purpose !== 'confined-space' ||
      folderKey(made.path) === folderKey(path)
    )
      return false;
    await get().openProject(made.path);
    // the picker imports into the open project: not asked when it did not open
    if (get().openError !== null || get().unlock !== null) return false;
    const { openInspectorPicker } = await import('./flyability/pickerStore');
    await openInspectorPicker(rest.length > 0 ? [path, ...rest] : path);
    return true;
  }

  const store = createStore<Shell>()((set, get) => ({
    screen: 'projects',
    settingsFocus: null,
    settingsPage: null,
    settings: DEFAULT_SETTINGS,
    settingsError: null,
    library: null,
    libraryError: null,
    folders: [],
    libraryNotice: null,
    opening: null,
    openError: null,
    paletteOpen: false,
    stageMode: '3d',
    stageAuto: false,
    rightCollapsed: panels.rightCollapsed,
    scanFocus: null,
    agentDockCollapsed: panels.agentDockCollapsed,
    sidebarReopened: panels.sidebarReopened,
    layersFoldWide: false,
    layersOverlayOpen: false,
    windowWidth: typeof window === 'undefined' ? Infinity : window.innerWidth,
    autoFold: options.autoFold ?? autoFoldFlag(),
    videoDocked: false,
    videoHidden: false,
    labelMode: 'key',
    annotating: false,
    views: {},
    lastViews: {},
    cloudPanelOpen: false,
    pkg: null,
    unlock: null,
    exportFor: null,
    origin: null,

    init: async () => {
      const rev = settingsRev;
      const [settings] = await Promise.all([bridge.call('settings:get', {}), get().loadLibrary()]);
      if (!settings.ok) set({ settingsError: settings.error });
      else if (rev === settingsRev) set({ settings: settings.value, settingsError: null });
    },

    go: (screen) => {
      get().setScanFocus(false);
      leaveScene(screen);
      // leaving Settings forgets the page asked for: it opens on AI providers next time
      set(screen === 'settings' ? { screen } : { screen, settingsPage: null });
    },

    openSettings: (focus) => {
      leaveScene('settings');
      set({
        screen: 'settings',
        settingsFocus: focus ?? null,
        settingsPage: focus ? resolveSettingsTarget(focus).page : null,
      });
    },

    openSettingsPage: (page) => {
      leaveScene('settings');
      // an id from before Settings was grouped by topic still lands on a page
      set({ screen: 'settings', settingsPage: resolveSettingsTarget(page).page });
    },

    clearSettingsPage: () => {
      if (get().settingsPage) set({ settingsPage: null });
    },

    clearSettingsFocus: () => {
      if (get().settingsFocus) set({ settingsFocus: null });
    },

    loadLibrary: async () => {
      // two quick changes read the library twice: an answer older than the latest is dropped
      const req = ++libraryRev;
      const r = await bridge.call('library:list', {});
      if (req !== libraryRev) return;
      if (r.ok) {
        acceptedLibraryRev = req;
        set({ library: r.value, libraryError: null });
        void readSizes(r.value, req);
      } else set({ library: get().library ?? [], libraryError: r.error });
      const f = await bridge.call('library:folders', {});
      if (req !== libraryRev) return;
      if (f.ok && f.value.ok) set({ folders: f.value.folders });
      else if (r.ok) set({ libraryError: f.ok ? (f.value.ok ? null : f.value.error) : f.error });
    },

    updateSettings: async (patch) => {
      const rev = ++settingsRev;
      const before = get().settings;
      set({ settings: { ...before, ...patch } });
      const r = await bridge.call('settings:set', patch);
      if (r.ok) {
        // main writes changes in order, so the newest answer holds every one of them
        if (rev === settingsRev) set({ settings: r.value, settingsError: null });
        return null;
      }
      // Keep the local change so the app stays usable; report the failure.
      set({ settingsError: r.error });
      return r.error;
    },

    settingsCall: async (start, settingsOf) => {
      const rev = ++settingsRev;
      const answer = await start();
      const next = settingsOf(answer);
      if (next && rev === settingsRev) set({ settings: next, settingsError: null });
      return answer;
    },

    toggleSidebar: async () => {
      if (get().scanFocus) {
        get().setScanFocus(false);
        if (!isSidebarFolded(get())) return;
      }
      const s = get();
      if (isLayersOverlay(s)) {
        // below 1280 px: the overlay opens and closes for this session only, on the Scene (the
        // only screen with the column); the fold chosen for the wider bands stays as it was
        if (s.screen === 'scene') set({ layersOverlayOpen: !s.layersOverlayOpen });
        return;
      }
      if (!isSidebarFolded(s)) {
        await s.updateSettings({ sidebarCollapsed: true });
        return;
      }
      // Opening a column the project's preset folded (a road in a wide window): for this project
      // only, the person's choice (layout/layoutStore.ts remembers it)
      if (s.layersFoldWide && !s.settings.sidebarCollapsed && bandOf(s.windowWidth) === 'wide') {
        set({ layersFoldWide: false });
        if (!isSidebarFolded(get())) return;
      }
      // Opening. Where the window's band folds it (the mid band), the reopen is remembered (not
      // a setting), so it stays open in that band from now on.
      const open = { ...s.settings, sidebarCollapsed: false };
      if (isSidebarFolded({ ...s, settings: open, layersFoldWide: false })) {
        set({ sidebarReopened: true });
        savePanels(get());
      }
      if (s.settings.sidebarCollapsed) await s.updateSettings({ sidebarCollapsed: false });
    },
    closeLayersOverlay: () => {
      if (get().layersOverlayOpen) set({ layersOverlayOpen: false });
    },
    setWindowWidth: (windowWidth) => {
      const s = get();
      if (s.windowWidth === windowWidth) return;
      // a band crossed: the overlay closes, so the narrow band always starts with the stage clear
      const crossed = bandOf(s.windowWidth) !== bandOf(windowWidth);
      set(crossed ? { windowWidth, layersOverlayOpen: false } : { windowWidth });
    },

    openProject: async (path, passphrase) => {
      // the project being left: its Flyability chambers still waiting are not imported
      const leaving = workspace.getState().project;
      if (leaving && folderKey(leaving.root) !== folderKey(path)) dropWaitingChambers(leaving.id);
      // A screen picked while the project is still opening (a card, then Reports) is kept.
      const from = get().screen;
      set({ opening: path, openError: null });
      const r = await bridge.call(
        'project:open',
        passphrase === undefined ? { path } : { path, passphrase },
      );
      if (!r.ok) {
        set({ opening: null, openError: r.error });
        return;
      }
      if (!r.value.ok) {
        if (r.value.needsPassphrase) set({ opening: null, unlock: { path, error: r.value.error } });
        else set({ opening: null, openError: r.value.error, unlock: null });
        return;
      }
      const { id, root, manifest, issues } = r.value;
      const pkg = r.value.package ?? null;
      const player = isPlayer(pkg);
      // A bundled demo opens as its working copy, which the library read before the open did not
      // list yet: read it again first, so the open project's card (and the Delete its menu holds
      // back) is the copy from the moment the project counts as open.
      if (!samePathText(root, path)) await get().loadLibrary();
      // Every package is opened in place and never written: no annotation, no issue edits.
      setReadOnly(pkg !== null);
      const another = workspace.getState().project?.id !== id;
      if (another) leaveScene(null);
      workspace.getState().openProject({ id, root, manifest }, issues);
      // drone video first, nothing 3D yet: the flights on the map beside the 3D view
      const first = videoFirst(manifest);
      const { stageAuto, stageMode } = get();
      set({
        stageMode: first ? 'split' : stageAuto ? '3d' : stageMode,
        stageAuto: first,
        opening: null,
        unlock: null,
        pkg,
        // A project extracted from a package says where it came from.
        origin: pkg ? null : (r.value.origin ?? null),
        // annotating is for the project it started in: another project opens without the tools
        annotating: pkg || another ? false : get().annotating,
        screen: get().screen !== from ? get().screen : player ? 'welcome' : 'scene',
      });
      if (pkg) void get().loadLibrary();
    },

    cancelUnlock: () => {
      set({ unlock: null });
    },

    openPackageFile: async () => {
      const pick = await bridge.call('dialog:openFile', {
        title: 'Open a project package',
        filters: [{ name: 'Project package', extensions: ['aio'] }],
      });
      if (!pick.ok) {
        set({ openError: pick.error });
        return;
      }
      if (pick.value.path) await get().openProject(pick.value.path);
    },

    setExportFor: (exportFor) => {
      set({ exportFor });
    },

    closeProject: () => {
      // its Flyability chambers still waiting their turn are not imported
      const open = workspace.getState().project;
      if (open) dropWaitingChambers(open.id);
      leaveScene(null);
      workspace.getState().closeProject();
      setReadOnly(false);
      set({ screen: 'projects', pkg: null, origin: null });
    },

    addProjectFolder: async () => {
      const pick = await bridge.call('dialog:openFolder', { title: 'Add a project folder' });
      if (!pick.ok) {
        set({ libraryError: pick.error });
        return;
      }
      if (pick.value.path) await addFolder(pick.value.path);
    },

    addFolders: async (paths) => {
      for (const [k, p] of paths.entries()) if (await addFolder(p, paths.slice(k + 1))) return;
    },

    revealProject: async (entry) => {
      const r = await bridge.call('library:reveal', { projectId: entry.id });
      const error = !r.ok ? r.error : r.value.ok ? null : r.value.error;
      // no dialog is open for this one: the library's own notice says it
      if (error) set({ libraryError: error });
      return error;
    },

    renameProject: async (entry, name) => {
      const r = await bridge.call('library:rename', { projectId: entry.id, name });
      if (!r.ok) return r.error;
      if (!r.value.ok) return r.value.error;
      // the open project shows its new name at once (sidebar, title bar)
      const open = workspace.getState().project;
      if (open?.root === entry.path)
        workspace.getState().replaceManifest({ ...open.manifest, name: r.value.name });
      await get().loadLibrary();
      return null;
    },

    deleteProject: async (entry) => {
      const open = workspace.getState().project;
      if (open && samePathText(open.root, entry.path))
        return 'This project is open. Close it first, then delete it.';
      const r = await bridge.call('library:delete', { projectId: entry.id });
      // read the folder again either way: what is still on disk stays in the list
      await get().loadLibrary();
      if (!r.ok) return r.error;
      return r.value.ok ? null : r.value.error;
    },

    removeProject: async (entry) => {
      const r = await bridge.call('library:remove', { projectId: entry.id });
      await get().loadLibrary();
      const error = !r.ok ? r.error : r.value.ok ? null : r.value.error;
      if (error !== null) return error;
      const key = entry.package
        ? 'library.removed.package'
        : entry.demo
          ? 'library.removed.demo'
          : 'library.removed';
      set({ libraryNotice: t(key, { project: entry.name, path: entry.path }) });
      return null;
    },

    dismissLibraryNotice: () => {
      set({ libraryNotice: null });
    },

    setThumbnail: async (projectId, data) => {
      const r = await bridge.call('library:setThumbnail', { projectId, data });
      await get().loadLibrary();
      return failure(r);
    },

    createFolder: async (name) => {
      const r = await bridge.call('library:createFolder', { name });
      await get().loadLibrary();
      return failure(r);
    },

    renameFolder: async (folderId, name) => {
      const r = await bridge.call('library:renameFolder', { folderId, name });
      await get().loadLibrary();
      return failure(r);
    },

    deleteFolder: async (folderId) => {
      const r = await bridge.call('library:deleteFolder', { folderId });
      await get().loadLibrary();
      return failure(r);
    },

    moveToFolder: async (entry, folderId) => {
      const r = await bridge.call('library:move', { projectId: entry.id, folderId });
      await get().loadLibrary();
      return failure(r);
    },

    chooseDataRoot: async () => {
      const pick = await bridge.call('dialog:openFolder', { title: 'Choose the data folder' });
      if (!pick.ok) {
        set({ settingsError: pick.error });
        return;
      }
      if (!pick.value.path) return;
      const err = await get().updateSettings({ dataRoot: pick.value.path });
      if (!err) await get().loadLibrary();
    },

    setPalette: (paletteOpen) => {
      set({ paletteOpen });
    },
    setStageMode: (stageMode) => {
      get().setScanFocus(false);
      set({ stageMode, stageAuto: false });
    },
    setScanFocus: (active) => {
      const { scanFocus, rightCollapsed } = get();
      if (active && !scanFocus) set({ scanFocus: { rightCollapsed }, rightCollapsed: true });
      if (!active && scanFocus) set({ scanFocus: null, rightCollapsed: scanFocus.rightCollapsed });
    },
    toggleRight: () => {
      get().setRight(!get().rightCollapsed);
    },
    setRight: (rightCollapsed) => {
      get().setScanFocus(false);
      if (get().rightCollapsed === rightCollapsed) return;
      set({ rightCollapsed });
      savePanels(get());
    },
    toggleAgentDock: () => {
      get().setAgentDock(!get().agentDockCollapsed);
    },
    setAgentDock: (agentDockCollapsed) => {
      if (get().agentDockCollapsed === agentDockCollapsed) return;
      set({ agentDockCollapsed });
      savePanels(get());
    },
    setVideoDocked: (videoDocked) => {
      set({ videoDocked });
    },
    setVideoHidden: (videoHidden) => {
      get().setScanFocus(false);
      set({ videoHidden });
    },
    setLabelMode: (labelMode) => {
      set({ labelMode });
    },
    setAnnotating: (annotating) => {
      // A package is never annotated.
      set({ annotating: annotating && get().pkg === null });
    },
    saveView: (projectId, view) => {
      set({ views: { ...get().views, [projectId]: view } });
    },
    setLastView: (projectId, data) => {
      set({ lastViews: { ...get().lastViews, [projectId]: data } });
    },
    setCloudPanel: (cloudPanelOpen) => {
      set({ cloudPanelOpen });
    },
    openCloudPanel: () => {
      const { stageMode } = get();
      set({
        screen: 'scene',
        stageMode: stageMode === 'map' ? '3d' : stageMode,
        cloudPanelOpen: true,
      });
    },
    dismissOpenError: () => {
      set({ openError: null });
    },
  }));

  // any screen change closes the narrow band's Layers overlay: it never waits open for the Scene
  store.subscribe((s, prev) => {
    if (s.screen !== prev.screen && s.layersOverlayOpen)
      store.setState({ layersOverlayOpen: false });
  });

  /** Before the scene of the open project goes: let the caller take a picture of its 3D view. */
  function leaveScene(next: Screen | null): void {
    const id = workspace.getState().project?.id;
    if (!id || store.getState().screen !== 'scene' || next === 'scene') return;
    try {
      options.onLeaveView?.(id);
    } catch {
      // a picture that cannot be taken never holds anything up
    }
  }

  return store;
}

let shellStore: StoreApi<Shell> | null = null;
let leaveViewHook: ((projectId: string) => void) | null = null;

/**
 * What the app shell does as the scene of a project is left (library/lastView.ts takes a picture
 * of the 3D view). Set at start-up, so this module does not load the 3D export code.
 */
export function onLeaveView(hook: ((projectId: string) => void) | null): void {
  leaveViewHook = hook;
}

/** The app-wide shell store, bound to window.aio and the app workspace. */
export function getShell(workspace: StoreApi<Workspace>): StoreApi<Shell> {
  shellStore ??= createShellStore(createBridge(window.aio), workspace, {
    onReadOnly: (on) => {
      setAnnotateReadOnly(on);
      volumetric.getState().setReadOnly(on);
    },
    onLeaveView: (id) => {
      leaveViewHook?.(id);
    },
  });
  return shellStore;
}

export function useShellStore<T>(store: StoreApi<Shell>, selector: (s: Shell) => T): T {
  return useStore(store, selector);
}

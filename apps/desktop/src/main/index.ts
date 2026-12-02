// First: legacy STRATLAS_* environment names count as QUADRION_* (legacyEnv.ts).
import './legacyEnv';
import {
  agentToolNames,
  builtInProviders,
  createAgentRuntime,
  createProviderRegistry,
  createScriptedProvider,
} from '@aio/ai/main';
import { brand, privacyPolicyLink, urlSchemes } from '@aio/brand';
import {
  AI_REQUEST_FILE_EXTENSION,
  ChangeThresholds,
  DETECTOR_FILE_EXTENSION,
  emptyRemovalPlan,
  GPU_PIPELINES,
  ipcEvents,
  PACKAGE_EXTENSION,
  VLM_SERVER_STATE,
  type AddonKind,
  type IpcChannel,
  type IpcEvent,
  type IpcRequest,
  type IpcResponse,
  type JobEvent,
  type LibraryEntry,
  type ReportBrandingSettings,
  type Settings,
} from '@aio/schema';
import { en } from '@aio/ui/i18n/en';
import { Entry } from '@napi-rs/keyring';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  net,
  protocol,
  screen,
  session,
  shell,
} from 'electron';
import { existsSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { arch, release, totalmem, userInfo } from 'node:os';
import { join } from 'node:path';
import licenses from 'virtual:licenses';
import releaseNotes from 'virtual:release-notes';
import { createAiProjectStore, readAiPolicy } from './aiProjects';
import { listConversations, loadConversation, saveConversation } from './conversations';
import { coverFile, coverStamp, registerCoverIpc } from './covers';
import {
  demoLibraryPaths,
  demoOpenPath,
  demoRoot,
  demoWorkingCopy,
  findDemos,
  markDemoEntries,
} from './demo';
import { createExportJobs, hasStockpileVolume, VOLUMETRIC_NONE } from './exports/jobs';
import { printReport, reportModel } from './exports/reportWindow';
import { hasSurveyMeasurements, surveyRunIds, surveySurfaceIds } from './exports/survey';
import { readNarrative, readPackageNarrative, writeNarrative } from './narrative';
import { readPackageReportText, readReportText, writeReportText } from './reportText';
import { saveReportViews } from './reportViews';
import { readOrientation, readPackageOrientation, writeOrientation } from './orientation';
import { writeSelection } from './selection';
import { listReports } from './exports/reports';
import { runInUtility } from './exports/utility';
import {
  builderAltitudePlan,
  builderInspectorScan,
  flyabilityPackRefusal,
  FLYABILITY_PACK_FEATURE,
  builderCloudDates,
  builderAddDrawingPage,
  builderCloseDrawing,
  drawingJobRefusal,
  builderEnsureCapture,
  builderImport,
  builderRenameSpace,
  spaceInLineRefusal,
  importRuns,
  builderTemplates,
  builderUpdateCapture,
  builderUpdateClasses,
  builderAddSeverityModel,
  builderRemoveCapture,
  builderLayerExtents,
  builderRecentre,
  builderUpdateLayers,
  createBuilderProject,
  photoGps,
} from './builder';
import { convertMedia } from './convertMedia';
import { rotateProjectPhoto } from './rotatePhoto';
import { builderPipelineJobs } from './builderJobs';
import { INSPECTOR_QUEUED, inspectorLane } from './inspectorLane';
import { inspectorLaneMemo, videoLaneMemo } from './inspectorLaneMemo';
import {
  dropCopiesOfRemovedSpaces,
  inspectorVideoLane,
  VIDEOS,
  videoStartAnswer,
} from './inspectorVideos';
import { PICK_TITLE, prepareSource } from './inspectorVideoSource';
import { jobSpaceFiler, noteJobSpace } from './jobSpaces';
import {
  listProjectWalks,
  packageWalkProcessing,
  packageWalks,
  projectWalkProcessing,
  walksListAnswer,
  WALK_PACK_FEATURE,
  walkPackRefusal,
} from './walks';
import {
  COMPONENT_EVIDENCE_PACK_FEATURE,
  EVIDENCE_PACK_FEATURE,
  evidenceJobPackRefusal,
} from './evidencePack';
import {
  PANO_PACK_FEATURE,
  PANO_QUEUED,
  fileLaneRun,
  panoThumbs,
  relayJobEvent,
  laneSphere,
  stitchLane,
  panoFiler,
  panoImportAnswer,
  panoImports,
  panoPackRefusal,
  panoScanCache,
  scanPanoPaths,
} from './panos';
import { registerChangeIpc } from './change';
import { createFactService, registerFactIpc, runInProcess } from './facts';
import { createMcpHost } from './mcp';
import { createWorkerRunner } from './factsWorkerRunner';
import { registerInferenceIpc } from './inference';
import {
  electronInference,
  inferenceHost,
  inferenceKnown,
  installedModels,
} from './inference/electron';
import { registerLocalModelsIpc, type LocalServerSeen } from './localModels';
import { readCloudDrawings, registerModelBuilderIpc } from './modelBuilder';
import { registerEngineeringIpc } from './engineering';
import { engineerRuntimeHost, registerEvidencePolicyIpc, resizeDataUrl } from './evidencePolicy';
import { createBlobService, registerBlobsIpc } from './blobs';
import { houseSignOff, registerCollabIpc } from './collab';
import {
  createDeviceKeys,
  createIdentityService,
  createIdentityStore,
  identityPath,
  profileFromArgv,
  profileUserData,
  profileVaultService,
  registerIdentityIpc,
} from './identity';
import {
  createLaunchSettingsStore,
  launchSettingsPath,
  registerLaunchSettingsIpc,
} from './launchSettings';
import {
  collabIdentity,
  collabMembers,
  collabOps,
  deviceSource,
  journalIdentity,
  teamJournal,
} from './identityPorts';
import { createJournalService, registerJournalIpc } from './journal';
import { createAuditExport } from './exports/audit';
import { registerSyncIpc } from './sync';
import { createTeamConfigStore } from './sync/config';
import { startSync } from './sync/electron';
import { registerTeamServerIpc, teamServers } from './teamServer';
import { globeProjectReader, registerGlobeIpc } from './globe';
import { listRasterPacks, registerRasterPacksIpc } from './packs/raster';
import { embeddedRasterPacks, findEmbeddedRaster } from './packs/rasterEmbed';
import { createOnlineSettingsStore, onlineSettingsPath } from './onlineSettings';
import { createMapKeys, registerMapKeysIpc } from './onlineMaps';
import { createOnlineTiles, fakeTileFetch } from './onlineTiles';
import {
  gpusFromInfo,
  guardOdmHandle,
  latestAccuracyRun,
  nodePhotoSystem,
  odmMemoryEnv,
  PHOTO_PACK,
  photoBusyRefusal,
  photoJobAtWork,
  photoJobEnv,
  processingVerdict,
  registerPhotogrammetryIpc,
} from './photogrammetry';
import { currentOdm, odmJobEnv, odmStatus, type OdmDeps } from './odm/install';
import { registerOdmIpc } from './odm/ipc';
import { nodeOdmSystem } from './odm/system';
import { registerTilesetsIpc } from './tilesets';
import type { DraftOp } from '@aio/journal';
import { registerGeodesyIpc } from './geodesy';
import { geoidJobEnv, packGeoidDirsOf, registerGeoidPacksIpc } from './packs/geoid';
import { readMeasurements, registerSurveyIpc } from './survey';
import { registerTelecomIpc } from './telecom';
import { telecomLabelHost } from './telecomAi';
import {
  ANTENNA_FLAG_PACK_FEATURE,
  ANTENNA_PACK_FEATURE,
  antennaPackRefusal,
  readAntennaDeletions,
  readAntennaInventory,
} from './telecomPack';
import { registerThermalIpc } from './thermal';
import { registerAgentMemoryIpc } from './agentMemory';
import {
  THERMAL_HOTSPOTS_PACK_FEATURE,
  THERMAL_PACK_FEATURE,
  thermalPackRefusal,
} from './thermalPack';
import { RF_PACK_FEATURE, rfPackRefusal } from './rfPack';
import { registerSurveyAiIpc } from './surveyAi';
import { createSegmenter } from './inference/segment';
import { qaJobEvents, registerSurveyQaIpc } from './surveyQa';
import { registerSurveyOverlaysIpc } from './surveyOverlays';
import { registerSurveyHydroIpc } from './surveyHydro';
import {
  CLEAN_PACK_FEATURE,
  cleanLayerInSpace,
  cleanPackRefusal,
  registerPointcloudCleanupIpc,
} from './pointcloudCleanup';
import { registerSurveyHaulIpc } from './surveyHaul';
import { createTestVault, useTestVault } from './testVault';
import { importLogo, removeLogo } from './branding';
import { putThumb } from './thumbs';
import { CSP_PROBE, GLOBE_PROBE, RENDERER_PROBE, smokeProbe, writeSmokeReport } from './smoke';
import { nativeImageOps } from './images';
import { validated, type Handler } from './ipc';
import { findPack, findPdal, JobRunner, JobStore, openTarget, safeJobEvent } from './jobs';
import { findFfmpeg } from './jobs/pack';
import { packArchivePlaces, registerPipelinePackIpc } from './jobs/packInstall';
import { resolveDetectors } from './analytics/detectors';
import { registerDetectorsIpc } from './analytics/detectorsIpc';
import { createLocalAsk } from './analytics/ask';
import { createBundledAgent } from './analytics/agentModel';
import { registerBundledAgentIpc } from './bundledAgentIpc';
import { detectJobGate, detectLane } from './analytics/gate';
import { checkHardware, execNvidiaSmi } from './analytics/hardware';
import { ledgerDir, registerLedgerIpc } from './analytics/ledgerIpc';
import { examplesForRun } from './analytics/fewShot';
import {
  DETECT_FRAMES_PACK_FEATURE,
  DETECT_PACK_FEATURE,
  detectPackRefusal,
} from './analytics/detectPack';
import { WALK_TRACK_PACK_FEATURE, walkTrackPackRefusal } from './walkTrackPack';
import { localVlmModel } from './analytics/models';
import { findAnalyticsPack, unusablePacks } from './analytics/pack';
import { registerAnalyticsPackIpc } from './analytics/packIpc';
import {
  depthBandRefusal,
  GROUND_PACK_FEATURE,
  groundGate,
  installedAddon,
  LIFT_PACK_FEATURE,
  liftRefusal,
  listInstalledAddons,
  packProblem,
  readGroundAddon,
  registerAddonsIpc,
} from './addons';
import { netCatalogueFetch } from './addons/netCatalogueFetch';
import { registerRequestsIpc } from './analytics/requestsIpc';
import { nodeVlmServerDeps, VlmServer } from './analytics/server';
import { createKeyVault } from './keys';
import { createClassLibraryStore } from './classLibrary';
import { addToLibrary, createLibraryStore, listLibrary } from './library';
import { registerLayerIpc } from './layers';
import { registerLibraryActionsIpc, samePath } from './libraryActions';
import {
  applyLibraryView,
  createLibraryViewStore,
  libraryKey,
  registerLibraryFoldersIpc,
} from './libraryView';
import {
  PACKAGE_REFUSAL,
  emptyTrashAnswer,
  removalPlanAnswer,
  removeAnswer,
  removeWalkAnswer,
  trashAnswer,
  type RemovalDeps,
} from './removal';
import { builderRereadPhotos } from './reread';
import { captureConsole, exportLogs } from './logs';
import { openProjectSizes } from './diagnostics/bundle';
import { createCrashStore } from './diagnostics/crash';
import { localAiSection, packageVersionOf } from './diagnostics/localAi';
import {
  createProcessLogs,
  installCrashHandlers,
  registerDiagnosticsIpc,
  startCrashReporter,
} from './diagnostics/electron';
import { registerSecret } from './diagnostics/redact';
import { embeddedPacks, findEmbedded, listWithEmbedded } from './packs/embed';
import { httpSource } from './packs/extract';
import { createPackManager } from './packs/manager';
import { buildSource, findLatestBuild } from './packs/pmtiles';
import { restoreArgs } from './update/rollback';
import { createUpdateService, runRestore } from './update/service';
import { createUpdateWorkGate, runWithUpdateWork } from './update/workGate';
import { createWebsiteClient } from './update/websiteClient';
import { createWebsiteStorage } from './update/websiteStorage';
import { createWebsiteUpdater } from './update/websiteUpdater';
import { managedKitRecovery, rollbackManagedKit } from './update/managedKits';
import { createWebsiteUpdateFixture } from './update/websiteFixture';
import {
  OFFSCREEN_SWITCHES,
  offscreenOrigin,
  outerSizeFor,
  windowMode,
  windowSize,
} from './windowMode';
import { installMenu } from './menu';
import { appUserModelId } from './appUserModel';
import { linkOpenPrompt, linkPathFromArgv, parseAppLink } from './appLink';
import { externalLinkAllowed, linkHost, popupAction } from './popup';
import {
  checkExport,
  createPackageJobs,
  createPlanCache,
  exportFormatRefusal,
  packagePathFromArgv,
  packageReports,
  ProjectPolicy,
  stagePackageExport,
} from './packages';
import { createRf, rfBuiltinDir } from './rf';
import { openProject, ProjectRegistry, readManifest, writeProjectIssues } from './project';
import { readPackageVolumes, readVolumes, writeBoundaries } from './boundaries';
import { readPackageTemplate, readTemplate, templateError, writeTemplate } from './reportTemplate';
import { folderFiles, packageFiles, readDetectionPasses, writeDetectionPass } from './detections';
import { createMaskAssist, loadOnnxRuntime } from './maskAssist';
import { resolveInside } from './protocol/paths';
import { writeCentreline } from './centreline';
import { createAioHandler } from './protocol/handler';
import { APP_CSP, cspForUrl, devAppCsp } from './csp';
import { isAppSender, rendererUrlAllowed } from './rendererUrl';
import { checkDataRootChange, createPickedFolders, dataRootError } from './dataRoot';
import { saveFile } from './saveFile';
import { savePath } from './exports/savePath';
import { aiGates } from './aiGates';
import { createSettingsStore, defaultDataRoot, defaultSettings, fromPage } from './settings';
import { assertWritable, installRealDataGuard } from './realDataGuard';
import { migrateLegacyUserData } from './userDataMigration';

// An app started by an e2e test (QUADRION_E2E=1) refuses every write under the founder's real data
// root (QUADRION_REAL_DATA_ROOT, default E:\Stratlas Data), before anything else runs.
installRealDataGuard(process.env);

// --profile=<name>: a second person on one PC (tests, training), with its own userData folder
// (and with it the single-instance lock) and its own vault service (identity.ts).
const profile = profileFromArgv(process.argv);
// Tests and side-by-side dev runs can isolate their profile (and with it the single-instance lock).
const userDataOverride = process.env.QUADRION_USER_DATA;
if (userDataOverride) app.setPath('userData', userDataOverride);
// Since the rename the folder is ...\Quadrion AI: the old ...\Stratlas folder is copied over once,
// before anything reads it (userDataMigration.ts). Never stops the start.
const userDataMigration = (() => {
  try {
    return migrateLegacyUserData({
      userData: app.getPath('userData'),
      appData: app.getPath('appData'),
      packaged: app.isPackaged,
      overridden: Boolean(userDataOverride),
    });
  } catch (e) {
    return { kind: 'error' as const, error: String(e) };
  }
})();
if (profile) app.setPath('userData', profileUserData(app.getPath('userData'), profile));

const dev = !app.isPackaged;

// Main, renderer and utility process logs in <userData>/logs (Settings, About, Export logs).
const logsDir = join(app.getPath('userData'), 'logs');
const processLogs = createProcessLogs(logsDir);
const appLog = processLogs.main;
captureConsole(appLog);
if (userDataMigration.kind === 'copied')
  console.warn(
    `Settings folder copied from ${userDataMigration.from} (${userDataMigration.copied.join(', ')}${userDataMigration.failed.length ? `; not copied: ${userDataMigration.failed.join(', ')}` : ''}).`,
  );
else if (userDataMigration.kind === 'error')
  console.warn(`Settings folder copy failed: ${userDataMigration.error}`);
// Crash dumps and crash reports stay on this computer (Settings, About, Export diagnostics).
startCrashReporter();
const crashes = createCrashStore(join(app.getPath('userData'), 'crash-reports'), {
  version: app.getVersion(),
  electron: process.versions.electron,
  platform: `${process.platform} ${release()} ${arch()}`,
});
// Only an unpackaged build loads the dev server (legacyEnv.ts also drops the variable when packaged).
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
/** The main window's page in a build (the only page that may call main without a dev server). */
const RENDERER_INDEX = join(import.meta.dirname, '../renderer/index.html');

// aio:// serves project files and map packs with range requests.
// Test and agent runs (isolated profiles) keep their windows off-screen; see windowMode.ts.
const winMode = windowMode(process.env);
if (winMode === 'offscreen') {
  for (const [name, value] of OFFSCREEN_SWITCHES) app.commandLine.appendSwitch(name, value);
}

/** Off-screen placement for every window when running under an isolated profile. */
function placement(width: number): { x?: number; y?: number; skipTaskbar?: boolean } {
  if (winMode !== 'offscreen') return {};
  const displays = screen.getAllDisplays().map((d) => d.bounds);
  return { ...offscreenOrigin(displays, width), skipTaskbar: true };
}

/** Show a window without stealing focus when it lives off-screen. */
function reveal(win: BrowserWindow): void {
  if (winMode === 'offscreen') win.showInactive();
  else win.show();
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'aio',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

const registry = new ProjectRegistry();
const settings = createSettingsStore(
  join(app.getPath('userData'), 'settings.json'),
  defaultSettings(
    defaultDataRoot({
      env: process.env,
      platform: process.platform,
      documents: app.getPath('documents'),
      exists: existsSync,
    }),
  ),
);
const library = createLibraryStore(join(app.getPath('userData'), 'library.json'));
const classLibrary = createClassLibraryStore(join(app.getPath('userData'), 'class-library.json'));
/** The person's report logo (Settings, Report branding). */
const brandingDir = () => join(app.getPath('userData'), 'branding');
/** Working copies of the bundled demo projects (see demo.ts). */
const demoCopyRoot = () => join(app.getPath('userData'), 'demo');
const bundledDemos = () =>
  findDemos(
    demoRoot({ env: process.env, packaged: app.isPackaged, resourcesPath: process.resourcesPath }),
  );
/** Is this path one of the demo projects that ship with the app (or its working copy)? */
const isDemoPath = async (path: string): Promise<boolean> => {
  const demos = await bundledDemos();
  const known = [
    ...(demos?.projects ?? []),
    ...(await demoLibraryPaths(demos, demoCopyRoot())).map((d) => d.path),
  ];
  return known.some((p) => samePath(p, path));
};
/** Hidden cards, library folders and placements on this computer (libraryView.ts). */
const libraryView = createLibraryViewStore(join(app.getPath('userData'), 'library-view.json'));
/** Per-computer library covers (covers.ts, `aio://cover/<hash>.jpg`). */
const coversDir = () => join(app.getPath('userData'), 'covers');
/** The library as this computer shows it: hidden cards out, folders and custom covers in. */
const listView = async (entries: LibraryEntry[]): Promise<LibraryEntry[]> =>
  applyLibraryView(entries, (await libraryView.read()).view, (key) => coverStamp(coversDir(), key));
/** Every library entry with its demo marks, before the view is applied. */
const libraryEntries = async (): Promise<LibraryEntry[]> => {
  const { dataRoot } = await settings.get();
  const demos = await demoLibraryPaths(await bundledDemos(), demoCopyRoot());
  const entries = await listLibrary({
    dataRoot,
    extraPaths: [...(await library.paths()), ...demos.map((d) => d.path)],
    registry,
  });
  return markDemoEntries(entries, demos);
};
/** Thumbnails the renderer generated for project images without their own (Media). */
const thumbsDir = () => join(app.getPath('userData'), 'cache', 'thumbs');
/** M9 T6: binaries by content (`blobs:*`, and files this computer lacks on `aio://`). */
const blobs = createBlobService({
  userData: app.getPath('userData'),
  projectRoot: (id) => registry.root(id),
  capBytes: () => (settings.current().team?.blobCacheGb ?? 50) * 1024 ** 3,
  emit: (e) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('blobs:progress', e);
  },
  // registered binaries are `blob.add` ops of this device's journal chain (T1)
  register: async (_projectId, root, refs) => {
    await journal.append(
      root,
      refs.map((r) => ({ kind: 'blob.add', target: { rec: 'blob', id: r.sha256 }, payload: r })),
    );
  },
});
const policy = new ProjectPolicy(registry);
/** The last local model server discovery reached in this run (kind and version, for diagnostics). */
let localServerSeen: LocalServerSeen | null = null;
// A `.aio` the app was started with (double-click); the renderer takes it once at start.
// A path from a `<urlScheme>://` link (a web page can make one) opens only after the person
// confirms it (`confirmLinkOpen`); a double-clicked package opens straight away.
const argvPackage = packagePathFromArgv(process.argv);
let pendingOpenPath: string | null = argvPackage ?? linkPathFromArgv(process.argv, urlSchemes);
let pendingFromLink = argvPackage === null && pendingOpenPath !== null;

/** Ask the person before a package a link named opens. */
async function confirmLinkOpen(path: string): Promise<boolean> {
  const options = linkOpenPrompt(path, brand.productName);
  const win = mainWindow;
  const r = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  return r.response === 0;
}
// An isolated profile (tests, demos) gets its own vault service, so it never reads or writes the
// person's real API keys.
const keyService = profileVaultService(
  process.env.QUADRION_USER_DATA ? `${brand.appId}.isolated` : brand.appId,
  profile,
);
// Automated runs on an isolated profile keep every key (API keys, the device key) in a TEST-ONLY
// file in their throwaway userData instead of the OS vault (testVault.ts): the isolated service
// is one per machine, so a key a test stored there would be found by every later run.
const vaultEntry = useTestVault(process.env)
  ? createTestVault(app.getPath('userData'))
  : (service: string, account: string) => new Entry(service, account);
const keys = createKeyVault(keyService, vaultEntry);
/** The app as pipeline packs see it: a pack declaring an app range without this version is refused. */
const packApp = { version: app.getVersion(), name: brand.productName };
/** This computer as pack manifests name it (`win32-x64`). */
const packPlatform = `${process.platform}-${process.arch}`;
const appStamp = { name: brand.productName, version: app.getVersion() };
// One device key per profile (M9 integration): T2's identity service, vault account
// `device-signing` under the profile's service, in the same vault as the API keys.
const identityService = createIdentityService({
  store: createIdentityStore(identityPath(app.getPath('userData')), {
    osUser: () => osUser().user,
  }),
  keys: createDeviceKeys(keyService, vaultEntry, registerSecret),
  // T2's team ops go through T1's journal service, the only writer of `journal/`
  journal: teamJournal(() => journal),
  projectRoot: (id) => registry.root(id),
  isPackage: (id) => registry.package(id) !== undefined,
  chooseCardPath: (name) =>
    chooseSavePath(join(app.getPath('downloads'), name), {
      name: 'Identity card',
      extensions: ['aioid'],
    }),
  app: { name: brand.productName, version: app.getVersion() },
});
/** userData `team/projects.json`: per folder, the replica id and sharing setup (T5). */
const teamConfig = createTeamConfigStore(join(app.getPath('userData'), 'team', 'projects.json'));
// M1: the project fact index (derived, never the truth), one SQLite file per folder in userData.
// reading, extracting and writing the index run in a worker thread, off main's thread
const factsWorker = createWorkerRunner(join(import.meta.dirname, 'factsWorker.js'), {
  fallback: runInProcess,
  log: (line) => {
    appLog.write('warn', [line]);
  },
});
const facts = createFactService({
  run: factsWorker,
  dir: join(app.getPath('userData'), 'fact-index'),
  root: (id) => registry.root(id),
  isPackage: (id) => registry.package(id) !== undefined,
  emit: (e) => {
    const parsed = ipcEvents['facts:changed'].safeParse(e);
    if (parsed.success) targetWindow()?.webContents.send('facts:changed', parsed.data);
  },
  log: (line) => {
    appLog.write('info', [line]);
  },
});
// M9 T1: every project write appends a signed op to this device's journal chain first.
const journal = createJournalService({
  userData: app.getPath('userData'),
  projects: registry,
  identity: journalIdentity(identityService, appStamp),
  replicaOf: async (root) => (await teamConfig.get(root)).replicaId,
  emitChanged: (e) => {
    facts.changed(e.projectId);
    const parsed = ipcEvents['journal:changed'].safeParse(e);
    if (parsed.success) targetWindow()?.webContents.send('journal:changed', parsed.data);
  },
});

let mainWindow: BrowserWindow | null = null;

/** Window chrome colours per resolved theme (title bar overlay, first paint). */
const CHROME = {
  dark: { background: '#0f1318', overlay: '#11161c', symbols: '#c9d1dc' },
  light: { background: '#eef1f4', overlay: '#f3f5f7', symbols: '#2c333c' },
} as const;

const chrome = () => CHROME[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];

/** Follow the theme setting in native UI (dialogs, menus, title bar buttons). */
function applyTheme(theme: Settings['theme']): void {
  nativeTheme.themeSource = theme;
  const c = chrome();
  for (const win of BrowserWindow.getAllWindows()) {
    win.setBackgroundColor(c.background);
    if (process.platform === 'win32' && win === mainWindow) {
      win.setTitleBarOverlay({ color: c.overlay, symbolColor: c.symbols, height: 40 });
    }
  }
}

function broadcast<
  E extends
    | 'packs:job'
    | 'update:progress'
    | 'websiteUpdate:status'
    | 'pipelinePack:progress'
    | 'analyticsPack:progress'
    | 'addons:progress'
    | 'odm:progress'
    | 'detect:queue',
>(event: E, payload: IpcEvent<E>): void {
  const parsed = ipcEvents[event].safeParse(payload);
  if (!parsed.success) return;
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(event, parsed.data);
}

// The map pack download is one of only two network paths (the other is cloud AI), and runs
// only when the person starts it in Settings, Maps. Planet builds come from Protomaps (or the
// QUADRION_PACK_SOURCE mirror) by HTTP ranges, so a cut-off download continues where it stopped.
const planetBuilds = buildSource(process.env);
// Map data is fetched in its own session: the default session blocks every http(s) request so
// the renderer stays offline by construction (hardenSession).
const mapFetch = (url: string, init?: RequestInit) =>
  session.fromPartition('stratlas-maps').fetch(url, init);
const packs = createPackManager({
  packsDir: () => join(settings.current().dataRoot, 'packs'),
  offlineOnly: () => settings.current().offlineOnly === true,
  emit: (job) => {
    broadcast('packs:job', job);
  },
  source: (url, identity) => httpSource(url, mapFetch, identity),
  buildBase: planetBuilds.base,
  latestBuild: (signal) => findLatestBuild(mapFetch, signal, planetBuilds),
});

// Online maps (ADR 0007, amendments of 10 and 14 Oct 2026): a network path that, like the others,
// runs only on the person's say. Off by default; `onlineTiles.ts` refuses every tile unless the
// person switched online maps on (userData online.json, not a settings.json field:
// onlineSettings.ts), adds a provider's key from the vault in main only, asks the services only
// while the workstation is not offline-only, keeps Sentinel-2 tiles in
// <userData>/cache/online-tiles and holds Esri and Mapbox tiles in memory only.
const onlineSettings = createOnlineSettingsStore(onlineSettingsPath(app.getPath('userData')));
const e2eRun = process.env.QUADRION_E2E === '1';
/**
 * QUADRION_ONLINE_TILES_TEST=1: an end-to-end test stands in for the service with tiles made here
 * (one flat colour), and reads the addresses asked for from `__aioOnlineTileRequests`. Only an
 * isolated profile of an e2e run can ask for it, so a person's installation never runs it.
 */
const fakeOnlineTiles =
  !app.isPackaged &&
  e2eRun &&
  process.env.QUADRION_ONLINE_TILES_TEST === '1' &&
  Boolean(process.env.QUADRION_USER_DATA);
const onlineTileRequests: string[] = [];
if (fakeOnlineTiles)
  Object.defineProperty(globalThis, '__aioOnlineTileRequests', { value: onlineTileRequests });
const mapKeys = createMapKeys(keys);
const onlineTiles = createOnlineTiles({
  switches: () => ({
    enabled: onlineSettings.current().enabled,
    offlineOnly: settings.current().offlineOnly === true,
  }),
  key: (provider) => mapKeys.get(provider),
  cacheDir: () => join(app.getPath('userData'), 'cache', 'online-tiles'),
  // an e2e run never reaches the service: there is no fetcher at all unless the spec asks for
  // the fake one
  fetch: fakeOnlineTiles
    ? fakeTileFetch(() => {
        // 256 x 256 of one green; red and blue are equal, so the platform's byte order of a
        // bitmap (BGRA or RGBA) does not change the colour
        const px = Buffer.alloc(256 * 256 * 4);
        for (let i = 0; i < px.length; i += 4) px.set([30, 170, 30, 255], i);
        return nativeImage.createFromBitmap(px, { width: 256, height: 256 }).toJPEG(80);
      }, onlineTileRequests)
    : e2eRun
      ? null
      : (url, init) => mapFetch(url, init),
  userAgent: `${brand.productName}/${app.getVersion()} (desktop app; online maps)`,
});

// Updates (ADR 0003): from a file, or from the optional feed only when the person presses Check
// now; a copy of this version is kept before any installer runs, for rollback.
let websiteFixtureBusy = false;
const updateWorkGate = createUpdateWorkGate(
  () =>
    websiteFixtureBusy ||
    jobs.hasActiveWork() ||
    panoLane.running() !== null ||
    panoLane.waiting().length > 0 ||
    inspectorQueue.waiting().length > 0 ||
    packs.jobs().some((p) => p.state === 'running' || p.state === 'verifying'),
);
const updates = createUpdateService({
  acquireRestart: () => updateWorkGate.acquire(),
  settings: () => settings.current(),
  settled: () => settings.settled(),
  log: (level, line) => {
    appLog.write(level, [line]);
  },
  progress: (p) => {
    broadcast('update:progress', p);
  },
  notes: releaseNotes,
});

const websitePolicy = () => ({
  enabled: settings.current().websiteAutoUpdate !== false,
  offline: settings.current().offlineOnly === true,
});
const websiteClient = createWebsiteClient({
  allowed: () => websitePolicy().enabled && !websitePolicy().offline,
  fetch: (url, init) => session.fromPartition('quadrion-website-updates').fetch(url, init),
  secret: registerSecret,
  vault: {
    read: () => new Entry(brand.appId, 'website-refresh').getPassword(),
    write: (value) => {
      const entry = new Entry(brand.appId, 'website-refresh');
      if (value !== null) entry.setPassword(value);
      else {
        try {
          entry.deletePassword();
        } catch {
          /* An absent entry is already signed out. */
        }
        if (entry.getPassword()) {
          entry.setPassword('');
          if (entry.getPassword()) throw new Error('The website credential could not be removed.');
        }
      }
    },
  },
});
const websiteStorage = createWebsiteStorage({
  dir: join(app.getPath('userData'), 'updates', 'website'),
  dataRoot: () => settings.current().dataRoot,
  currentVersion: app.getVersion(),
  acquireRepair: () => updateWorkGate.acquire(),
  client: websiteClient,
  verifyInstaller: updates.verifyWebsiteInstaller,
});
const websiteUpdater =
  !app.isPackaged &&
  e2eRun &&
  Boolean(process.env.QUADRION_USER_DATA) &&
  process.env.QUADRION_WEBSITE_UPDATE_TEST === '1'
    ? createWebsiteUpdateFixture({
        policy: websitePolicy,
        gate: updateWorkGate,
        setBusy: (busy) => {
          websiteFixtureBusy = busy;
        },
        emit: (status) => {
          broadcast('websiteUpdate:status', status);
        },
      })
    : createWebsiteUpdater({
        currentVersion: app.getVersion(),
        unsupportedReason:
          process.env.QUADRION_PIPELINE_PACK || process.env.QUADRION_PIPELINE_PYTHON
            ? 'Website installation is unavailable while processing tools are overridden by the environment.'
            : updates.websiteUnsupported,
        policy: websitePolicy,
        pipelineVersion: async () => {
          const found = await findPack({
            dataRoot: settings.current().dataRoot,
            env: process.env,
            app: packApp,
          });
          return found.pack?.version ?? null;
        },
        client: websiteClient,
        store: websiteStorage.store,
        download: (artifact, signal, progress) =>
          websiteStorage.download(artifact, signal, progress),
        verify: websiteStorage.verify,
        activate: (check) => websiteStorage.activate(check),
        recover: (stage) => websiteStorage.recover(stage),
        recoveryAvailable: () => managedKitRecovery(settings.current().dataRoot, app.getVersion()),
        rollbackKit: () => rollbackManagedKit(settings.current().dataRoot, app.getVersion()),
        install: (artifact) =>
          updates.installWebsite(websiteStorage.path(artifact), artifact.version),
        relaunch: () => {
          app.relaunch();
          app.quit();
        },
        gate: updateWorkGate,
        emit: (status) => {
          broadcast('websiteUpdate:status', status);
        },
      });

function targetWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? mainWindow ?? BrowserWindow.getAllWindows()[0] ?? null;
}

function emitAiEvent(event: IpcEvent<'ai:event'>): void {
  const parsed = ipcEvents['ai:event'].safeParse(event);
  if (!parsed.success) {
    console.error(`Dropped an invalid ai:event of type ${event.type}.`);
    return;
  }
  targetWindow()?.webContents.send('ai:event', parsed.data);
}

const aiProjects = createAiProjectStore(join(app.getPath('userData'), 'ai-projects.json'));
/**
 * X1: the local MCP server (off by default, 127.0.0.1 only). It answers for the project opened
 * last, gated like a cloud provider (src/main/mcp.ts); the renderer runs each read tool.
 */
const mcp = createMcpHost({
  file: join(app.getPath('userData'), 'mcp.json'),
  serverInfo: { name: brand.productName, version: app.getVersion() },
  openProject: () => {
    const id = policy.activeId();
    const root = id === null ? undefined : registry.root(id);
    return id === null || root === undefined
      ? null
      : { id, root, name: projectNames.get(id) ?? id };
  },
  gate: async (p) => {
    const offlineOnly = settings.current().offlineOnly === true;
    if (!p) return { policyForbids: false, offlineOnly };
    const header = registry.package(p.id)?.header;
    const manifest = await readAiPolicy(p.root).catch(() => 'forbid' as const);
    return {
      policyForbids: (header !== undefined && header.aiPolicy !== 'allow') || manifest === 'forbid',
      offlineOnly,
    };
  },
  // the token never reaches a log or a diagnostics bundle
  secret: registerSecret,
  send: (call) => {
    const parsed = ipcEvents['mcp:call'].safeParse(call);
    const win = mainWindow;
    if (!parsed.success || !win || win.isDestroyed()) return false;
    win.webContents.send('mcp:call', parsed.data);
    return true;
  },
  emit: (status) => {
    const parsed = ipcEvents['mcp:changed'].safeParse(status);
    const win = mainWindow;
    if (parsed.success && win && !win.isDestroyed())
      win.webContents.send('mcp:changed', parsed.data);
  },
});
/** Names of opened projects by id, for the usage list in Settings. */
const projectNames = new Map<string, string>();

/**
 * End-to-end tests drive the agent with a scripted model in place of the three cloud providers.
 * Only an isolated profile can ask for it, so a person's installation never runs it.
 */
const scripted =
  !app.isPackaged &&
  process.env.QUADRION_AI_TEST_PROVIDER === '1' &&
  Boolean(process.env.QUADRION_USER_DATA);
/**
 * QUADRION_AI_TEST_SCRIPT=workspace-400: the scripted Anthropic stands in for an organisation key
 * and answers the workspace 400 until Settings has a workspace ID (agent panel fix, e2e).
 */
const scriptedWorkspace = scripted && process.env.QUADRION_AI_TEST_SCRIPT === 'workspace-400';
/** Offline-only and the cloud switch, as every cloud AI path asks them. */
const gates = aiGates(settings, policy);
const providers = createProviderRegistry(
  scripted
    ? (['anthropic', 'openai', 'google'] as const).map((id) =>
        createScriptedProvider(
          id,
          true,
          id === 'anthropic' && scriptedWorkspace
            ? { workspaceId: () => settings.current().anthropicWorkspaceId }
            : {},
        ),
      )
    : builtInProviders({
        // Keys not scoped to a workspace need the workspace ID (Settings, AI providers).
        anthropicWorkspaceId: () => settings.current().anthropicWorkspaceId,
        // the last line of defence: no request to a provider leaves an offline-only workstation
        offlineOnly: gates.offlineOnly,
      }),
);

const agent = createAgentRuntime(
  {
    getKey: async (provider) => {
      const key = await keys.getKey(provider);
      // Keys never reach a log or a diagnostics bundle, whatever their shape.
      registerSecret(key);
      return key;
    },
    ...gates,
    routes: () => settings.current().routes,
    localModel: () => settings.current().localModel,
    // Settings, AI providers, "Agent thinking" for the cloud agent (absent: on)
    agentThinking: () => settings.current().agentThinking !== false,
    policy: async (projectId) => {
      const root = registry.root(projectId);
      // Packages are guarded by cloudAllowed above; a folder project may also forbid in its manifest.
      // A policy that cannot be read fails closed: no project data goes to a cloud provider.
      return root === undefined ? 'allow' : readAiPolicy(root).catch(() => 'forbid' as const);
    },
    recordUsage: (projectId, usage) => {
      const root = registry.root(projectId);
      if (root !== undefined)
        aiProjects.addUsage(root, projectNames.get(projectId) ?? projectId, usage);
    },
    emit: emitAiEvent,
    // the engineering model's AI step: consents re-read from disk for every request
    engineer: engineerRuntimeHost({
      projects: registry,
      packagePolicy: (id) => {
        const header = registry.package(id)?.header;
        return header === undefined || header.aiPolicy === 'allow' ? 'allow' : 'forbid';
      },
      resize: (dataUrl, maxPx) =>
        resizeDataUrl(dataUrl, maxPx, (url) => nativeImage.createFromDataURL(url)),
    }),
    // antenna labelling: policy and photo consent re-read from disk, crops from telecom/crops
    telecom: telecomLabelHost({
      projects: registry,
      packagePolicy: (id) => {
        const header = registry.package(id)?.header;
        return header === undefined || header.aiPolicy === 'allow' ? 'allow' : 'forbid';
      },
      resize: (dataUrl, maxPx) =>
        resizeDataUrl(dataUrl, maxPx, (url) => nativeImage.createFromDataURL(url)),
    }),
    // A3: the Analytics pack's model as the offline agent, taken per run like a local ask
    bundled: {
      ready: () => bundledAgent.ready(),
      acquire: (signal) => bundledAgent.acquire(signal),
    },
  },
  { providers },
);

/** The folder of an open project, or a fixed message the panel can show. */
function openRoot(projectId: string): { root: string } | { error: string } {
  const root = registry.root(projectId);
  return root === undefined
    ? { error: `Project "${projectId}" is not open. Open it, then try again.` }
    : { root };
}

function emitExportProgress(event: IpcEvent<'export:progress'>): void {
  const parsed = ipcEvents['export:progress'].safeParse(event);
  if (parsed.success) targetWindow()?.webContents.send('export:progress', parsed.data);
}

/** Save dialog for exports, parented to the app window. */
async function chooseSavePath(
  defaultPath: string,
  filter: { name: string; extensions: string[] },
): Promise<string | null> {
  const win = targetWindow();
  const options = { defaultPath, filters: [filter], title: 'Export' };
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  return r.canceled || !r.filePath ? null : r.filePath;
}

// `audit:export` and the Exports screen's audit formats (CSV, or JSON with the whole journal).
const exportAudit = createAuditExport({
  journal,
  projectName: (id) => projectNames.get(id),
  app: { name: brand.productName, version: app.getVersion() },
  choose: async (defaultName, format) => {
    const win = targetWindow();
    const options = {
      title: 'Export audit',
      defaultPath: join(app.getPath('documents'), defaultName),
      filters:
        format === 'audit-csv'
          ? [{ name: 'Audit (CSV)', extensions: ['csv'] }]
          : [{ name: 'Audit (JSON)', extensions: ['json'] }],
    };
    const r = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    return r.canceled || !r.filePath ? null : r.filePath;
  },
});
const exportJobs = createExportJobs({
  projectRoot: (id) => registry.root(id),
  // Package export limits (APP-5): the header's allow-list, checked before the save dialog.
  refuse: (id, format) => exportFormatRefusal(registry.package(id)?.header, format),
  audit: (projectId, format) => exportAudit({ projectId, format }),
  // A package is read in place: its manifest and issues are staged in a temp folder for the job.
  stage: async (id) => {
    const pkg = registry.package(id);
    return pkg ? stagePackageExport(pkg, app.getPath('temp')) : undefined;
  },
  projectName: async (root) => {
    const m = await readManifest(root);
    return m.ok ? m.value.name : 'project';
  },
  get downloadsDir() {
    return app.getPath('downloads');
  },
  chooseSavePath,
  runFile: runInUtility,
  printReport: async (args, progress, signal) => {
    const current = await settings.get();
    return printReport(args, progress, signal, {
      devUrl,
      devTools: dev,
      branding: current.reportBranding,
      contents: current.reportContents,
      audit:
        args.kind === 'house'
          ? await journal.reportAudit(args.projectId, args.issueIds).catch(() => null)
          : null,
      signoff:
        args.kind === 'house' ? await houseSignOff(args.projectId, args.issueIds) : undefined,
      // M10: the latest finished processing run (house section, accuracy report PDF)
      processingRun:
        args.kind === 'register' ? null : await latestAccuracyRun(registry, args.projectId),
      // M11 G9: the prepared surfaces the survey sections and CSVs compute on
      surveySurfaces:
        args.kind === 'register' ? undefined : await surveySurfaceIds(registry, args.projectId),
      // the haul-road and hydrology runs the `haul` and `hydrology` sections print
      surveyRuns:
        args.kind === 'register' ? undefined : await surveyRunIds(registry, args.projectId),
    });
  },
  processingRun: (projectId) => latestAccuracyRun(registry, projectId),
  hasSurvey: (projectId) => hasSurveyMeasurements(registry, projectId),
  hasVolumes: (projectId) => hasStockpileVolumes(projectId),
  emit: emitExportProgress,
});

/** Does the project have a stockpile volume measurement (the volumetric report is offered)? */
async function hasStockpileVolumes(projectId: string): Promise<boolean> {
  const r = await readMeasurements(registry, projectId);
  return r.ok && hasStockpileVolume(r.file.measurements);
}

/**
 * `report:volumetricModel`: the editor's model from the same hidden house page as the
 * volumetric export (`only=volumetric-model`), refused first without a stockpile volume.
 */
async function volumetricModel(
  req: IpcRequest<'report:volumetricModel'>,
): Promise<IpcResponse<'report:volumetricModel'>> {
  if (registry.root(req.projectId) === undefined && !registry.package(req.projectId))
    return { ok: false, error: `Project "${req.projectId}" is not open.` };
  if (!(await hasStockpileVolumes(req.projectId))) return { ok: false, error: VOLUMETRIC_NONE };
  const current = await settings.get();
  try {
    const model = await reportModel(
      { projectId: req.projectId, compareWith: req.compareWith },
      new AbortController().signal,
      {
        devUrl,
        devTools: dev,
        branding: current.reportBranding,
        surveySurfaces: await surveySurfaceIds(registry, req.projectId),
      },
    );
    return { ok: true, model };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// M11 G8: a survey.qa job that holds a survey is journaled as `survey.hold` when it finishes
const surveyQaJobs = qaJobEvents({ journal: (root, drafts) => journal.appendEdits(root, drafts) });
const jobStore = new JobStore(join(app.getPath('userData'), 'jobs.json'));
// ADR 0012: the ODM engine the photo jobs run (Settings, Processing tools installs it). Its
// downloads go through a session of their own: the default one blocks the network.
const odmSystem = nodeOdmSystem(process.env);
/** Set once the ODM channels are registered; `will-quit` stops a running install through it. */
let odmIpc: ReturnType<typeof registerOdmIpc> | null = null;
/** Set once the add-on channels are registered; `will-quit` stops a running install through it. */
let addonsIpc: ReturnType<typeof registerAddonsIpc> | null = null;
/** The installed pipeline pack's version, or null. */
const installedPackVersion = async (): Promise<string | null> =>
  (await findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp })).pack
    ?.version ?? null;
/**
 * The installed add-ons of a kind that this pipeline pack can serve (their `minPipelinePack`):
 * an add-on the pack is too old for stays unused, and its row in Settings says why.
 */
const usableAddonDirs = async (kind: AddonKind): Promise<string[]> => {
  const packVersion = await installedPackVersion();
  return (await listInstalledAddons(settings.current().dataRoot))
    .filter((a) => a.manifest.kind === kind && packProblem(a.manifest, packVersion) === null)
    .map((a) => a.dir);
};
/** The installed Segmentation add-on's folder, or null (Suggest boundaries and mask assist). */
const segmentationAddonDir = async (): Promise<string | null> =>
  (await usableAddonDirs('segmenter'))[0] ?? null;
const odmDeps: OdmDeps = {
  dataRoot: () => settings.current().dataRoot,
  env: process.env,
  platform: process.platform,
  arch: process.arch,
  fetch: (u, init) => session.fromPartition('quadrion-odm').fetch(u, init),
  system: odmSystem,
  gpus: async () => gpusFromInfo(await app.getGPUInfo('basic')),
  gpuSetting: () => settings.current().processing?.odm?.gpu ?? 'auto',
  offlineOnly: () => settings.current().offlineOnly === true,
  now: () => new Date(),
  log: (line) => {
    appLog.write('warn', [line]);
  },
};
// ODM's install and removal never run beside a photo job, and the other way round
const odmGuard = guardOdmHandle({
  handle,
  photoRunning: () => Promise.resolve(photoJobAtWork(jobStore.all())),
});
const jobs = new JobRunner({
  store: jobStore,
  enterWork: () => updateWorkGate.enter(),
  // M10: the photo jobs' memory cap (75 % of this computer's memory; no Settings field)
  jobEnv: async (job) => ({
    ...photoJobEnv(job.pipeline, totalmem(), process.env),
    // ADR 0012: ODM's folder, version and GPU setting; `AIO_ODM_OWNED` only for our own install
    ...odmJobEnv(job.pipeline, await currentOdm(odmDeps), odmDeps.gpuSetting(), process.env),
    // ODM's memory limit (and fewer threads) only when the photo memory was limited by hand
    ...odmMemoryEnv(job.pipeline, process.env),
    // M11 G1: geoid packs for the site pipeline, and PROJ never on the network
    ...geoidJobEnv(settings.current().dataRoot),
  }),
  findPack: () =>
    findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp }),
  emit: (event) => {
    const safe = safeJobEvent(event);
    // a finished stitch is filed into the manifest before the renderer hears of it, the journal
    // records the job's changes after that filing, and the stitch that waits next starts when
    // the running one has ended (even when the window or the validation drops the event)
    void relayJobEvent(event, safe, {
      filer: jobFiler,
      send: (e) => {
        const win = mainWindow ?? BrowserWindow.getAllWindows()[0];
        if (win && !win.isDestroyed()) win.webContents.send('jobs:event', e);
      },
      after: [(e) => journal.jobEvent(e)],
      lane: panoLane,
      log: (line) => {
        console.error(line);
      },
    });
    if (safe) void surveyQaJobs(safe);
    // an Inspector import ended: the next chamber of a mission folder starts
    void inspectorQueue.settled(event).catch((e: unknown) => {
      appLog.write('warn', [`The Inspector import queue did not move on: ${String(e)}`]);
    });
    // an Inspector import ended well: the smaller copies of its flight videos start (F4)
    void videoQueue.settled(event).catch((e: unknown) => {
      appLog.write('warn', [`The flight videos did not start: ${String(e)}`]);
    });
    // a GPU job ended: the next waiting detector run starts, or the model server stops
    void detectQueue.settled(event).catch((e: unknown) => {
      appLog.write('warn', [`The detector queue did not move on: ${String(e)}`]);
    });
  },
});
/** The layers of a finished import job go into the space its import had on screen. */
const spaceFiler = jobSpaceFiler({
  log: (line) => {
    appLog.write('warn', [line]);
  },
});
/**
 * What is filed into the manifest before the window hears that a job ended: a finished stitch,
 * and the space of the layers a queued import job added.
 */
const jobFiler = {
  files: (e: JobEvent) => panoFiler.files(e) || spaceFiler.files(e),
  file: async (e: JobEvent) => {
    if (panoFiler.files(e)) await panoFiler.file(e);
    if (spaceFiler.files(e)) await spaceFiler.file(e);
  },
};
/**
 * The Inspector import line kept on disk: a close of the app with imports waiting is said after
 * the restart, never lost in silence (30 Nov 2026).
 */
const inspectorMemo = inspectorLaneMemo(join(app.getPath('userData'), 'inspector-lane.json'));
/** Flyability Inspector imports run one at a time: a mission folder's other chambers wait. */
const inspectorQueue = inspectorLane({
  start: (req) => jobs.start(req),
  busy: async () =>
    (await jobs.list()).jobs.some(
      (j) =>
        j.pipeline === 'flyability.import' &&
        (j.status === 'starting' || j.status === 'running' || j.status === 'cancelling'),
    ),
  log: (line) => {
    appLog.write('warn', [line]);
  },
  // the import card hears what became of each waiting chamber
  notify: (n) => {
    const parsed = ipcEvents['builder:inspectorQueue'].safeParse(n);
    const win = mainWindow ?? BrowserWindow.getAllWindows()[0];
    if (parsed.success && win && !win.isDestroyed())
      win.webContents.send('builder:inspectorQueue', parsed.data);
  },
  // chamber spaces made ahead that stayed empty go
  tidy: async (project, keep) => {
    const { removeEmptyInspectorSpaces } = await import('@aio/project/builder');
    return removeEmptyInspectorSpaces(project, keep);
  },
  // a chamber whose import can be resumed keeps its space and its name
  resumable: (project) =>
    jobStore
      .all()
      .filter(
        (j) =>
          j.pipeline === 'flyability.import' &&
          (j.status === 'failed' || j.status === 'cancelled' || j.status === 'interrupted') &&
          samePath(j.project, project),
      )
      .flatMap((j) =>
        Array.isArray(j.params.inspections)
          ? j.params.inspections.flatMap((i: unknown) => {
              const id = (i as { id?: unknown } | null)?.id;
              return typeof id === 'string' ? [id] : [];
            })
          : [],
      ),
  record: (id) => jobs.get(id),
  memo: inspectorMemo,
  exists: (path) =>
    stat(path).then(
      () => true,
      () => false,
    ),
  // the names of the spaces, read before the start-up tidy removes the empty ones
  spaceNames: async (project) => {
    const m = await readManifest(project);
    const out = new Map<string, string>();
    if (!m.ok) return out;
    for (const s of m.value.spaces ?? [])
      if (s.source?.kind === 'flyability') out.set(s.source.inspectionId, s.name);
    return out;
  },
});
/** The smaller copies of an Inspector import's flight videos: after the import, one job at a time. */
const videoMemo = videoLaneMemo(join(app.getPath('userData'), 'inspector-videos.json'));
const videoQueue = inspectorVideoLane({
  start: (req) => jobs.start(req),
  log: (line) => {
    appLog.write('warn', [line]);
  },
  // a copy job at work that the lane did not start (none should be) holds the line too
  busy: async () =>
    (await jobs.list()).jobs.some(
      (j) =>
        j.pipeline === VIDEOS &&
        (j.status === 'starting' || j.status === 'running' || j.status === 'cancelling'),
    ),
  record: (id) => jobs.get(id),
  // kept on disk: the copies that waited go on after a close of the app (review C2)
  memo: videoMemo,
  exists: (path) =>
    stat(path).then(
      () => true,
      () => false,
    ),
  // What arrived and the findings say which spaces wait for their copies (review C1)
  notify: (project, lane) => {
    const parsed = ipcEvents['builder:videoLane'].safeParse({ project, ...lane });
    const win = mainWindow ?? BrowserWindow.getAllWindows()[0];
    if (parsed.success && win && !win.isDestroyed())
      win.webContents.send('builder:videoLane', parsed.data);
  },
});
/** Drone panorama stitches run one at a time on this computer; the others wait in line. */
const panoLane = stitchLane({
  start: (req) => jobs.start(req as IpcRequest<'jobs:start'>),
  started: fileLaneRun,
  log: (line) => {
    appLog.write('warn', [line]);
  },
});
/** The detector model server (`llama-server` from the Analytics pack), only while a run needs it. */
const vlmServer = new VlmServer(
  nodeVlmServerDeps(
    () => join(settings.current().dataRoot, VLM_SERVER_STATE),
    join(logsDir, 'analytics-server.log'),
  ),
);
/** The installed processing tools' version (`dev` for a development pack), null for none. */
async function pipelinePackVersion(): Promise<string | null> {
  const found = await findPack({
    dataRoot: settings.current().dataRoot,
    env: process.env,
    app: packApp,
  });
  return found.pack?.version ?? null;
}
/** `detect.vlm` starts: one at a time, never beside a GPU pipeline job; the others wait in line. */
const detectQueue = detectLane({
  gate: (req, running) =>
    detectJobGate(req, {
      env: process.env,
      dataRoot: settings.current().dataRoot,
      projectDir: 'project' in req ? req.project : (jobs.get(req.resume)?.project ?? ''),
      userData: app.getPath('userData'),
      findPack: (o) => findAnalyticsPack({ ...o, app: packApp, platform: packPlatform }),
      unusable: (o) => unusablePacks({ ...o, app: packApp, platform: packPlatform }),
      hardware: (minFreeMb) =>
        checkHardware({ platform: process.platform, exec: execNvidiaSmi, minFreeMb }),
      server: vlmServer,
      resolve: resolveDetectors,
      running,
      job: (id) => jobStore.get(id),
      restamp: (id, model) => {
        const j = jobStore.get(id);
        if (j) jobStore.put({ ...j, params: { ...j.params, ...model } }, true);
      },
      examples: (o, refs, stored, { run, modelSha256 }) =>
        examplesForRun({
          userData: app.getPath('userData'),
          ledgerDir: ledgerDir(app.getPath('userData')),
          o,
          refs,
          stored,
          run,
          modelSha256,
        }),
      pipelinePack: pipelinePackVersion,
    }),
  start: (req) => jobs.start(req),
  jobs: () => jobStore.all(),
  job: (id) => jobs.get(id),
  server: vlmServer,
  othersOnCard: () => localAsk.active(),
  log: (line) => {
    appLog.write('warn', [line]);
  },
});
/** Custom requests on this PC's model: one at a time, never beside a detector run or GPU job. */
const localAsk = createLocalAsk({
  env: process.env,
  findPack: () =>
    findAnalyticsPack({
      dataRoot: settings.current().dataRoot,
      env: process.env,
      app: packApp,
      platform: packPlatform,
    }),
  unusable: () =>
    unusablePacks({
      dataRoot: settings.current().dataRoot,
      env: process.env,
      app: packApp,
      platform: packPlatform,
    }),
  hardware: (minFreeMb) =>
    checkHardware({ platform: process.platform, exec: execNvidiaSmi, minFreeMb }),
  server: vlmServer,
  gpuBusy: () =>
    detectQueue.gpuBusy('photo.align') ??
    (jobStore
      .all()
      .some(
        (j) =>
          GPU_PIPELINES.has(j.pipeline) &&
          (j.status === 'starting' || j.status === 'running' || j.status === 'cancelling'),
      )
      ? en['detect.preset.gpuBusy']
      : null),
  started: () => {
    detectQueue.askStarted();
  },
  // the model stays loaded a while for the next photo or follow-up (KEEP_WARM_MS), and a
  // detector run that waited for the card goes now
  idleIfUnused: () => {
    void detectQueue.askEnded().catch((e: unknown) => {
      appLog.write('warn', [`The detector queue did not move on: ${String(e)}`]);
    });
  },
  fetch,
  now: () => Date.now(),
});
/**
 * A3: the pack's model as the offline agent: through `localAsk.acquire`, so the detector queue's
 * `othersOnCard` (`localAsk.active()`) waits for an agent run too.
 */
const bundledAgent = createBundledAgent({
  localAsk,
  findPack: () =>
    findAnalyticsPack({
      dataRoot: settings.current().dataRoot,
      env: process.env,
      app: packApp,
      platform: packPlatform,
    }),
  check: () => settings.current().bundledAgentCheck,
});
detectQueue.onChange((e) => {
  broadcast('detect:queue', e);
});

/** Folders main's folder dialog returned; a data folder change must name one (`dataRoot.ts`). */
const pickedFolders = createPickedFolders();

function handle<C extends IpcChannel>(channel: C, handler: Handler<C>): void {
  const run = validated(channel, journal.wrap(channel, handler));
  ipcMain.handle(channel, (e, req: unknown) => {
    // only the app's own page, in the top frame, may call main (rendererUrl.ts)
    const frame = e.senderFrame;
    if (
      !isAppSender(frame ? { url: frame.url, top: frame.parent === null } : null, {
        indexFile: RENDERER_INDEX,
        devUrl,
      })
    )
      throw new Error(`Refused ${channel}: the call did not come from the app's own page.`);
    return runWithUpdateWork(channel, updateWorkGate, () => run(req));
  });
}

/** The OS account name, when the platform has one. */
function osUser(): { user?: string } {
  try {
    const name = userInfo().username.trim();
    return name ? { user: name } : {};
  } catch {
    return {};
  }
}

function registerIpc(): void {
  handle('app:getInfo', () => ({
    name: brand.productName,
    version: app.getVersion(),
    platform: process.platform,
    ...osUser(),
  }));

  handle('settings:get', () => settings.get());
  handle('settings:set', async (asked) => {
    // the bundled model's tool-calling check is written by its own handler only (A3)
    const patch = fromPage(asked);
    if (patch.dataRoot !== undefined) {
      const refused = await checkDataRootChange(
        patch.dataRoot,
        settings.current().dataRoot,
        pickedFolders,
      );
      if (refused) throw new Error(refused);
    }
    const pending = settings.set(patch);
    // current() includes the queued patch, so cancellation precedes the disk write.
    if (
      patch.offlineOnly !== undefined ||
      patch.websiteAutoUpdate !== undefined ||
      patch.dataRoot !== undefined
    )
      websiteUpdater.policyChanged();
    const next = await pending;
    if (patch.theme) applyTheme(next.theme);
    return next;
  });

  // Report branding: the person's own logo, copied into userData (never into a project).
  handle('branding:setLogo', async ({ path }) => {
    const r = await importLogo(path, brandingDir());
    if (!r.ok) return r;
    let before: ReportBrandingSettings | undefined;
    const next = await settings.update((s) => {
      before = s.reportBranding;
      return { reportBranding: { ...before, logo: r.file } };
    });
    if (before?.logo !== r.file) await removeLogo(brandingDir(), before?.logo);
    return { ok: true as const, settings: next };
  });
  handle('branding:clearLogo', async () => {
    let before: ReportBrandingSettings | undefined;
    const next = await settings.update((s) => {
      before = s.reportBranding;
      const rest = { ...before };
      delete rest.logo;
      return { reportBranding: rest };
    });
    await removeLogo(brandingDir(), before?.logo);
    return next;
  });
  handle('thumbs:put', async ({ projectId, path, data }) => {
    const archive = registry.package(projectId)?.archive;
    const root = registry.root(projectId);
    const src = archive ? { archive } : root !== undefined ? { root } : null;
    return { ok: src ? await putThumb(src, path, data, thumbsDir()) : false };
  });

  handle('library:list', async () => listView(await libraryEntries()));
  handle('app:setupStatus', async () => {
    const { dataRoot } = await settings.get();
    const [installed, found] = await Promise.all([
      packs.list().catch(() => []),
      findPack({ dataRoot, env: process.env, app: packApp }),
    ]);
    const { runtime } = found;
    const pdal = runtime.found ? (await findPdal(found.pack, process.env)) !== null : false;
    return {
      dataRoot,
      dataRootExists: existsSync(dataRoot),
      mapPacks: installed.length,
      pipeline: {
        found: runtime.found,
        ...(runtime.version ? { version: runtime.version } : {}),
        ...(runtime.problem ? { problem: runtime.problem } : {}),
        pdal,
      },
    };
  });
  // the processing tools' version now (null: none found), for what needs a minimum
  const packVersionNow = async (): Promise<string | null> =>
    (await findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp })).pack
      ?.version ?? null;
  handle('library:add', async ({ path }) => {
    const r = await addToLibrary(
      path,
      library,
      registry,
      settings.current().dataRoot,
      packVersionNow,
    );
    // adding a removed card again brings it back
    if (r.ok)
      await libraryView
        .unhide(libraryKey(r.entry.path, await isDemoPath(r.entry.path)))
        .catch(() => undefined);
    return r;
  });
  handle('classLibrary:list', () => classLibrary.list());
  handle('classLibrary:save', async ({ cls }) => {
    try {
      return { ok: true as const, classes: await classLibrary.save(cls) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });
  handle('classLibrary:remove', async ({ label }) => {
    try {
      return { ok: true as const, classes: await classLibrary.remove(label) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });
  // library folders (one level) and covers kept on this computer
  registerLibraryFoldersIpc({ handle, view: libraryView, projects: registry, isDemo: isDemoPath });
  registerCoverIpc({ handle, projects: registry, isDemo: isDemoPath, coversDir });
  // the menu of one project on the Projects screen: show in folder, rename, remove, delete
  registerLibraryActionsIpc({
    handle,
    projects: registry,
    dataRoot: () => settings.current().dataRoot,
    isDemo: isDemoPath,
    view: libraryView,
    store: library,
    demoCopy: async (path) =>
      (await isDemoPath(path)) ? demoWorkingCopy(path, demoCopyRoot()) : undefined,
    guardRoots: () => [
      app.getPath('userData'),
      app.getPath('home'),
      app.getAppPath(),
      process.resourcesPath,
    ],
    dropCover: (key) => rm(coverFile(coversDir(), key), { force: true }),
    forgetPackage: (id) => {
      registry.forgetPackage(id);
    },
    jobRunningIn: (root) =>
      jobStore.all().some((j) => jobs.isRunning(j.id) && samePath(j.project, root)),
    reveal: (path) => {
      shell.showItemInFolder(path);
    },
    renamed: (projectId, name) => {
      if (projectNames.has(projectId)) projectNames.set(projectId, name);
    },
    trash: (path) => shell.trashItem(path),
    // a deleted project's waiting chambers leave the line first
    release: async (root) => {
      await inspectorQueue.cancelProject(root);
      // what a restart had to say of its imports goes with it
      await inspectorQueue.forgetProject(root);
      return journal.close(root);
    },
    forget: async (root) => {
      await facts.forget(root);
      return journal.forget(root);
    },
  });
  registerFactIpc(handle, facts);
  // X1 local MCP server
  handle('mcp:status', () => mcp.status());
  handle('mcp:setEnabled', ({ enabled }) => mcp.setEnabled(enabled));
  handle('mcp:setProjectAllowed', ({ projectId, allowed }) =>
    mcp.setProjectAllowed(projectId, allowed),
  );
  handle('mcp:disconnect', ({ clientId }) => mcp.disconnect(clientId));
  handle('mcp:newToken', () => mcp.newToken());
  handle('mcp:newPort', () => mcp.newPort());
  handle('mcp:revealToken', async () => ({ token: await mcp.revealToken() }));
  handle('mcp:result', (r) => ({ ok: mcp.result(r) }));
  // Properties, Export and Reveal in folder of one dataset
  const layerJobs = registerLayerIpc({
    handle,
    projects: registry,
    reveal: (path) => {
      shell.showItemInFolder(path);
    },
    emit: emitExportProgress,
  });

  handle('project:open', async ({ path, passphrase }) => {
    // a bundled demo project opens as its working copy in userData (never written in resources)
    const target = await demoOpenPath(path, await bundledDemos(), demoCopyRoot());
    const r = await openProject(target, registry, passphrase, (line) => {
      appLog.write('info', [line]);
    });
    if (r.ok) {
      policy.opened(r.id);
      if (!r.package) facts.opened(r.id);
      projectNames.set(r.id, r.manifest.name);
      mcp.projectChanged();
      // Packages opened by double-click or File > Open stay in the library.
      if (r.package) {
        await library.add(r.package.file).catch(() => undefined);
        await libraryView.unhide(libraryKey(r.package.file, false)).catch(() => undefined);
      }
    }
    return r;
  });
  handle('project:writeIssues', ({ projectId, issues }) =>
    writeProjectIssues(registry, projectId, issues),
  );

  const packageJobs = createPackageJobs({
    registry,
    cache: createPlanCache(),
    createdBy: `${brand.productName} ${app.getVersion()}`,
    progress: (event) => {
      const parsed = ipcEvents['package:progress'].safeParse(event);
      if (parsed.success) targetWindow()?.webContents.send('package:progress', parsed.data);
    },
    chooseTarget: async (defaultName) => {
      const win = targetWindow();
      const options = {
        title: 'Export project package',
        defaultPath: join(app.getPath('documents'), defaultName),
        filters: [{ name: 'Project package', extensions: ['aio'] }],
      };
      const r = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    packs: { dir: () => join(settings.current().dataRoot, 'packs'), list: () => packs.list() },
    rasterPacks: {
      list: (kind) => listRasterPacks(settings.current().dataRoot, kind),
      dataRoot: () => settings.current().dataRoot,
    },
    tempDir: () => app.getPath('temp'),
    dataRoot: () => settings.current().dataRoot,
    ...osUser(),
  });
  handle('package:plan', (req) => packageJobs.plan(req));
  handle('package:export', (req) => packageJobs.export(req));
  handle('package:extract', (req) => packageJobs.extract(req));
  handle('package:cancel', (req) => packageJobs.cancel(req));

  handle('app:takeOpenPath', async () => {
    const path = pendingOpenPath;
    const fromLink = pendingFromLink;
    pendingOpenPath = null;
    pendingFromLink = false;
    if (path && fromLink && !(await confirmLinkOpen(path))) return { path: null };
    return { path };
  });
  handle('project:readVolumes', ({ projectId }) => {
    const root = registry.root(projectId);
    if (root !== undefined) return readVolumes(root);
    const pkg = registry.package(projectId);
    if (pkg) return readPackageVolumes(pkg.archive);
    return { ok: false, error: `Project "${projectId}" is not open.` };
  });
  handle('report:readTemplate', async ({ projectId }) => {
    try {
      const root = registry.root(projectId);
      if (root !== undefined) return { ok: true, file: await readTemplate(root) };
      const pkg = registry.package(projectId);
      if (pkg) return { ok: true, file: await readPackageTemplate(pkg.archive) };
    } catch (e) {
      return { ok: false, error: templateError(e) };
    }
    return { ok: false, error: `Project "${projectId}" is not open.` };
  });
  handle('report:writeTemplate', async ({ projectId, file }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Its report template cannot be changed.',
      };
    const r = openRoot(projectId);
    if ('error' in r) return { ok: false, error: r.error };
    try {
      await writeTemplate(r.root, file);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: templateError(e) };
    }
  });
  handle('project:writeBoundaries', ({ projectId, file }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Boundaries cannot be changed.',
      };
    const root = registry.root(projectId);
    if (root === undefined) {
      return { ok: false, error: `Project "${projectId}" is not open. Open it, then save again.` };
    }
    return writeBoundaries(root, file);
  });
  handle('project:writeSelection', ({ projectId, name, data }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Its findings cannot be changed.',
      };
    const root = registry.root(projectId);
    if (root === undefined) return { ok: false, error: `Project "${projectId}" is not open.` };
    return writeSelection(root, name, data);
  });
  handle('project:writeCentreline', ({ projectId, coordinates }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Nothing can be saved in it.',
      };
    const root = registry.root(projectId);
    if (root === undefined)
      return { ok: false, error: `Project "${projectId}" is not open. Open it, then save again.` };
    return writeCentreline(root, coordinates);
  });

  // RF coverage: sectors, catalogue, runs and exports (main/rf.ts).
  const rf = createRf({
    userDir: join(app.getPath('userData'), 'rf-catalogue'),
    // the catalogue shipped with the app: beside the repo in development, in resources once packaged
    builtinDir: rfBuiltinDir({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      dirname: import.meta.dirname,
    }),
    projects: { root: (id) => registry.root(id), package: (id) => registry.package(id) },
    choose: (defaultName, format) =>
      chooseSavePath(join(app.getPath('downloads'), defaultName), {
        name: format === 'geotiff' ? 'GeoTIFF' : format === 'geojson' ? 'GeoJSON' : 'CSV',
        extensions: [format === 'geotiff' ? 'tif' : format],
      }),
    refuse: (id, name) => checkExport(registry.package(id)?.header, name),
  });
  handle('rf:readSectors', (req) => rf.readSectors(req));
  handle('rf:writeSectors', (req) => rf.writeSectors(req));
  handle('rf:listCatalogue', (req) => rf.listCatalogue(req));
  handle('rf:importCatalogue', (req) => rf.importCatalogue(req));
  handle('rf:listRuns', (req) => rf.listRuns(req));
  handle('rf:readRun', (req) => rf.readRun(req));
  handle('rf:export', (req) => rf.export(req));

  // Detection review (BLD-5) and AI-assisted detection (BLD-6).
  handle('detections:read', async ({ projectId }) => {
    const pkg = registry.package(projectId);
    if (pkg) return readDetectionPasses(packageFiles(pkg.archive), pkg.manifest, true);
    const root = registry.root(projectId);
    if (root === undefined) return { ok: false, error: `Project "${projectId}" is not open.` };
    const manifest = await readManifest(root);
    if (!manifest.ok) return { ok: false, error: manifest.error };
    return readDetectionPasses(folderFiles(root), manifest.value, false);
  });
  handle('detections:write', ({ projectId, name, file }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Detections are not saved into it.',
      };
    const root = registry.root(projectId);
    if (root === undefined) {
      return { ok: false, error: `Project "${projectId}" is not open. Open it, then save again.` };
    }
    return writeDetectionPass(root, name, file);
  });
  const maskAssist = createMaskAssist({
    packDir: async () =>
      (await findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp }))
        .pack?.dir ?? null,
    addonDir: segmentationAddonDir,
    loadRuntime: loadOnnxRuntime,
    decode: (path, maxSide) => {
      const img = nativeImage.createFromPath(path);
      if (img.isEmpty()) return Promise.reject(new Error(`Could not decode ${path}`));
      const { width, height } = img.getSize();
      const s = Math.min(1, maxSide / Math.max(width, height));
      const scaled =
        s < 1 ? img.resize({ width: Math.round(width * s), height: Math.round(height * s) }) : img;
      const size = scaled.getSize();
      // toBitmap is BGRA on every platform Electron supports here: swap to RGBA.
      const bgra = scaled.toBitmap();
      const rgba = new Uint8Array(bgra.length);
      for (let i = 0; i < bgra.length; i += 4) {
        rgba[i] = bgra[i + 2] ?? 0;
        rgba[i + 1] = bgra[i + 1] ?? 0;
        rgba[i + 2] = bgra[i] ?? 0;
        rgba[i + 3] = bgra[i + 3] ?? 255;
      }
      return Promise.resolve({
        width,
        height,
        scaledWidth: size.width,
        scaledHeight: size.height,
        rgba,
      });
    },
  });
  handle('detections:maskAssistStatus', () => maskAssist.status());
  handle('detections:maskAssist', async ({ projectId, path, box }) => {
    const root = registry.root(projectId);
    if (root === undefined)
      return { ok: false, error: 'Mask assist works on projects opened from a folder.' };
    const r = await resolveInside(root, path);
    if (!r.ok) return { ok: false, error: `The photo ${path} is not in this project.` };
    return maskAssist.segment(r.path, box);
  });
  handle('ai:detect', (req) => agent.detect(req));
  // the engineering model's AI step: the send preview, then one request per pass (ai:cancel stops it)
  handle('ai:engineerPreview', (req) => agent.engineerPreview(req));
  handle('ai:engineer', (req) => agent.engineer(req));
  // antenna labelling: the send preview, then the labels (ai:cancel stops it)
  handle('ai:antennaLabelPreview', (req) => agent.antennaLabelPreview(req));
  handle('ai:labelAntennas', (req) => agent.labelAntennas(req));
  handle('ai:rfPlanPreview', (req) => agent.rfPlanPreview(req));
  handle('ai:rfPlan', (req) => agent.rfPlan(req));

  // Map packs carried by open packages join the list when this machine lacks that area.
  handle('packs:list', async () => {
    const installed = await packs.list();
    const open = registry.openPackages();
    return listWithEmbedded(installed, await embeddedPacks(installed, open));
  });
  handle('packs:jobs', () => packs.jobs());
  handle('packs:download', (region) => packs.download(region));
  handle('packs:cancel', ({ id }) => packs.cancel(id));
  handle('packs:resume', ({ id }) => packs.resume(id));
  handle('packs:dismiss', ({ id }) => packs.dismiss(id));
  handle('packs:remove', ({ id }) => packs.remove(id));
  handle('packs:import', ({ path, label }) => packs.importFile(path, label));

  // dialog:openFile (packages, installers, map pack files) is registered once, below.
  handle('app:about', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: `${process.platform} ${release()}`,
    arch: arch(),
    dataRoot: settings.current().dataRoot,
    userData: app.getPath('userData'),
    logsDir,
    packaged: app.isPackaged,
    store: process.windowsStore,
  }));
  handle('app:licenses', () => licenses);
  handle('app:exportLogs', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const win = targetWindow();
    const options = {
      title: 'Export logs',
      defaultPath: join(app.getPath('downloads'), `${brand.executableName}-logs-${day}.txt`),
      filters: [{ name: 'Text', extensions: ['txt'] }],
    };
    const r = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (r.canceled || !r.filePath) return { path: null };
    try {
      await appLog.flush();
      await exportLogs(logsDir, r.filePath, [
        `${brand.productName} ${app.getVersion()}${app.isPackaged ? '' : ' (development)'}`,
        `Electron ${process.versions.electron}, Chrome ${process.versions.chrome}, Node ${process.versions.node}`,
        `Platform ${process.platform} ${release()} ${arch()}`,
        `Data folder ${settings.current().dataRoot}`,
        `Exported ${new Date().toISOString()}`,
      ]);
      return { path: r.filePath };
    } catch (e) {
      return { path: null, error: e instanceof Error ? e.message : String(e) };
    }
  });
  handle('app:showFolder', async ({ which }) => {
    const dir =
      which === 'data'
        ? settings.current().dataRoot
        : which === 'logs'
          ? logsDir
          : app.getPath('userData');
    // openPath runs a file, so only ever hand it a local folder that exists
    const refused = await dataRootError(dir);
    if (refused) return { ok: false, error: refused };
    const error = await shell.openPath(dir);
    return error ? { ok: false, error } : { ok: true };
  });

  // set once the photo module registers below; the bundle only reads it when a person exports
  const photoModule: { diagnostics?: (ids: Iterable<string>) => Promise<unknown> } = {};
  registerDiagnosticsIpc({
    handle,
    crash: crashes,
    logs: processLogs,
    logsDir,
    targetWindow,
    sources: {
      settings: () => settings.current(),
      packs: () => packs.list(),
      jobs: () => jobs.list(),
      updates: () => updates.status(),
      localAi: () =>
        localAiSection({
          settings: settings.current(),
          runtime: inferenceKnown(),
          packageVersion: packageVersionOf('onnxruntime-node'),
          models: installedModels,
          server: localServerSeen,
        }),
      projects: (current) =>
        openProjectSizes(
          projectNames.keys(),
          { root: (id) => registry.root(id), packageFile: (id) => registry.package(id)?.file },
          current,
        ),
      photo: () => photoModule.diagnostics?.(projectNames.keys()) ?? { probe: null, runs: [] },
    },
  });

  handle('websiteUpdate:status', () => websiteUpdater.status());
  handle('websiteUpdate:signIn', ({ email, password }) => websiteUpdater.signIn(email, password));
  handle('websiteUpdate:signOut', () => websiteUpdater.signOut());
  handle('websiteUpdate:check', () => websiteUpdater.check());
  handle('websiteUpdate:restart', () => websiteUpdater.restart());
  handle('websiteUpdate:rollbackKit', () => websiteUpdater.rollbackKit());
  handle('update:verifyFile', ({ path }) => updates.verifyFile(path));
  handle('update:installFile', ({ path }) => updates.installFile(path));
  handle('update:check', () => updates.check());
  handle('update:downloadAndInstall', () => updates.downloadAndInstall());
  handle('update:notes', () => updates.notes());
  handle('update:status', () => updates.status());
  handle('update:rollback', () => updates.startRollback());
  handle('app:rendererReady', async () => {
    await websiteUpdater.rendererReady();
    await updates.rendererReady();
    return { ok: true };
  });

  handle('ai:setKey', ({ provider, key }) => {
    registerSecret(key);
    return keys.setKey(provider, key);
  });
  handle('ai:hasKey', async ({ provider }) => ({ present: await keys.hasKey(provider) }));
  handle('ai:testConnection', (req) => agent.testConnection(req));
  handle('ai:send', (req) => agent.send(req));
  handle('ai:toolResult', (req) => {
    agent.toolResult(req);
    return { ok: true };
  });
  handle('ai:ask', (req) => (req.backend.kind === 'local' ? localAsk.run(req) : agent.ask(req)));
  handle('ai:askStatus', async ({ projectId }) => ({
    ...(await agent.askStatus(projectId)),
    local: await localAsk.status(),
  }));
  handle('ai:cancel', ({ runId }) => {
    agent.cancel(runId);
    localAsk.cancel(runId);
    return { ok: true };
  });
  // after any settings change still being written: the panel checks right after cloud AI turns on
  handle('ai:status', async (req) => {
    await settings.settled();
    return agent.status(req);
  });
  handle('ai:project', async ({ projectId }) => {
    const root = registry.root(projectId);
    if (root === undefined) return { alwaysAllow: false, policy: 'allow' as const, usage: [] };
    const [state, policy, cloudDrawings] = await Promise.all([
      aiProjects.get(root),
      readAiPolicy(root).catch(() => 'forbid' as const),
      readCloudDrawings(root),
    ]);
    return { ...state, policy, cloudDrawings };
  });
  handle('ai:setConsent', async ({ projectId, alwaysAllow }) => {
    const r = openRoot(projectId);
    if ('error' in r) return { ok: false, error: r.error };
    await aiProjects.setConsent(r.root, projectNames.get(projectId) ?? projectId, alwaysAllow);
    return { ok: true };
  });
  handle('ai:setViewCapture', async ({ projectId, allow, cloud }) => {
    const r = openRoot(projectId);
    if ('error' in r) return { ok: false, error: r.error };
    try {
      // a choice for this computer never covers cloud AI (A3)
      await aiProjects.setViewCapture(
        r.root,
        projectNames.get(projectId) ?? projectId,
        allow,
        cloud === true,
      );
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  handle('ai:usage', async () => ({ projects: await aiProjects.list() }));
  handle('ai:listConversations', ({ projectId }) => {
    const r = openRoot(projectId);
    return 'error' in r
      ? { ok: false, conversations: [], error: r.error }
      : listConversations(r.root);
  });
  handle('ai:loadConversation', ({ projectId, id }) => {
    const r = openRoot(projectId);
    return 'error' in r ? { ok: false, error: r.error } : loadConversation(r.root, id);
  });
  handle('ai:saveConversation', ({ projectId, conversation }) => {
    const r = openRoot(projectId);
    if ('error' in r) return { ok: false, error: r.error };
    // Tracked so quitting waits for it: a waiting approval must survive the app closing.
    const write = saveConversation(r.root, conversation);
    pendingWrites.add(write);
    void write.finally(() => pendingWrites.delete(write));
    return write;
  });

  handle('jobs:list', () => jobs.list());
  handle('jobs:start', async (req) => {
    // A package is read-only: pipelines write into a project folder only.
    if ('project' in req && req.project.toLowerCase().endsWith(PACKAGE_EXTENSION))
      return {
        ok: false,
        error: 'Pipelines run on a project folder. A .aio package is read-only.',
      };
    // a DXF must not be filed over a picture drawing of the same name
    const refused = await drawingJobRefusal(req);
    if (refused) return { ok: false, error: refused };
    // one photo processing job at a time on this computer, and none while ODM is installed
    const pipeline = 'pipeline' in req ? req.pipeline : jobs.get(req.resume)?.pipeline;
    if (pipeline) {
      const others = jobStore.all().filter((j) => !('resume' in req) || j.id !== req.resume);
      // and none while a detector run holds the graphics card (a waiting one holds nothing)
      const busy =
        photoBusyRefusal(pipeline, others) ??
        detectQueue.gpuBusy(pipeline) ??
        odmGuard.busy(pipeline);
      if (busy) return { ok: false, error: busy };
      // a model kept warm after a local ask never sits beside a GPU photo job
      detectQueue.photoStarting(pipeline);
    }
    // Check feature minimums for new jobs and the resolved pipeline of resumed jobs alike.
    // An old installed pack gets the update path before the runner can launch it.
    if (
      pipeline === 'walk.process' ||
      pipeline === 'pano.stitch' ||
      pipeline === 'model.evidence' ||
      pipeline === 'pointcloud.clean' ||
      pipeline === 'telecom.antennas' ||
      pipeline === 'telecom.flag' ||
      pipeline === 'rf.coverage' ||
      pipeline === 'thermal.decode' ||
      pipeline === 'flyability.import' ||
      pipeline === 'thermal.hotspots' ||
      pipeline === 'detect.vlm' ||
      pipeline === 'walk.track'
    ) {
      const found = await findPack({
        dataRoot: settings.current().dataRoot,
        env: process.env,
        app: packApp,
      });
      const version = found.pack?.version ?? null;
      const tooOld =
        walkPackRefusal(pipeline, version) ??
        panoPackRefusal(pipeline, version) ??
        (await evidenceJobPackRefusal(
          pipeline,
          version,
          'resume' in req ? jobs.get(req.resume) : undefined,
        )) ??
        antennaPackRefusal(
          pipeline,
          version,
          await readAntennaInventory(
            pipeline,
            'project' in req ? req.project : jobs.get(req.resume)?.project,
          ),
          await readAntennaDeletions(
            pipeline,
            'project' in req ? req.project : jobs.get(req.resume)?.project,
          ),
        ) ??
        rfPackRefusal(pipeline, version) ??
        thermalPackRefusal(pipeline, version) ??
        cleanPackRefusal(
          pipeline,
          version,
          // a cloud in a space: an older pack would file the cleaned copy outside the spaces
          await cleanLayerInSpace(
            pipeline,
            'project' in req ? req.project : jobs.get(req.resume)?.project,
            'params' in req ? req.params : jobs.get(req.resume)?.params,
          ),
        ) ??
        flyabilityPackRefusal(pipeline, version) ??
        walkTrackPackRefusal(pipeline, version) ??
        detectPackRefusal(
          pipeline,
          version,
          'params' in req ? req.params : jobs.get(req.resume)?.params,
        );
      if (tooOld) return { ok: false, error: tooOld };
    }
    // Add-on features, only with the add-on installed: a noise run marks ground with the Ground
    // classifier add-on's settings (any `ground` the window sent is replaced; addons/gates.ts),
    // and lifting photo masks onto a cloud takes the Segmentation add-on. A recipe with regions
    // from Classify on point cloud (a depth band) is saved or exported only by a pack that reads it.
    if (
      pipeline === 'pointcloud.clean' ||
      pipeline === 'survey.export' ||
      pipeline === 'segment.lift'
    ) {
      const dataRoot = settings.current().dataRoot;
      const packVersion =
        (await findPack({ dataRoot, env: process.env, app: packApp })).pack?.version ?? null;
      const params = 'pipeline' in req ? req.params : (jobs.get(req.resume)?.params ?? {});
      const banded = depthBandRefusal(pipeline, params, packVersion);
      if (banded) return { ok: false, error: banded };
      if ('pipeline' in req) {
        const g = await groundGate(req.pipeline, req.params, {
          packVersion,
          addon: () => readGroundAddon(dataRoot),
        });
        if (!g.ok) return { ok: false, error: g.error };
        req.params = g.params;
      }
      const lift = await liftRefusal(pipeline, {
        packVersion,
        segmenter: async () => (await installedAddon(dataRoot, 'segmenter'))?.manifest ?? null,
      });
      if (lift) return { ok: false, error: lift };
    }
    // a detector run:the Analytics pack, the graphics card and the model server first, and it
    // waits while the card is taken (detect.preset.queued, as PANO_QUEUED)
    if (pipeline === 'detect.vlm') return detectQueue.start(req);
    // an Inspector import (new or resumed) waits for the one running, as the chambers of a drop
    if (pipeline === 'flyability.import') {
      const r = await inspectorQueue.start(req);
      return 'queued' in r ? { ok: false, error: INSPECTOR_QUEUED } : r;
    }
    // a copy job of flight videos (new or resumed) goes through its lane: one at a time, and
    // never a second one on a space whose copies are made or wait (review C1)
    if (pipeline === VIDEOS) return videoStartAnswer(await videoQueue.start(req));
    // a drone panorama stitch waits for the one running (one at a time on this computer)
    const sphere = laneSphere(req, (id) => jobs.get(id));
    if (sphere) {
      const r = await panoLane.start(req, sphere);
      return 'queued' in r ? { ok: false, error: PANO_QUEUED } : r;
    }
    return jobs.start(req);
  });
  handle('jobs:cancel', ({ jobId }) => jobs.cancel(jobId));
  handle('jobs:remove', async ({ jobIds }) => {
    const before = jobIds.flatMap((id) => jobs.get(id) ?? []);
    const r = await jobs.remove(jobIds);
    // an Inspector import removed from Processing cannot be resumed any more: the space made
    // ahead for it goes when it stayed empty (the window hears `tidied`)
    const gone = new Set(r.removed);
    await inspectorQueue.forgotten(before.filter((j) => gone.has(j.id))).catch((e: unknown) => {
      appLog.write('warn', [`Empty spaces were not tidied after a job was removed: ${String(e)}`]);
    });
    return r;
  });
  handle('jobs:log', async ({ jobId, tail }) => ({ lines: await jobs.log(jobId, tail) }));
  handle('jobs:open', async ({ jobId, what }) => {
    const job = jobs.get(jobId);
    if (!job) return { ok: false, error: `There is no job ${jobId}.` };
    const target = openTarget(job, what);
    if (!target) return { ok: false, error: 'This job has not written any output yet.' };
    if (target.action === 'reveal') {
      shell.showItemInFolder(target.path);
      return { ok: true };
    }
    const error = await shell.openPath(target.path);
    return error ? { ok: false, error } : { ok: true };
  });

  handle('dialog:openFolder', async ({ title }) => {
    const win = targetWindow();
    const options = { properties: ['openDirectory' as const], ...(title ? { title } : {}) };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    const path = r.canceled ? null : (r.filePaths[0] ?? null);
    if (path) pickedFolders.remember(path);
    return { path };
  });

  handle('export:run', (req) => exportJobs.run(req));
  handle('export:cancel', ({ jobId }) => ({
    ok: exportJobs.cancel(jobId) || layerJobs.cancel(jobId),
  }));
  handle('report:readNarrative', ({ projectId }) => {
    const root = registry.root(projectId);
    if (root !== undefined) return readNarrative(root);
    const pkg = registry.package(projectId);
    if (pkg) return readPackageNarrative(pkg.archive);
    return { ok: false, error: `Project "${projectId}" is not open.` };
  });
  handle('report:writeNarrative', ({ projectId, file }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Its report text cannot be changed.',
      };
    const r = openRoot(projectId);
    return 'error' in r ? { ok: false, error: r.error } : writeNarrative(r.root, file);
  });
  handle('report:readText', ({ projectId, report }) => {
    const root = registry.root(projectId);
    if (root !== undefined) return readReportText(root, report);
    const pkg = registry.package(projectId);
    if (pkg) return readPackageReportText(pkg.archive, report);
    return { ok: false, error: `Project "${projectId}" is not open.` };
  });
  handle('report:writeText', ({ projectId, report, file }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Its report text cannot be changed.',
      };
    const r = openRoot(projectId);
    return 'error' in r ? { ok: false, error: r.error } : writeReportText(r.root, report, file);
  });
  handle('report:saveViews', ({ projectId, report, frame, files }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Its report pictures are not saved.',
      };
    const r = openRoot(projectId);
    return 'error' in r
      ? { ok: false, error: r.error }
      : saveReportViews(r.root, report, frame, files);
  });
  handle('report:volumetricModel', (req) => volumetricModel(req));
  handle('orientation:read', ({ projectId }) => {
    const root = registry.root(projectId);
    if (root !== undefined) return readOrientation(root);
    const pkg = registry.package(projectId);
    if (pkg) return readPackageOrientation(pkg.archive);
    return { ok: false, error: `Project "${projectId}" is not open.` };
  });
  handle('orientation:write', ({ projectId, file }) => {
    if (registry.package(projectId))
      return {
        ok: false,
        error: 'This project is a read-only package. Its camera directions cannot be changed.',
      };
    const r = openRoot(projectId);
    return 'error' in r ? { ok: false, error: r.error } : writeOrientation(r.root, file);
  });
  handle('ai:draftText', (req) => agent.draft(req));
  handle('report:list', async ({ projectId }) => {
    const root = registry.root(projectId);
    if (root !== undefined) return { files: await listReports(root) };
    // a package lists the PDFs it carries; the viewer reads them in place
    const pkg = registry.package(projectId);
    return { files: pkg ? packageReports(pkg.archive) : [] };
  });

  handle('dialog:openFile', async ({ title, filters }) => {
    const win = targetWindow();
    const options = {
      properties: ['openFile' as const],
      ...(title ? { title } : {}),
      ...(filters ? { filters } : {}),
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return { path: r.canceled ? null : (r.filePaths[0] ?? null) };
  });

  handle('dialog:openFiles', async ({ title, filters, multi }) => {
    const win = targetWindow();
    const options = {
      properties: ['openFile' as const, ...(multi === false ? [] : ['multiSelections' as const])],
      ...(title ? { title } : {}),
      ...(filters ? { filters } : {}),
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return { paths: r.canceled ? [] : r.filePaths };
  });

  handle('builder:templates', async () =>
    builderTemplates((await settings.get()).dataRoot, await library.paths()),
  );
  handle('builder:createProject', async (req) =>
    createBuilderProject(req, (await settings.get()).dataRoot, await library.paths()),
  );
  handle('builder:photoGps', ({ path }) => photoGps(path));
  // A package is read-only: nothing is imported into it and no layer is re-aligned.
  const packageRefusal = (projectId: string) =>
    registry.package(projectId)
      ? {
          ok: false as const,
          error: PACKAGE_REFUSAL,
        }
      : null;
  handle(
    'builder:rotatePhoto',
    (req) => packageRefusal(req.projectId) ?? rotateProjectPhoto(registry, req),
  );
  handle('builder:convertMedia', (req) => convertMedia(registry, req));
  handle(
    'builder:import',
    (req) =>
      packageRefusal(req.projectId) ??
      builderImport(req, {
        registry,
        images: nativeImageOps,
        packVersion: packVersionNow,
        // the pipeline pack's ffmpeg, looked up on each import (a pack installed since counts)
        ffmpeg: async () =>
          findFfmpeg(
            (
              await findPack({
                dataRoot: settings.current().dataRoot,
                env: process.env,
                app: packApp,
              })
            ).pack,
            process.env,
          ),
        // point clouds convert in the pipeline pack as jobs (Jobs panel)
        jobs: builderPipelineJobs(jobs, inspectorQueue),
        // a drop's chamber spaces made ahead are kept from any tidy until their jobs are in line
        holdInspections: (root, ids) => inspectorQueue.hold(root, ids),
        // the layers a queued job adds later go into the space on screen too
        jobSpace: (root, jobId, space) => noteJobSpace(root, jobId, space),
        // a Bentley AT export asks for its photos folder (main's dialog, as dialog:openFolder)
        pickFolder: async (title) => {
          const win = targetWindow();
          const options = { title, properties: ['openDirectory' as const] };
          const r = win
            ? await dialog.showOpenDialog(win, options)
            : await dialog.showOpenDialog(options);
          return r.canceled ? null : (r.filePaths[0] ?? null);
        },
        emit: (e) => {
          const parsed = ipcEvents['builder:progress'].safeParse(e);
          if (parsed.success) targetWindow()?.webContents.send('builder:progress', parsed.data);
        },
      }),
  );
  handle('builder:inspectorScan', (req) => builderInspectorScan(req, registry));
  // a closed project's chambers that wait their turn are not imported
  handle('builder:cancelInspectorQueue', async ({ projectId }) => {
    const root = registry.root(projectId);
    return { dropped: root === undefined ? 0 : await inspectorQueue.cancelProject(root) };
  });
  // Prepare the videos: through the video lane, a no-op for a space already in it (review C1)
  // The export folder comes from the project's own record, so a moved project finds it; an
  // older import falls back to the folder its jobs name (`src`); else the person picks it.
  handle('builder:prepareVideos', async ({ projectId, src: fallback, inspectionId }) => {
    const root = registry.root(projectId);
    if (root === undefined) return { ok: false, error: 'The project is not open.' };
    const found = await prepareSource({
      root,
      inspectionId,
      fallback,
      pick: async () => {
        const win = targetWindow();
        const options = { title: PICK_TITLE, properties: ['openDirectory' as const] };
        const r = win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options);
        return r.canceled ? null : (r.filePaths[0] ?? null);
      },
    });
    if ('cancelled' in found) return { ok: true, state: 'cancelled' };
    if ('error' in found) return { ok: false, error: found.error };
    const src = found.src;
    const r = await videoQueue.start({
      pipeline: VIDEOS,
      project: root,
      params: { src, inspections: [inspectionId] },
    });
    if (!r.ok) return r;
    if ('job' in r) return { ok: true, state: 'started' };
    if ('queued' in r) return { ok: true, state: 'queued' };
    return { ok: true, state: r.already === 'running' ? 'running' : 'waiting' };
  });
  handle('builder:videoLane', ({ projectId }) => {
    const root = registry.root(projectId);
    return root === undefined ? { waiting: [], running: [] } : videoQueue.lane(root);
  });
  // what the app's closing stopped in the project's Inspector import line, once
  handle('builder:inspectorRestart', async ({ projectId }) => {
    const root = registry.root(projectId);
    return { notice: root === undefined ? null : await inspectorQueue.takeNotice(root) };
  });
  handle('builder:altitudePlan', (req) => builderAltitudePlan(req, registry));
  // the LAS header day of each .zpc cloud, before Add data asks for its survey day
  handle('builder:cloudDates', (req) => builderCloudDates(req, registry));
  // the import as a whole: a running 360 stitch is stopped, the rest is reported as skipped
  handle('builder:cancelImport', ({ projectId }) => ({ ok: importRuns.cancel(projectId) }));
  // drone panoramas (P1): scan a folder, import the chosen spheres, start their stitches
  const panoScans = panoScanCache();
  const panoProgress = (e: IpcEvent<'panos:progress'>) => {
    const parsed = ipcEvents['panos:progress'].safeParse(e);
    if (parsed.success) targetWindow()?.webContents.send('panos:progress', parsed.data);
  };
  // the OS thumbnail path, async: a 20 MP frame is never decoded whole on main
  const panoThumb = panoThumbs((file, size) => nativeImage.createThumbnailFromPath(file, size));
  handle('panos:scan', async ({ projectId, paths }) => {
    const refused = packageRefusal(projectId);
    if (refused) return refused;
    const root = registry.root(projectId);
    if (root === undefined)
      return {
        ok: false,
        error: `Project "${projectId}" is not open. Open it, then add panoramas.`,
      };
    try {
      const r = await scanPanoPaths(root, paths, {
        thumb: panoThumb,
        onProgress: (done, total, file) => {
          panoProgress({ projectId, phase: 'scan', done, total, file });
        },
      });
      if ('error' in r) return { ok: false, error: r.error };
      panoScans.put(projectId, r.scan, r.grouping);
      return { ok: true, scan: r.scan };
    } catch (e) {
      return {
        ok: false,
        error: `The folder could not be read: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  });
  handle(
    'panos:import',
    async (req) =>
      packageRefusal(req.projectId) ??
      panoImportAnswer(req, {
        root: (id) => registry.root(id),
        scans: panoScans,
        images: nativeImageOps,
        jobs: {
          start: (r) => panoLane.start(r, laneSphere(r, () => undefined) ?? { project: r.project }),
        },
        packVersion: async () =>
          (
            await findPack({
              dataRoot: settings.current().dataRoot,
              env: process.env,
              app: packApp,
            })
          ).pack?.version ?? null,
        progress: (done, total, file) => {
          panoProgress({ projectId: req.projectId, phase: 'copy', done, total, file });
        },
      }),
  );
  handle('panos:cancelImport', ({ projectId }) => ({ ok: panoImports.cancel(projectId) }));
  // 360 video kept beside the manifest (walks/<id>/); a package lists the ones it carries
  handle('walks:list', async ({ projectId }) => {
    const root = registry.root(projectId);
    if (root !== undefined) {
      const walks = await listProjectWalks(root);
      return walksListAnswer(walks, await projectWalkProcessing(root, walks));
    }
    const pkg = registry.package(projectId);
    if (!pkg) return { walks: [] };
    const walks = await packageWalks(pkg.archive);
    return walksListAnswer(walks, await packageWalkProcessing(pkg.archive, walks));
  });
  // Delete datasets, runs and survey dates to the project trash (delete and start over); one
  // removal or Empty project trash at a time per project, the walk removal included
  const removalDeps: RemovalDeps = {
    root: (id) => registry.root(id),
    isPackage: (id) => registry.package(id) !== undefined,
    jobs: () => jobStore.all(),
    deleteJob: (id) => jobStore.delete(id),
    // a drone panorama stitch of a removed layer is stopped first
    cancelJob: (id) => jobs.cancel(id).ok,
    // and its stitches still waiting in line are left out before that
    queuedStitches: {
      layers: (project) => panoLane.waitingLayers(project),
      drop: (project, layers) => panoLane.drop(project, layers),
    },
    flushJobs: () => jobStore.flush(),
    log: (line) => {
      appLog.write('warn', [line]);
    },
  };
  // Remove a walk: its layer leaves the manifest and its folder waits seven days in .trash/
  handle('walks:remove', (req) => removeWalkAnswer(req, removalDeps));
  // a space whose Inspector import still waits in the line (no job yet) is not deleted
  const spaceInLine = async (req: IpcRequest<'builder:remove'>): Promise<string | null> => {
    const root = registry.root(req.projectId);
    return root === undefined
      ? null
      : spaceInLineRefusal(root, req.targets, inspectorQueue.inspections(root));
  };
  handle('builder:removePlan', async (req) => {
    const refused = registry.package(req.projectId) ? null : await spaceInLine(req);
    return refused !== null
      ? { ok: true, plan: { ...emptyRemovalPlan(), refused } }
      : removalPlanAnswer(req, removalDeps);
  });
  handle('builder:remove', async (req) => {
    const refused = registry.package(req.projectId) ? null : await spaceInLine(req);
    if (refused !== null) return { ok: false, error: refused };
    const done = await removeAnswer(req, removalDeps);
    // a deleted space's flight videos that still wait for their copy job are not prepared
    dropCopiesOfRemovedSpaces(done, registry.root(req.projectId), videoQueue);
    return done;
  });
  handle(
    'builder:renameSpace',
    (req) => packageRefusal(req.projectId) ?? builderRenameSpace(req, registry),
  );
  handle('builder:trash', (req) => trashAnswer(req, removalDeps));
  handle('builder:emptyTrash', (req) => emptyTrashAnswer(req, removalDeps));
  handle(
    'builder:updateLayers',
    (req) =>
      packageRefusal(req.projectId) ??
      builderUpdateLayers(req, registry, (line) => {
        appLog.write('warn', [line]);
      }),
  );
  handle('builder:layerExtents', (req) => builderLayerExtents(req, registry));
  handle(
    'builder:recentre',
    (req) => packageRefusal(req.projectId) ?? builderRecentre(req, registry),
  );
  handle('builder:rereadPhotos', (req) => builderRereadPhotos(req, registry));
  handle(
    'builder:updateCapture',
    (req) => packageRefusal(req.projectId) ?? builderUpdateCapture(req, registry),
  );
  handle(
    'builder:updateClasses',
    (req) => packageRefusal(req.projectId) ?? builderUpdateClasses(req, registry),
  );
  handle(
    'builder:addSeverityModel',
    (req) => packageRefusal(req.projectId) ?? builderAddSeverityModel(req, registry),
  );
  handle(
    'builder:removeCapture',
    (req) => packageRefusal(req.projectId) ?? builderRemoveCapture(req, registry),
  );
  handle(
    'builder:ensureCapture',
    (req) => packageRefusal(req.projectId) ?? builderEnsureCapture(req, registry),
  );
  handle(
    'builder:addDrawingPage',
    (req) => packageRefusal(req.projectId) ?? builderAddDrawingPage(req, registry),
  );
  handle(
    'builder:closeDrawing',
    (req) => packageRefusal(req.projectId) ?? builderCloseDrawing(req, registry),
  );

  handle('dialog:saveFile', (req) => {
    // Export limits of an open package (APP-5).
    const refused = policy.checkExport(req.defaultName);
    if (refused) return { path: null, error: refused };
    return saveFile(req, {
      downloadsDir: app.getPath('downloads'),
      choose: async (defaultPath) => {
        const win = targetWindow();
        const options = { defaultPath, ...(req.title ? { title: req.title } : {}) };
        const r = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
        return r.canceled || !r.filePath ? null : r.filePath;
      },
    });
  });

  // M11 G7: where a pipeline job (survey.export, survey.section) writes its file; nothing is written here.
  handle('dialog:savePath', (req) =>
    savePath(req, {
      downloadsDir: app.getPath('downloads'),
      refuse: (name) => policy.checkExport(name),
      choose: async (defaultPath, o) => {
        const win = targetWindow();
        const options = { defaultPath, ...o };
        const r = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
        return r.canceled || !r.filePath ? null : r.filePath;
      },
    }),
  );

  // M8: one module per stream (C1 change, C5 model builder, C6 local detection, C7 local agent).
  registerChangeIpc({
    handle,
    registry,
    emit: (e) => {
      const parsed = ipcEvents['change:progress'].safeParse(e);
      if (parsed.success) targetWindow()?.webContents.send('change:progress', parsed.data);
    },
    thresholds: () => ChangeThresholds.parse(settings.current().change ?? {}),
  });
  registerModelBuilderIpc({ handle, projects: registry });
  registerEvidencePolicyIpc({ handle, projects: registry });
  registerEngineeringIpc({
    handle,
    projects: registry,
    images: {
      // evidence images over the preview size, scaled down with Electron's own codec
      downscale(bytes, maxPx) {
        const img = nativeImage.createFromBuffer(Buffer.from(bytes));
        if (img.isEmpty()) return Promise.reject(new Error('The image could not be decoded.'));
        const { width, height } = img.getSize();
        const out =
          Math.max(width, height) > maxPx
            ? img.resize(width >= height ? { width: maxPx } : { height: maxPx })
            : img;
        return Promise.resolve({ bytes: new Uint8Array(out.toJPEG(85)), mime: 'image/jpeg' });
      },
    },
  });
  registerInferenceIpc({
    handle,
    ...electronInference({
      registry,
      settings: () => settings.current(),
      packDir: async () =>
        (await findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp }))
          .pack?.dir ?? null,
      send: (e) => {
        const parsed = ipcEvents['inference:progress'].safeParse(e);
        if (parsed.success) targetWindow()?.webContents.send('inference:progress', parsed.data);
      },
      // walk frames decode with the pipeline pack's ffmpeg, looked up once at the start of each
      // run with walk frames (a pack installed since counts), not for every frame
      ffmpeg: async () =>
        (
          await findFfmpeg(
            (
              await findPack({
                dataRoot: settings.current().dataRoot,
                env: process.env,
                app: packApp,
              })
            ).pack,
            process.env,
          )
        )?.ffmpeg ?? null,
      // the Road defects add-on (and any other detector add-on) is listed with the models
      addonDirs: () => usableAddonDirs('detector'),
    }),
  });
  registerBundledAgentIpc({
    handle,
    agent: bundledAgent,
    findPack: () =>
      findAnalyticsPack({
        dataRoot: settings.current().dataRoot,
        env: process.env,
        app: packApp,
        platform: packPlatform,
      }),
    saveCheck: async (check) => {
      await settings.update(() => ({ bundledAgentCheck: check }));
    },
  });
  registerLocalModelsIpc({
    handle,
    localModel: () => settings.current().localModel,
    ...gates,
    remember: (server) => {
      localServerSeen = server;
    },
    getKey: async () => {
      const key = await keys.getKey('local');
      registerSecret(key);
      return key;
    },
  });

  // The launch screen preference: userData launch.json, not a settings.json field (launchSettings.ts).
  registerLaunchSettingsIpc(
    handle,
    createLaunchSettingsStore(launchSettingsPath(app.getPath('userData'))),
  );

  // M9: one module per stream (T1 journal, T2 identity, T3 collab, T5 sync, T6 blobs, T7 server).
  registerJournalIpc({ handle, journal, exportAudit });
  registerIdentityIpc({ handle, service: identityService });
  const collab = registerCollabIpc({
    handle,
    projects: registry,
    agentTools: agentToolNames,
    journal: {
      read: (root) => collabOps(journal, root),
      append: async (root, _me, draft) => {
        const [op] = await journal.append(
          root,
          [{ ...draft, payload: draft.payload as Record<string, unknown> }],
          draft.via,
        );
        if (!op) throw new Error('The change was not written.');
        return { id: op.id, hlc: op.hlc };
      },
      redactPayloads: (root, ids) => journal.redactPayloads(root, ids),
    },
    identity: collabIdentity(identityService),
    members: collabMembers(),
  });
  const servers = teamServers({
    userData: () => app.getPath('userData'),
    offlineOnly: () => settings.current().offlineOnly === true,
    // the same device key as the journal (T2), never a key of its own
    device: deviceSource(identityService, appStamp, {
      sessionKeyWithoutVault: useTestVault(process.env),
    }),
  });
  const sync = startSync({
    registry,
    settings,
    journal,
    identity: identityService,
    blobs,
    serverTransport: (serverId, teamProjectId) => servers.transport(serverId, teamProjectId),
    derivedStatuses: (projectId) => collab.derivedStatuses(projectId),
  });
  registerSyncIpc({
    handle,
    service: sync.service,
    engine: sync.engine,
    projectRoot: (id) => registry.root(id),
    isPackage: (id) => registry.package(id) !== undefined,
  });
  registerBlobsIpc({ handle, service: blobs });
  registerTeamServerIpc({ handle, servers });

  // M10: one module per stream (G4 photogrammetry, G6 globe, G7 tilesets and raster packs).
  photoModule.diagnostics = registerPhotogrammetryIpc({
    handle,
    projects: registry,
    system: nodePhotoSystem({
      gpuInfo: () => app.getGPUInfo('basic'),
      dataRoot: () => settings.current().dataRoot,
      packVersion: async () =>
        (await findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp }))
          .pack?.version ?? null,
      engine: async () => {
        const s = await odmStatus(odmDeps, false);
        return { state: s.state, ...(s.version ? { version: s.version } : {}), gpu: s.gpu.setting };
      },
    }),
    trash: (p) => shell.trashItem(p),
  }).diagnostics;
  // ADR 0012: Settings, Processing tools installs, removes and sets the GPU use of ODM
  odmIpc = registerOdmIpc({
    ...odmDeps,
    handle: odmGuard.handle,
    emit: (p) => {
      broadcast('odm:progress', p);
    },
    setGpu: async (gpu) => {
      await settings.update((s) => ({
        processing: { ...s.processing, odm: { ...s.processing?.odm, gpu } },
      }));
    },
  });
  registerGlobeIpc({
    handle,
    // the library as the Projects screen shows it, so a removed card leaves the globe too
    library: async () => listView(await libraryEntries()),
    readProject: globeProjectReader(registry),
    dataRoot: async () => (await settings.get()).dataRoot,
    settingsFile: join(app.getPath('userData'), 'globe.json'),
    packageRasterPacks: async (kind) =>
      embeddedRasterPacks(
        await listRasterPacks(settings.current().dataRoot, kind),
        registry.openPackages(),
        kind,
      ),
  });
  registerTilesetsIpc({
    handle,
    projectRoot: (id) => registry.root(id),
    projectPackage: (id) => registry.package(id)?.archive,
  });
  registerRasterPacksIpc({
    handle,
    dataRoot: () => settings.current().dataRoot,
    startJob: (req) => jobs.start(req),
  });
  handle('onlineTiles:status', async () => ({
    ...(await onlineSettings.get()),
    cache: await onlineTiles.cache(),
  }));
  handle('onlineTiles:set', (patch) => onlineSettings.set(patch));
  handle('onlineTiles:clearCache', () => onlineTiles.clear());
  registerMapKeysIpc({
    handle,
    keys: mapKeys,
    tiles: onlineTiles,
    openExternal: (url) => {
      if (externalLinkAllowed(url, EXTRA_LINK_HOSTS)) void shell.openExternal(url);
    },
  });

  // M11: one module per stream (G1 geodesy and geoid packs; G2, G3 and G6 survey; G12 survey AI).
  const survey = {
    projects: registry,
    projectPackage: (id: string) => registry.package(id)?.archive,
    // ops for the survey files main writes itself (settings, calibration, QA hold and release)
    journal: (root: string, drafts: readonly DraftOp[]) => journal.appendEdits(root, drafts),
  };
  registerSurveyIpc({ handle, ...survey, userData: () => app.getPath('userData') });
  // telecom antenna detection (files and pack gate: telecom.ts, telecomPack.ts)
  registerTelecomIpc({ handle, projects: registry });
  // thermal analysis (files and probe: thermal.ts; pack gate: thermalPack.ts)
  registerThermalIpc({ handle, projects: registry });
  // A3: the agent's project notes (<project>/ai/memory.json); the fact index indexes them
  registerAgentMemoryIpc({
    handle,
    projects: registry,
    changed: (id) => {
      facts.changed(id);
    },
  });
  registerSurveyOverlaysIpc({ handle, ...survey });
  registerGeodesyIpc({ handle, ...survey });
  registerSurveyQaIpc({ handle, ...survey });
  registerSurveyHydroIpc({ handle, ...survey });
  registerSurveyHaulIpc({ handle, ...survey });
  registerPointcloudCleanupIpc({
    handle,
    projects: registry,
    projectPackage: (id) => registry.package(id)?.archive,
    activeRuns: () =>
      new Set(
        jobStore
          .all()
          .filter((j) => ['starting', 'running', 'cancelling'].includes(j.status))
          .map((j) => j.id),
      ),
  });
  registerGeoidPacksIpc({
    handle,
    dataRoot: () => settings.current().dataRoot,
    packGeoidDirs: async () => {
      const { pack } = await findPack({
        dataRoot: settings.current().dataRoot,
        env: process.env,
        app: packApp,
      });
      return pack ? packGeoidDirsOf(pack.dir) : [];
    },
  });
  registerSurveyAiIpc({
    handle,
    segmenter: createSegmenter({
      packDir: async () =>
        (await findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp }))
          .pack?.dir ?? null,
      addonDir: segmentationAddonDir,
      loadRuntime: loadOnnxRuntime,
    }),
  });
  /**
   * The main-side "this pack is unsigned code" question, asked before an unsigned pack is
   * activated when no publisher key is pinned (the pipeline pack and the Analytics pack).
   */
  const confirmUnsignedPack = async (message: string, detail: string): Promise<boolean> => {
    // the e2e suite runs the unpackaged build and installs fake packs (QUADRION_E2E is dropped
    // from a packaged build, packagedEnv.ts)
    if (!app.isPackaged && e2eRun) return true;
    const options = {
      type: 'warning' as const,
      title: brand.productName,
      message,
      detail,
      buttons: ['Install', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const win = targetWindow();
    const r = win
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options);
    return r.response === 0;
  };
  // Settings, Processing tools: install or update the pipeline pack from a file, no network
  registerPipelinePackIpc({
    handle,
    dataRoot: () => settings.current().dataRoot,
    env: process.env,
    app: packApp,
    platform: `${process.platform}-${process.arch}`,
    features:
      processingVerdict(process.platform, process.arch, null, 'installed') ===
      'unsupported-platform'
        ? []
        : [
            { label: 'Creating maps from photos', minVersion: PHOTO_PACK },
            WALK_PACK_FEATURE,
            PANO_PACK_FEATURE,
            EVIDENCE_PACK_FEATURE,
            COMPONENT_EVIDENCE_PACK_FEATURE,
            RF_PACK_FEATURE,
            CLEAN_PACK_FEATURE,
            GROUND_PACK_FEATURE,
            LIFT_PACK_FEATURE,
            FLYABILITY_PACK_FEATURE,
            THERMAL_PACK_FEATURE,
            THERMAL_HOTSPOTS_PACK_FEATURE,
            DETECT_PACK_FEATURE,
            DETECT_FRAMES_PACK_FEATURE,
            WALK_TRACK_PACK_FEATURE,
            ANTENNA_PACK_FEATURE,
            ANTENNA_FLAG_PACK_FEATURE,
          ],
    places: () =>
      packArchivePlaces({
        exe: app.getPath('exe'),
        portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
        downloads: app.getPath('downloads'),
      }),
    chooseFile: async (startDir) => {
      const win = targetWindow();
      const options = {
        title: 'Choose the processing tools file (.tar.gz)',
        properties: ['openFile' as const],
        filters: [{ name: 'Processing tools', extensions: ['gz', 'tgz', 'tar'] }],
        ...(startDir ? { defaultPath: startDir } : {}),
      };
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    trash: (dir) => shell.trashItem(dir),
    emit: (p) => {
      broadcast('pipelinePack:progress', p);
    },
    assertWritable,
    // A pinned publisher key: only signed packs install. Without one (until the founder makes the
    // key) a pack is unsigned code, so the person confirms it here, in main, before it is used.
    packKey: brand.signing?.pipelinePackKey,
    confirmUnsigned: (version) =>
      confirmUnsignedPack(
        `Install processing tools ${version}? They are not signed.`,
        'Processing tools are programs that run on this computer with your permissions. This file carries no publisher signature, so the app cannot tell where it came from. Install it only if you got it from the publisher yourself.',
      ),
  });

  // Local detectors (Analytics pack): the pack, the hardware check, the detector library, the
  // review ledger. No window opens a detector run by itself: only an explicit jobs:start does.
  registerAnalyticsPackIpc({
    handle,
    dataRoot: () => settings.current().dataRoot,
    env: process.env,
    app: packApp,
    platform: packPlatform,
    features: [],
    places: () =>
      packArchivePlaces({
        exe: app.getPath('exe'),
        portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
        downloads: app.getPath('downloads'),
      }),
    chooseFile: async (startDir) => {
      const win = targetWindow();
      const options = {
        title: 'Choose the Analytics pack file (.tar.gz)',
        properties: ['openFile' as const],
        filters: [{ name: 'Analytics pack', extensions: ['gz', 'tgz', 'tar'] }],
        ...(startDir ? { defaultPath: startDir } : {}),
      };
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    trash: (dir) => shell.trashItem(dir),
    emit: (p) => {
      broadcast('analyticsPack:progress', p);
    },
    assertWritable,
    hold: (dir) => vlmServer.hold(dir),
    // the one publisher key, as for the processing tools: signed packs only, or a confirmed one
    packKey: brand.signing?.pipelinePackKey,
    confirmUnsigned: (version) =>
      confirmUnsignedPack(
        `Install the Analytics pack ${version}? It is not signed.`,
        'The Analytics pack holds a program that runs on this computer with your permissions. This file carries no publisher signature, so the app cannot tell where it came from. Install it only if you got it from the publisher yourself.',
      ),
  });
  // Settings, Models and detection, Add-ons: small model packs from the add-on catalogue (its own
  // session: the default one blocks the network), or from a file on an offline computer
  addonsIpc = registerAddonsIpc({
    handle,
    dataRoot: () => settings.current().dataRoot,
    env: process.env,
    settings: () => ({
      offlineOnly: settings.current().offlineOnly === true,
      baseUrl: settings.current().addons?.baseUrl,
    }),
    fetch: (u, init) => session.fromPartition('quadrion-addons').fetch(u, init),
    // the catalogue checks each redirect before following it (net.fetch cannot with 'manual')
    catalogueFetch: netCatalogueFetch((o) =>
      net.request({ ...o, session: session.fromPartition('quadrion-addons') }),
    ),
    chooseFile: async () => {
      const win = targetWindow();
      const options = {
        title: 'Choose an add-on file (.aioaddon)',
        properties: ['openFile' as const],
        filters: [{ name: 'Add-on', extensions: ['aioaddon'] }],
        defaultPath: app.getPath('downloads'),
      };
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    emit: (p) => {
      broadcast('addons:progress', p);
    },
    packVersion: async () =>
      (await findPack({ dataRoot: settings.current().dataRoot, env: process.env, app: packApp }))
        .pack?.version ?? null,
    // Choose file, for an archive the add-on list does not vouch for (as the packs' unsigned files)
    confirmUnlisted: (m) =>
      confirmUnsignedPack(
        `Install the add-on ${m.name} ${m.version}? It is not in the add-on list.`,
        'An add-on holds models that run on this computer. This file carries no publisher signature and the add-on list does not vouch for it, so the app cannot tell where it came from. Install it only if you got it from the publisher yourself.',
      ),
    log: (line) => {
      appLog.write('info', [line]);
    },
  });
  handle('analytics:hardware', async () => {
    // the installed pack's model sets the free memory floor; no pack keeps the base floor
    const pack = await findAnalyticsPack({
      dataRoot: settings.current().dataRoot,
      env: process.env,
      app: packApp,
      platform: packPlatform,
    }).catch(() => null);
    return checkHardware({
      platform: process.platform,
      exec: execNvidiaSmi,
      ...(pack ? { minFreeMb: localVlmModel(pack.manifest.model.id).minFreeMb } : {}),
    });
  });
  handle('detect:queue', () => ({ items: detectQueue.list() }));
  handle('detect:queueCancel', ({ run }) => detectQueue.cancel(run));
  registerDetectorsIpc({
    handle,
    pack: () =>
      findAnalyticsPack({
        dataRoot: settings.current().dataRoot,
        env: process.env,
        app: packApp,
        platform: packPlatform,
      }),
    userData: () => app.getPath('userData'),
    projectDir: (projectId) => registry.root(projectId) ?? null,
    chooseOpen: async () => {
      const win = targetWindow();
      const options = {
        title: 'Choose a detector file',
        properties: ['openFile' as const],
        filters: [{ name: 'Detector', extensions: [DETECTOR_FILE_EXTENSION.slice(1)] }],
      };
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    chooseSave: async (defaultName) => {
      const win = targetWindow();
      const options = {
        title: 'Export the detector',
        defaultPath: join(app.getPath('downloads'), defaultName),
        filters: [{ name: 'Detector', extensions: [DETECTOR_FILE_EXTENSION.slice(1)] }],
      };
      const r = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    assertWritable,
  });
  registerRequestsIpc({
    handle,
    userData: () => app.getPath('userData'),
    projectDir: (projectId) => registry.root(projectId) ?? null,
    isPackage: (projectId) => registry.package(projectId) !== undefined,
    chooseOpen: async () => {
      const win = targetWindow();
      const options = {
        title: 'Choose a request file',
        properties: ['openFile' as const],
        filters: [
          {
            name: `${brand.productName} request`,
            extensions: [AI_REQUEST_FILE_EXTENSION.slice(1)],
          },
        ],
      };
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    chooseSave: async (defaultName) => {
      const win = targetWindow();
      const options = {
        title: 'Export the request',
        defaultPath: join(app.getPath('downloads'), defaultName),
        filters: [
          {
            name: `${brand.productName} request`,
            extensions: [AI_REQUEST_FILE_EXTENSION.slice(1)],
          },
        ],
      };
      const r = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    assertWritable,
  });
  registerLedgerIpc({
    handle,
    userData: app.getPath('userData'),
    projectDir: (projectId) => registry.root(projectId) ?? null,
    pipelinePack: pipelinePackVersion,
    warn: (line) => {
      appLog.write('warn', [line]);
    },
  });
}

/**
 * Hand a package path to the renderer (second launch, macOS open-file). `fromLink`: a
 * `<urlScheme>://` link named it, so the person confirms first.
 */
function openPathInApp(path: string, fromLink = false): void {
  const win = mainWindow;
  if (!win) {
    pendingOpenPath = path;
    pendingFromLink = fromLink;
    return;
  }
  if (fromLink) {
    void confirmLinkOpen(path).then((ok) => {
      if (ok) openPathInApp(path);
    });
    return;
  }
  if (win.isMinimized()) win.restore();
  win.focus();
  const parsed = ipcEvents['app:openPath'].safeParse({ path });
  if (parsed.success) win.webContents.send('app:openPath', parsed.data);
}

// macOS delivers double-clicked documents as an event, before or after ready.
app.on('open-file', (e, path) => {
  e.preventDefault();
  if (app.isReady()) openPathInApp(path);
  else {
    pendingOpenPath = path;
    pendingFromLink = false;
  }
});

// macOS hands `<urlScheme>://` links (Info.plist CFBundleURLTypes) to the app as an event; the
// legacy `stratlas://` scheme from before the rename is registered and handled too.
app.on('open-url', (e, url) => {
  e.preventDefault();
  const link = parseAppLink(url, urlSchemes);
  if (!link) return;
  if (!app.isReady()) {
    if (link.kind === 'open') {
      pendingOpenPath = link.path;
      pendingFromLink = true;
    }
    return;
  }
  if (!mainWindow) {
    if (link.kind === 'open') {
      pendingOpenPath = link.path;
      pendingFromLink = true;
    }
    mainWindow = createWindow();
  } else if (link.kind === 'open') openPathInApp(link.path, true);
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

function createWindow(): BrowserWindow {
  const size = windowSize(process.env);
  const win = new BrowserWindow({
    width: size.width,
    height: size.height,
    minWidth: 1100,
    minHeight: 700,
    title: brand.productName,
    backgroundColor: chrome().background,
    show: false,
    ...placement(size.width),
    titleBarStyle: 'hidden',
    // No title bar in the renderer: on Windows the caption buttons are drawn over its top rows
    // (40 px, about 138 px wide); on macOS the traffic lights sit in the left sidebar's logo row.
    ...(process.platform === 'win32'
      ? { titleBarOverlay: { color: chrome().overlay, symbolColor: chrome().symbols, height: 40 } }
      : {}),
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 12 } } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      backgroundThrottling: winMode !== 'offscreen',
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: dev,
      // an e2e run pins the left sidebar open (the preload's `flags.autoFold`), so a spec at the
      // CI window width (1100) finds it as it expects; QUADRION_E2E_AUTOFOLD=1 lets it fold. The
      // checks after a new survey date stay off in an e2e run unless QUADRION_E2E_NEWDATECHECKS=1.
      additionalArguments: [
        ...(e2eRun && process.env.QUADRION_E2E_AUTOFOLD !== '1' ? ['--quadrion-autofold=0'] : []),
        ...(e2eRun && process.env.QUADRION_E2E_NEWDATECHECKS !== '1'
          ? ['--quadrion-newdatechecks=0']
          : []),
      ],
    },
  });
  // a size asked for wins over the screen's cut (CI's 1024 x 768 screen gives 1100 x 720)
  if (size.asked) {
    for (let i = 0; i < 3; i++) {
      const next = outerSizeFor(
        size,
        win.getContentSize() as [number, number],
        win.getSize() as [number, number],
      );
      if (!next) break;
      win.setSize(next[0], next[1]);
    }
  }
  win.once('ready-to-show', () => {
    reveal(win);
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  // A3: a page that reloads, navigates or dies cannot answer an agent's approval cards: its runs
  // stop, so a run on the bundled model gives the graphics card back
  const stopAgentRuns = () => {
    agent.cancelAll();
  };
  win.webContents.on('did-navigate', stopAgentRuns);
  win.webContents.on('render-process-gone', stopAgentRuns);
  win.webContents.on('destroyed', stopAgentRuns);

  // Release smoke check: the packaged app must load its UI and exit 0 (tools/release/smoke-packaged.mjs).
  if (process.env.QUADRION_SMOKE === '1') {
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void smokeReport(win).finally(() => {
          app.exit(0);
        });
      }, 1500);
    });
    win.webContents.once('render-process-gone', () => {
      app.exit(2);
    });
  }
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(RENDERER_INDEX);
  return win;
}

/**
 * Release smoke check with `QUADRION_SMOKE_REPORT`: the local detection runtime's answer, asked
 * from the window like Settings does, and what opening the Globe did (Cesium's workers and
 * WebAssembly from inside the package), written for tools/release/smoke-packaged.mjs.
 */
async function smokeReport(win: BrowserWindow): Promise<void> {
  const path = process.env.QUADRION_SMOKE_REPORT;
  if (!path) return;
  const report = await smokeProbe({
    csp: () => win.webContents.executeJavaScript(CSP_PROBE) as Promise<unknown>,
    fromRenderer: () => win.webContents.executeJavaScript(RENDERER_PROBE) as Promise<unknown>,
    globe: () => win.webContents.executeJavaScript(GLOBE_PROBE) as Promise<unknown>,
    fromMain: async () => ({
      runtime: await inferenceHost().probe(settings.current().inference?.provider ?? 'auto'),
    }),
  });
  await writeSmokeReport(path, report).catch((e: unknown) => {
    appLog.write('error', ['The smoke report could not be written', e]);
  });
}

/** Offline by construction: the renderer may reach only the app, aio:// and the dev server. */
function isAllowedRendererUrl(url: string): boolean {
  return rendererUrlAllowed(url, devUrl);
}

function hardenSession(): void {
  const ses = session.defaultSession;
  ses.webRequest.onHeadersReceived((details, callback) => {
    // Dev (http) and any response that has headers; built pages under file:// carry the same
    // policy as a <meta> tag instead (csp.ts). Dev adds Vite's preamble and hot-reload socket.
    const csp = cspForUrl(details.url, devUrl ? devAppCsp(devUrl) : APP_CSP);
    if (csp === null) {
      callback({});
      return;
    }
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] },
    });
  });
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedRendererUrl(details.url) });
  });
  // Only plain-text clipboard writes (the app's own copy buttons); everything else is off.
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write');
  });
}

/** The privacy policy's host (brand.json), the one link host that is configured, not listed. */
const EXTRA_LINK_HOSTS = [linkHost(privacyPolicyLink())].filter((h): h is string => h !== null);

app.on('web-contents-created', (_e, contents) => {
  // Never navigate away from the app, open windows inside it or attach webviews.
  contents.setWindowOpenHandler(({ url }) => {
    const action = popupAction(url, EXTRA_LINK_HOSTS);
    if (action.kind === 'external') void shell.openExternal(action.url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e) => {
    e.preventDefault();
  });
  contents.on('will-attach-webview', (e) => {
    e.preventDefault();
  });
});

// Restore mode: a newer version started this kept copy to put it back as the installed version
// (ADR 0003). It runs before the single-instance lock, which the newer version still holds.
const restore = restoreArgs(process.argv);
if (restore) {
  void app.whenReady().then(() =>
    runRestore(restore, (line) => {
      appLog.write('info', [line]);
    }),
  );
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Only the first instance tracks the run: a second launch just hands over its file and quits.
  crashes.start({
    uncleanNotice: app.isPackaged || process.env.QUADRION_CRASH_NOTICE === '1',
  });
  installCrashHandlers({
    crash: crashes,
    logs: processLogs,
    mainWindow: () => mainWindow,
    smoke: process.env.QUADRION_SMOKE === '1',
  });
  app.on('second-instance', (_e, argv) => {
    const file = packagePathFromArgv(argv);
    const path = file ?? linkPathFromArgv(argv, urlSchemes);
    if (path) {
      openPathInApp(path, file === null);
      return;
    }
    const win = mainWindow;
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  void app.whenReady().then(async () => {
    // the Store package supplies its own id (appUserModel.ts)
    const modelId = appUserModelId(brand.appId, process.windowsStore);
    if (modelId) app.setAppUserModelId(modelId);
    installMenu(dev, (action) => {
      // Report a problem keeps its own event (D5); the rest go to the renderer's menu handler.
      if (action === 'reportProblem') {
        targetWindow()?.webContents.send('app:reportProblem', {});
        return;
      }
      const parsed = ipcEvents['app:menu'].safeParse({ action });
      if (parsed.success) targetWindow()?.webContents.send('app:menu', parsed.data);
    });
    hardenSession();
    const initial = await settings.get();
    nativeTheme.themeSource = initial.theme;
    nativeTheme.on('updated', () => {
      applyTheme(settings.current().theme);
    });
    await packs.restore().catch((e: unknown) => {
      console.warn('Map pack jobs could not be restored', e);
    });
    await jobStore.load();
    // chamber spaces made ahead whose import never ran (a quit mid-line) are tidied away
    // (a drop waits for it before it makes chamber spaces ahead)
    // the copies of flight videos the app's closing interrupted, or kept waiting, go on; the
    // restart notice of their project names them (review C2)
    const videosGoOn = videoQueue.startUp(jobStore.all()).catch((e: unknown) => {
      appLog.write('warn', [`The flight videos were not resumed: ${String(e)}`]);
      return [];
    });
    void inspectorQueue.startUp(jobStore.all(), { videos: videosGoOn });
    // a detector model server left by a crashed or killed app would hold the graphics memory and
    // refuse every run as too busy; only this first instance looks (starts wait for it)
    void vlmServer.sweep();
    // before the first tile can be asked for: until it is read, online satellite is off
    await onlineSettings.load();
    protocol.handle(
      'aio',
      createAioHandler({
        projectRoot: (id) => registry.root(id),
        projectPackage: (id) => registry.package(id)?.archive,
        packsDir: () => join(settings.current().dataRoot, 'packs'),
        thumbsDir,
        brandingDir,
        coversDir,
        embeddedPack: (id) => findEmbedded(id, registry.openPackages()),
        embeddedRaster: (kind, id) => findEmbeddedRaster(kind, id, registry.openPackages()),
        blob: (id, rel) => blobs.lookup(id, rel),
        onlineTile: (segments, req) => onlineTiles.serve(segments, req),
      }),
    );
    registerIpc();

    // After an update: count this start, or offer to return to the kept previous version.
    if (await updates.startup()) return;
    await websiteUpdater.startup(true);
    mainWindow = createWindow();
    updates.watchWindow(mainWindow);
    // the local MCP server, when the person left it on (off by default)
    void mcp.start();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
    });
  });
}

/** Conversation saves still being written; quitting waits for them (at most 3 s). */
const pendingWrites = new Set<Promise<unknown>>();

// Usage is written in batches and conversations on every change; finish both before exiting.
let usageFlushed = false;
app.on('before-quit', (e) => {
  if (usageFlushed) return;
  e.preventDefault();
  usageFlushed = true;
  const writes = Promise.allSettled([
    aiProjects.flush(),
    updates.beforeQuit(),
    ...pendingWrites,
    // the journal keeps each chain's segment open between appends (T8 finding 4): closed here,
    // after each folder's pending journal steps, rather than left to the exit
    journal.closeAll(),
  ]);
  const limit = new Promise((resolve) => setTimeout(resolve, 3000));
  void Promise.race([writes, limit]).finally(() => {
    app.quit();
  });
});

// Running pipelines stop with the app; their jobs show as interrupted and resume later.
app.on('will-quit', () => {
  websiteUpdater.stop();
  jobs.shutdownSync();
  // the Inspector import line as it stands: the restart names what was running and waiting
  const line = inspectorQueue.memo();
  if (line) inspectorMemo.saveSync(line);
  const copies = videoQueue.memo();
  if (copies) videoMemo.saveSync(copies);
  // a 360 stitch must not go on in an ffmpeg nobody is waiting for
  importRuns.cancelAll();
  panoImports.cancelAll();
  // ODM's start check (cmd, run.bat, its Python) would outlive the app. Stopped as Cancel stops
  // it, the install stays recorded unverified, for Try again; stopSmoke catches any other check.
  odmIpc?.stopAll();
  addonsIpc?.stopAll();
  odmSystem.stopSmoke();
  // llama-server holds about 6.5 GB of graphics memory: it must not outlive the app
  vlmServer.stopSync();
  // the journal keeps each chain's segment open between appends (T8 finding 4)
  void journal.closeAll();
  facts.closeAll();
  void factsWorker.stop();
  void mcp.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

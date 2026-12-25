export type { Issue, Sighting, SeverityModel, ClassCatalogue } from '@aio/schema';
export { validateIssueAgainstModel } from '@aio/schema';

// Issue model (pure)
export * from './model/ops';
export * from './model/findingPoint';
export { issueCameraTarget, type IssueCameraContext } from './model/issueCamera';
export * from './model/query';
export * from './model/register';
export * from './model/view';
export * from './model/catalogueOps';
export * from './model/palette';
export { History, applyChange, invert, type Change } from './model/history';
export {
  createIssueEditor,
  type AuditEntry,
  type BulkResult,
  type CreateInput,
  type DeriveSightings,
  type EditorState,
  type IssueEditor,
  type IssueEditorOptions,
  READ_ONLY_ERROR,
} from './model/editor';
export {
  createIssueSaver,
  ipcWriteIssues,
  type IssueSaver,
  type SaveState,
  type SaveStateName,
  type WriteIssues,
} from './model/persist';

// Cross-view placement (ANN-9)
export * from './crossview/lens';
export {
  backProject,
  backProjectOutline,
  geomCenter,
  layerOf,
  GROUND_LAYER,
  type MeshSighting,
  type RaySurface,
} from './crossview/backproject';
export { createDeriver, type DeriverSources } from './crossview/derive';
export { sightingCamera, type CameraSources, type SightingCamera } from './crossview/camera';
export { photoFrustum, type PhotoFrustum, type Plane4 } from './crossview/frustum';
export {
  GRID,
  MIN_HIT_RATE,
  placeCandidates,
  placeOnLayer,
  selectionName,
  selectionSighting,
  STEP_PX,
  type CloudPlaceOps,
  type PendingSelection,
  type PlaceCandidate,
  type PlaceFailure,
  type PlaceResult,
  type PlaceScene,
  type PrismQuery,
} from './crossview/place';
export {
  movedSighting,
  shiftOfManifest,
  sightingInDateFrame,
  type ShiftOf,
} from './model/dateFrame';
export {
  dropFrom,
  hasPlacedArea,
  isAutoPin,
  isPlacedArea,
  keepSightings,
  placedFrom,
  shiftFrom,
  withPlacedArea,
} from './model/placed';

// Tools
export * from './video/track';
export * from './tools/cloud';
export * from './tools/map';
export {
  bestAnchor,
  initialMeshDraw,
  issuePins,
  meshDrawReducer,
  meshSightingFromDraw,
  pickSurface,
  severityColor,
  sightingAnchor,
  surfacePointFromHit,
  type IssuePin,
  type MeshDrawEvent,
  type MeshDrawMode,
  type MeshDrawState,
} from './tools/mesh';
export { installIssueOverlay, issueAt, ndcOf, startSceneTool, type SceneTool } from './tools/scene';
export {
  clusterScreen,
  hitItem,
  layoutPins,
  parsePinFilter,
  pinPasses,
  placeLabels,
  sevRank,
  type PinFilter,
  type PinItem,
  type PinLabel,
  type PinLayout,
  type ScreenCluster,
  type ScreenPin,
} from './tools/declutter';
export {
  createPinDisplay,
  pinDisplay,
  statusKind,
  statusPasses,
  togglePinFilter,
  usePinDisplay,
  type HiddenStatus,
  type PinDisplayState,
  type StatusKind,
  type ShownFilter,
} from './tools/pinDisplay';
export {
  createOcclusion,
  occlusionSlack,
  pointClear,
  type DepthSnapshot,
  type OcclusionFactory,
  type OcclusionSource,
} from './tools/occlusion';
export * as imageGeometry from './image/geometry';

// Import helpers (stream S10)
export * from './import';

// App runtime and components
export {
  annotateUi,
  beginSighting,
  cameraSources,
  cancelSighting,
  confirmSighting,
  focusIssue,
  getFlightPoses,
  getIssueListActions,
  imageSizeOf,
  issueEditor,
  issueSaver,
  isAnnotateReadOnly,
  loadFlightPoses,
  rememberImageSize,
  setAnnotateReadOnly,
  setPhotoRotator,
  rotatePhoto,
  type PhotoRotateAnswer,
  setAnnotationAuthor,
  setIssueCameraContext,
  setIssueListActions,
  setAnnotationPeople,
  initialsFromName,
  type AnnotationPeople,
  setFlightPoses,
  useAnnotateReadOnly,
  useAnnotateUi,
  useIssueEditorState,
  useIssueListActions,
  type AnnotateUiState,
  type IssueListActions,
  type ImageTool,
  type PendingSighting,
} from './runtime';
export * from './components';

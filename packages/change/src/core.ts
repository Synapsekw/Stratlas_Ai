/**
 * `@aio/change/core`: the pure part of change detection (no React, no DOM), for the main process
 * (`change:compute`) and the agent tools: change sets and the register, issue, detection and
 * vector change, the in-app producers and what a person's confirmation does to issues.
 */
export { ChangeCancelled, computeInApp, inAppKinds, type ComputeSources } from './compute';
export { detectionChanges, SITE_ZONE, type DetectionPass } from './detections';
export { regionIdentity, regionEvidenceKey } from './regionEvidence';
export {
  isTracked,
  issueChanges,
  issueDate,
  issuePosition,
  issueSize,
  seenOn,
  suggestMatches,
  type ShiftOf,
  type MatchSuggestion,
} from './issues';
export {
  areaXZ,
  clipConvex,
  convexHullXZ,
  footprintOf,
  footprintOverlap,
  MIN_OVERLAP,
  type XZ,
} from './footprint';
export {
  canMakeIssue,
  closeResolved,
  draftFromChange,
  trackPair,
  type DraftContext,
} from './issueOps';
export {
  changeSetId,
  counterpartPairs,
  IN_APP_KINDS,
  IN_APP_PRODUCERS,
  layersOf,
  orderPair,
  type DateIndex,
  type InAppKind,
} from './pairs';
export {
  buildChangeSet,
  changeStats,
  mergeReviews,
  registerRows,
  reviewItem,
  summarize,
  verdictCounts,
  type RegisterFilter,
  type RegisterRow,
  type RegisterSort,
  type ReviewStatus,
} from './register';
export { heightsDoubt } from './heights';
export { changeSetStale, lineUpOfPair, lineUpTurnOfPair } from './stale';
export { DEFAULT_VECTOR_KEYS, vectorChanges, type VectorChangeInput } from './vector';
export {
  acrossDates,
  antennaTracks,
  groundSampleM,
  hotspotTracks,
  linkTracks,
  regionTracks,
  trackOf,
  liveDateUnrecorded,
  recordableCapture,
  turnedAzimuth,
  HOTSPOT_CLASS,
  type HotspotDetection,
  type Track,
  type TrackKind,
  type TrackMetric,
  type TrackObservation,
  type TrackSighting,
  type TrackTrend,
  type TrackTrendPoint,
} from './tracks';

/**
 * Public API of the training module. Pure logic: no renderer, no DOM.
 */

export * from './types';

export {
  addLayoutColliders,
  classifyGateCrossing,
  gateColliders,
  gateForward,
  gateRight,
  insideGateOpening,
  layoutColliders,
  pylonCollider,
  resolveLayout,
  GATE_BAR_RADIUS,
  GATE_LEG_MIN_HEIGHT,
  GATE_LEG_RADIUS,
  GATE_MISS_FACTOR,
  HOOP_SEGMENTS,
  PYLON_RADIUS,
  SPAWN_HEIGHT,
  type ColliderSink,
  type GateCrossing,
  type HeightSource,
} from './layout';

export {
  FlightRecorder,
  base64ToBytes,
  bytesToBase64,
  decodeGhost,
  encodeGhost,
  ghostDuration,
  sampleGhost,
  GHOST_RATE,
  GHOST_STRIDE,
  RECORD_RATE,
  type GhostTrack,
} from './recorder';

export {
  AIRBORNE_AGL,
  METRIC_FUNCTIONS,
  METRIC_IDS,
  METRIC_INFO,
  SMOOTHING_WINDOW,
  TOUCHDOWN_LOOKBACK,
  altitudeRmsMetric,
  applicableMetrics,
  batteryReserveMetric,
  bestLapMetric,
  computeMetric,
  crashesMetric,
  emptyLog,
  evaluateLessonMetrics,
  evaluateMetric,
  gatesMissedMetric,
  isMetricApplicable,
  landingOffsetMetric,
  lapConsistencyMetric,
  lowestMedal,
  maxTiltMetric,
  metricResult,
  metricScore,
  positionRmsMetric,
  stickSmoothnessMetric,
  throttleSmoothnessMetric,
  timeMetric,
  touchdownSpeedMetric,
  zoneTimePctMetric,
  type HoverWindow,
  type LandingEvent,
  type MetricFunction,
  type MetricInfo,
  type SessionLog,
} from './metrics';

export {
  TrickDetector,
  LOOP_MIN_EXCURSION,
  TRICK_FULL_TURN,
  YAW_SPIN_MAX_TILT,
  type TrickSource,
} from './tricks';

export { LESSONS, LESSON_FIELD_RADIUS, STAGES, lessonById, lessonsInStage, nextLesson } from './lessons';

export {
  crashTip,
  metricLabel,
  timeoutTip,
  tipForMetric,
  tipsFor,
  weakestMetrics,
  type CoachingInput,
} from './coaching';

export {
  Session,
  HARD_DROP_SPEED,
  LAND_HOLD_TIME,
  LAND_MAX_SPEED,
  MAX_RESPAWNS,
  type SessionOptions,
} from './session';

export { ProgressStore, GHOST_KEY_PREFIX, PASS_MEDAL, PROGRESS_KEY } from './progress';

export { higherMedal, lowerMedal, medalFromRank, medalRank } from './math';

/**
 * 道·AI V3.1 前端独立类型与契约辅助模块（严格对齐 M0 冻结版 OpenAPI 3.1.0 / JSON Schema 2020-12）
 * 设计说明：独立于后端 `src/contracts/dao-v31/` 存放，确保前端文件合入 Codex 后端仓库时
 * 零覆盖、零冲突，完整保留后端冻结契约字节与字节同步验收测试。
 */

export const DAO_CONTRACT_VERSION = '3.1.0' as const;
export const DAO_PROJECTION_VERSION = '1.0.0' as const;

export const SCOPE_HEADERS = {
  authorization: 'Authorization',
  env: 'X-Dao-Env',
  characterId: 'X-Dao-Character-Id',
  sessionId: 'X-Dao-Session-Id',
  idempotencyKey: 'Idempotency-Key',
  lastEventId: 'Last-Event-ID',
} as const;

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonObject
  | JsonValue[];

export interface JsonObject {
  [key: string]: JsonValue;
}

export type DaoEnv = 'prod' | 'exp';

export interface DaoScope {
  ownerId: string;
  env: DaoEnv;
  characterId: string;
  sessionId: string;
}

export interface DaoScopeHeaders {
  Authorization: string;
  'X-Dao-Env': DaoEnv;
  'X-Dao-Character-Id': string;
  'X-Dao-Session-Id': string;
}

export interface DaoWriteHeaders extends DaoScopeHeaders {
  'Idempotency-Key': string;
}

export type DataCategory =
  | 'UserProvided'
  | 'CalendarTask'
  | 'HealthFitness'
  | 'DeviceUsage'
  | 'LocationTrace'
  | 'CommunicationSocial';

export const DATA_CATEGORIES: readonly DataCategory[] = [
  'UserProvided',
  'CalendarTask',
  'HealthFitness',
  'DeviceUsage',
  'LocationTrace',
  'CommunicationSocial',
] as const;

export type SensitivityLevel =
  | 'Public'
  | 'Personal'
  | 'Sensitive'
  | 'HighlySensitive';

export const SENSITIVITY_LEVELS: readonly SensitivityLevel[] = [
  'Public',
  'Personal',
  'Sensitive',
  'HighlySensitive',
] as const;

export type CollectionMode =
  | 'manual'
  | 'on_demand'
  | 'scheduled'
  | 'event_triggered';

export const COLLECTION_MODES: readonly CollectionMode[] = [
  'manual',
  'on_demand',
  'scheduled',
  'event_triggered',
] as const;

export interface ConsentPermissions {
  allowRead: boolean;
  allowUpload: boolean;
  allowAnalysis: boolean;
  allowPsychologicalInference: boolean;
  allowLongTermMemory: boolean;
  allowCharacterUse: boolean;
}

export type ConsentPermissionKey = keyof ConsentPermissions;

export interface RetentionPolicy {
  rawDataRetentionDays?: number;
  derivedDataRetentionDays?: number;
}

export interface ConsentChange {
  sourceId: string;
  sensitivity: SensitivityLevel;
  purposes: string[];
  collectionMode: CollectionMode;
  permissions: ConsentPermissions;
  retentionPolicy: RetentionPolicy;
  deviceId?: string;
  dataScope?: string[];
  expiresAt?: string;
  expectedConsentVersion: number;
}

export interface DataConsent {
  consentId: string;
  scope: DaoScope;
  category: DataCategory;
  sourceId: string;
  sensitivity: SensitivityLevel;
  purposes: string[];
  collectionMode: CollectionMode;
  permissions: ConsentPermissions;
  retentionPolicy: RetentionPolicy;
  deviceId?: string;
  dataScope?: string[];
  expiresAt?: string;
  consentVersion: number;
  grantedAt: string;
  revokedAt?: string;
}

export type ConsentStage = 'pre_dispatch' | 'pre_external' | 'pre_commit';
export type WriteKind = 'commutative' | 'recomputable' | 'exclusive' | 'governed';

export interface SystemEvent {
  eventId: string;
  eventType: string;
  scope: DaoScope;
  turnId?: string;
  taskId?: string;
  parentEventId?: string;
  source: {
    module: string;
    deviceId?: string;
    agentId?: string;
  };
  occurredAt: string;
  receivedAt: string;
  sequence: number;
  schemaVersion: string;
  consentVersion: number;
  payload: JsonValue;
  provenance: {
    sourceId?: string;
    consentId?: string;
    evidenceIds: string[];
    recordIds: string[];
  };
}

export type CommitOutcome =
  | 'COMMITTED'
  | 'NOOP_DUPLICATE'
  | 'RECOMPUTE_REQUIRED'
  | 'CONFLICT'
  | 'DISCARDED_BY_REVOCATION';

export interface CommitRecord {
  commitId: string;
  eventId: string;
  scope: DaoScope;
  sequence: number;
  writeKind: WriteKind;
  outcome: CommitOutcome;
  priorStateVersion: number;
  stateVersion: number;
  projectionVersion: string;
  consentVersion: number;
  stateHash: string;
  committedAt: string;
}

export type DataLayer =
  | 'raw_event'
  | 'observation'
  | 'pattern'
  | 'hypothesis'
  | 'memory'
  | 'insight';

export type ProvenanceKind =
  | 'collected'
  | 'accessed'
  | 'processed'
  | 'derived'
  | 'consumed'
  | 'invalidated';

export type EntityKind =
  | 'source'
  | 'event'
  | 'observation'
  | 'pattern'
  | 'hypothesis'
  | 'memory'
  | 'insight'
  | 'profile_item'
  | 'role_context'
  | 'task'
  | 'snapshot'
  | 'export'
  | 'index'
  | 'cache'
  | 'model_record';

export interface EntityRef {
  kind: EntityKind;
  entityId: string;
}

export interface ProvenanceRecord {
  recordId: string;
  scope: DaoScope;
  kind: ProvenanceKind;
  entity: EntityRef;
  upstream: EntityRef[];
  actor: {
    actorId: string;
    kind: 'user' | 'module' | 'agent' | 'tool' | 'model';
  };
  source?: {
    sourceId: string;
    category: DataCategory;
    sensitivity: SensitivityLevel;
    collectionMode: CollectionMode;
  };
  versions?: {
    model?: string;
    prompt?: string;
    knowledgeBase?: string;
    rule?: string;
  };
  consumer?: {
    kind: 'character' | 'task';
    id: string;
  };
  invalidation?: {
    requestId: string;
    reason: string;
    affected: EntityRef[];
  };
  consentId?: string;
  consentVersion: number;
  occurredAt: string;
}

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type TaskRoute = 'official_api' | 'android_native' | 'mika_sandbox';

export type TaskStatus =
  | 'CREATED'
  | 'VALIDATING'
  | 'WAITING_APPROVAL'
  | 'QUEUED'
  | 'RUNNING'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'BLOCKED'
  | 'WAITING_USER_INPUT'
  | 'UNKNOWN_RESULT';

export interface TaskRequest {
  intent: string;
  inputs: JsonObject;
  targetApp?: string;
  goalId?: string;
}

export interface MikaTaskContract {
  intent: string;
  targetApps: string[];
  allowedActions: string[];
  allowedDataScopes: Array<{
    sourceId: string;
    category: DataCategory;
    sensitivity: SensitivityLevel;
    purpose: string;
    permission: ConsentPermissionKey;
  }>;
  taskId: string;
  scope: DaoScope;
  schemaVersion: string;
  consentVersion: number;
  riskLevel: RiskLevel;
  route: TaskRoute;
  approval: {
    required: boolean;
    approvalId?: string;
  };
  execution: {
    timeoutMs: number;
    maxRetries: number;
    idempotencyKey: string;
  };
  outputSchema: JsonObject;
  createdAt: string;
  expiresAt: string;
}

export interface TaskRecord {
  contract: MikaTaskContract;
  status: TaskStatus;
  updatedAt: string;
  attempt: number;
  result?: JsonValue;
  evidenceRefs: string[];
}

export type AccountabilityPhase =
  | 'proposed'
  | 'dispatched'
  | 'executed'
  | 'reviewed'
  | 'accepted'
  | 'evaluated'
  | 'recovery';

export interface AgentAccountabilityLedger {
  entryId: string;
  scope: DaoScope;
  taskId: string;
  goalId: string;
  sequence: number;
  phase: AccountabilityPhase;
  proposedBy: string;
  dispatchedBy?: string;
  executedBy?: string;
  reviewedBy?: string;
  acceptedBy?: string;
  acceptanceCriteria: string[];
  evidenceRefs: string[];
  consentVersion: number;
  finalOutcome?: TaskStatus;
  occurredAt: string;
}

export type SafetyLayer = 'L0' | 'L1' | 'L2' | 'L3';
export type OutputMode = 'Strict' | 'Buffered' | 'Fast';

export interface SafetyFinding {
  category: string;
  evidence: string;
  confidence: number;
}

export interface SafetyDecision {
  decisionId: string;
  contentId: string;
  policyVersion: string;
  detectorVersion: string;
  reviewedAt: string;
  layer: SafetyLayer;
  riskLevel: RiskLevel;
  findings: SafetyFinding[];
  action: 'allow' | 'buffer' | 'rewrite' | 'block' | 'require_confirmation';
}

export interface ApiMeta {
  requestId: string;
  serverTime: string;
  consentVersion: number;
  projectionVersion: string;
}

export type ApiErrorCode =
  | 'INVALID_REQUEST'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INVALID_CONSENT_DEPENDENCY'
  | 'CONSENT_VERSION_MISMATCH'
  | 'IDEMPOTENCY_CONFLICT'
  | 'SCOPE_MISMATCH'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'INTERNAL_ERROR'
  | 'NOT_IMPLEMENTED';

export interface ApiError {
  code: ApiErrorCode;
  message: string;
  retryable: boolean;
  details?: JsonObject;
}

export interface ApiFailure {
  ok: false;
  error: ApiError;
  meta: ApiMeta;
}

export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta: ApiMeta;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

export interface DaoHealth {
  env: DaoEnv;
  sqlite: {
    journalMode: 'wal';
    foreignKeys: true;
    busyTimeoutMs: number;
    fts5: boolean;
    schemaVersion: number;
  };
  contractVersion: string;
}

export interface ManualRecord {
  sourceId: string;
  category: DataCategory;
  sensitivity: SensitivityLevel;
  purpose: string;
  occurredAt: string;
  type: string;
  data: JsonObject;
  expectedConsentVersion: number;
}

export interface Observation {
  observationId: string;
  scope: DaoScope;
  sourceId: string;
  category: DataCategory;
  sensitivity: SensitivityLevel;
  summary: string;
  observedAt: string;
  provenanceIds: string[];
}

export type ForgetRequest =
  | {
      action: 'revoke_future_collection';
      sourceId: string;
      category: DataCategory;
      sensitivity: SensitivityLevel;
      expectedConsentVersion: number;
    }
  | {
      action: 'delete_collected_data';
      target: EntityRef;
      expectedConsentVersion: number;
    }
  | {
      action: 'correct_inference';
      target: EntityRef;
      correction: string;
      expectedConsentVersion: number;
    }
  | {
      action: 'prohibit_character_use';
      target: EntityRef;
      expectedConsentVersion: number;
    };

export interface ForgetResult {
  requestId: string;
  status: 'accepted' | 'completed';
  affectedCount: number;
  consentVersion: number;
  tombstoneId?: string;
}

export type ChatRequest =
  | {
      turnType: 'message';
      message: string;
      expectedConsentVersion: number;
    }
  | {
      turnType: 'session_end';
      expectedConsentVersion: number;
    };

export interface RegulationState {
  regulation: number;
  recoveryRate: number;
  resilience: number;
  stressLoad: number;
  adaptation: number;
}

export interface EmotionProvenance {
  eventId: string;
  appraisalId?: string;
  evidenceIds: string[];
  calculationVersion: string;
  layers: Array<{
    layer: 'L1' | 'L2' | 'L3' | 'cross_layer';
    ruleId: string;
    changes: Record<string, number>;
  }>;
}

export type ProfileLayer = 'U0' | 'U1' | 'U2' | 'U3' | 'U4';

export type ProfileItemStatus =
  | 'unknown'
  | 'candidate'
  | 'confirmed'
  | 'corrected'
  | 'rejected'
  | 'expired';

export interface ProfileItem {
  itemId: string;
  layer: ProfileLayer;
  status: ProfileItemStatus;
  summary?: string;
  confidence: number | 'unknown';
  evidenceRefs: string[];
  createdAt: string;
  expiresAt?: string;
}

export interface UserProfile {
  version: number;
  items: ProfileItem[];
}

export type RuntimeTrack = 'A' | 'B1' | 'B2' | 'C' | 'D';

export interface TrackMetrics {
  track: RuntimeTrack;
  pending: number;
  completed: number;
  failures: number;
  lastDurationMs?: number;
  degraded: boolean;
}

export interface StateSnapshot {
  scope: DaoScope;
  sequence: number;
  stateVersion: number;
  stateHash: string;
  userProfile: UserProfile;
  characterPersonality: {
    version: number;
    constitutionId: string;
    traits: Record<string, number>;
    interactionObservationIds: string[];
  };
  relationshipState: {
    version: number;
    affinity: number;
    trust: number;
  };
  characterEmotion: {
    version: number;
    valence: number;
    arousal: number;
    A: number;
    B: number;
    layers: Record<string, number>;
  };
  regulationState: RegulationState;
  emotionProvenance: EmotionProvenance | null;
  trackMetrics: TrackMetrics[];
}

export interface PsychologyHypothesis {
  hypothesisId: string;
  scope: DaoScope;
  mode: 'Shadow' | 'Advisory';
  framework: string;
  summary: string;
  evidenceRefs: string[];
  counterEvidenceRefs: string[];
  alternativeExplanations: string[];
  confidence: number | 'unknown';
  status: 'candidate' | 'rejected' | 'invalidated' | 'expired';
  createdAt: string;
  expiresAt: string;
  provenanceIds: string[];
}

export type ProfileReview =
  | { action: 'confirm'; expectedConsentVersion: number }
  | { action: 'correct'; correction: string; expectedConsentVersion: number }
  | { action: 'reject'; reason?: string; expectedConsentVersion: number };

export type ReplayMode = 'state' | 'appraisal' | 'e2e';

export interface EvaluationMetricItem {
  metric: string;
  value: number | 'unknown';
  unit: string;
  sampleSize: number;
  evidenceRefs: string[];
}

export interface EvaluationReport {
  userUnderstanding: EvaluationMetricItem[];
  characterGrowth: EvaluationMetricItem[];
  longTermSystem: EvaluationMetricItem[];
}

export interface ReplayResult {
  runId: string;
  mode: ReplayMode;
  projectionVersion: string;
  status: 'completed' | 'inconclusive';
  stateHash?: string;
  comparison?: JsonObject;
  evaluation?: EvaluationReport;
  realSideEffects: 0;
  resurrectedEntities: 0;
}

export interface ExperimentSnapshot {
  experimentId: string;
  scope: DaoScope;
  sourceScope: DaoScope;
  sourceSequence: number;
  sourceHash: string;
  createdAt: string;
  status: 'isolated' | 'approved' | 'promoted';
}

export interface BackupBundle {
  formatVersion: string;
  scope: DaoScope;
  createdAt: string;
  sha256: string;
  snapshot: JsonObject;
}

export type ObsidianSectionKey =
  | '00-Inbox'
  | '01-Raw'
  | '02-Observation'
  | '03-Cognitive'
  | '04-Memory'
  | '05-Character'
  | '06-Experiment';

export interface ObsidianFileEntry {
  filename: string;
  markdown: string;
}

export interface ObsidianExport {
  generatedAt: string;
  sections: Record<ObsidianSectionKey, ObsidianFileEntry[]>;
}

export interface TrackUpdate {
  track: RuntimeTrack;
  eventId?: string;
  jobId?: string;
  status:
    | 'queued'
    | 'running'
    | 'completed'
    | 'cancelled'
    | 'expired'
    | 'degraded'
    | 'failed';
  detail?: string;
}

export interface SseFrameEnvelope<T> {
  scope: DaoScope;
  meta: ApiMeta;
  data: T;
}

export interface DaoChatFrames {
  reply_started: SseFrameEnvelope<{ turnId: string; mode: OutputMode }>;
  reply_delta: SseFrameEnvelope<{ turnId: string; text: string }>;
  safety_replaced: SseFrameEnvelope<{
    turnId: string;
    replacement: string;
    decision: SafetyDecision;
  }>;
  reply_done: SseFrameEnvelope<{
    turnId: string;
    reason: 'completed' | 'safety_replaced' | 'session_ended';
    stateVersion: number;
  }>;
  error: SseFrameEnvelope<ApiError>;
}

export interface DaoStreamFrames {
  track_update: SseFrameEnvelope<TrackUpdate>;
  system_event: SseFrameEnvelope<SystemEvent>;
  commit_record: SseFrameEnvelope<CommitRecord>;
  task_status: SseFrameEnvelope<TaskRecord>;
  shadow_psychology: SseFrameEnvelope<PsychologyHypothesis>;
  consent_revoked: SseFrameEnvelope<{
    category: DataCategory;
    sensitivity: SensitivityLevel;
    sourceId: string;
    consentVersion: number;
  }>;
  stream_reset: SseFrameEnvelope<{ reason: 'cursor_unavailable' }>;
  error: SseFrameEnvelope<ApiError>;
}

export interface ProvenanceGraphResponse {
  root: EntityRef;
  upstream: ProvenanceRecord[];
  downstream: ProvenanceRecord[];
}

export interface EventWithCommits {
  event: SystemEvent;
  commits: CommitRecord[];
}

export function normalizeConsentPermissions(
  prev: ConsentPermissions,
  key: ConsentPermissionKey,
  nextValue: boolean
): ConsentPermissions {
  const next: ConsentPermissions = { ...prev, [key]: nextValue };

  if (key === 'allowRead' && !nextValue) {
    return {
      allowRead: false,
      allowUpload: false,
      allowAnalysis: false,
      allowPsychologicalInference: false,
      allowLongTermMemory: false,
      allowCharacterUse: false,
    };
  }

  if (key === 'allowAnalysis' && !nextValue) {
    next.allowPsychologicalInference = false;
  }

  if (nextValue) {
    if (key !== 'allowRead') {
      next.allowRead = true;
    }
    if (key === 'allowPsychologicalInference') {
      next.allowRead = true;
      next.allowAnalysis = true;
    }
  }

  return next;
}

export function validateConsentDependencies(
  permissions: ConsentPermissions
): { valid: boolean; reason?: string } {
  if (!permissions.allowRead) {
    const violations: string[] = [];
    if (permissions.allowUpload) violations.push('allowUpload');
    if (permissions.allowAnalysis) violations.push('allowAnalysis');
    if (permissions.allowPsychologicalInference)
      violations.push('allowPsychologicalInference');
    if (permissions.allowLongTermMemory) violations.push('allowLongTermMemory');
    if (permissions.allowCharacterUse) violations.push('allowCharacterUse');
    if (violations.length > 0) {
      return {
        valid: false,
        reason: `未开启读取权限（allowRead）时禁止启用：${violations.join(', ')}`,
      };
    }
  }
  if (permissions.allowPsychologicalInference && !permissions.allowAnalysis) {
    return {
      valid: false,
      reason: '开启心理推断（allowPsychologicalInference）必须同时启用行为分析（allowAnalysis）',
    };
  }
  return { valid: true };
}

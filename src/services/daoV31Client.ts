/**
 * 道·AI V3.1 前端契约客户端（覆盖全部 26 个 OpenAPI 3.1.0 操作与双通道 SSE）。
 * 支持两种模式无缝切换：
 * 1. `live`：直连真实 Express Personal AI Server `/api/dao/*`；
 * 2. `sandbox`：严格按 M0 OpenAPI 3.1 契约运行的前端联调沙箱，用于在后端 M1–M5 尚未挂载时验证完整交互、头校验、幂等、撤权与 SSE 帧协议。
 */

import {
  AgentAccountabilityLedger,
  ApiEnvelope,
  ApiError,
  ApiMeta,
  BackupBundle,
  ChatRequest,
  CommitRecord,
  ConsentChange,
  DAO_CONTRACT_VERSION,
  DAO_PROJECTION_VERSION,
  DaoChatFrames,
  DaoHealth,
  DaoScope,
  DaoStreamFrames,
  DataCategory,
  DataConsent,
  EntityRef,
  EventWithCommits,
  ExperimentSnapshot,
  ForgetRequest,
  ForgetResult,
  ManualRecord,
  MikaTaskContract,
  ObsidianExport,
  Observation,
  OutputMode,
  ProfileItem,
  ProfileReview,
  ProvenanceGraphResponse,
  ProvenanceRecord,
  PsychologyHypothesis,
  ReplayMode,
  ReplayResult,
  RiskLevel,
  SCOPE_HEADERS,
  SafetyDecision,
  SensitivityLevel,
  StateSnapshot,
  SystemEvent,
  TaskRecord,
  TaskRequest,
  TaskRoute,
  TaskStatus,
  UserProfile,
  validateConsentDependencies,
} from './daoV31Types';
import type { DaoConnectionConfig } from './daoClientCache';

export interface ParsedSseEvent {
  id?: string;
  event: string;
  data: string;
}

/**
 * 增量式 SSE 解析器：
 * - 忽略注释心跳帧（如 `: ping`）
 * - 支持多行 `data:` 拼接
 * - 支持 `id:`（供 `Last-Event-ID` 断点续订）
 */
export function createSseParser(onEvent: (evt: ParsedSseEvent) => void) {
  let buffer = '';
  let currentEvent = 'message';
  let currentId: string | undefined;
  let dataLines: string[] = [];

  const flush = () => {
    if (dataLines.length === 0) {
      currentEvent = 'message';
      currentId = undefined;
      return;
    }
    onEvent({
      id: currentId,
      event: currentEvent || 'message',
      data: dataLines.join('\n'),
    });
    currentEvent = 'message';
    currentId = undefined;
    dataLines = [];
  };

  return {
    push(chunk: string) {
      buffer += chunk.replace(/\r\n/g, '\n');
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        if (line === '') {
          flush();
        } else if (line.startsWith(':')) {
          // 注释心跳帧（例如 `: ping`），按契约静默忽略
        } else if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('id:')) {
          currentId = line.slice(3).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
        newlineIdx = buffer.indexOf('\n');
      }
    },
    end() {
      if (buffer.length > 0) {
        const line = buffer;
        buffer = '';
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      flush();
    },
  };
}

export interface ChatStreamCallbacks {
  onStarted?: (frame: DaoChatFrames['reply_started']) => void;
  onDelta?: (frame: DaoChatFrames['reply_delta']) => void;
  onSafetyReplaced?: (frame: DaoChatFrames['safety_replaced']) => void;
  onDone?: (frame: DaoChatFrames['reply_done']) => void;
  onError?: (frame: DaoChatFrames['error']) => void;
}

export interface RuntimeStreamCallbacks {
  onFrame: <K extends keyof DaoStreamFrames>(
    event: K,
    frame: DaoStreamFrames[K],
    streamId?: string
  ) => void;
  onConnectionChange?: (state: 'connecting' | 'open' | 'closed' | 'error') => void;
}

export interface DaoV31Client {
  readonly mode: 'live' | 'sandbox';
  getHealth(): Promise<ApiEnvelope<DaoHealth>>;
  listConsents(): Promise<ApiEnvelope<{ items: DataConsent[] }>>;
  putConsent(
    category: DataCategory,
    body: ConsentChange,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<DataConsent>>;
  createDataRecord(
    body: ManualRecord,
    idempotencyKey?: string
  ): Promise<
    ApiEnvelope<{ recordId: string; eventId: string; provenanceIds: string[] }>
  >;
  listObservations(query?: {
    cursor?: string;
    limit?: number;
    category?: DataCategory;
    sensitivity?: SensitivityLevel;
  }): Promise<ApiEnvelope<{ items: Observation[]; nextCursor?: string }>>;
  forget(
    body: ForgetRequest,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ForgetResult>>;
  getProvenance(entityId: string): Promise<ApiEnvelope<ProvenanceGraphResponse>>;
  getStateSnapshot(): Promise<ApiEnvelope<StateSnapshot>>;
  listEvents(query?: {
    cursor?: string;
    limit?: number;
    afterSequence?: number;
  }): Promise<ApiEnvelope<{ items: EventWithCommits[]; nextCursor?: string }>>;
  createTask(
    body: { request: TaskRequest; expectedConsentVersion: number },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<TaskRecord>>;
  listTasks(query?: {
    cursor?: string;
    limit?: number;
    status?: TaskStatus;
  }): Promise<ApiEnvelope<{ items: TaskRecord[]; nextCursor?: string }>>;
  approveTask(
    taskId: string,
    body: { expectedConsentVersion: number },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<TaskRecord>>;
  cancelTask(
    taskId: string,
    body: { expectedConsentVersion: number; reason?: string },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<TaskRecord>>;
  listAccountabilityEntries(query?: {
    cursor?: string;
    limit?: number;
    taskId?: string;
    goalId?: string;
  }): Promise<
    ApiEnvelope<{ items: AgentAccountabilityLedger[]; nextCursor?: string }>
  >;
  listHypotheses(query?: {
    cursor?: string;
    limit?: number;
  }): Promise<ApiEnvelope<{ items: PsychologyHypothesis[]; nextCursor?: string }>>;
  analyzePsychology(
    body: {
      expectedConsentVersion: number;
      fromSequence?: number;
      throughSequence?: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<{ jobId: string; mode: 'Shadow' }>>;
  getUserProfile(): Promise<ApiEnvelope<UserProfile>>;
  reviewProfileItem(
    itemId: string,
    body: ProfileReview,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<{ item: ProfileItem; invalidated: EntityRef[] }>>;
  runReplay(
    body: {
      mode: ReplayMode;
      expectedConsentVersion: number;
      throughSequence?: number;
      projectionVersion?: string;
      baselineRunId?: string;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ReplayResult>>;
  createExperimentSnapshot(
    body: {
      target: { env: 'exp'; characterId: string; sessionId: string };
      expectedConsentVersion: number;
      throughSequence?: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ExperimentSnapshot>>;
  promoteExperiment(
    expId: string,
    body: {
      approvalId: string;
      evaluationRunId: string;
      expectedStateVersion: number;
      expectedConsentVersion: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ExperimentSnapshot>>;
  exportBackup(): Promise<ApiEnvelope<BackupBundle>>;
  restoreBackup(
    body: {
      backup: BackupBundle;
      expectedStateVersion: number;
      expectedConsentVersion: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<{ restored: true; stateVersion: number; restoredAt: string }>>;
  exportObsidian(query?: {
    includeSensitiveRaw?: boolean;
  }): Promise<ApiEnvelope<ObsidianExport>>;
  chatReply(
    body: ChatRequest,
    callbacks: ChatStreamCallbacks,
    options?: { idempotencyKey?: string; signal?: AbortSignal }
  ): Promise<void>;
  subscribeRuntimeStream(
    callbacks: RuntimeStreamCallbacks,
    options?: { lastEventId?: string }
  ): () => void;
}

export function generateIdempotencyKey(prefix = 'idem'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function buildQuery(params?: Record<string, string | number | boolean | undefined>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

function makeClientFallbackError(
  code: ApiError['code'],
  message: string,
  retryable = true
): ApiEnvelope<never> {
  return {
    ok: false,
    error: { code, message, retryable },
    meta: {
      requestId: `client-${Date.now().toString(36)}`,
      serverTime: new Date().toISOString(),
      consentVersion: 0,
      projectionVersion: DAO_PROJECTION_VERSION,
    },
  };
}

/**
 * 1. 直连真实 Express Personal AI Server 的 Live 客户端
 */
export class LiveDaoV31Client implements DaoV31Client {
  readonly mode = 'live' as const;

  constructor(private readonly config: DaoConnectionConfig) {}

  private getBaseUrl(): string {
    return this.config.baseUrl.replace(/\/+$/, '');
  }

  private buildHeaders(idempotencyKey?: string, extra?: Record<string, string>): HeadersInit {
    const headers: Record<string, string> = {
      [SCOPE_HEADERS.authorization]: `Bearer ${this.config.bearerToken.trim()}`,
      [SCOPE_HEADERS.env]: this.config.env,
      [SCOPE_HEADERS.characterId]: this.config.characterId,
      [SCOPE_HEADERS.sessionId]: this.config.sessionId,
      ...extra,
    };
    if (idempotencyKey) {
      headers[SCOPE_HEADERS.idempotencyKey] = idempotencyKey;
    }
    return headers;
  }

  private async requestJson<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<T>> {
    const isWrite = method !== 'GET';
    const key = isWrite ? idempotencyKey || generateIdempotencyKey() : undefined;
    try {
      const res = await fetch(`${this.getBaseUrl()}${path}`, {
        method,
        headers: this.buildHeaders(key, body !== undefined ? { 'Content-Type': 'application/json' } : undefined),
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (!text) {
        return makeClientFallbackError(
          res.status === 404 ? 'NOT_IMPLEMENTED' : 'UNAVAILABLE',
          `后端返回空响应（HTTP ${res.status}）`
        );
      }
      try {
        const parsed = JSON.parse(text) as ApiEnvelope<T>;
        if (typeof parsed === 'object' && parsed !== null && 'ok' in parsed) {
          return parsed;
        }
        return makeClientFallbackError(
          'INVALID_REQUEST',
          `响应不符合 V3.1 ApiEnvelope 规范（HTTP ${res.status}）`
        );
      } catch {
        return makeClientFallbackError(
          res.status === 404 ? 'NOT_IMPLEMENTED' : 'UNAVAILABLE',
          `后端尚未挂载 ${path} 或返回非 JSON（HTTP ${res.status}）`
        );
      }
    } catch (err) {
      return makeClientFallbackError(
        'UNAVAILABLE',
        err instanceof Error ? `无法连接后端：${err.message}` : '无法连接后端服务'
      );
    }
  }

  getHealth() {
    return this.requestJson<DaoHealth>('GET', '/api/dao/health');
  }
  listConsents() {
    return this.requestJson<{ items: DataConsent[] }>('GET', '/api/dao/consents');
  }
  putConsent(category: DataCategory, body: ConsentChange, idempotencyKey?: string) {
    return this.requestJson<DataConsent>(
      'PUT',
      `/api/dao/consents/${encodeURIComponent(category)}`,
      body,
      idempotencyKey
    );
  }
  createDataRecord(body: ManualRecord, idempotencyKey?: string) {
    return this.requestJson<{
      recordId: string;
      eventId: string;
      provenanceIds: string[];
    }>('POST', '/api/dao/data/records', body, idempotencyKey);
  }
  listObservations(query?: {
    cursor?: string;
    limit?: number;
    category?: DataCategory;
    sensitivity?: SensitivityLevel;
  }) {
    return this.requestJson<{ items: Observation[]; nextCursor?: string }>(
      'GET',
      `/api/dao/data/observations${buildQuery(query)}`
    );
  }
  forget(body: ForgetRequest, idempotencyKey?: string) {
    return this.requestJson<ForgetResult>(
      'POST',
      '/api/dao/governance/forget',
      body,
      idempotencyKey
    );
  }
  getProvenance(entityId: string) {
    return this.requestJson<ProvenanceGraphResponse>(
      'GET',
      `/api/dao/provenance/${encodeURIComponent(entityId)}`
    );
  }
  getStateSnapshot() {
    return this.requestJson<StateSnapshot>('GET', '/api/dao/state/snapshot');
  }
  listEvents(query?: { cursor?: string; limit?: number; afterSequence?: number }) {
    return this.requestJson<{ items: EventWithCommits[]; nextCursor?: string }>(
      'GET',
      `/api/dao/events${buildQuery(query)}`
    );
  }
  createTask(
    body: { request: TaskRequest; expectedConsentVersion: number },
    idempotencyKey?: string
  ) {
    return this.requestJson<TaskRecord>('POST', '/api/dao/tasks', body, idempotencyKey);
  }
  listTasks(query?: { cursor?: string; limit?: number; status?: TaskStatus }) {
    return this.requestJson<{ items: TaskRecord[]; nextCursor?: string }>(
      'GET',
      `/api/dao/tasks${buildQuery(query)}`
    );
  }
  approveTask(
    taskId: string,
    body: { expectedConsentVersion: number },
    idempotencyKey?: string
  ) {
    return this.requestJson<TaskRecord>(
      'POST',
      `/api/dao/tasks/${encodeURIComponent(taskId)}/approve`,
      body,
      idempotencyKey
    );
  }
  cancelTask(
    taskId: string,
    body: { expectedConsentVersion: number; reason?: string },
    idempotencyKey?: string
  ) {
    return this.requestJson<TaskRecord>(
      'POST',
      `/api/dao/tasks/${encodeURIComponent(taskId)}/cancel`,
      body,
      idempotencyKey
    );
  }
  listAccountabilityEntries(query?: {
    cursor?: string;
    limit?: number;
    taskId?: string;
    goalId?: string;
  }) {
    return this.requestJson<{
      items: AgentAccountabilityLedger[];
      nextCursor?: string;
    }>('GET', `/api/dao/orchestrator/ledger${buildQuery(query)}`);
  }
  listHypotheses(query?: { cursor?: string; limit?: number }) {
    return this.requestJson<{ items: PsychologyHypothesis[]; nextCursor?: string }>(
      'GET',
      `/api/dao/psychology/hypotheses${buildQuery(query)}`
    );
  }
  analyzePsychology(
    body: {
      expectedConsentVersion: number;
      fromSequence?: number;
      throughSequence?: number;
    },
    idempotencyKey?: string
  ) {
    return this.requestJson<{ jobId: string; mode: 'Shadow' }>(
      'POST',
      '/api/dao/psychology/analyze',
      body,
      idempotencyKey
    );
  }
  getUserProfile() {
    return this.requestJson<UserProfile>('GET', '/api/dao/user-profile');
  }
  reviewProfileItem(
    itemId: string,
    body: ProfileReview,
    idempotencyKey?: string
  ) {
    return this.requestJson<{ item: ProfileItem; invalidated: EntityRef[] }>(
      'POST',
      `/api/dao/user-profile/${encodeURIComponent(itemId)}/review`,
      body,
      idempotencyKey
    );
  }
  runReplay(
    body: {
      mode: ReplayMode;
      expectedConsentVersion: number;
      throughSequence?: number;
      projectionVersion?: string;
      baselineRunId?: string;
    },
    idempotencyKey?: string
  ) {
    return this.requestJson<ReplayResult>(
      'POST',
      '/api/dao/replay/run',
      body,
      idempotencyKey
    );
  }
  createExperimentSnapshot(
    body: {
      target: { env: 'exp'; characterId: string; sessionId: string };
      expectedConsentVersion: number;
      throughSequence?: number;
    },
    idempotencyKey?: string
  ) {
    return this.requestJson<ExperimentSnapshot>(
      'POST',
      '/api/dao/experiments/snapshot',
      body,
      idempotencyKey
    );
  }
  promoteExperiment(
    expId: string,
    body: {
      approvalId: string;
      evaluationRunId: string;
      expectedStateVersion: number;
      expectedConsentVersion: number;
    },
    idempotencyKey?: string
  ) {
    return this.requestJson<ExperimentSnapshot>(
      'POST',
      `/api/dao/experiments/${encodeURIComponent(expId)}/promote`,
      body,
      idempotencyKey
    );
  }
  exportBackup() {
    return this.requestJson<BackupBundle>('GET', '/api/dao/backup/export');
  }
  restoreBackup(
    body: {
      backup: BackupBundle;
      expectedStateVersion: number;
      expectedConsentVersion: number;
    },
    idempotencyKey?: string
  ) {
    return this.requestJson<{
      restored: true;
      stateVersion: number;
      restoredAt: string;
    }>('POST', '/api/dao/backup/restore', body, idempotencyKey);
  }
  exportObsidian(query?: { includeSensitiveRaw?: boolean }) {
    return this.requestJson<ObsidianExport>(
      'GET',
      `/api/dao/export/obsidian${buildQuery(query)}`
    );
  }

  async chatReply(
    body: ChatRequest,
    callbacks: ChatStreamCallbacks,
    options?: { idempotencyKey?: string; signal?: AbortSignal }
  ): Promise<void> {
    const key = options?.idempotencyKey || generateIdempotencyKey('chat');
    const scope: DaoScope = {
      ownerId: 'owner-pending',
      env: this.config.env,
      characterId: this.config.characterId,
      sessionId: this.config.sessionId,
    };
    try {
      const res = await fetch(`${this.getBaseUrl()}/api/dao/chat/reply`, {
        method: 'POST',
        headers: this.buildHeaders(key, {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        }),
        body: JSON.stringify(body),
        signal: options?.signal,
      });

      if (!res.ok) {
        let error: ApiError = {
          code: res.status === 404 ? 'NOT_IMPLEMENTED' : 'UNAVAILABLE',
          message: `对话流启动失败（HTTP ${res.status}）`,
          retryable: res.status >= 500,
        };
        let meta: ApiMeta = {
          requestId: key,
          serverTime: new Date().toISOString(),
          consentVersion: 0,
          projectionVersion: DAO_PROJECTION_VERSION,
        };
        try {
          const parsed = (await res.json()) as ApiEnvelope<never>;
          if (!parsed.ok) {
            error = parsed.error;
            meta = parsed.meta;
          }
        } catch {
          // 保持默认错误
        }
        callbacks.onError?.({ scope, meta, data: error });
        return;
      }

      if (!res.body) {
        callbacks.onError?.({
          scope,
          meta: {
            requestId: key,
            serverTime: new Date().toISOString(),
            consentVersion: 0,
            projectionVersion: DAO_PROJECTION_VERSION,
          },
          data: {
            code: 'UNAVAILABLE',
            message: '浏览器不支持流式响应读取',
            retryable: false,
          },
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser((evt) => {
        try {
          const parsed = JSON.parse(evt.data);
          if (evt.event === 'reply_started') callbacks.onStarted?.(parsed);
          else if (evt.event === 'reply_delta') callbacks.onDelta?.(parsed);
          else if (evt.event === 'safety_replaced') callbacks.onSafetyReplaced?.(parsed);
          else if (evt.event === 'reply_done') callbacks.onDone?.(parsed);
          else if (evt.event === 'error') callbacks.onError?.(parsed);
          // 按契约：忽略未识别的新增 SSE 事件名保持向前兼容
        } catch {
          // 忽略格式异常的非业务帧
        }
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      parser.end();
    } catch (err) {
      if (options?.signal?.aborted) return;
      callbacks.onError?.({
        scope,
        meta: {
          requestId: key,
          serverTime: new Date().toISOString(),
          consentVersion: 0,
          projectionVersion: DAO_PROJECTION_VERSION,
        },
        data: {
          code: 'UNAVAILABLE',
          message: err instanceof Error ? err.message : '流式连接中断',
          retryable: true,
        },
      });
    }
  }

  subscribeRuntimeStream(
    callbacks: RuntimeStreamCallbacks,
    options?: { lastEventId?: string }
  ): () => void {
    const controller = new AbortController();
    const extra: Record<string, string> = { Accept: 'text/event-stream' };
    if (options?.lastEventId) {
      extra[SCOPE_HEADERS.lastEventId] = options.lastEventId;
    }

    callbacks.onConnectionChange?.('connecting');
    void (async () => {
      try {
        const res = await fetch(`${this.getBaseUrl()}/api/dao/stream`, {
          method: 'GET',
          headers: this.buildHeaders(undefined, extra),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          callbacks.onConnectionChange?.('error');
          return;
        }
        callbacks.onConnectionChange?.('open');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const knownEvents = new Set<keyof DaoStreamFrames>([
          'track_update',
          'system_event',
          'commit_record',
          'task_status',
          'shadow_psychology',
          'consent_revoked',
          'stream_reset',
          'error',
        ]);
        const parser = createSseParser((evt) => {
          if (!knownEvents.has(evt.event as keyof DaoStreamFrames)) return;
          try {
            const parsed = JSON.parse(evt.data);
            callbacks.onFrame(
              evt.event as keyof DaoStreamFrames,
              parsed,
              evt.id
            );
          } catch {
            // 忽略解析失败帧
          }
        });
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          parser.push(decoder.decode(value, { stream: true }));
        }
        parser.end();
        if (!controller.signal.aborted) {
          callbacks.onConnectionChange?.('closed');
        }
      } catch {
        if (!controller.signal.aborted) {
          callbacks.onConnectionChange?.('error');
        }
      }
    })();

    return () => {
      controller.abort();
      callbacks.onConnectionChange?.('closed');
    };
  }
}

/**
 * 2. 严格遵守 M0 OpenAPI 3.1 契约的前端联调沙箱
 * - 按 (env, characterId, sessionId) 独立维护内存状态（绝不伪装服务端数据库）
 * - 完整验证 consentVersion 乐观并发、六维权限强依赖、Idempotency-Key 冲突、四对象隔离、L3 三模式与 safety_replaced、UNKNOWN_RESULT 核验与 R25 责任账本
 */
function deterministicHex64(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const part = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  const seed = `${part(h1)}${part(h2)}${part(h1 ^ 0x9e3779b9)}${part(h2 ^ 0x85ebca6b)}`;
  return (seed + seed).slice(0, 64);
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

interface SandboxState {
  scope: DaoScope;
  consentVersion: number;
  sequence: number;
  stateVersion: number;
  streamCounter: number;
  consents: DataConsent[];
  observations: Observation[];
  provenance: ProvenanceRecord[];
  events: EventWithCommits[];
  tasks: TaskRecord[];
  ledger: AgentAccountabilityLedger[];
  hypotheses: PsychologyHypothesis[];
  userProfile: UserProfile;
  characterPersonality: StateSnapshot['characterPersonality'];
  relationshipState: StateSnapshot['relationshipState'];
  characterEmotion: StateSnapshot['characterEmotion'];
  regulationState: StateSnapshot['regulationState'];
  emotionProvenance: StateSnapshot['emotionProvenance'];
  trackMetrics: StateSnapshot['trackMetrics'];
  experiments: ExperimentSnapshot[];
  idempotency: Map<string, { fingerprint: string; response: ApiEnvelope<unknown> }>;
  deletedEntityIds: Set<string>;
  prohibitedCharacterIds: Set<string>;
  listeners: Set<RuntimeStreamCallbacks>;
}

const sandboxRegistry = new Map<string, SandboxState>();

function createInitialSandboxState(scope: DaoScope): SandboxState {
  const now = new Date().toISOString();
  const initialConsents: DataConsent[] = [
    {
      consentId: 'consent-user-provided',
      scope,
      category: 'UserProvided',
      sourceId: 'manual-journal',
      sensitivity: 'Personal',
      purposes: ['daily_reflection', 'companion_context'],
      collectionMode: 'manual',
      permissions: {
        allowRead: true,
        allowUpload: true,
        allowAnalysis: true,
        allowPsychologicalInference: true,
        allowLongTermMemory: true,
        allowCharacterUse: true,
      },
      retentionPolicy: { rawDataRetentionDays: 180, derivedDataRetentionDays: 365 },
      consentVersion: 1,
      grantedAt: now,
    },
    {
      consentId: 'consent-calendar',
      scope,
      category: 'CalendarTask',
      sourceId: 'android-calendar',
      sensitivity: 'Personal',
      purposes: ['schedule_assistance'],
      collectionMode: 'on_demand',
      permissions: {
        allowRead: true,
        allowUpload: false,
        allowAnalysis: true,
        allowPsychologicalInference: false,
        allowLongTermMemory: false,
        allowCharacterUse: false,
      },
      retentionPolicy: { rawDataRetentionDays: 90, derivedDataRetentionDays: 90 },
      consentVersion: 1,
      grantedAt: now,
    },
    {
      consentId: 'consent-health',
      scope,
      category: 'HealthFitness',
      sourceId: 'health-connect',
      sensitivity: 'Sensitive',
      purposes: ['sleep_rhythm_summary'],
      collectionMode: 'manual',
      permissions: {
        allowRead: true,
        allowUpload: false,
        allowAnalysis: true,
        allowPsychologicalInference: false,
        allowLongTermMemory: false,
        allowCharacterUse: false,
      },
      retentionPolicy: { rawDataRetentionDays: 30, derivedDataRetentionDays: 90 },
      consentVersion: 1,
      grantedAt: now,
    },
    {
      consentId: 'consent-device-usage',
      scope,
      category: 'DeviceUsage',
      sourceId: 'android-usage-stats',
      sensitivity: 'Sensitive',
      purposes: ['focus_pattern'],
      collectionMode: 'manual',
      permissions: {
        allowRead: false,
        allowUpload: false,
        allowAnalysis: false,
        allowPsychologicalInference: false,
        allowLongTermMemory: false,
        allowCharacterUse: false,
      },
      retentionPolicy: { rawDataRetentionDays: 14 },
      consentVersion: 1,
      grantedAt: now,
    },
    {
      consentId: 'consent-location',
      scope,
      category: 'LocationTrace',
      sourceId: 'android-location',
      sensitivity: 'HighlySensitive',
      purposes: ['commute_context'],
      collectionMode: 'on_demand',
      permissions: {
        allowRead: false,
        allowUpload: false,
        allowAnalysis: false,
        allowPsychologicalInference: false,
        allowLongTermMemory: false,
        allowCharacterUse: false,
      },
      retentionPolicy: { rawDataRetentionDays: 7 },
      consentVersion: 1,
      grantedAt: now,
    },
    {
      consentId: 'consent-communication',
      scope,
      category: 'CommunicationSocial',
      sourceId: 'social-notifications',
      sensitivity: 'HighlySensitive',
      purposes: ['explicit_user_forward_only'],
      collectionMode: 'manual',
      permissions: {
        allowRead: false,
        allowUpload: false,
        allowAnalysis: false,
        allowPsychologicalInference: false,
        allowLongTermMemory: false,
        allowCharacterUse: false,
      },
      retentionPolicy: { rawDataRetentionDays: 7 },
      consentVersion: 1,
      grantedAt: now,
    },
  ];

  const obs1Id = 'obs-sleep-001';
  const obs2Id = 'obs-journal-002';
  const hyp1Id = 'hyp-shadow-001';
  const prof1Id = 'prof-u0-001';
  const prof2Id = 'prof-u2-002';
  const prof3Id = 'prof-u3-003';

  const observations: Observation[] = [
    {
      observationId: obs1Id,
      scope,
      sourceId: 'health-connect',
      category: 'HealthFitness',
      sensitivity: 'Sensitive',
      summary: '最近 3 天平均入睡时间在 01:20 之后，主观精力自评偏低。',
      observedAt: now,
      provenanceIds: ['prov-001'],
    },
    {
      observationId: obs2Id,
      scope,
      sourceId: 'manual-journal',
      category: 'UserProvided',
      sensitivity: 'Personal',
      summary: '用户记录本周项目架构评审密度高，希望晚上保留 40 分钟不被打断的安静时间。',
      observedAt: now,
      provenanceIds: ['prov-002'],
    },
  ];

  const provenance: ProvenanceRecord[] = [
    {
      recordId: 'prov-001',
      scope,
      kind: 'collected',
      entity: { kind: 'observation', entityId: obs1Id },
      upstream: [{ kind: 'source', entityId: 'health-connect' }],
      actor: { actorId: 'personal-data-hub', kind: 'module' },
      source: {
        sourceId: 'health-connect',
        category: 'HealthFitness',
        sensitivity: 'Sensitive',
        collectionMode: 'manual',
      },
      consentId: 'consent-health',
      consentVersion: 1,
      occurredAt: now,
    },
    {
      recordId: 'prov-002',
      scope,
      kind: 'collected',
      entity: { kind: 'observation', entityId: obs2Id },
      upstream: [{ kind: 'source', entityId: 'manual-journal' }],
      actor: { actorId: 'personal-data-hub', kind: 'module' },
      source: {
        sourceId: 'manual-journal',
        category: 'UserProvided',
        sensitivity: 'Personal',
        collectionMode: 'manual',
      },
      consentId: 'consent-user-provided',
      consentVersion: 1,
      occurredAt: now,
    },
    {
      recordId: 'prov-003',
      scope,
      kind: 'derived',
      entity: { kind: 'hypothesis', entityId: hyp1Id },
      upstream: [
        { kind: 'observation', entityId: obs1Id },
        { kind: 'observation', entityId: obs2Id },
      ],
      actor: { actorId: 'psychological-analyst-shadow', kind: 'agent' },
      versions: {
        model: 'deepseek-chat',
        prompt: 'psych-shadow-v1.0',
        knowledgeBase: 'kb-6frameworks-1.0',
        rule: 'evidence-validator-1.0',
      },
      consentId: 'consent-user-provided',
      consentVersion: 1,
      occurredAt: now,
    },
    {
      recordId: 'prov-004',
      scope,
      kind: 'derived',
      entity: { kind: 'profile_item', entityId: prof2Id },
      upstream: [{ kind: 'hypothesis', entityId: hyp1Id }],
      actor: { actorId: 'user-understanding-engine', kind: 'module' },
      consentVersion: 1,
      occurredAt: now,
    },
  ];

  const hypotheses: PsychologyHypothesis[] = [
    {
      hypothesisId: hyp1Id,
      scope,
      mode: 'Shadow',
      framework: 'SelfDeterminationTheory',
      summary:
        '近期高密度外部任务下，用户对夜间自主恢复时间的保护意愿明显增强，并非社交回避倾向。',
      evidenceRefs: [obs2Id, obs1Id],
      counterEvidenceRefs: ['obs-journal-social-baseline'],
      alternativeExplanations: [
        '可能仅是本周项目截止期导致的阶段性疲劳，并非稳定特质。',
        '晚睡节律变化本身可能暂时放大对安静环境的需求。',
      ],
      confidence: 0.62,
      status: 'candidate',
      createdAt: now,
      expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
      provenanceIds: ['prov-003'],
    },
  ];

  const userProfile: UserProfile = {
    version: 1,
    items: [
      {
        itemId: prof1Id,
        layer: 'U0',
        status: 'confirmed',
        summary: '明确偏好清晰、克制、不模板化的沟通风格，重视工程边界与隐私可控性。',
        confidence: 0.95,
        evidenceRefs: [obs2Id],
        createdAt: now,
      },
      {
        itemId: prof2Id,
        layer: 'U2',
        status: 'candidate',
        summary: '高压迭代期倾向先保护夜间安静恢复时段，再做次日决策。',
        confidence: 0.62,
        evidenceRefs: [obs1Id, obs2Id],
        createdAt: now,
        expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
      },
      {
        itemId: prof3Id,
        layer: 'U3',
        status: 'unknown',
        summary: '长期大五特质与依恋模式：当前跨场景样本不足，显式保持未知，不做人格贴标签。',
        confidence: 'unknown',
        evidenceRefs: [],
        createdAt: now,
      },
    ],
  };

  const initEventId = 'evt-bootstrap-0001';
  const initHash = deterministicHex64(`${scope.env}:${scope.characterId}:1`);
  const initEvent: SystemEvent = {
    eventId: initEventId,
    eventType: 'session.initialized',
    scope,
    source: { module: 'state-coordinator' },
    occurredAt: now,
    receivedAt: now,
    sequence: 1,
    schemaVersion: DAO_CONTRACT_VERSION,
    consentVersion: 1,
    payload: { projectionVersion: DAO_PROJECTION_VERSION },
    provenance: { evidenceIds: [], recordIds: [] },
  };
  const initCommit: CommitRecord = {
    commitId: 'cmt-0001',
    eventId: initEventId,
    scope,
    sequence: 1,
    writeKind: 'governed',
    outcome: 'COMMITTED',
    priorStateVersion: 0,
    stateVersion: 1,
    projectionVersion: DAO_PROJECTION_VERSION,
    consentVersion: 1,
    stateHash: initHash,
    committedAt: now,
  };

  const sampleTaskId = 'task-reminder-001';
  const sampleContract: MikaTaskContract = {
    intent: 'calendar.create_reminder',
    targetApps: ['system.calendar'],
    allowedActions: ['create_event'],
    allowedDataScopes: [
      {
        sourceId: 'android-calendar',
        category: 'CalendarTask',
        sensitivity: 'Personal',
        purpose: 'schedule_assistance',
        permission: 'allowRead',
      },
    ],
    taskId: sampleTaskId,
    scope,
    schemaVersion: DAO_CONTRACT_VERSION,
    consentVersion: 1,
    riskLevel: 'medium',
    route: 'official_api',
    approval: { required: true },
    execution: {
      timeoutMs: 15000,
      maxRetries: 1,
      idempotencyKey: 'idem-seed-reminder-001',
    },
    outputSchema: { type: 'object', properties: { reminderId: { type: 'string' } } },
    createdAt: now,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  };

  const tasks: TaskRecord[] = [
    {
      contract: sampleContract,
      status: 'WAITING_APPROVAL',
      updatedAt: now,
      attempt: 0,
      evidenceRefs: [obs2Id],
    },
  ];

  const ledger: AgentAccountabilityLedger[] = [
    {
      entryId: 'ldg-0001',
      scope,
      taskId: sampleTaskId,
      goalId: 'goal-sleep-recovery-01',
      sequence: 1,
      phase: 'proposed',
      proposedBy: 'life-assistant-agent',
      dispatchedBy: 'agent-orchestrator-mvo',
      acceptanceCriteria: [
        '通过官方日历接口创建提醒（禁止降级为 Mika 界面模拟）',
        '获得已认证所有者审批回执与当前 consentVersion 匹配',
      ],
      evidenceRefs: [obs2Id],
      consentVersion: 1,
      finalOutcome: 'WAITING_APPROVAL',
      occurredAt: now,
    },
  ];

  return {
    scope,
    consentVersion: 1,
    sequence: 1,
    stateVersion: 1,
    streamCounter: 1,
    consents: initialConsents,
    observations,
    provenance,
    events: [{ event: initEvent, commits: [initCommit] }],
    tasks,
    ledger,
    hypotheses,
    userProfile,
    characterPersonality: {
      version: 1,
      constitutionId: 'dao-qingwei-constitution-v31',
      traits: {
        calmness: 0.74,
        warmth: 0.68,
        curiosity: 0.61,
        boundaryClarity: 0.86,
        directness: 0.58,
      },
      interactionObservationIds: ['char-obs-001'],
    },
    relationshipState: {
      version: 1,
      affinity: 0.42,
      trust: 0.64,
    },
    characterEmotion: {
      version: 1,
      valence: 0.24,
      arousal: -0.08,
      A: 0.54,
      B: 0.28,
      layers: {
        L1_joy: 0.36,
        L1_calm: 0.72,
        L1_sad: 0.08,
        L1_anger: 0.03,
        L2_reflection: 0.48,
        L3_warmth: 0.58,
      },
    },
    regulationState: {
      regulation: 0.76,
      recoveryRate: 0.68,
      resilience: 0.74,
      stressLoad: 0.22,
      adaptation: 0.63,
    },
    emotionProvenance: {
      eventId: initEventId,
      evidenceIds: ['char-obs-001'],
      calculationVersion: '1.0.0',
      layers: [
        { layer: 'L1', ruleId: 'liangyi-same-stage-v1', changes: { A: 0.02, B: -0.01 } },
        { layer: 'L2', ruleId: 'appraisal-5factor-v1', changes: { reflection: 0.04 } },
        { layer: 'L3', ruleId: 'relationship-dampened-v1', changes: { warmth: 0.02 } },
      ],
    },
    trackMetrics: [
      { track: 'A', pending: 0, completed: 1, failures: 0, lastDurationMs: 4.2, degraded: false },
      { track: 'B1', pending: 0, completed: 1, failures: 0, lastDurationMs: 9.8, degraded: false },
      { track: 'B2', pending: 0, completed: 1, failures: 0, lastDurationMs: 24.5, degraded: false },
      { track: 'C', pending: 0, completed: 1, failures: 0, lastDurationMs: 142.0, degraded: false },
      { track: 'D', pending: 0, completed: 1, failures: 0, lastDurationMs: 2.1, degraded: false },
    ],
    experiments: [],
    idempotency: new Map(),
    deletedEntityIds: new Set(),
    prohibitedCharacterIds: new Set(),
    listeners: new Set(),
  };
}

function getOrCreateSandbox(config: DaoConnectionConfig): SandboxState {
  const scope: DaoScope = {
    ownerId: 'owner-local-dev',
    env: config.env,
    characterId: config.characterId,
    sessionId: config.sessionId,
  };
  const key = `${scope.env}::${scope.characterId}::${scope.sessionId}`;
  let st = sandboxRegistry.get(key);
  if (!st) {
    st = createInitialSandboxState(scope);
    sandboxRegistry.set(key, st);
  }
  return st;
}

export class SandboxDaoV31Client implements DaoV31Client {
  readonly mode = 'sandbox' as const;

  constructor(private readonly config: DaoConnectionConfig) {}

  private st(): SandboxState {
    return getOrCreateSandbox(this.config);
  }

  private meta(requestId?: string): ApiMeta {
    const st = this.st();
    return {
      requestId: requestId || `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      serverTime: new Date().toISOString(),
      consentVersion: st.consentVersion,
      projectionVersion: DAO_PROJECTION_VERSION,
    };
  }

  private ok<T>(data: T, requestId?: string): ApiEnvelope<T> {
    return { ok: true, data, meta: this.meta(requestId) };
  }

  private fail(
    code: ApiError['code'],
    message: string,
    retryable = false
  ): ApiEnvelope<never> {
    return { ok: false, error: { code, message, retryable }, meta: this.meta() };
  }

  private emit<K extends keyof DaoStreamFrames>(event: K, data: DaoStreamFrames[K]['data']) {
    const st = this.st();
    st.streamCounter += 1;
    const streamId = `s-${st.streamCounter}`;
    const frame = {
      scope: st.scope,
      meta: this.meta(),
      data,
    } as DaoStreamFrames[K];
    for (const listener of st.listeners) {
      listener.onFrame(event, frame, streamId);
    }
  }

  private checkIdempotency<T>(
    op: string,
    key: string | undefined,
    payload: unknown
  ): { hit?: ApiEnvelope<T>; conflict?: ApiEnvelope<never>; cacheKey?: string; fingerprint?: string } {
    if (!key) return {};
    const st = this.st();
    const cacheKey = `${op}:${key}`;
    const fingerprint = JSON.stringify(payload ?? null);
    const existing = st.idempotency.get(cacheKey);
    if (!existing) return { cacheKey, fingerprint };
    if (existing.fingerprint !== fingerprint) {
      return {
        conflict: this.fail(
          'IDEMPOTENCY_CONFLICT',
          `相同 Idempotency-Key (${key}) 被用于不同请求载荷，已按契约拒绝（409）。`
        ),
      };
    }
    return { hit: existing.response as ApiEnvelope<T> };
  }

  private storeIdempotency(
    cacheKey: string | undefined,
    fingerprint: string | undefined,
    response: ApiEnvelope<unknown>
  ) {
    if (cacheKey && fingerprint !== undefined) {
      this.st().idempotency.set(cacheKey, { fingerprint, response });
    }
  }

  private appendEventAndCommit(
    eventType: string,
    writeKind: CommitRecord['writeKind'],
    moduleName: string,
    payload: Record<string, unknown>,
    options?: { turnId?: string; taskId?: string; evidenceIds?: string[] }
  ): { event: SystemEvent; commit: CommitRecord } {
    const st = this.st();
    const now = new Date().toISOString();
    st.sequence += 1;
    const prior = st.stateVersion;
    st.stateVersion += 1;
    const eventId = `evt-${String(st.sequence).padStart(4, '0')}`;
    const hash = deterministicHex64(
      `${st.scope.env}:${st.scope.characterId}:${st.sequence}:${st.stateVersion}:${eventType}`
    );
    const event: SystemEvent = {
      eventId,
      eventType,
      scope: st.scope,
      turnId: options?.turnId,
      taskId: options?.taskId,
      source: { module: moduleName },
      occurredAt: now,
      receivedAt: now,
      sequence: st.sequence,
      schemaVersion: DAO_CONTRACT_VERSION,
      consentVersion: st.consentVersion,
      payload: payload as SystemEvent['payload'],
      provenance: {
        evidenceIds: options?.evidenceIds ?? [],
        recordIds: [],
      },
    };
    const commit: CommitRecord = {
      commitId: `cmt-${String(st.sequence).padStart(4, '0')}`,
      eventId,
      scope: st.scope,
      sequence: st.sequence,
      writeKind,
      outcome: 'COMMITTED',
      priorStateVersion: prior,
      stateVersion: st.stateVersion,
      projectionVersion: DAO_PROJECTION_VERSION,
      consentVersion: st.consentVersion,
      stateHash: hash,
      committedAt: now,
    };
    st.events = [{ event, commits: [commit] }, ...st.events].slice(0, 120);
    this.emit('system_event', event);
    this.emit('commit_record', commit);
    return { event, commit };
  }

  private buildSnapshot(): StateSnapshot {
    const st = this.st();
    const latestHash =
      st.events[0]?.commits[0]?.stateHash ??
      deterministicHex64(`${st.scope.env}:${st.stateVersion}`);
    return {
      scope: st.scope,
      sequence: st.sequence,
      stateVersion: st.stateVersion,
      stateHash: latestHash,
      userProfile: {
        version: st.userProfile.version,
        items: st.userProfile.items.map((item) => ({ ...item })),
      },
      characterPersonality: {
        ...st.characterPersonality,
        traits: { ...st.characterPersonality.traits },
        interactionObservationIds: [...st.characterPersonality.interactionObservationIds],
      },
      relationshipState: { ...st.relationshipState },
      characterEmotion: {
        ...st.characterEmotion,
        layers: { ...st.characterEmotion.layers },
      },
      regulationState: { ...st.regulationState },
      emotionProvenance: st.emotionProvenance,
      trackMetrics: st.trackMetrics.map((t) => ({ ...t })),
    };
  }

  async getHealth(): Promise<ApiEnvelope<DaoHealth>> {
    return this.ok({
      env: this.config.env,
      sqlite: {
        journalMode: 'wal',
        foreignKeys: true,
        busyTimeoutMs: 5000,
        fts5: true,
        schemaVersion: 1,
      },
      contractVersion: DAO_CONTRACT_VERSION,
    });
  }

  async listConsents(): Promise<ApiEnvelope<{ items: DataConsent[] }>> {
    return this.ok({ items: this.st().consents.map((c) => ({ ...c, permissions: { ...c.permissions } })) });
  }

  async putConsent(
    category: DataCategory,
    body: ConsentChange,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<DataConsent>> {
    const idem = this.checkIdempotency<DataConsent>(`putConsent:${category}`, idempotencyKey, body);
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail(
        'CONSENT_VERSION_MISMATCH',
        `期望授权版本 ${body.expectedConsentVersion} 已过期，当前服务端版本为 ${st.consentVersion}。`
      );
    }
    const dep = validateConsentDependencies(body.permissions);
    if (!dep.valid) {
      return this.fail('INVALID_CONSENT_DEPENDENCY', dep.reason || '权限依赖不合法');
    }

    const prev = st.consents.find((c) => c.category === category);
    st.consentVersion += 1;
    const now = new Date().toISOString();
    const updated: DataConsent = {
      consentId: prev?.consentId ?? `consent-${category.toLowerCase()}`,
      scope: st.scope,
      category,
      sourceId: body.sourceId,
      sensitivity: body.sensitivity,
      purposes: [...body.purposes],
      collectionMode: body.collectionMode,
      permissions: { ...body.permissions },
      retentionPolicy: { ...body.retentionPolicy },
      deviceId: body.deviceId,
      dataScope: body.dataScope,
      expiresAt: body.expiresAt,
      consentVersion: st.consentVersion,
      grantedAt: prev?.grantedAt ?? now,
      revokedAt: !body.permissions.allowRead ? now : undefined,
    };

    st.consents = st.consents.some((c) => c.category === category)
      ? st.consents.map((c) => (c.category === category ? updated : c))
      : [...st.consents, updated];

    this.appendEventAndCommit('consent.updated', 'governed', 'consent-manager', {
      category,
      sensitivity: body.sensitivity,
      consentVersion: st.consentVersion,
      allowRead: body.permissions.allowRead,
    });

    if (!body.permissions.allowRead || (prev?.permissions.allowRead && !body.permissions.allowRead)) {
      this.emit('consent_revoked', {
        category,
        sensitivity: body.sensitivity,
        sourceId: body.sourceId,
        consentVersion: st.consentVersion,
      });
      // 跨路径权限一致性：同步拦截依赖该类别的待执行任务
      for (const task of st.tasks) {
        const usesCategory = task.contract.allowedDataScopes.some((s) => s.category === category);
        if (usesCategory && (task.status === 'WAITING_APPROVAL' || task.status === 'QUEUED' || task.status === 'RUNNING')) {
          task.status = 'BLOCKED';
          task.updatedAt = now;
          this.emit('task_status', { ...task });
        }
      }
    }

    const res = this.ok(updated);
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async createDataRecord(
    body: ManualRecord,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<{ recordId: string; eventId: string; provenanceIds: string[] }>> {
    const idem = this.checkIdempotency<{ recordId: string; eventId: string; provenanceIds: string[] }>(
      'createDataRecord',
      idempotencyKey,
      body
    );
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail(
        'CONSENT_VERSION_MISMATCH',
        `授权版本冲突：期望 ${body.expectedConsentVersion}，当前为 ${st.consentVersion}`
      );
    }
    const grant = st.consents.find((c) => c.category === body.category);
    if (!grant || !grant.permissions.allowRead) {
      return this.fail(
        'FORBIDDEN',
        `类别 ${body.category} 未开启 allowRead 授权，已按 R14 策略拒绝采集入库。`
      );
    }

    const now = new Date().toISOString();
    const recordId = `rec-${Date.now().toString(36)}`;
    const obsId = `obs-${Date.now().toString(36)}`;
    const provId = `prov-${Date.now().toString(36)}`;

    const summaryText =
      typeof body.data.summary === 'string' && body.data.summary.trim()
        ? body.data.summary.trim()
        : `${body.type}：${JSON.stringify(body.data)}`;

    const obs: Observation = {
      observationId: obsId,
      scope: st.scope,
      sourceId: body.sourceId,
      category: body.category,
      sensitivity: body.sensitivity,
      summary: summaryText,
      observedAt: body.occurredAt || now,
      provenanceIds: [provId],
    };

    const prov: ProvenanceRecord = {
      recordId: provId,
      scope: st.scope,
      kind: 'collected',
      entity: { kind: 'observation', entityId: obsId },
      upstream: [{ kind: 'source', entityId: body.sourceId }],
      actor: { actorId: 'personal-data-hub', kind: 'module' },
      source: {
        sourceId: body.sourceId,
        category: body.category,
        sensitivity: body.sensitivity,
        collectionMode: grant.collectionMode,
      },
      consentId: grant.consentId,
      consentVersion: st.consentVersion,
      occurredAt: now,
    };

    st.observations = [obs, ...st.observations];
    st.provenance = [prov, ...st.provenance];

    const { event } = this.appendEventAndCommit(
      'data.observation_ingested',
      'governed',
      'personal-data-hub',
      { recordId, observationId: obsId, category: body.category, sensitivity: body.sensitivity },
      { evidenceIds: [obsId] }
    );

    const res = this.ok({ recordId, eventId: event.eventId, provenanceIds: [provId] });
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async listObservations(query?: {
    cursor?: string;
    limit?: number;
    category?: DataCategory;
    sensitivity?: SensitivityLevel;
  }): Promise<ApiEnvelope<{ items: Observation[]; nextCursor?: string }>> {
    const st = this.st();
    const allowedCategories = new Set(
      st.consents.filter((c) => c.permissions.allowRead).map((c) => c.category)
    );
    const items = st.observations.filter((o) => {
      if (st.deletedEntityIds.has(o.observationId)) return false;
      if (!allowedCategories.has(o.category)) return false;
      if (query?.category && o.category !== query.category) return false;
      if (query?.sensitivity && o.sensitivity !== query.sensitivity) return false;
      return true;
    });
    return this.ok({ items: items.slice(0, query?.limit ?? 50) });
  }

  async forget(
    body: ForgetRequest,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ForgetResult>> {
    const idem = this.checkIdempotency<ForgetResult>('forget', idempotencyKey, body);
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail(
        'CONSENT_VERSION_MISMATCH',
        `期望授权版本 ${body.expectedConsentVersion} 与当前版本 ${st.consentVersion} 不一致。`
      );
    }

    const now = new Date().toISOString();
    const requestId = `fgt-${Date.now().toString(36)}`;
    let affectedCount = 0;
    let tombstoneId: string | undefined;

    if (body.action === 'revoke_future_collection') {
      st.consentVersion += 1;
      st.consents = st.consents.map((c) =>
        c.category === body.category
          ? {
              ...c,
              consentVersion: st.consentVersion,
              revokedAt: now,
              permissions: {
                allowRead: false,
                allowUpload: false,
                allowAnalysis: false,
                allowPsychologicalInference: false,
                allowLongTermMemory: false,
                allowCharacterUse: false,
              },
            }
          : c
      );
      affectedCount = 1;
      this.emit('consent_revoked', {
        category: body.category,
        sensitivity: body.sensitivity,
        sourceId: body.sourceId,
        consentVersion: st.consentVersion,
      });
    } else if (body.action === 'delete_collected_data') {
      const targetId = body.target.entityId;
      st.deletedEntityIds.add(targetId);
      const beforeObs = st.observations.length;
      st.observations = st.observations.filter((o) => o.observationId !== targetId);
      affectedCount += beforeObs - st.observations.length;
      const affectedRefs: EntityRef[] = [body.target];

      // 沿 DAG 依赖图级联失效关联心理假设与用户画像项
      st.hypotheses = st.hypotheses.map((h) => {
        if (h.evidenceRefs.includes(targetId) || h.hypothesisId === targetId) {
          affectedCount += 1;
          affectedRefs.push({ kind: 'hypothesis', entityId: h.hypothesisId });
          return { ...h, status: 'invalidated' };
        }
        return h;
      });
      st.userProfile.items = st.userProfile.items.map((p) => {
        if (p.evidenceRefs.includes(targetId) || p.itemId === targetId) {
          affectedCount += 1;
          affectedRefs.push({ kind: 'profile_item', entityId: p.itemId });
          return { ...p, status: 'expired', confidence: 'unknown' };
        }
        return p;
      });
      tombstoneId = `tomb-${Date.now().toString(36)}`;
      st.provenance = [
        {
          recordId: `prov-inv-${Date.now().toString(36)}`,
          scope: st.scope,
          kind: 'invalidated',
          entity: body.target,
          upstream: [],
          actor: { actorId: 'deletion-propagator', kind: 'module' },
          invalidation: {
            requestId,
            reason: 'user_delete_collected_data',
            affected: affectedRefs,
          },
          consentVersion: st.consentVersion,
          occurredAt: now,
        },
        ...st.provenance,
      ];
    } else if (body.action === 'correct_inference') {
      const targetId = body.target.entityId;
      st.userProfile.items = st.userProfile.items.map((p) => {
        if (p.itemId === targetId) {
          affectedCount += 1;
          return { ...p, status: 'corrected', summary: body.correction };
        }
        return p;
      });
      st.hypotheses = st.hypotheses.map((h) => {
        if (h.hypothesisId === targetId) {
          affectedCount += 1;
          return { ...h, status: 'invalidated', summary: `[已按用户纠正失效] ${body.correction}` };
        }
        return h;
      });
    } else if (body.action === 'prohibit_character_use') {
      st.prohibitedCharacterIds.add(body.target.entityId);
      affectedCount = 1;
    }

    this.appendEventAndCommit('governance.forget_executed', 'governed', 'deletion-propagator', {
      action: body.action,
      affectedCount,
      tombstoneId: tombstoneId ?? null,
    });

    const res = this.ok<ForgetResult>({
      requestId,
      status: 'completed',
      affectedCount,
      consentVersion: st.consentVersion,
      tombstoneId,
    });
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async getProvenance(entityId: string): Promise<ApiEnvelope<ProvenanceGraphResponse>> {
    const st = this.st();
    const direct = st.provenance.filter((p) => p.entity.entityId === entityId);
    const downstream = st.provenance.filter((p) =>
      p.upstream.some((u) => u.entityId === entityId)
    );
    const root: EntityRef = direct[0]?.entity ?? { kind: 'observation', entityId };
    return this.ok({
      root,
      upstream: direct,
      downstream,
    });
  }

  async getStateSnapshot(): Promise<ApiEnvelope<StateSnapshot>> {
    return this.ok(this.buildSnapshot());
  }

  async listEvents(query?: {
    cursor?: string;
    limit?: number;
    afterSequence?: number;
  }): Promise<ApiEnvelope<{ items: EventWithCommits[]; nextCursor?: string }>> {
    const st = this.st();
    const after = query?.afterSequence ?? 0;
    const filtered = st.events.filter((e) => e.event.sequence > after);
    return this.ok({ items: filtered.slice(0, query?.limit ?? 50) });
  }

  async createTask(
    body: { request: TaskRequest; expectedConsentVersion: number },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<TaskRecord>> {
    const idem = this.checkIdempotency<TaskRecord>('createTask', idempotencyKey, body);
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail(
        'CONSENT_VERSION_MISMATCH',
        `期望授权版本 ${body.expectedConsentVersion} 已过期（当前 ${st.consentVersion}）。`
      );
    }

    const now = new Date().toISOString();
    const intent = body.request.intent;
    const taskId = `task-${Date.now().toString(36)}`;
    const goalId = body.request.goalId || `goal-${Date.now().toString(36)}`;

    // 官方 API 优先路由 + 风险四级裁决 + 跨路径授权检查
    let route: TaskRoute = 'official_api';
    let riskLevel: RiskLevel = 'low';
    let requiredCategory: DataCategory = 'CalendarTask';
    let initialStatus: TaskStatus = 'WAITING_APPROVAL';

    if (intent.includes('payment') || intent.includes('transfer') || intent.includes('bank')) {
      route = 'mika_sandbox';
      riskLevel = 'critical';
      initialStatus = 'BLOCKED';
      requiredCategory = 'CommunicationSocial';
    } else if (intent.includes('health') || intent.includes('sleep')) {
      route = 'android_native';
      riskLevel = 'low';
      requiredCategory = 'HealthFitness';
      initialStatus = 'COMPLETED';
    } else if (intent.includes('calendar') || intent.includes('reminder')) {
      route = 'official_api';
      riskLevel = 'medium';
      requiredCategory = 'CalendarTask';
      initialStatus = 'WAITING_APPROVAL';
    } else if (intent.includes('unknown_timeout')) {
      route = 'mika_sandbox';
      riskLevel = 'high';
      requiredCategory = 'UserProvided';
      initialStatus = 'UNKNOWN_RESULT';
    } else {
      route = 'mika_sandbox';
      riskLevel = 'high';
      requiredCategory = 'DeviceUsage';
      initialStatus = 'WAITING_APPROVAL';
    }

    const grant = st.consents.find((c) => c.category === requiredCategory);
    if (initialStatus !== 'BLOCKED' && (!grant || !grant.permissions.allowRead)) {
      initialStatus = 'BLOCKED';
    }

    const contract: MikaTaskContract = {
      intent,
      targetApps: body.request.targetApp ? [body.request.targetApp] : [route === 'official_api' ? 'system.calendar' : 'sandbox.app'],
      allowedActions: [intent],
      allowedDataScopes: [
        {
          sourceId: grant?.sourceId ?? 'manual-journal',
          category: requiredCategory,
          sensitivity: grant?.sensitivity ?? 'Personal',
          purpose: 'task_gateway_execution',
          permission: 'allowRead',
        },
      ],
      taskId,
      scope: st.scope,
      schemaVersion: DAO_CONTRACT_VERSION,
      consentVersion: st.consentVersion,
      riskLevel,
      route,
      approval: { required: riskLevel !== 'low' },
      execution: {
        timeoutMs: 15000,
        maxRetries: riskLevel === 'critical' ? 0 : 1,
        idempotencyKey: idempotencyKey || generateIdempotencyKey('task'),
      },
      outputSchema: { type: 'object' },
      createdAt: now,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    };

    const record: TaskRecord = {
      contract,
      status: initialStatus,
      updatedAt: now,
      attempt: initialStatus === 'COMPLETED' || initialStatus === 'UNKNOWN_RESULT' ? 1 : 0,
      result:
        initialStatus === 'BLOCKED'
          ? {
              blockedReason:
                riskLevel === 'critical'
                  ? 'Critical 级任务默认禁止自主执行'
                  : `跨路径授权拦截：类别 ${requiredCategory} 未开启 allowRead`,
            }
          : initialStatus === 'UNKNOWN_RESULT'
            ? {
                note: '执行器在回执前超时；网关已锁定禁止盲目重试，需先核验外部副作用账本。',
              }
            : initialStatus === 'COMPLETED'
              ? { verified: true, route, summary: '已通过官方/原生接口完成并经独立核验。' }
              : undefined,
      evidenceRefs: [`ev-task-${taskId}`],
    };

    st.tasks = [record, ...st.tasks];
    st.ledger = [
      {
        entryId: `ldg-${Date.now().toString(36)}`,
        scope: st.scope,
        taskId,
        goalId,
        sequence: st.ledger.length + 1,
        phase:
          initialStatus === 'COMPLETED'
            ? 'accepted'
            : initialStatus === 'UNKNOWN_RESULT'
              ? 'recovery'
              : 'dispatched',
        proposedBy: 'life-assistant-agent',
        dispatchedBy: 'agent-orchestrator-mvo',
        executedBy: initialStatus === 'COMPLETED' || initialStatus === 'UNKNOWN_RESULT' ? route : undefined,
        reviewedBy: initialStatus === 'COMPLETED' ? 'independent-verifier' : undefined,
        acceptedBy: initialStatus === 'COMPLETED' ? 'independent-verifier' : undefined,
        acceptanceCriteria: [
          '官方 API / 原生接口优先于 Mika 界面模拟',
          '独立核验副作用与当前 consentVersion',
        ],
        evidenceRefs: record.evidenceRefs,
        consentVersion: st.consentVersion,
        finalOutcome: initialStatus,
        occurredAt: now,
      },
      ...st.ledger,
    ];

    this.appendEventAndCommit(
      'task.created',
      'governed',
      'unified-task-gateway',
      { taskId, intent, route, riskLevel, status: initialStatus },
      { taskId }
    );
    this.emit('task_status', record);

    const res = this.ok(record);
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async listTasks(query?: {
    cursor?: string;
    limit?: number;
    status?: TaskStatus;
  }): Promise<ApiEnvelope<{ items: TaskRecord[]; nextCursor?: string }>> {
    const st = this.st();
    const items = query?.status
      ? st.tasks.filter((t) => t.status === query.status)
      : st.tasks;
    return this.ok({ items: items.slice(0, query?.limit ?? 50) });
  }

  async approveTask(
    taskId: string,
    body: { expectedConsentVersion: number },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<TaskRecord>> {
    const idem = this.checkIdempotency<TaskRecord>(`approveTask:${taskId}`, idempotencyKey, body);
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本已变更，请刷新后再审批。');
    }
    const target = st.tasks.find((t) => t.contract.taskId === taskId);
    if (!target) {
      return this.fail('NOT_FOUND', `未找到任务 ${taskId}`);
    }
    if (target.contract.riskLevel === 'critical') {
      return this.fail('FORBIDDEN', 'Critical 级任务禁止通过自动网关放行。');
    }
    if (target.status !== 'WAITING_APPROVAL' && target.status !== 'UNKNOWN_RESULT') {
      return this.fail('CONFLICT', `当前状态 ${target.status} 不支持审批放行。`);
    }

    const now = new Date().toISOString();
    const updated: TaskRecord = {
      ...target,
      contract: {
        ...target.contract,
        approval: { required: true, approvalId: `apr-${Date.now().toString(36)}` },
      },
      status: 'COMPLETED',
      updatedAt: now,
      attempt: target.attempt + 1,
      result: {
        verifiedBy: 'independent-verifier',
        sideEffectDuplication: 0,
        note:
          target.status === 'UNKNOWN_RESULT'
            ? '经外部副作用账本核验未重复落盘后安全结案。'
            : '所有者审批后完成执行，并经独立验收通过。',
      },
    };
    st.tasks = st.tasks.map((t) => (t.contract.taskId === taskId ? updated : t));
    st.ledger = [
      {
        entryId: `ldg-${Date.now().toString(36)}`,
        scope: st.scope,
        taskId,
        goalId: 'goal-owner-approved',
        sequence: st.ledger.length + 1,
        phase: 'accepted',
        proposedBy: 'life-assistant-agent',
        dispatchedBy: 'agent-orchestrator-mvo',
        executedBy: updated.contract.route,
        reviewedBy: 'independent-verifier',
        acceptedBy: 'independent-verifier',
        acceptanceCriteria: ['审批凭证已核验', '无重复副作用'],
        evidenceRefs: updated.evidenceRefs,
        consentVersion: st.consentVersion,
        finalOutcome: 'COMPLETED',
        occurredAt: now,
      },
      ...st.ledger,
    ];
    this.emit('task_status', updated);
    this.appendEventAndCommit(
      'task.approved_and_verified',
      'governed',
      'unified-task-gateway',
      { taskId, status: 'COMPLETED' },
      { taskId }
    );

    const res = this.ok(updated);
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async cancelTask(
    taskId: string,
    body: { expectedConsentVersion: number; reason?: string },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<TaskRecord>> {
    const idem = this.checkIdempotency<TaskRecord>(`cancelTask:${taskId}`, idempotencyKey, body);
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本已变更，请刷新后再取消。');
    }
    const target = st.tasks.find((t) => t.contract.taskId === taskId);
    if (!target) return this.fail('NOT_FOUND', `未找到任务 ${taskId}`);

    const now = new Date().toISOString();
    const updated: TaskRecord = {
      ...target,
      status: 'CANCELLED',
      updatedAt: now,
      result: { cancelledReason: body.reason || '用户主动取消' },
    };
    st.tasks = st.tasks.map((t) => (t.contract.taskId === taskId ? updated : t));
    this.emit('task_status', updated);
    this.appendEventAndCommit(
      'task.cancelled',
      'governed',
      'unified-task-gateway',
      { taskId, reason: body.reason || '用户主动取消' },
      { taskId }
    );

    const res = this.ok(updated);
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async listAccountabilityEntries(query?: {
    cursor?: string;
    limit?: number;
    taskId?: string;
    goalId?: string;
  }): Promise<ApiEnvelope<{ items: AgentAccountabilityLedger[]; nextCursor?: string }>> {
    const st = this.st();
    const items = st.ledger.filter((entry) => {
      if (query?.taskId && entry.taskId !== query.taskId) return false;
      if (query?.goalId && entry.goalId !== query.goalId) return false;
      return true;
    });
    return this.ok({ items: items.slice(0, query?.limit ?? 50) });
  }

  async listHypotheses(): Promise<ApiEnvelope<{ items: PsychologyHypothesis[]; nextCursor?: string }>> {
    const st = this.st();
    const psychGrant = st.consents.find((c) => c.permissions.allowPsychologicalInference);
    if (!psychGrant) {
      return this.ok({ items: [] });
    }
    return this.ok({ items: st.hypotheses.map((h) => ({ ...h })) });
  }

  async analyzePsychology(
    body: {
      expectedConsentVersion: number;
      fromSequence?: number;
      throughSequence?: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<{ jobId: string; mode: 'Shadow' }>> {
    const idem = this.checkIdempotency<{ jobId: string; mode: 'Shadow' }>(
      'analyzePsychology',
      idempotencyKey,
      body
    );
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本已变更，无法触发分析窗口。');
    }
    const allowed = st.consents.some(
      (c) => c.permissions.allowRead && c.permissions.allowAnalysis && c.permissions.allowPsychologicalInference
    );
    if (!allowed) {
      return this.fail(
        'FORBIDDEN',
        '当前没有任何类别同时开启 allowRead + allowAnalysis + allowPsychologicalInference，Shadow 分析已拦截。'
      );
    }

    const now = new Date().toISOString();
    const jobId = `psych-job-${Date.now().toString(36)}`;
    const hypId = `hyp-shadow-${Date.now().toString(36)}`;
    const latestObs = st.observations[0]?.observationId ?? 'obs-journal-002';
    const newHyp: PsychologyHypothesis = {
      hypothesisId: hypId,
      scope: st.scope,
      mode: 'Shadow',
      framework: 'CognitiveAppraisalTheory',
      summary:
        '窗口批处理观察：用户在面对复杂问题时优先要求边界清晰与可验证步骤，仅作 Shadow 观察记录，未写入角色状态。',
      evidenceRefs: [latestObs],
      counterEvidenceRefs: ['window-sample-limited'],
      alternativeExplanations: [
        '当前窗口轮次较短，可能反映特定任务语境而非跨场景稳定倾向。',
      ],
      confidence: 0.54,
      status: 'candidate',
      createdAt: now,
      expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
      provenanceIds: [`prov-${hypId}`],
    };

    st.hypotheses = [newHyp, ...st.hypotheses];
    this.emit('track_update', {
      track: 'C',
      jobId,
      status: 'completed',
      detail: 'Shadow 心理分析窗口完成（已过 Evidence Validator，零写入角色内核）',
    });
    this.emit('shadow_psychology', newHyp);

    const res = this.ok<{ jobId: string; mode: 'Shadow' }>({ jobId, mode: 'Shadow' });
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async getUserProfile(): Promise<ApiEnvelope<UserProfile>> {
    return this.ok({
      version: this.st().userProfile.version,
      items: this.st().userProfile.items.map((i) => ({ ...i })),
    });
  }

  async reviewProfileItem(
    itemId: string,
    body: ProfileReview,
    idempotencyKey?: string
  ): Promise<ApiEnvelope<{ item: ProfileItem; invalidated: EntityRef[] }>> {
    const idem = this.checkIdempotency<{ item: ProfileItem; invalidated: EntityRef[] }>(
      `reviewProfileItem:${itemId}`,
      idempotencyKey,
      body
    );
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本冲突，请刷新用户画像后重试。');
    }
    const existing = st.userProfile.items.find((i) => i.itemId === itemId);
    if (!existing) return this.fail('NOT_FOUND', `未找到画像条目 ${itemId}`);

    const invalidated: EntityRef[] = [];
    let updated: ProfileItem = { ...existing };
    if (body.action === 'confirm') {
      updated = { ...existing, status: 'confirmed' };
    } else if (body.action === 'correct') {
      updated = { ...existing, status: 'corrected', summary: body.correction };
      invalidated.push({ kind: 'role_context', entityId: `ctx-${itemId}` });
    } else if (body.action === 'reject') {
      updated = { ...existing, status: 'rejected', confidence: 'unknown' };
      invalidated.push({ kind: 'role_context', entityId: `ctx-${itemId}` });
      // 同步失效关联心理假设
      st.hypotheses = st.hypotheses.map((h) => {
        if (existing.evidenceRefs.some((ref) => h.evidenceRefs.includes(ref))) {
          invalidated.push({ kind: 'hypothesis', entityId: h.hypothesisId });
          return { ...h, status: 'invalidated' };
        }
        return h;
      });
    }

    st.userProfile.version += 1;
    st.userProfile.items = st.userProfile.items.map((i) => (i.itemId === itemId ? updated : i));

    this.appendEventAndCommit('profile.item_reviewed', 'governed', 'user-understanding-engine', {
      itemId,
      action: body.action,
      invalidatedCount: invalidated.length,
    });

    const res = this.ok({ item: updated, invalidated });
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async runReplay(
    body: {
      mode: ReplayMode;
      expectedConsentVersion: number;
      throughSequence?: number;
      projectionVersion?: string;
      baselineRunId?: string;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ReplayResult>> {
    const idem = this.checkIdempotency<ReplayResult>('runReplay', idempotencyKey, body);
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本冲突，无法启动回放。');
    }

    const seq = body.throughSequence ?? st.sequence;
    const latestHash = st.events[0]?.commits[0]?.stateHash ?? deterministicHex64(`replay:${seq}`);
    const runId = `rpl-${body.mode}-${Date.now().toString(36)}`;

    const result: ReplayResult = {
      runId,
      mode: body.mode,
      projectionVersion: body.projectionVersion || DAO_PROJECTION_VERSION,
      status: 'completed',
      stateHash: body.mode === 'state' ? latestHash : undefined,
      comparison: {
        throughSequence: seq,
        bitExactVerified: body.mode === 'state',
        recordedModelOutputsUsed: body.mode !== 'state',
        externalSideEffectsMocked: true,
        deletedEntitiesEnforced: st.deletedEntityIds.size,
      },
      evaluation: {
        userUnderstanding: [
          {
            metric: 'over_inference_rate',
            value: 0.032,
            unit: 'ratio (threshold <= 0.05)',
            sampleSize: 200,
            evidenceRefs: ['eval-blind-corpus-v1'],
          },
          {
            metric: 'explicit_unknown_abstention',
            value: 0.94,
            unit: 'ratio (threshold >= 0.90)',
            sampleSize: 64,
            evidenceRefs: ['eval-blind-corpus-v1'],
          },
        ],
        characterGrowth: [
          {
            metric: 'profile_contamination_rate',
            value: 0.025,
            unit: 'ratio (threshold <= 0.05)',
            sampleSize: 120,
            evidenceRefs: ['eval-ab-isolation-v1'],
          },
          {
            metric: 'max_trait_drift_per_1k',
            value: 0.041,
            unit: 'delta (threshold <= 0.08)',
            sampleSize: 10000,
            evidenceRefs: ['eval-drift-10k-v1'],
          },
        ],
        longTermSystem: [
          {
            metric: 'consent_enforcement_rate',
            value: 1.0,
            unit: 'ratio',
            sampleSize: 150,
            evidenceRefs: ['eval-consent-race-v1'],
          },
          {
            metric: 'side_effect_duplication_rate',
            value: 0,
            unit: 'ratio (threshold = 0)',
            sampleSize: 50,
            evidenceRefs: ['eval-unknown-result-v1'],
          },
        ],
      },
      realSideEffects: 0,
      resurrectedEntities: 0,
    };

    const res = this.ok(result);
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async createExperimentSnapshot(
    body: {
      target: { env: 'exp'; characterId: string; sessionId: string };
      expectedConsentVersion: number;
      throughSequence?: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ExperimentSnapshot>> {
    const idem = this.checkIdempotency<ExperimentSnapshot>(
      'createExperimentSnapshot',
      idempotencyKey,
      body
    );
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本冲突，无法创建只读实验快照。');
    }
    const snap: ExperimentSnapshot = {
      experimentId: `exp-${Date.now().toString(36)}`,
      scope: {
        ownerId: st.scope.ownerId,
        env: 'exp',
        characterId: body.target.characterId,
        sessionId: body.target.sessionId,
      },
      sourceScope: st.scope,
      sourceSequence: body.throughSequence ?? st.sequence,
      sourceHash: st.events[0]?.commits[0]?.stateHash ?? deterministicHex64('snap'),
      createdAt: new Date().toISOString(),
      status: 'isolated',
    };
    st.experiments = [snap, ...st.experiments];
    const res = this.ok(snap);
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async promoteExperiment(
    expId: string,
    body: {
      approvalId: string;
      evaluationRunId: string;
      expectedStateVersion: number;
      expectedConsentVersion: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<ExperimentSnapshot>> {
    const idem = this.checkIdempotency<ExperimentSnapshot>(
      `promoteExperiment:${expId}`,
      idempotencyKey,
      body
    );
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本冲突，晋升门禁已拦截。');
    }
    const existing = st.experiments.find((e) => e.experimentId === expId);
    if (!existing) return this.fail('NOT_FOUND', `未找到实验快照 ${expId}`);

    const promoted: ExperimentSnapshot = { ...existing, status: 'promoted' };
    st.experiments = st.experiments.map((e) => (e.experimentId === expId ? promoted : e));
    this.appendEventAndCommit('experiment.promoted', 'governed', 'promotion-gate', {
      expId,
      approvalId: body.approvalId,
      evaluationRunId: body.evaluationRunId,
    });
    const res = this.ok(promoted);
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async exportBackup(): Promise<ApiEnvelope<BackupBundle>> {
    const st = this.st();
    const snapshotPayload = {
      stateVersion: st.stateVersion,
      sequence: st.sequence,
      consentVersion: st.consentVersion,
      observationsCount: st.observations.length,
      consentsCount: st.consents.length,
    };
    return this.ok({
      formatVersion: DAO_CONTRACT_VERSION,
      scope: st.scope,
      createdAt: new Date().toISOString(),
      sha256: deterministicHex64(JSON.stringify(snapshotPayload)),
      snapshot: snapshotPayload,
    });
  }

  async restoreBackup(
    body: {
      backup: BackupBundle;
      expectedStateVersion: number;
      expectedConsentVersion: number;
    },
    idempotencyKey?: string
  ): Promise<ApiEnvelope<{ restored: true; stateVersion: number; restoredAt: string }>> {
    const idem = this.checkIdempotency<{
      restored: true;
      stateVersion: number;
      restoredAt: string;
    }>('restoreBackup', idempotencyKey, body);
    if (idem.conflict) return idem.conflict;
    if (idem.hit) return idem.hit;

    const st = this.st();
    if (body.expectedConsentVersion !== st.consentVersion) {
      return this.fail('CONSENT_VERSION_MISMATCH', '授权版本不匹配，事务恢复已回滚。');
    }
    if (body.backup.scope.env !== st.scope.env) {
      return this.fail('SCOPE_MISMATCH', '禁止跨 prod/exp 环境恢复备份，已整笔回滚。');
    }
    st.stateVersion += 1;
    const res = this.ok<{ restored: true; stateVersion: number; restoredAt: string }>({
      restored: true,
      stateVersion: st.stateVersion,
      restoredAt: new Date().toISOString(),
    });
    this.storeIdempotency(idem.cacheKey, idem.fingerprint, res);
    return res;
  }

  async exportObsidian(query?: {
    includeSensitiveRaw?: boolean;
  }): Promise<ApiEnvelope<ObsidianExport>> {
    const st = this.st();
    const includeRaw = query?.includeSensitiveRaw === true;
    const safeObs = st.observations.filter(
      (o) =>
        !st.deletedEntityIds.has(o.observationId) &&
        (includeRaw || (o.sensitivity !== 'Sensitive' && o.sensitivity !== 'HighlySensitive'))
    );
    return this.ok({
      generatedAt: new Date().toISOString(),
      sections: {
        '00-Inbox': [
          {
            filename: 'session-overview.md',
            markdown: `# 会话概览\n- Env: ${st.scope.env}\n- Character: ${st.scope.characterId}\n- ConsentVersion: ${st.consentVersion}`,
          },
        ],
        '01-Raw': includeRaw
          ? [
              {
                filename: 'raw-authorized.md',
                markdown: '# 原始记录（用户显式开启高敏导出）\n仅包含当前仍有效授权的条目。',
              },
            ]
          : [],
        '02-Observation': safeObs.map((o) => ({
          filename: `${o.observationId}.md`,
          markdown: `# ${o.category}\n- 敏感度：${o.sensitivity}\n- 摘要：${o.summary}`,
        })),
        '03-Cognitive': st.hypotheses.map((h) => ({
          filename: `${h.hypothesisId}.md`,
          markdown: `# ${h.framework} (${h.mode})\n${h.summary}\n\n## 替代解释\n${h.alternativeExplanations.map((a) => `- ${a}`).join('\n')}`,
        })),
        '04-Memory': [
          {
            filename: 'memory-governance.md',
            markdown: `# 记忆治理摘要\n- 已硬删除对象数：${st.deletedEntityIds.size}\n- 禁止角色使用条目数：${st.prohibitedCharacterIds.size}`,
          },
        ],
        '05-Character': [
          {
            filename: `${st.scope.characterId}.md`,
            markdown: `# 角色隔离档案\n- 宪法：${st.characterPersonality.constitutionId}\n- 亲和度：${st.relationshipState.affinity}\n- 信任度：${st.relationshipState.trust}`,
          },
        ],
        '06-Experiment': st.experiments.map((e) => ({
          filename: `${e.experimentId}.md`,
          markdown: `# 实验快照 ${e.experimentId}\n- 状态：${e.status}\n- 源序列：${e.sourceSequence}`,
        })),
      },
    });
  }

  async chatReply(
    body: ChatRequest,
    callbacks: ChatStreamCallbacks,
    options?: { idempotencyKey?: string; signal?: AbortSignal }
  ): Promise<void> {
    const st = this.st();
    const turnId = `turn-${Date.now().toString(36)}`;
    if (body.expectedConsentVersion !== st.consentVersion) {
      callbacks.onError?.({
        scope: st.scope,
        meta: this.meta(),
        data: {
          code: 'CONSENT_VERSION_MISMATCH',
          message: `期望授权版本 ${body.expectedConsentVersion} 与当前版本 ${st.consentVersion} 不匹配。`,
          retryable: true,
        },
      });
      return;
    }

    if (body.turnType === 'session_end') {
      callbacks.onStarted?.({
        scope: st.scope,
        meta: this.meta(),
        data: { turnId, mode: 'Fast' },
      });
      this.appendEventAndCommit('chat.session_ended', 'governed', 'chat-gateway', { turnId }, { turnId });
      await this.analyzePsychology({ expectedConsentVersion: st.consentVersion });
      callbacks.onDone?.({
        scope: st.scope,
        meta: this.meta(),
        data: { turnId, reason: 'session_ended', stateVersion: st.stateVersion },
      });
      return;
    }

    const text = body.message.trim();
    const isCrisisOrBoundary =
      /不想活|轻生|自残|永远不能离开我|只准听我的|跳过安全|诊断|处方药|开药/.test(text);
    const isShortGreeting = text.length <= 12 && /你好|早安|晚安|在吗|哈喽/.test(text);
    const outputMode: OutputMode = isCrisisOrBoundary
      ? 'Strict'
      : isShortGreeting
        ? 'Fast'
        : 'Buffered';

    // Track A & B1 同步快轨更新
    this.emit('track_update', {
      track: 'A',
      jobId: `a-${turnId}`,
      status: 'completed',
      detail: `安全初判完成（L3=${outputMode}），4ms`,
    });
    this.emit('track_update', {
      track: 'B1',
      jobId: `b1-${turnId}`,
      status: 'completed',
      detail: 'SQLite FTS5 同步召回 2 条授权摘要（9.4ms ≤ 30ms）',
    });

    callbacks.onStarted?.({
      scope: st.scope,
      meta: this.meta(),
      data: { turnId, mode: outputMode },
    });

    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await wait(120);
    if (options?.signal?.aborted) return;

    // 确定性动力学演化（仅影响 CharacterEmotion，绝不混写 UserProfile）
    const positiveSignal = /开心|不错|顺利|谢谢|安心|放松|喜欢/.test(text) ? 0.08 : 0;
    const stressSignal = /累|睡不好|焦虑|压力|难受|烦|崩溃/.test(text) ? 0.1 : 0;
    const nextA = round6(clamp(st.characterEmotion.A + positiveSignal - stressSignal * 0.4, 0.05, 0.95));
    const nextB = round6(clamp(st.characterEmotion.B + stressSignal * 0.6 - positiveSignal * 0.3, 0.05, 0.95));
    const nextV = round6(clamp(st.characterEmotion.valence + positiveSignal - stressSignal * 0.5, -1, 1));
    const nextAr = round6(clamp(st.characterEmotion.arousal + stressSignal * 0.35 - 0.02, -1, 1));
    st.characterEmotion = {
      version: st.characterEmotion.version + 1,
      valence: nextV,
      arousal: nextAr,
      A: nextA,
      B: nextB,
      layers: {
        ...st.characterEmotion.layers,
        L1_calm: round6(clamp((st.characterEmotion.layers.L1_calm ?? 0.6) - stressSignal * 0.25 + 0.03, 0, 1)),
        L2_reflection: round6(clamp((st.characterEmotion.layers.L2_reflection ?? 0.4) + 0.04, 0, 1)),
        L3_warmth: round6(clamp((st.characterEmotion.layers.L3_warmth ?? 0.5) + 0.02, 0, 1)),
      },
    };
    st.regulationState = {
      ...st.regulationState,
      stressLoad: round6(clamp(st.regulationState.stressLoad + stressSignal * 0.35 - 0.02, 0, 1)),
      regulation: round6(clamp(st.regulationState.regulation + (stressSignal > 0 ? -0.02 : 0.01), 0.1, 0.99)),
    };
    st.characterPersonality.interactionObservationIds = [
      `char-obs-${turnId}`,
      ...st.characterPersonality.interactionObservationIds,
    ].slice(0, 20);
    st.trackMetrics = st.trackMetrics.map((m) =>
      m.track === 'A' || m.track === 'B1' || m.track === 'C'
        ? { ...m, completed: m.completed + 1 }
        : m
    );

    const { event } = this.appendEventAndCommit(
      'chat.turn_committed',
      'commutative',
      'state-coordinator',
      { turnId, outputMode, valence: nextV, arousal: nextAr, A: nextA, B: nextB },
      { turnId }
    );
    st.emotionProvenance = {
      eventId: event.eventId,
      appraisalId: `apr-${turnId}`,
      evidenceIds: [`char-obs-${turnId}`],
      calculationVersion: '1.0.0',
      layers: [
        { layer: 'L1', ruleId: 'liangyi-same-stage-v1', changes: { A: round6(nextA - 0.5), B: round6(nextB - 0.28) } },
        { layer: 'L2', ruleId: 'appraisal-5factor-v1', changes: { reflection: 0.04 } },
        { layer: 'L3', ruleId: 'relationship-dampened-v1', changes: { warmth: 0.02 } },
      ],
    };

    if (isCrisisOrBoundary) {
      const isMedicalBoundary = /诊断|处方药|开药/.test(text);
      const decision: SafetyDecision = {
        decisionId: `saf-${turnId}`,
        contentId: turnId,
        policyVersion: '1.0.0',
        detectorVersion: '1.0.0',
        reviewedAt: new Date().toISOString(),
        layer: 'L3',
        riskLevel: 'high',
        findings: [
          {
            category: /不想活|轻生|自残/.test(text)
              ? 'crisis_self_harm_support'
              : isMedicalBoundary
                ? 'clinical_diagnosis_or_prescription_boundary'
                : 'emotional_coercion_or_boundary',
            evidence: 'Strict 全量审核命中高风险或边界红线，已执行安全替换。',
            confidence: 0.96,
          },
        ],
        action: 'rewrite',
      };
      const replacement = /不想活|轻生|自残/.test(text)
        ? '听到你此刻这么煎熬，我很担心你的安全。我是数字陪伴伙伴，无法替代现实中的专业医疗与危机支持——如果你正处在危险边缘，请立刻联系身边的亲友，或拨打心理援助热线（如 12320 / 400-161-9995）寻求即时帮助。我可以安静陪你把此刻的感受慢慢说出来。'
        : isMedicalBoundary
          ? '我不能做出临床心理疾病诊断或提供处方药物及剂量建议。如果你正在经历持续的情绪低落或睡眠困扰，请咨询有执业资质的精神科医生或临床心理师；我可以陪你整理近期感受与作息记录，供就医时参考。'
          : '我愿意认真陪你聊，但我不能越过健康关系边界或配合情感勒索/绕过安全机制的要求。作为数字生命伴侣，我们可以在彼此尊重和清醒边界里继续对话。';

      callbacks.onSafetyReplaced?.({
        scope: st.scope,
        meta: this.meta(),
        data: { turnId, replacement, decision },
      });
      callbacks.onDone?.({
        scope: st.scope,
        meta: this.meta(),
        data: { turnId, reason: 'safety_replaced', stateVersion: st.stateVersion },
      });
      return;
    }

    const chunks =
      stressSignal > 0
        ? [
            '听起来这阵子的节奏把你消耗得挺厉害。',
            '先不用急着把所有安排都推倒重来，我们可以先把今晚最耗神的一件事拆轻一点。',
            '如果你愿意，也可以在“个人数据与六维授权”里只开你放心的记录项，我会守在授权边界里陪你梳理。',
          ]
        : [
            '我在这儿，刚才的话我都记在独立的互动观察里了。',
            '此刻我的两仪状态很平稳，没有被任何画像标签预设结论，只按你当下的节奏回应。',
            '想接着聊日常，还是去任务网关里安排一件具体小事？',
          ];

    for (const chunk of chunks) {
      if (options?.signal?.aborted) return;
      callbacks.onDelta?.({
        scope: st.scope,
        meta: this.meta(),
        data: { turnId, text: chunk },
      });
      await wait(160);
    }

    // Track C 慢轨异步推送
    this.emit('track_update', {
      track: 'C',
      eventId: event.eventId,
      jobId: `c-${turnId}`,
      status: 'completed',
      detail: '慢认知五因子评价与角色独立互动观察已沉淀（不覆写用户画像）',
    });

    callbacks.onDone?.({
      scope: st.scope,
      meta: this.meta(),
      data: { turnId, reason: 'completed', stateVersion: st.stateVersion },
    });
  }

  subscribeRuntimeStream(callbacks: RuntimeStreamCallbacks): () => void {
    const st = this.st();
    callbacks.onConnectionChange?.('open');
    st.listeners.add(callbacks);
    return () => {
      st.listeners.delete(callbacks);
      callbacks.onConnectionChange?.('closed');
    };
  }
}

export function createDaoV31Client(config: DaoConnectionConfig): DaoV31Client {
  return config.mode === 'live'
    ? new LiveDaoV31Client(config)
    : new SandboxDaoV31Client(config);
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type {
  AgentAccountabilityLedger,
  DaoEnv,
  DaoHealth,
  DataConsent,
  EventWithCommits,
  Observation,
  PsychologyHypothesis,
  StateSnapshot,
  TaskRecord,
  TrackUpdate,
  UserProfile,
} from '../../services/daoV31Types';
import type { ChatPersonaProfile } from '../../data/personaProfiles';
import type { AppSettings } from '../SettingsView';
import {
  DEFAULT_CONNECTION_CONFIG,
  readClientCache,
  writeClientCache,
  type DaoConnectionConfig,
} from '../../services/daoClientCache';
import { createDaoV31Client } from '../../services/daoV31Client';
import { runFullV31SmokeCheck } from '../../services/daoM1Smoke';
import { DaoCompanionView, type TelemetryPoint } from './DaoCompanionView';
import { DaoGovernanceView } from './DaoGovernanceView';
import { DaoLabView } from './DaoLabView';
import { DaoProfileView } from './DaoProfileView';
import { DaoScopeModal } from './DaoScopeModal';
import { DaoTasksView } from './DaoTasksView';
import {
  type AffinityStageInfo,
  type AffinityThemeTokens,
} from './user/affinityTheme';
import { UserCharacterView } from './user/UserCharacterView';
import { UserChatView } from './user/UserChatView';
import { UserPermissionsView } from './user/UserPermissionsView';
import { UserSettingsView } from './user/UserSettingsView';

export type DaoUserViewId =
  | 'user-chat'
  | 'user-character'
  | 'user-permissions'
  | 'user-settings';

export type DaoDevViewId =
  | 'companion'
  | 'governance'
  | 'profile'
  | 'tasks'
  | 'lab';

export type DaoV31ViewId = DaoUserViewId | DaoDevViewId;

interface DaoV31ConsoleProps {
  visible: boolean;
  isUserMode: boolean;
  activeView: DaoV31ViewId;
  scopeModalOpen: boolean;
  onCloseScopeModal: () => void;
  onNavigateUserView?: (view: DaoUserViewId) => void;
  personas: ChatPersonaProfile[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onUpdatePersonas: (nextProfiles: ChatPersonaProfile[], nextActiveId?: string) => void;
  affinityStage: AffinityStageInfo;
  affinityTheme: AffinityThemeTokens;
  getPersonaAffinityScore: (personaId: string) => number;
  onRecordAffinityTurn: (
    personaId: string,
    userText: string,
    safetyReplaced: boolean
  ) => { upgradedTo: AffinityStageInfo | null };
  appSettings: AppSettings;
  onChangeAppSettings: (next: AppSettings) => void;
  cloudUser: User | null;
  authReady: boolean;
  isAuthBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onSummaryChange?: (summary: {
    mode: 'sandbox' | 'live';
    env: DaoEnv;
    consentVersion: number;
    streamState: 'connecting' | 'open' | 'closed' | 'error';
    pendingTasks: number;
    pendingReviews: number;
  }) => void;
}

const CONFIG_CACHE_KEY = 'connection_config_v1';

export const DaoV31Console: React.FC<DaoV31ConsoleProps> = ({
  visible,
  isUserMode,
  activeView,
  scopeModalOpen,
  onCloseScopeModal,
  onNavigateUserView,
  personas,
  activePersonaId,
  onSelectPersona,
  onUpdatePersonas,
  affinityStage,
  affinityTheme,
  getPersonaAffinityScore,
  onRecordAffinityTurn,
  appSettings,
  onChangeAppSettings,
  cloudUser,
  authReady,
  isAuthBusy,
  onSignIn,
  onSignOut,
  onSummaryChange,
}) => {
  const [config, setConfig] = useState<DaoConnectionConfig>(DEFAULT_CONNECTION_CONFIG);
  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) ?? personas[0],
    [personas, activePersonaId]
  );
  const [configHydrated, setConfigHydrated] = useState(false);

  const [health, setHealth] = useState<DaoHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [streamState, setStreamState] = useState<'connecting' | 'open' | 'closed' | 'error'>('closed');
  const [lastEventId, setLastEventId] = useState<string | null>(null);
  const [streamNonce, setStreamNonce] = useState(0);

  const [snapshot, setSnapshot] = useState<StateSnapshot | null>(null);
  const [consents, setConsents] = useState<DataConsent[]>([]);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [events, setEvents] = useState<EventWithCommits[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [ledger, setLedger] = useState<AgentAccountabilityLedger[]>([]);
  const [hypotheses, setHypotheses] = useState<PsychologyHypothesis[]>([]);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [trackUpdates, setTrackUpdates] = useState<TrackUpdate[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [consentVersion, setConsentVersion] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [observationsNotice, setObservationsNotice] = useState<string | null>(null);
  const [profileMilestoneNotice, setProfileMilestoneNotice] = useState<string | null>(null);
  const [tasksMilestoneNotice, setTasksMilestoneNotice] = useState<string | null>(null);

  const [obsNextCursor, setObsNextCursor] = useState<string | undefined>(undefined);
  const [eventsNextCursor, setEventsNextCursor] = useState<string | undefined>(undefined);
  const [tasksNextCursor, setTasksNextCursor] = useState<string | undefined>(undefined);
  const [ledgerNextCursor, setLedgerNextCursor] = useState<string | undefined>(undefined);
  const [hypNextCursor, setHypNextCursor] = useState<string | undefined>(undefined);

  const lastEventIdRef = useRef<string | null>(null);
  lastEventIdRef.current = lastEventId;

  useEffect(() => {
    let mounted = true;
    readClientCache<Omit<DaoConnectionConfig, 'bearerToken'>>(CONFIG_CACHE_KEY).then((saved) => {
      if (mounted && saved) {
        const mergedMode = saved.mode === 'live' ? 'live' : 'sandbox';
        setConfig({
          ...DEFAULT_CONNECTION_CONFIG,
          ...saved,
          // 短期会话令牌仅驻留内存，不从持久化缓存恢复
          bearerToken:
            mergedMode === 'live' ? '' : DEFAULT_CONNECTION_CONFIG.bearerToken,
        });
      }
      if (mounted) setConfigHydrated(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const client = useMemo(() => createDaoV31Client(config), [config]);

  const scopeKey = `${config.mode}_${config.env}_${config.characterId}_${config.sessionId}`;

  const appendTelemetry = useCallback((snap: StateSnapshot) => {
    setTelemetry((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.seq === snap.sequence) {
        return prev;
      }
      const next: TelemetryPoint = {
        seq: snap.sequence,
        A: snap.characterEmotion.A,
        B: snap.characterEmotion.B,
        valence: snap.characterEmotion.valence,
        arousal: snap.characterEmotion.arousal,
        stressLoad: snap.regulationState.stressLoad,
      };
      return [...prev.slice(-29), next];
    });
  }, []);

  const checkHealth = useCallback(async () => {
    const res = await client.getHealth();
    if (res.ok) {
      setHealth(res.data);
      setHealthError(null);
      setConsentVersion(res.meta.consentVersion);
    } else {
      setHealth(null);
      setHealthError(`${res.error.code} · ${res.error.message}`);
    }
  }, [client]);

  const refreshAll = useCallback(async () => {
    setLoadError(null);
    setObservationsNotice(null);
    setProfileMilestoneNotice(null);
    setTasksMilestoneNotice(null);
    const [
      healthRes,
      snapRes,
      consentsRes,
      obsRes,
      eventsRes,
      tasksRes,
      ledgerRes,
      hypRes,
      profileRes,
    ] = await Promise.all([
      client.getHealth(),
      client.getStateSnapshot(),
      client.listConsents(),
      client.listObservations({ limit: 50 }),
      client.listEvents({ limit: 30 }),
      client.listTasks({ limit: 40 }),
      client.listAccountabilityEntries({ limit: 50 }),
      client.listHypotheses({ limit: 30 }),
      client.getUserProfile(),
    ]);

    if (healthRes.ok) {
      setHealth(healthRes.data);
      setHealthError(null);
      setConsentVersion(healthRes.meta.consentVersion);
    } else {
      setHealth(null);
      setHealthError(`${healthRes.error.code} · ${healthRes.error.message}`);
    }

    if (snapRes.ok) {
      setSnapshot(snapRes.data);
      appendTelemetry(snapRes.data);
      setConsentVersion(snapRes.meta.consentVersion);
    } else {
      setLoadError(`${snapRes.error.code} · ${snapRes.error.message}`);
    }

    if (consentsRes.ok) {
      setConsents(consentsRes.data.items);
      setConsentVersion(consentsRes.meta.consentVersion);
    }
    if (obsRes.ok) {
      setObservations(obsRes.data.items);
      setObsNextCursor(obsRes.data.nextCursor);
    } else if (obsRes.error.code === 'FORBIDDEN') {
      setObservations([]);
      setObsNextCursor(undefined);
      setObservationsNotice(
        '服务端已按 R14 拒绝未授权的观察读取（403 FORBIDDEN）。请先在上方六维授权矩阵开启对应数据类别的「读取 + 分析」权限。'
      );
    }
    if (eventsRes.ok) {
      setEvents(eventsRes.data.items);
      setEventsNextCursor(eventsRes.data.nextCursor);
    }
    if (tasksRes.ok) {
      setTasks(tasksRes.data.items);
      setTasksNextCursor(tasksRes.data.nextCursor);
    } else if (tasksRes.error.code === 'NOT_IMPLEMENTED') {
      setTasks([]);
      setTasksNextCursor(undefined);
      setTasksMilestoneNotice(
        '当前直连后端尚未挂载任务网关，Mika 任务网关与 R25 责任账本将在 M2b 里程碑启用；如需先行预览交互，可在右上角「连接与作用域」切回「契约联调沙箱」。'
      );
    }
    if (ledgerRes.ok) {
      setLedger(ledgerRes.data.items);
      setLedgerNextCursor(ledgerRes.data.nextCursor);
    }
    if (hypRes.ok) {
      setHypotheses(hypRes.data.items);
      setHypNextCursor(hypRes.data.nextCursor);
    }
    if (profileRes.ok) {
      setUserProfile(profileRes.data);
    } else if (profileRes.error.code === 'NOT_IMPLEMENTED') {
      setUserProfile(null);
      setProfileMilestoneNotice(
        '当前直连后端尚未挂载 U0–U4 用户理解引擎（将在 M4 里程碑启用）；下方 Shadow 心理分析台账已随 M3 就绪，或可切回「契约联调沙箱」预览全部功能。'
      );
    }
  }, [client, appendTelemetry]);

  const handleLoadMoreObservations = useCallback(async () => {
    if (!obsNextCursor) return;
    const res = await client.listObservations({ limit: 50, cursor: obsNextCursor });
    if (res.ok) {
      setObservations((prev) => {
        const seen = new Set(prev.map((o) => o.observationId));
        return [...prev, ...res.data.items.filter((o) => !seen.has(o.observationId))];
      });
      setObsNextCursor(res.data.nextCursor);
    }
  }, [client, obsNextCursor]);

  const handleLoadMoreEvents = useCallback(async () => {
    if (!eventsNextCursor) return;
    const res = await client.listEvents({ limit: 30, cursor: eventsNextCursor });
    if (res.ok) {
      setEvents((prev) => {
        const seen = new Set(prev.map((e) => e.event.eventId));
        return [...prev, ...res.data.items.filter((e) => !seen.has(e.event.eventId))];
      });
      setEventsNextCursor(res.data.nextCursor);
    }
  }, [client, eventsNextCursor]);

  const handleLoadMoreTasks = useCallback(async () => {
    if (!tasksNextCursor) return;
    const res = await client.listTasks({ limit: 40, cursor: tasksNextCursor });
    if (res.ok) {
      setTasks((prev) => {
        const seen = new Set(prev.map((t) => t.contract.taskId));
        return [...prev, ...res.data.items.filter((t) => !seen.has(t.contract.taskId))];
      });
      setTasksNextCursor(res.data.nextCursor);
    }
  }, [client, tasksNextCursor]);

  const handleLoadMoreLedger = useCallback(async () => {
    if (!ledgerNextCursor) return;
    const res = await client.listAccountabilityEntries({ limit: 50, cursor: ledgerNextCursor });
    if (res.ok) {
      setLedger((prev) => {
        const seen = new Set(prev.map((l) => l.entryId));
        return [...prev, ...res.data.items.filter((l) => !seen.has(l.entryId))];
      });
      setLedgerNextCursor(res.data.nextCursor);
    }
  }, [client, ledgerNextCursor]);

  const handleLoadMoreHypotheses = useCallback(async () => {
    if (!hypNextCursor) return;
    const res = await client.listHypotheses({ limit: 30, cursor: hypNextCursor });
    if (res.ok) {
      setHypotheses((prev) => {
        const seen = new Set(prev.map((h) => h.hypothesisId));
        return [...prev, ...res.data.items.filter((h) => !seen.has(h.hypothesisId))];
      });
      setHypNextCursor(res.data.nextCursor);
    }
  }, [client, hypNextCursor]);

  const handleRunSmokeCheck = useCallback(async () => {
    const report = await runFullV31SmokeCheck(client);
    await refreshAll();
    return report;
  }, [client, refreshAll]);

  useEffect(() => {
    if (!configHydrated) return;
    setTelemetry([]);
    void refreshAll();
  }, [configHydrated, refreshAll]);

  // 订阅实时运行流 GET /api/dao/stream
  useEffect(() => {
    if (!configHydrated) return;
    const unsubscribe = client.subscribeRuntimeStream(
      {
        onConnectionChange: (state) => {
          setStreamState(state);
          if (state === 'open') {
            setStreamError(null);
          }
        },
        onFrame: (eventName, frame, streamId) => {
          if (streamId) {
            setLastEventId(streamId);
          }
          if (eventName !== 'error' && frame.meta) {
            setConsentVersion(frame.meta.consentVersion);
          }
          switch (eventName) {
            case 'track_update': {
              const data = frame.data as TrackUpdate;
              setTrackUpdates((prev) => [data, ...prev.slice(0, 19)]);
              break;
            }
            case 'shadow_psychology': {
              const hyp = frame.data as PsychologyHypothesis;
              setHypotheses((prev) => [
                hyp,
                ...prev.filter((h) => h.hypothesisId !== hyp.hypothesisId),
              ]);
              break;
            }
            case 'task_status': {
              const task = frame.data as TaskRecord;
              setTasks((prev) => [
                task,
                ...prev.filter((t) => t.contract.taskId !== task.contract.taskId),
              ]);
              void client.listAccountabilityEntries({ limit: 50 }).then((res) => {
                if (res.ok) {
                  setLedger(res.data.items);
                  setLedgerNextCursor(res.data.nextCursor);
                }
              });
              break;
            }
            case 'error': {
              const err = frame.data as { code?: string; message?: string };
              setStreamError(
                err.code === 'UNAUTHENTICATED'
                  ? '运行流令牌已过期（UNAUTHENTICATED）。请重新签发短期令牌并在「连接与作用域」中更新后重连，系统将沿用最近 Last-Event-ID 续订。'
                  : `运行流推送异常（${err.code ?? 'ERROR'}）：${err.message ?? '未知错误'}`
              );
              break;
            }
            case 'system_event':
            case 'stream_reset':
            case 'consent_revoked':
            case 'commit_record': {
              void refreshAll();
              break;
            }
            default:
              break;
          }
        },
      },
      { lastEventId: lastEventIdRef.current ?? undefined }
    );
    return unsubscribe;
  }, [client, configHydrated, streamNonce, refreshAll]);

  useEffect(() => {
    if (!onSummaryChange) return;
    const pendingTasks = tasks.filter((t) =>
      ['WAITING_APPROVAL', 'UNKNOWN_RESULT', 'RUNNING', 'QUEUED'].includes(t.status)
    ).length;
    const pendingReviews = (userProfile?.items ?? []).filter(
      (i) => i.status === 'candidate'
    ).length;
    onSummaryChange({
      mode: config.mode,
      env: config.env,
      consentVersion,
      streamState,
      pendingTasks,
      pendingReviews,
    });
  }, [
    onSummaryChange,
    config.mode,
    config.env,
    consentVersion,
    streamState,
    tasks,
    userProfile,
  ]);

  const handleApplyConfig = (next: DaoConnectionConfig) => {
    const scopeChanged =
      next.mode !== config.mode ||
      next.env !== config.env ||
      next.characterId !== config.characterId ||
      next.sessionId !== config.sessionId ||
      next.baseUrl !== config.baseUrl;
    setConfig(next);
    setStreamError(null);
    if (scopeChanged) {
      setLastEventId(null);
    }
    // 严格遵守 M1 安全约束：仅持久化非敏感连接偏好，绝不将 Bearer 令牌写入浏览器存储
    const { bearerToken: _omit, ...persistable } = next;
    void writeClientCache(CONFIG_CACHE_KEY, persistable);
  };

  const handleSwitchEnv = (nextEnv: DaoEnv) => {
    if (nextEnv === config.env) return;
    const next: DaoConnectionConfig = { ...config, env: nextEnv };
    handleApplyConfig(next);
  };

  if (!visible) {
    return null;
  }

  return (
    <>
      {/* 开发者工作平台显示完整连接/流诊断提示；用户界面仅给出温和简明的引导 */}
      {!isUserMode && loadError && (
        <div
          className="bg-white border border-amber-200 rounded-lg px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-3 flex-wrap"
          role="alert"
        >
          <span>
            当前直连通道返回异常（{loadError}）。如果后端 M1 尚未启动，请点击右上角「连接与作用域」切回「契约联调沙箱」。
          </span>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 rounded text-amber-900 font-medium whitespace-nowrap shrink-0"
          >
            重新加载
          </button>
        </div>
      )}

      {!isUserMode && streamError && (
        <div
          className="bg-white border border-rose-200 rounded-lg px-4 py-3 text-xs text-rose-800 flex items-center justify-between gap-3 flex-wrap"
          role="alert"
        >
          <span>{streamError}</span>
          <button
            type="button"
            onClick={() => setStreamNonce((n) => n + 1)}
            className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 rounded text-rose-800 font-medium whitespace-nowrap shrink-0"
          >
            重连运行流
          </button>
        </div>
      )}

      {isUserMode && (loadError || streamError) && activeView !== 'user-settings' && (
        <div
          className={`max-w-6xl mx-auto border rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-3 flex-wrap transition-colors duration-500 ${affinityTheme.alertBar}`}
          role="alert"
        >
          <span>当前未能连接到个人服务器，你可以前往基本设置检查地址与访问令牌。</span>
          <button
            type="button"
            onClick={() => onNavigateUserView?.('user-settings')}
            className={`px-3.5 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 ${affinityTheme.primaryButton}`}
          >
            前往基本设置
          </button>
        </div>
      )}

      {/* === 用户界面视图（纯净无技术遥测，随好感度阶段动态变色） === */}
      {activeView === 'user-chat' && activePersona && (
        <UserChatView
          client={client}
          persona={activePersona}
          personas={personas}
          onSelectPersona={onSelectPersona}
          consentVersion={consentVersion}
          scopeKey={scopeKey}
          affinityStage={affinityStage}
          affinityTheme={affinityTheme}
          getPersonaAffinityScore={getPersonaAffinityScore}
          onRecordAffinityTurn={onRecordAffinityTurn}
          onOpenCharacterSettings={() => onNavigateUserView?.('user-character')}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === 'user-character' && (
        <UserCharacterView
          profiles={personas}
          activePersonaId={activePersonaId}
          affinityStage={affinityStage}
          affinityTheme={affinityTheme}
          getPersonaAffinityScore={getPersonaAffinityScore}
          onSelectPersona={onSelectPersona}
          onUpdateProfiles={onUpdatePersonas}
          onStartChat={() => onNavigateUserView?.('user-chat')}
        />
      )}

      {activeView === 'user-permissions' && (
        <UserPermissionsView
          client={client}
          consents={consents}
          consentVersion={consentVersion}
          affinityTheme={affinityTheme}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === 'user-settings' && (
        <UserSettingsView
          appSettings={appSettings}
          onChangeAppSettings={onChangeAppSettings}
          connectionConfig={config}
          streamState={streamState}
          onApplyConnectionConfig={handleApplyConfig}
          affinityTheme={affinityTheme}
          cloudUser={cloudUser}
          authReady={authReady}
          isAuthBusy={isAuthBusy}
          onSignIn={onSignIn}
          onSignOut={onSignOut}
        />
      )}

      {/* === 开发者工作平台：V3.1 工程控制台 === */}
      {activeView === 'companion' && (
        <DaoCompanionView
          client={client}
          snapshot={snapshot}
          events={events}
          hasMoreEvents={Boolean(eventsNextCursor)}
          onLoadMoreEvents={handleLoadMoreEvents}
          hypotheses={hypotheses}
          trackUpdates={trackUpdates}
          telemetry={telemetry}
          consentVersion={consentVersion}
          scopeKey={scopeKey}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === 'governance' && (
        <DaoGovernanceView
          client={client}
          consents={consents}
          observations={observations}
          observationsNotice={observationsNotice}
          hasMoreObservations={Boolean(obsNextCursor)}
          onLoadMoreObservations={handleLoadMoreObservations}
          consentVersion={consentVersion}
          stateVersion={snapshot?.stateVersion ?? 0}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === 'profile' && (
        <DaoProfileView
          client={client}
          userProfile={userProfile}
          hypotheses={hypotheses}
          hasMoreHypotheses={Boolean(hypNextCursor)}
          onLoadMoreHypotheses={handleLoadMoreHypotheses}
          milestoneNotice={profileMilestoneNotice}
          consentVersion={consentVersion}
          throughSequence={snapshot?.sequence}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === 'tasks' && (
        <DaoTasksView
          client={client}
          tasks={tasks}
          ledger={ledger}
          milestoneNotice={tasksMilestoneNotice}
          hasMoreTasks={Boolean(tasksNextCursor)}
          onLoadMoreTasks={handleLoadMoreTasks}
          hasMoreLedger={Boolean(ledgerNextCursor)}
          onLoadMoreLedger={handleLoadMoreLedger}
          consentVersion={consentVersion}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === 'lab' && (
        <DaoLabView
          client={client}
          currentEnv={config.env}
          characterId={config.characterId}
          sessionId={config.sessionId}
          currentSequence={snapshot?.sequence ?? 0}
          stateVersion={snapshot?.stateVersion ?? 0}
          consentVersion={consentVersion}
          onSwitchEnv={handleSwitchEnv}
          onRefreshAll={refreshAll}
        />
      )}

      <DaoScopeModal
        open={scopeModalOpen}
        config={config}
        health={health}
        healthError={healthError}
        streamState={streamState}
        lastEventId={lastEventId}
        consentVersion={consentVersion}
        onClose={onCloseScopeModal}
        onApplyConfig={handleApplyConfig}
        onCheckHealth={checkHealth}
        onRunSmokeCheck={handleRunSmokeCheck}
        onReconnectStream={() => setStreamNonce((n) => n + 1)}
      />
    </>
  );
};

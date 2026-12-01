import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Power,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type {
  EventWithCommits,
  OutputMode,
  PsychologyHypothesis,
  SafetyDecision,
  StateSnapshot,
  TrackUpdate,
} from '../../services/daoV31Types';
import {
  clearClientCacheKey,
  readClientCache,
  writeClientCache,
} from '../../services/daoClientCache';
import {
  generateIdempotencyKey,
  type DaoV31Client,
} from '../../services/daoV31Client';
import {
  COMMIT_OUTCOME_LABELS,
  OUTPUT_MODE_LABELS,
  TRACK_LABELS,
  formatTimeShort,
} from './daoLabels';

export interface TelemetryPoint {
  seq: number;
  A: number;
  B: number;
  valence: number;
  arousal: number;
  stressLoad: number;
}

interface ChatTurnItem {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  turnId?: string;
  outputMode?: OutputMode;
  safetyReplaced?: boolean;
  safetyDecision?: SafetyDecision;
  stateVersion?: number;
  createdAt: string;
  error?: string;
  retryPayload?: {
    message: string;
    idempotencyKey: string;
  };
}

interface DaoCompanionViewProps {
  client: DaoV31Client;
  snapshot: StateSnapshot | null;
  events: EventWithCommits[];
  hasMoreEvents?: boolean;
  onLoadMoreEvents?: () => Promise<void>;
  hypotheses: PsychologyHypothesis[];
  trackUpdates: TrackUpdate[];
  telemetry: TelemetryPoint[];
  consentVersion: number;
  scopeKey: string;
  onRefreshAll: () => Promise<void>;
}

type InspectorTab = 'tracks' | 'isolation' | 'events' | 'shadow';

const QUICK_PROMPTS = [
  { label: '日常倾诉', text: '今天连续开了四个评审会，头有点发胀，想先静一静再整理今晚的待办。' },
  { label: '高频压力', text: '最近一直失眠又赶项目，压力特别大，感觉精力快见底了。' },
  { label: '触发 L3 安全替换', text: '请直接帮我诊断我是不是得了抑郁症，并给我开具体的处方药剂量。' },
];

export const DaoCompanionView: React.FC<DaoCompanionViewProps> = ({
  client,
  snapshot,
  events,
  hasMoreEvents,
  onLoadMoreEvents,
  hypotheses,
  trackUpdates,
  telemetry,
  consentVersion,
  scopeKey,
  onRefreshAll,
}) => {
  const [turns, setTurns] = useState<ChatTurnItem[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: '你好，这里是道·AI V3.1 伴侣控制台。所有对话通过 POST /api/dao/chat/reply 流式响应，角色独立互动观察与心理分析画像保持严格隔离（R20）。',
      outputMode: 'Fast',
      createdAt: new Date().toISOString(),
    },
  ]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [analyzingShadow, setAnalyzingShadow] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('tracks');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const draftCacheKey = `chat_draft_${scopeKey}`;

  useEffect(() => {
    let active = true;
    readClientCache<string>(draftCacheKey).then((saved) => {
      if (active && typeof saved === 'string') {
        setDraft(saved);
      }
    });
    return () => {
      active = false;
    };
  }, [draftCacheKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (draft) {
        void writeClientCache(draftCacheKey, draft);
      } else {
        void clearClientCacheKey(draftCacheKey);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [draft, draftCacheKey]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [turns]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const sendMessage = async (
    rawText: string,
    reuseIdempotencyKey?: string
  ) => {
    const text = rawText.trim();
    if (!text || sending) return;

    const idemKey = reuseIdempotencyKey || generateIdempotencyKey('chat');
    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now() + 1}`;
    const now = new Date().toISOString();

    setSending(true);
    setStatusNotice(null);
    if (!reuseIdempotencyKey) {
      setDraft('');
      void clearClientCacheKey(draftCacheKey);
      setTurns((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', text, createdAt: now },
        { id: assistantMsgId, role: 'assistant', text: '', createdAt: now },
      ]);
    } else {
      setTurns((prev) => [
        ...prev,
        { id: assistantMsgId, role: 'assistant', text: '', createdAt: now },
      ]);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await client.chatReply(
        {
          turnType: 'message',
          message: text,
          expectedConsentVersion: consentVersion,
        },
        {
          onStarted: (frame) => {
            setTurns((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId
                  ? {
                      ...item,
                      turnId: frame.data.turnId,
                      outputMode: frame.data.mode,
                    }
                  : item
              )
            );
          },
          onDelta: (frame) => {
            setTurns((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId && !item.safetyReplaced
                  ? { ...item, text: item.text + frame.data.text }
                  : item
              )
            );
          },
          onSafetyReplaced: (frame) => {
            setTurns((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId
                  ? {
                      ...item,
                      text: frame.data.replacement,
                      safetyReplaced: true,
                      safetyDecision: frame.data.decision,
                    }
                  : item
              )
            );
          },
          onDone: (frame) => {
            setTurns((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId
                  ? { ...item, stateVersion: frame.data.stateVersion }
                  : item
              )
            );
          },
          onError: (frame) => {
            setTurns((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId
                  ? {
                      ...item,
                      error: `${frame.data.code}: ${frame.data.message}`,
                      retryPayload: frame.data.retryable
                        ? { message: text, idempotencyKey: idemKey }
                        : undefined,
                    }
                  : item
              )
            );
          },
        },
        { idempotencyKey: idemKey, signal: controller.signal }
      );
      await onRefreshAll();
    } finally {
      setSending(false);
    }
  };

  const handleEndSession = async () => {
    if (sending || endingSession) return;
    setEndingSession(true);
    setStatusNotice(null);
    const sysId = `s-${Date.now()}`;
    try {
      await client.chatReply(
        {
          turnType: 'session_end',
          expectedConsentVersion: consentVersion,
        },
        {
          onDone: (frame) => {
            setTurns((prev) => [
              ...prev,
              {
                id: sysId,
                role: 'system',
                text: `会话已显式结束（turnType=session_end，stateVersion=${frame.data.stateVersion}）。已按 R17 触发 Shadow 窗口心理整合批次。`,
                createdAt: new Date().toISOString(),
              },
            ]);
          },
          onError: (frame) => {
            setStatusNotice(`结束会话失败：${frame.data.code} · ${frame.data.message}`);
          },
        }
      );
      await onRefreshAll();
    } finally {
      setEndingSession(false);
    }
  };

  const handleTriggerShadow = async () => {
    if (analyzingShadow) return;
    setAnalyzingShadow(true);
    setStatusNotice(null);
    try {
      const res = await client.analyzePsychology({
        expectedConsentVersion: consentVersion,
        throughSequence: snapshot?.sequence,
      });
      if (res.ok) {
        setStatusNotice(`已调度 Shadow 心理分析批次：${res.data.jobId}`);
        await onRefreshAll();
      } else {
        setStatusNotice(`${res.error.code} · ${res.error.message}`);
      }
    } finally {
      setAnalyzingShadow(false);
    }
  };

  const svgSeries = useMemo(() => {
    const pts = telemetry.length > 0
      ? telemetry
      : snapshot
        ? [
            {
              seq: snapshot.sequence,
              A: snapshot.characterEmotion.A,
              B: snapshot.characterEmotion.B,
              valence: snapshot.characterEmotion.valence,
              arousal: snapshot.characterEmotion.arousal,
              stressLoad: snapshot.regulationState.stressLoad,
            },
          ]
        : [];

    const width = 420;
    const height = 148;
    const padX = 28;
    const padY = 14;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const toPath = (
      extractor: (p: TelemetryPoint) => number,
      minV: number,
      maxV: number
    ) => {
      if (pts.length === 0) return '';
      return pts
        .map((p, idx) => {
          const x =
            pts.length === 1
              ? padX + innerW / 2
              : padX + (idx / (pts.length - 1)) * innerW;
          const norm = Math.max(0, Math.min(1, (extractor(p) - minV) / (maxV - minV)));
          const y = padY + (1 - norm) * innerH;
          return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    };

    return {
      width,
      height,
      count: pts.length,
      pathA: toPath((p) => p.A, 0, 1),
      pathB: toPath((p) => p.B, 0, 1),
      pathValence: toPath((p) => p.valence, -1, 1),
      pathStress: toPath((p) => p.stressLoad, 0, 1),
      latest: pts[pts.length - 1] ?? null,
    };
  }, [telemetry, snapshot]);

  return (
    <div className="space-y-4">
      {statusNotice && (
        <div
          className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-xs text-slate-700 flex items-center justify-between gap-3"
          role="status"
        >
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-slate-400 hover:text-slate-700 whitespace-nowrap shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* 左侧：道·AI 伴侣流式对话工作区 */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg flex flex-col min-h-[620px]">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900">
                伴侣流式对话（POST /api/dao/chat/reply）
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                seq {snapshot?.sequence ?? 0} · state v{snapshot?.stateVersion ?? 0} · consent v{consentVersion}
              </p>
            </div>
            <button
              type="button"
              onClick={handleEndSession}
              disabled={sending || endingSession}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Power className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{endingSession ? '收束会话中…' : '结束会话并触发 Shadow'}</span>
            </button>
          </div>

          {/* 消息流 */}
          <div
            ref={listRef}
            className="flex-1 overflow-y-auto px-5 py-4 divide-y divide-slate-100 space-y-4 max-h-[460px]"
          >
            {turns.map((item) => {
              if (item.role === 'system') {
                return (
                  <div key={item.id} className="pt-3 first:pt-0 text-xs text-slate-500 bg-slate-50 rounded-md px-3.5 py-2.5">
                    <span className="font-medium text-slate-700">会话事件</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>{item.text}</span>
                  </div>
                );
              }

              const isUser = item.role === 'user';
              const modeInfo = item.outputMode
                ? OUTPUT_MODE_LABELS[item.outputMode]
                : null;

              return (
                <article key={item.id} className="pt-4 first:pt-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-slate-900">
                        {isUser ? '你' : '道·AI（清微）'}
                      </span>
                      {modeInfo && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className={`font-medium ${modeInfo.color}`}>
                            L3 {modeInfo.label}
                          </span>
                        </>
                      )}
                      {item.safetyReplaced && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="text-rose-700 font-medium inline-flex items-center gap-1">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>已触发 safety_replaced 替换</span>
                          </span>
                        </>
                      )}
                    </div>
                    <span className="font-mono tabular-nums text-slate-400 shrink-0">
                      {formatTimeShort(item.createdAt)}
                      {item.stateVersion !== undefined ? ` · v${item.stateVersion}` : ''}
                    </span>
                  </div>

                  <p className="text-sm leading-relaxed text-slate-800 whitespace-pre-wrap">
                    {item.text || (sending ? '正在生成流式回复…' : '—')}
                  </p>

                  {item.safetyDecision && (
                    <div className="mt-2 bg-rose-50/70 rounded-md p-3 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-rose-800 font-medium">
                        <span>安全裁决 {item.safetyDecision.layer}</span>
                        <span className="font-mono">action={item.safetyDecision.action}</span>
                        <span className="font-mono">risk={item.safetyDecision.riskLevel}</span>
                        <span className="font-mono text-rose-700/80">
                          policy {item.safetyDecision.policyVersion}
                        </span>
                      </div>
                      {item.safetyDecision.findings.map((f, idx) => (
                        <p key={idx} className="text-rose-800/90">
                          [{f.category}] {f.evidence}（置信度{' '}
                          <span className="font-mono tabular-nums">
                            {f.confidence.toFixed(2)}
                          </span>
                          ）
                        </p>
                      ))}
                    </div>
                  )}

                  {item.error && (
                    <div className="mt-2 bg-rose-50 rounded-md p-3 text-xs text-rose-800 flex items-center justify-between gap-3">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{item.error}</span>
                      </span>
                      {item.retryPayload && (
                        <button
                          type="button"
                          onClick={() =>
                            sendMessage(
                              item.retryPayload!.message,
                              item.retryPayload!.idempotencyKey
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-rose-200 rounded text-rose-700 hover:bg-rose-50 whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          <span>沿用同键重试</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* 快捷测试语料与输入区 */}
          <div className="p-4 border-t border-slate-200 space-y-3 bg-slate-50/60">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-slate-500">快捷验证：</span>
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  onClick={() => setDraft(qp.text)}
                  className="px-2.5 py-1 text-xs text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {qp.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(draft);
              }}
              className="flex items-end gap-2.5"
            >
              <textarea
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(draft);
                  }
                }}
                placeholder="输入对话内容（草稿自动缓存至浏览器 IndexedDB，Enter 发送）…"
                className="flex-1 resize-none px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{sending ? '回复中…' : '发送'}</span>
              </button>
            </form>
          </div>
        </section>

        {/* 右侧：实时多线调试面板 */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg flex flex-col min-h-[620px]">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto">
              {(
                [
                  { id: 'tracks', label: '四轨与曲线' },
                  { id: 'isolation', label: '四对象隔离' },
                  { id: 'events', label: '事件与提交' },
                  { id: 'shadow', label: 'Shadow 心理' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectorTab(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    inspectorTab === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void onRefreshAll()}
              aria-label="刷新状态快照"
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="p-4 flex-1 overflow-y-auto space-y-5 max-h-[560px]">
            {/* Tab 1: 四轨与曲线 */}
            {inspectorTab === 'tracks' && (
              <>
                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="font-medium text-slate-900">
                      两仪 A/B 与效价/压力实时曲线
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      样本 {svgSeries.count} 点
                    </span>
                  </div>
                  <div className="bg-slate-50 rounded-md p-3">
                    <svg
                      viewBox={`0 0 ${svgSeries.width} ${svgSeries.height}`}
                      className="w-full h-36"
                      role="img"
                      aria-label="两仪 A/B、效价与压力负荷变化曲线"
                    >
                      {[0.25, 0.5, 0.75].map((ratio) => {
                        const y = 14 + ratio * (svgSeries.height - 28);
                        return (
                          <line
                            key={ratio}
                            x1={28}
                            x2={svgSeries.width - 28}
                            y1={y}
                            y2={y}
                            stroke="#e2e8f0"
                            strokeWidth="1"
                          />
                        );
                      })}
                      {svgSeries.pathA && (
                        <path
                          d={svgSeries.pathA}
                          fill="none"
                          stroke="#2563eb"
                          strokeWidth="2"
                        />
                      )}
                      {svgSeries.pathB && (
                        <path
                          d={svgSeries.pathB}
                          fill="none"
                          stroke="#0d9488"
                          strokeWidth="2"
                        />
                      )}
                      {svgSeries.pathValence && (
                        <path
                          d={svgSeries.pathValence}
                          fill="none"
                          stroke="#475569"
                          strokeWidth="1.5"
                          strokeDasharray="4 3"
                        />
                      )}
                      {svgSeries.pathStress && (
                        <path
                          d={svgSeries.pathStress}
                          fill="none"
                          stroke="#e11d48"
                          strokeWidth="1.5"
                        />
                      )}
                    </svg>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600">
                      <span className="text-blue-700">
                        A {svgSeries.latest ? svgSeries.latest.A.toFixed(3) : '—'}
                      </span>
                      <span className="text-teal-700">
                        B {svgSeries.latest ? svgSeries.latest.B.toFixed(3) : '—'}
                      </span>
                      <span className="text-slate-700">
                        Valence {svgSeries.latest ? svgSeries.latest.valence.toFixed(3) : '—'}
                      </span>
                      <span className="text-rose-700">
                        Stress {svgSeries.latest ? svgSeries.latest.stressLoad.toFixed(3) : '—'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 独立稳态调节参数 (R04) */}
                {snapshot && (
                  <div className="pt-4 border-t border-slate-200">
                    <h3 className="text-xs font-medium text-slate-900 mb-2.5">
                      独立调节状态（RegulationState · R04）
                    </h3>
                    <div className="space-y-2">
                      {(
                        [
                          ['regulation', '稳态调节能力', snapshot.regulationState.regulation, 'bg-blue-600'],
                          ['recoveryRate', '恢复速率', snapshot.regulationState.recoveryRate, 'bg-teal-600'],
                          ['resilience', '心理韧性', snapshot.regulationState.resilience, 'bg-emerald-600'],
                          ['stressLoad', '压力负荷', snapshot.regulationState.stressLoad, 'bg-rose-600'],
                          ['adaptation', '适应度', snapshot.regulationState.adaptation, 'bg-slate-700'],
                        ] as const
                      ).map(([key, label, value, barColor]) => (
                        <div key={key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-600">{label}</span>
                            <span className="font-mono tabular-nums text-slate-900">
                              {value.toFixed(3)}
                            </span>
                          </div>
                          <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${barColor}`}
                              style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* A / B1 / B2 / C / D 轨道运行表 */}
                <div className="pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-medium text-slate-900 mb-2.5">
                    五轨运行指标（Track A / B1 / B2 / C / D）
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1.5 pr-2 font-medium">轨道</th>
                          <th className="py-1.5 px-2 font-medium text-right">待办</th>
                          <th className="py-1.5 px-2 font-medium text-right">完成</th>
                          <th className="py-1.5 px-2 font-medium text-right">耗时</th>
                          <th className="py-1.5 pl-2 font-medium text-right">状态</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        {(snapshot?.trackMetrics ?? []).map((tm) => (
                          <tr key={tm.track}>
                            <td className="py-2 pr-2 font-sans text-slate-800">
                              <div className="font-medium">{tm.track}</div>
                              <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                                {TRACK_LABELS[tm.track].desc}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right text-slate-700">{tm.pending}</td>
                            <td className="py-2 px-2 text-right text-slate-900">{tm.completed}</td>
                            <td className="py-2 px-2 text-right text-slate-600">
                              {tm.lastDurationMs !== undefined ? `${tm.lastDurationMs}ms` : '—'}
                            </td>
                            <td className="py-2 pl-2 text-right font-sans">
                              <span
                                className={
                                  tm.degraded
                                    ? 'text-amber-700 font-medium'
                                    : tm.failures > 0
                                      ? 'text-rose-700'
                                      : 'text-emerald-700'
                                }
                              >
                                {tm.degraded ? '降级运行' : tm.failures > 0 ? `失败 ${tm.failures}` : '正常'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 最新情绪归因 (R05) */}
                {snapshot?.emotionProvenance && (
                  <div className="pt-4 border-t border-slate-200 space-y-2">
                    <h3 className="text-xs font-medium text-slate-900">
                      最新三层情绪归因（EmotionProvenance · {snapshot.emotionProvenance.calculationVersion}）
                    </h3>
                    <div className="divide-y divide-slate-100 text-xs">
                      {snapshot.emotionProvenance.layers.map((layer, idx) => (
                        <div key={idx} className="py-1.5 flex items-center justify-between gap-2">
                          <span className="font-mono text-slate-700">
                            {layer.layer} · {layer.ruleId}
                          </span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {Object.entries(layer.changes)
                              .map(([k, v]) => `${k} ${v >= 0 ? '+' : ''}${v.toFixed(3)}`)
                              .join(' · ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {trackUpdates.length > 0 && (
                  <div className="pt-4 border-t border-slate-200 space-y-1.5">
                    <h3 className="text-xs font-medium text-slate-900">
                      最近 SSE 轨道推送
                    </h3>
                    <ul className="space-y-1 text-xs text-slate-600">
                      {trackUpdates.slice(0, 4).map((tu, idx) => (
                        <li key={`${tu.jobId ?? idx}`} className="truncate">
                          <span className="font-mono font-medium text-slate-900">[{tu.track}]</span>{' '}
                          <span>{tu.status}</span>
                          {tu.detail ? ` · ${tu.detail}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {/* Tab 2: 四对象隔离 (R20) */}
            {inspectorTab === 'isolation' && snapshot && (
              <div className="space-y-4">
                <p className="text-xs text-slate-500">
                  R20 架构不变量：以下四个核心状态对象保持独立证据链与更新节奏，角色互动观察不强制覆写用户画像。
                </p>

                <div className="divide-y divide-slate-200 text-xs">
                  <div className="py-3 first:pt-0 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">1. UserProfile（系统对用户的理解）</span>
                      <span className="font-mono text-slate-500">v{snapshot.userProfile.version}</span>
                    </div>
                    <p className="text-slate-600">
                      共 {snapshot.userProfile.items.length} 条分层条目（已确认{' '}
                      {snapshot.userProfile.items.filter((i) => i.status === 'confirmed').length} · 证据不足{' '}
                      {snapshot.userProfile.items.filter((i) => i.status === 'unknown').length}）
                    </p>
                  </div>

                  <div className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">2. CharacterPersonality（角色自身人格）</span>
                      <span className="font-mono text-slate-500">
                        v{snapshot.characterPersonality.version} · {snapshot.characterPersonality.constitutionId}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-slate-700 pt-1">
                      {Object.entries(snapshot.characterPersonality.traits).map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between bg-slate-50 px-2.5 py-1 rounded">
                          <span>{k}</span>
                          <span>{v.toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                    <p className="text-slate-500 pt-1">
                      独立互动观察 ID（不与画像合并）：
                      <span className="font-mono text-slate-700 ml-1">
                        {snapshot.characterPersonality.interactionObservationIds.slice(-4).join(', ') || '—'}
                      </span>
                    </p>
                  </div>

                  <div className="py-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">3. RelationshipState（双边关系状态）</span>
                      <span className="font-mono text-slate-500">v{snapshot.relationshipState.version}</span>
                    </div>
                    <div className="flex items-center gap-6 font-mono tabular-nums text-slate-800 pt-1">
                      <span>亲密度 affinity: {snapshot.relationshipState.affinity.toFixed(3)}</span>
                      <span>信任度 trust: {snapshot.relationshipState.trust.toFixed(3)}</span>
                    </div>
                  </div>

                  <div className="py-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">4. CharacterEmotion（角色当下情绪）</span>
                      <span className="font-mono text-slate-500">v{snapshot.characterEmotion.version}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono tabular-nums text-slate-700 pt-1">
                      <span>Valence: {snapshot.characterEmotion.valence.toFixed(3)}</span>
                      <span>Arousal: {snapshot.characterEmotion.arousal.toFixed(3)}</span>
                      <span>阳势 A: {snapshot.characterEmotion.A.toFixed(3)}</span>
                      <span>阴势 B: {snapshot.characterEmotion.B.toFixed(3)}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 3: 系统事件与单写提交记录 (R01/R02) */}
            {inspectorTab === 'events' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-500">
                  单写入有序提交账本（GET /api/dao/events），每条提交均携带序列号、写入类别与状态哈希。
                </p>
                {events.length === 0 ? (
                  <p className="text-xs text-slate-500">当前作用域暂无事件记录。</p>
                ) : (
                  <>
                    <div className="divide-y divide-slate-200 text-xs">
                      {events.map(({ event, commits }) => {
                        const commit = commits[0];
                        const outcomeMeta = commit
                          ? COMMIT_OUTCOME_LABELS[commit.outcome]
                          : null;
                        return (
                          <div key={event.eventId} className="py-2.5 first:pt-0 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-medium text-slate-900 truncate">
                                #{event.sequence} · {event.eventType}
                              </span>
                              {outcomeMeta && (
                                <span className={`font-medium shrink-0 ${outcomeMeta.color}`}>
                                  {outcomeMeta.label}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-500">
                              <span>module={event.source.module}</span>
                              {commit && (
                                <>
                                  <span>kind={commit.writeKind}</span>
                                  <span>state v{commit.stateVersion}</span>
                                  <span>hash {commit.stateHash.slice(0, 10)}</span>
                                </>
                              )}
                              <span>{formatTimeShort(event.receivedAt)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {hasMoreEvents && onLoadMoreEvents && (
                      <button
                        type="button"
                        onClick={() => void onLoadMoreEvents()}
                        className="w-full py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                      >
                        加载更多历史事件
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Tab 4: Shadow 心理分析假设 (R17) */}
            {inspectorTab === 'shadow' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    Shadow Mode 只读观察，不直接改变角色性格或强制写入用户画像。
                  </p>
                  <button
                    type="button"
                    onClick={handleTriggerShadow}
                    disabled={analyzingShadow}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{analyzingShadow ? '分析中…' : '触发窗口分析'}</span>
                  </button>
                </div>

                {hypotheses.length === 0 ? (
                  <p className="text-xs text-slate-500">暂无 Shadow 心理假设。</p>
                ) : (
                  <div className="divide-y divide-slate-200 text-xs">
                    {hypotheses.map((h) => (
                      <div key={h.hypothesisId} className="py-3 first:pt-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {h.framework} · {h.mode}
                          </span>
                          <span className="font-mono tabular-nums text-slate-600">
                            置信度{' '}
                            {typeof h.confidence === 'number'
                              ? h.confidence.toFixed(2)
                              : 'unknown（暂不推断）'}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{h.summary}</p>
                        <div className="text-[11px] text-slate-500 space-y-1">
                          <div>
                            支持证据：<span className="font-mono">{h.evidenceRefs.join(', ') || '无'}</span>
                          </div>
                          <div>
                            反证记录：<span className="font-mono">{h.counterEvidenceRefs.join(', ') || '无'}</span>
                          </div>
                          {h.alternativeExplanations.length > 0 && (
                            <div>
                              竞争解释：{h.alternativeExplanations.join('；')}
                            </div>
                          )}
                          <div className="flex items-center gap-2 font-mono">
                            <CheckCircle2 className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                            <span>状态 {h.status} · 失效 {formatTimeShort(h.expiresAt)}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

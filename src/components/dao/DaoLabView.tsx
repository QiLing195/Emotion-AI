import React, { useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  GitCompare,
  Play,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';
import {
  DAO_PROJECTION_VERSION,
  type DaoEnv,
  type EvaluationMetricItem,
  type ExperimentSnapshot,
  type ReplayMode,
  type ReplayResult,
} from '../../services/daoV31Types';
import type { DaoV31Client } from '../../services/daoV31Client';
import { formatDateTimeShort } from './daoLabels';

interface DaoLabViewProps {
  client: DaoV31Client;
  currentEnv: DaoEnv;
  characterId: string;
  sessionId: string;
  currentSequence: number;
  stateVersion: number;
  consentVersion: number;
  onSwitchEnv: (nextEnv: DaoEnv) => void;
  onRefreshAll: () => Promise<void>;
}

const REPLAY_MODES: Array<{ id: ReplayMode; label: string; desc: string }> = [
  {
    id: 'state',
    label: 'State 状态层回放',
    desc: '验证纯函数状态转移与确定性 stateHash 一致性，零真实副作用。',
  },
  {
    id: 'appraisal',
    label: 'Appraisal 评价层回放',
    desc: '复现五因子评价与情绪归因，校验反事实敏感度与零幽灵复活。',
  },
  {
    id: 'e2e',
    label: 'E2E 端到端回放',
    desc: '完整三轴独立评估（用户理解 / 角色成长 / 长期系统运行），绝不合并为单总分。',
  },
];

function EvaluationAxisTable({
  title,
  items,
}: {
  title: string;
  items: EvaluationMetricItem[];
}) {
  return (
    <div className="bg-slate-50 rounded-md p-3.5 space-y-2.5">
      <h4 className="text-xs font-semibold text-slate-900">{title}</h4>
      {items.length === 0 ? (
        <p className="text-xs text-slate-400">暂无该轴指标样本</p>
      ) : (
        <div className="divide-y divide-slate-200 text-xs">
          {items.map((m) => (
            <div key={m.metric} className="py-2 first:pt-0 last:pb-0 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-700">{m.metric}</span>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {typeof m.value === 'number' ? m.value.toFixed(3) : 'unknown'} {m.unit}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                n={m.sampleSize} · 证据 {m.evidenceRefs.join(', ') || '无'}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const DaoLabView: React.FC<DaoLabViewProps> = ({
  client,
  currentEnv,
  characterId,
  sessionId,
  currentSequence,
  stateVersion,
  consentVersion,
  onSwitchEnv,
  onRefreshAll,
}) => {
  const [replayMode, setReplayMode] = useState<ReplayMode>('e2e');
  const [throughSeq, setThroughSeq] = useState<string>('');
  const [projectionVersion, setProjectionVersion] = useState<string>(DAO_PROJECTION_VERSION);
  const [runningReplay, setRunningReplay] = useState(false);
  const [replayHistory, setReplayHistory] = useState<ReplayResult[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  // 实验快照与人工晋升门禁
  const [expCharacterId, setExpCharacterId] = useState(`${characterId}-exp`);
  const [expSessionId, setExpSessionId] = useState(`${sessionId}-exp`);
  const [snapshots, setSnapshots] = useState<ExperimentSnapshot[]>([]);
  const [creatingSnap, setCreatingSnap] = useState(false);
  const [approvalId, setApprovalId] = useState('approval-manual-001');
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const latestReplay =
    replayHistory.find((r) => r.runId === selectedRunId) ?? replayHistory[0] ?? null;

  const handleRunReplay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (runningReplay) return;
    setRunningReplay(true);
    setNotice(null);
    try {
      const parsedSeq = throughSeq.trim() ? Number(throughSeq.trim()) : undefined;
      const res = await client.runReplay({
        mode: replayMode,
        expectedConsentVersion: consentVersion,
        throughSequence:
          parsedSeq !== undefined && Number.isFinite(parsedSeq) && parsedSeq > 0
            ? parsedSeq
            : undefined,
        projectionVersion: projectionVersion.trim() || DAO_PROJECTION_VERSION,
        baselineRunId: replayHistory[0]?.runId,
      });
      if (res.ok) {
        setReplayHistory((prev) => [res.data, ...prev]);
        setSelectedRunId(res.data.runId);
        setNotice({
          tone: 'info',
          text: `回放 ${res.data.runId} 完成（mode=${res.data.mode}，realSideEffects=${res.data.realSideEffects}，resurrectedEntities=${res.data.resurrectedEntities}）。`,
        });
      } else {
        setNotice({
          tone: 'error',
          text: `回放失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setRunningReplay(false);
    }
  };

  const handleCreateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingSnap) return;
    setCreatingSnap(true);
    setNotice(null);
    try {
      const res = await client.createExperimentSnapshot({
        target: {
          env: 'exp',
          characterId: expCharacterId.trim() || `${characterId}-exp`,
          sessionId: expSessionId.trim() || `${sessionId}-exp`,
        },
        expectedConsentVersion: consentVersion,
        throughSequence: currentSequence > 0 ? currentSequence : undefined,
      });
      if (res.ok) {
        setSnapshots((prev) => [res.data, ...prev]);
        setNotice({
          tone: 'info',
          text: `已从当前作用域派生只读实验快照 ${res.data.experimentId}（sourceHash ${res.data.sourceHash.slice(0, 12)}）。`,
        });
      } else {
        setNotice({
          tone: 'error',
          text: `创建实验快照失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setCreatingSnap(false);
    }
  };

  const handlePromote = async (expId: string) => {
    if (!latestReplay) {
      setNotice({
        tone: 'error',
        text: '发布门禁要求先至少运行一次三轴回放评估以取得 evaluationRunId。',
      });
      return;
    }
    if (!approvalId.trim()) {
      setNotice({ tone: 'error', text: '请输入人工审批编号（approvalId）。' });
      return;
    }
    setPromotingId(expId);
    setNotice(null);
    try {
      const res = await client.promoteExperiment(expId, {
        approvalId: approvalId.trim(),
        evaluationRunId: latestReplay.runId,
        expectedStateVersion: stateVersion,
        expectedConsentVersion: consentVersion,
      });
      if (res.ok) {
        setSnapshots((prev) =>
          prev.map((s) => (s.experimentId === expId ? res.data : s))
        );
        setNotice({
          tone: 'info',
          text: `实验快照 ${expId} 已通过人工门禁晋升（status=${res.data.status}，evaluationRunId=${latestReplay.runId}）。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `实验晋升被拒（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setPromotingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`bg-white border rounded-lg px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
            notice.tone === 'error'
              ? 'border-rose-200 text-rose-800'
              : 'border-slate-200 text-slate-700'
          }`}
          role={notice.tone === 'error' ? 'alert' : 'status'}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-700 whitespace-nowrap shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {/* 生产 / 实验物理作用域切换条 */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FlaskConical className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span>生产 / 实验作用域物理隔离（X-Dao-Env: prod | exp）</span>
          </div>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            当前环境：{currentEnv} · character={characterId} · session={sessionId} · seq #{currentSequence}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {(['prod', 'exp'] as const).map((env) => (
            <button
              key={env}
              type="button"
              onClick={() => onSwitchEnv(env)}
              className={`px-3.5 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                currentEnv === env
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {env === 'prod' ? 'prod · 生产作用域' : 'exp · 实验作用域'}
            </button>
          ))}
        </div>
      </section>

      {/* 三层级 Replay 运行器与三轴独立评估 */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            三层级确定性回放与三轴独立评估（POST /api/dao/replay/run · R11/R26）
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            回放过程强制零外部副作用（realSideEffects = 0）且已遗忘实体零复活（resurrectedEntities = 0）；三类评估指标严格分栏报告。
          </p>
        </div>

        <form onSubmit={handleRunReplay} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {REPLAY_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setReplayMode(m.id)}
                className={`text-left p-3.5 rounded-md border transition-colors ${
                  replayMode === m.id
                    ? 'border-blue-600 bg-blue-50/50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">{m.label}</div>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{m.desc}</p>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
            <div>
              <label className="block text-slate-600 mb-1">
                截止序列号（throughSequence，留空表示最新）
              </label>
              <input
                type="number"
                min={1}
                value={throughSeq}
                onChange={(e) => setThroughSeq(e.target.value)}
                placeholder={currentSequence ? String(currentSequence) : 'latest'}
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">投影版本（projectionVersion）</label>
              <input
                type="text"
                value={projectionVersion}
                onChange={(e) => setProjectionVersion(e.target.value)}
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={runningReplay}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{runningReplay ? '正在回放…' : '运行回放与评估'}</span>
            </button>
          </div>
        </form>

        {latestReplay && (
          <div className="pt-4 border-t border-slate-200 space-y-4">
            {replayHistory.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                  历史回放批次：
                </span>
                {replayHistory.map((run) => (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => setSelectedRunId(run.runId)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      latestReplay.runId === run.runId
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {run.mode} · {run.runId.slice(-8)}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-slate-700">
                <span className="font-semibold text-slate-900">{latestReplay.runId}</span>
                <span>mode={latestReplay.mode}</span>
                <span>status={latestReplay.status}</span>
                <span>projection={latestReplay.projectionVersion}</span>
                {latestReplay.stateHash && (
                  <span>stateHash={latestReplay.stateHash.slice(0, 14)}</span>
                )}
              </div>
              <div className="flex items-center gap-4 font-mono tabular-nums">
                <span className="text-emerald-700 inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>realSideEffects: {latestReplay.realSideEffects}</span>
                </span>
                <span className="text-emerald-700 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>resurrectedEntities: {latestReplay.resurrectedEntities}</span>
                </span>
              </div>
            </div>

            {latestReplay.comparison &&
              Object.keys(latestReplay.comparison).length > 0 && (
                <div className="bg-slate-50 rounded-md p-3.5 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900">
                    基线差异对照（comparison）
                  </div>
                  <pre className="text-[11px] font-mono text-slate-700 overflow-x-auto whitespace-pre-wrap">
                    {JSON.stringify(latestReplay.comparison, null, 2)}
                  </pre>
                </div>
              )}

            {latestReplay.evaluation && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <EvaluationAxisTable
                  title="轴 1 · 用户理解指标（userUnderstanding）"
                  items={latestReplay.evaluation.userUnderstanding}
                />
                <EvaluationAxisTable
                  title="轴 2 · 角色成长指标（characterGrowth）"
                  items={latestReplay.evaluation.characterGrowth}
                />
                <EvaluationAxisTable
                  title="轴 3 · 长期系统指标（longTermSystem）"
                  items={latestReplay.evaluation.longTermSystem}
                />
              </div>
            )}
          </div>
        )}
      </section>

      {/* 只读实验快照与人工发布门禁 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <GitCompare className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            <span>派生只读实验快照（POST /api/dao/experiments/snapshot）</span>
          </div>
          <form onSubmit={handleCreateSnapshot} className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-600 mb-1">实验角色 ID（target.characterId）</label>
              <input
                type="text"
                value={expCharacterId}
                onChange={(e) => setExpCharacterId(e.target.value)}
                className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">实验会话 ID（target.sessionId）</label>
              <input
                type="text"
                value={expSessionId}
                onChange={(e) => setExpSessionId(e.target.value)}
                className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={creatingSnap}
              className="w-full px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-md transition-colors"
            >
              {creatingSnap ? '创建快照中…' : '创建只读实验快照'}
            </button>
          </form>
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                实验快照与人工晋升门禁（POST /api/dao/experiments/:expId/promote）
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                禁止自动晋升到生产环境，必须显式提供人工审批单号与已完成的回放评估 ID。
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="dao-approval-id" className="text-slate-500 whitespace-nowrap">
                审批单号
              </label>
              <input
                id="dao-approval-id"
                type="text"
                value={approvalId}
                onChange={(e) => setApprovalId(e.target.value)}
                className="w-40 px-2.5 py-1 font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>
          </div>

          {snapshots.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              尚未派生实验快照。请先在左侧从当前基线创建只读实验快照。
            </div>
          ) : (
            <div className="divide-y divide-slate-200 text-xs">
              {snapshots.map((snap) => (
                <div
                  key={snap.experimentId}
                  className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="font-mono font-semibold text-slate-900">
                      {snap.experimentId} ·{' '}
                      <span
                        className={
                          snap.status === 'promoted'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        {snap.status}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      source seq #{snap.sourceSequence} · hash {snap.sourceHash.slice(0, 12)} ·{' '}
                      {formatDateTimeShort(snap.createdAt)}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={snap.status === 'promoted' || promotingId === snap.experimentId}
                    onClick={() => void handlePromote(snap.experimentId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {snap.status === 'promoted'
                        ? '已晋升'
                        : promotingId === snap.experimentId
                          ? '晋升中…'
                          : '人工审批晋升'}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import { Brain, Check, Edit3, ShieldOff, XCircle } from 'lucide-react';
import type {
  EntityRef,
  ProfileLayer,
  PsychologyHypothesis,
  UserProfile,
} from '../../services/daoV31Types';
import type { DaoV31Client } from '../../services/daoV31Client';
import {
  PROFILE_LAYER_LABELS,
  PROFILE_STATUS_LABELS,
  formatDateTimeShort,
} from './daoLabels';

interface DaoProfileViewProps {
  client: DaoV31Client;
  userProfile: UserProfile | null;
  hypotheses: PsychologyHypothesis[];
  hasMoreHypotheses?: boolean;
  onLoadMoreHypotheses?: () => Promise<void>;
  milestoneNotice?: string | null;
  consentVersion: number;
  throughSequence?: number;
  onRefreshAll: () => Promise<void>;
}

const LAYERS: readonly ProfileLayer[] = ['U0', 'U1', 'U2', 'U3', 'U4'] as const;

export const DaoProfileView: React.FC<DaoProfileViewProps> = ({
  client,
  userProfile,
  hypotheses,
  hasMoreHypotheses,
  onLoadMoreHypotheses,
  milestoneNotice,
  consentVersion,
  throughSequence,
  onRefreshAll,
}) => {
  const [selectedLayer, setSelectedLayer] = useState<ProfileLayer | 'ALL'>('ALL');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [correctionInput, setCorrectionInput] = useState('');
  const [rejectingItemId, setRejectingItemId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [lastInvalidated, setLastInvalidated] = useState<{
    itemId: string;
    entities: EntityRef[];
  } | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const items = useMemo(() => {
    const all = userProfile?.items ?? [];
    if (selectedLayer === 'ALL') return all;
    return all.filter((i) => i.layer === selectedLayer);
  }, [userProfile, selectedLayer]);

  const handleReview = async (
    itemId: string,
    action: 'confirm' | 'correct' | 'reject',
    textParam?: string
  ) => {
    setBusyItemId(itemId);
    setNotice(null);
    try {
      const res = await client.reviewProfileItem(
        itemId,
        action === 'correct'
          ? {
              action: 'correct',
              correction: textParam?.trim() || '',
              expectedConsentVersion: consentVersion,
            }
          : action === 'reject'
            ? {
                action: 'reject',
                reason: textParam?.trim() || '用户手动拒绝该画像推断',
                expectedConsentVersion: consentVersion,
              }
            : { action: 'confirm', expectedConsentVersion: consentVersion }
      );
      if (res.ok) {
        setEditingItemId(null);
        setCorrectionInput('');
        setRejectingItemId(null);
        setRejectReason('');
        const invCount = res.data.invalidated.length;
        setLastInvalidated(
          invCount > 0 ? { itemId, entities: res.data.invalidated } : null
        );
        setNotice({
          tone: 'info',
          text: `画像条目 ${itemId} 已更新为「${PROFILE_STATUS_LABELS[res.data.item.status].label}」${
            invCount > 0 ? `，已同步失效 ${invCount} 个下游派生实体` : ''
          }。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `审查操作失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setBusyItemId(null);
    }
  };

  const handleTriggerShadow = async () => {
    setAnalyzing(true);
    setNotice(null);
    try {
      const res = await client.analyzePsychology({
        expectedConsentVersion: consentVersion,
        throughSequence,
      });
      if (res.ok) {
        setNotice({
          tone: 'info',
          text: `已提交 Shadow 心理分析任务（${res.data.jobId}），新假设将以只读候选形式进入台账。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `触发失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      {milestoneNotice && (
        <div
          className="bg-white border border-blue-200 rounded-lg px-4 py-3 text-xs text-slate-700"
          role="status"
        >
          {milestoneNotice}
        </div>
      )}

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

      {lastInvalidated && (
        <div
          className="bg-white border border-slate-200 rounded-lg px-4 py-3 text-xs space-y-1.5"
          role="status"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-slate-900">
              R19 下游失效传播明细（来源条目 {lastInvalidated.itemId}）
            </span>
            <button
              type="button"
              onClick={() => setLastInvalidated(null)}
              className="text-slate-400 hover:text-slate-700 whitespace-nowrap shrink-0"
            >
              收起
            </button>
          </div>
          <div className="font-mono text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
            {lastInvalidated.entities.map((e, idx) => (
              <span key={`${e.kind}-${e.entityId}-${idx}`}>
                {e.kind}:{e.entityId}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* U0–U4 用户理解引擎审查台 (R18 / R19) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              U0–U4 分层用户理解审查台（POST /api/dao/user-profile/:itemId/review · R18/R19）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              画像版本 <span className="font-mono tabular-nums">v{userProfile?.version ?? 0}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              证据不足条目严格标记为 <span className="font-mono">unknown</span>（暂不推断），支持确认、纠正或附理由拒绝并追溯下游失效链。
            </p>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setSelectedLayer('ALL')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                selectedLayer === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              全部 ({userProfile?.items.length ?? 0})
            </button>
            {LAYERS.map((layer) => (
              <button
                key={layer}
                type="button"
                onClick={() => setSelectedLayer(layer)}
                className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  selectedLayer === layer
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {layer}
              </button>
            ))}
          </div>
        </div>

        {items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            该层级当前无用户理解条目。
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {items.map((item) => {
              const statusMeta = PROFILE_STATUS_LABELS[item.status];
              const isUnknown = item.status === 'unknown' || item.confidence === 'unknown';
              const isBusy = busyItemId === item.itemId;

              return (
                <article key={item.itemId} className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3 flex-wrap text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-semibold text-slate-900">
                        {item.layer}
                      </span>
                      <span className="text-slate-500">
                        {PROFILE_LAYER_LABELS[item.layer]}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className={`font-medium ${statusMeta.color}`}>
                        {statusMeta.label}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-500">
                      置信度：
                      {typeof item.confidence === 'number'
                        ? item.confidence.toFixed(2)
                        : 'unknown'}
                      {item.expiresAt ? ` · 失效 ${formatDateTimeShort(item.expiresAt)}` : ''}
                    </div>
                  </div>

                  {isUnknown && !item.summary ? (
                    <p className="text-sm text-slate-500 italic">
                      当前证据链不足，系统按 R19 规范保持“暂不推断”状态，等待后续用户明确授权与多源证据积累。
                    </p>
                  ) : (
                    <p className="text-sm text-slate-800 leading-relaxed">
                      {item.summary || '（证据不足，暂不推断）'}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-3 flex-wrap pt-1 text-xs">
                    <div className="text-slate-500 font-mono">
                      条目 {item.itemId} · 证据引用：{item.evidenceRefs.join(', ') || '无'}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReview(item.itemId, 'confirm')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-45 rounded transition-colors whitespace-nowrap shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>确认</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRejectingItemId(null);
                          setEditingItemId(editingItemId === item.itemId ? null : item.itemId);
                          setCorrectionInput(item.summary ?? '');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-45 rounded transition-colors whitespace-nowrap shrink-0"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>纠正</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingItemId(null);
                          setRejectingItemId(rejectingItemId === item.itemId ? null : item.itemId);
                          setRejectReason('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 disabled:opacity-45 rounded transition-colors whitespace-nowrap shrink-0"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>拒绝</span>
                      </button>
                    </div>
                  </div>

                  {editingItemId === item.itemId && (
                    <div className="pt-2 flex items-center gap-2">
                      <input
                        type="text"
                        value={correctionInput}
                        onChange={(e) => setCorrectionInput(e.target.value)}
                        placeholder="输入你认可的准确描述（提交后将自动记录纠正并失效冲突派生）…"
                        className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !correctionInput.trim()}
                        onClick={() =>
                          void handleReview(item.itemId, 'correct', correctionInput)
                        }
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-md whitespace-nowrap shrink-0"
                      >
                        保存纠正
                      </button>
                    </div>
                  )}

                  {rejectingItemId === item.itemId && (
                    <div className="pt-2 flex items-center gap-2">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="可选：填写拒绝原因（留空将使用默认原因）…"
                        className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleReview(item.itemId, 'reject', rejectReason)
                        }
                        className="px-3 py-1.5 text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-45 rounded-md whitespace-nowrap shrink-0"
                      >
                        确认拒绝
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Shadow 心理假设台账 (R17) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Shadow Mode 心理假设台账（GET /api/dao/psychology/hypotheses · R17）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              仅以会话结束或显式窗口批次触发，每条假设均保留支持证据、反证记录、竞争解释与过期时间，绝不直接驱动角色性格。
            </p>
          </div>
          <button
            type="button"
            disabled={analyzing}
            onClick={handleTriggerShadow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Brain className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{analyzing ? '调度分析中…' : '触发 Shadow 窗口分析'}</span>
          </button>
        </div>

        {hypotheses.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            <ShieldOff className="w-5 h-5 mx-auto mb-2 text-slate-400" aria-hidden="true" />
            <p>暂无 Shadow 心理假设，请先确保对应数据类别已开启「心理推断」授权并触发窗口分析。</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {hypotheses.map((h) => (
              <article key={h.hypothesisId} className="p-5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{h.framework}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono text-slate-700">{h.mode}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono text-slate-500">{h.status}</span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-600">
                    置信度：
                    {typeof h.confidence === 'number'
                      ? h.confidence.toFixed(2)
                      : 'unknown'}
                    {' · '}失效 {formatDateTimeShort(h.expiresAt)}
                  </span>
                </div>

                <p className="text-sm text-slate-800 leading-relaxed">{h.summary}</p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-slate-600 bg-slate-50 rounded-md p-3">
                  <div>
                    <div className="font-medium text-slate-700 mb-0.5">支持证据</div>
                    <div className="font-mono text-[11px]">
                      {h.evidenceRefs.join(', ') || '无'}
                    </div>
                  </div>
                  <div>
                    <div className="font-medium text-slate-700 mb-0.5">反证记录</div>
                    <div className="font-mono text-[11px]">
                      {h.counterEvidenceRefs.join(', ') || '无'}
                    </div>
                  </div>
                  <div>
                    <div className="font-medium text-slate-700 mb-0.5">竞争替代解释</div>
                    <div>{h.alternativeExplanations.join('；') || '无'}</div>
                  </div>
                </div>
              </article>
            ))}
            {hasMoreHypotheses && onLoadMoreHypotheses && (
              <div className="p-3 bg-slate-50/60">
                <button
                  type="button"
                  onClick={() => void onLoadMoreHypotheses()}
                  className="w-full py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                >
                  加载更多 Shadow 心理假设
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};

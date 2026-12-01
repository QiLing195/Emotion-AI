import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Play,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type {
  AgentAccountabilityLedger,
  TaskRecord,
  TaskStatus,
} from '../../services/daoV31Types';
import type { DaoV31Client } from '../../services/daoV31Client';
import {
  ACCOUNTABILITY_PHASE_LABELS,
  RISK_LEVEL_LABELS,
  TASK_ROUTE_LABELS,
  TASK_STATUS_LABELS,
  formatDateTimeShort,
} from './daoLabels';

interface DaoTasksViewProps {
  client: DaoV31Client;
  tasks: TaskRecord[];
  ledger: AgentAccountabilityLedger[];
  milestoneNotice?: string | null;
  hasMoreTasks?: boolean;
  onLoadMoreTasks?: () => Promise<void>;
  hasMoreLedger?: boolean;
  onLoadMoreLedger?: () => Promise<void>;
  consentVersion: number;
  onRefreshAll: () => Promise<void>;
}

const TASK_TEMPLATES = [
  {
    label: '官方 API：创建日程提醒',
    intent: 'calendar.create_reminder',
    targetApp: 'google_calendar',
    inputsText: '{"title":"晚间复盘与早睡提醒","time":"22:30"}',
  },
  {
    label: 'Android 原生：读取睡眠摘要',
    intent: 'health.read_sleep_summary',
    targetApp: 'android_health_connect',
    inputsText: '{"windowDays":3}',
  },
  {
    label: 'Mika 沙箱：打开笔记（需审批）',
    intent: 'app.open_notes',
    targetApp: 'obsidian_mobile',
    inputsText: '{"noteTitle":"今日对话摘要"}',
  },
  {
    label: '超时边界：触发 UNKNOWN_RESULT',
    intent: 'sandbox.unknown_timeout',
    targetApp: 'third_party_demo',
    inputsText: '{"simulateTimeout":true}',
  },
  {
    label: '极高风险：金融转账（强拦截）',
    intent: 'payment.transfer_funds',
    targetApp: 'banking_app',
    inputsText: '{"amount":500,"currency":"CNY"}',
  },
];

export const DaoTasksView: React.FC<DaoTasksViewProps> = ({
  client,
  tasks,
  ledger,
  milestoneNotice,
  hasMoreTasks,
  onLoadMoreTasks,
  hasMoreLedger,
  onLoadMoreLedger,
  consentVersion,
  onRefreshAll,
}) => {
  const [intent, setIntent] = useState(TASK_TEMPLATES[0].intent);
  const [targetApp, setTargetApp] = useState(TASK_TEMPLATES[0].targetApp);
  const [goalId, setGoalId] = useState('goal-daily-rhythm');
  const [inputsText, setInputsText] = useState(TASK_TEMPLATES[0].inputsText);
  const [submitting, setSubmitting] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<TaskStatus | ''>('');
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const handleSubmitTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intent.trim() || submitting) return;
    setNotice(null);

    let parsedInputs: Record<string, string | number | boolean | null> = {};
    try {
      const raw = JSON.parse(inputsText || '{}');
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        parsedInputs = raw;
      } else {
        setNotice({ tone: 'error', text: '任务输入参数必须是合法 JSON 对象。' });
        return;
      }
    } catch {
      setNotice({ tone: 'error', text: '任务输入参数 JSON 格式错误。' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await client.createTask({
        request: {
          intent: intent.trim(),
          targetApp: targetApp.trim() || undefined,
          goalId: goalId.trim() || undefined,
          inputs: parsedInputs,
        },
        expectedConsentVersion: consentVersion,
      });
      if (res.ok) {
        setSelectedTaskId(res.data.contract.taskId);
        setNotice({
          tone: 'info',
          text: `任务 ${res.data.contract.taskId} 已创建：路由 ${TASK_ROUTE_LABELS[res.data.contract.route]} · 状态「${TASK_STATUS_LABELS[res.data.status].label}」。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `创建任务被拒绝（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async (taskId: string) => {
    setBusyTaskId(taskId);
    setNotice(null);
    try {
      const res = await client.approveTask(taskId, {
        expectedConsentVersion: consentVersion,
      });
      if (res.ok) {
        setNotice({
          tone: 'info',
          text: `任务 ${taskId} 审批已提交，当前状态「${TASK_STATUS_LABELS[res.data.status].label}」。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `审批失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleCancel = async (taskId: string) => {
    setBusyTaskId(taskId);
    setNotice(null);
    try {
      const res = await client.cancelTask(taskId, {
        expectedConsentVersion: consentVersion,
        reason: '用户在 Web 控制台手动终止任务',
      });
      if (res.ok) {
        setNotice({
          tone: 'info',
          text: `任务 ${taskId} 已取消，责任账本已留痕。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `取消失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setBusyTaskId(null);
    }
  };

  const filteredTasks = useMemo(() => {
    if (!statusFilter) return tasks;
    return tasks.filter((t) => t.status === statusFilter);
  }, [tasks, statusFilter]);

  const filteredLedger = useMemo(() => {
    if (!selectedTaskId) return ledger;
    return ledger.filter((entry) => entry.taskId === selectedTaskId);
  }, [ledger, selectedTaskId]);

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

      {/* 上半区：任务提交表单 + 任务契约队列 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 提交任务表单 */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              提交任务契约（POST /api/dao/tasks）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              路由遵循优先级：官方 API → Android 原生桥接 → Mika 沙箱。撤权后相关任务将自动阻断，critical 风险强制拒绝。
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TASK_TEMPLATES.map((tpl) => (
              <button
                key={tpl.intent}
                type="button"
                onClick={() => {
                  setIntent(tpl.intent);
                  setTargetApp(tpl.targetApp);
                  setInputsText(tpl.inputsText);
                }}
                className="px-2.5 py-1 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {tpl.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmitTask} className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-600 mb-1">任务意图（intent）</label>
              <input
                type="text"
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md bg-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-600 mb-1">目标应用（targetApp）</label>
                <input
                  type="text"
                  value={targetApp}
                  onChange={(e) => setTargetApp(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">所属目标（goalId）</label>
                <input
                  type="text"
                  value={goalId}
                  onChange={(e) => setGoalId(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-600 mb-1">结构化输入（inputs JSON）</label>
              <textarea
                rows={3}
                value={inputsText}
                onChange={(e) => setInputsText(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md bg-white resize-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !intent.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-md transition-colors"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{submitting ? '派发中…' : '创建并路由任务'}</span>
            </button>
          </form>
        </section>

        {/* 任务契约与生命周期表 */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                MikaTaskContract 任务队列（GET /api/dao/tasks）
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                含风险等级、数据作用域白名单、幂等键与人工审批门禁。
              </p>
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as TaskStatus | '')}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">全部状态</option>
              {(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((st) => (
                <option key={st} value={st}>
                  {TASK_STATUS_LABELS[st].label}
                </option>
              ))}
            </select>
          </div>

          {filteredTasks.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              当前筛选条件下暂无任务记录。
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredTasks.map((task) => {
                const { contract } = task;
                const stMeta = TASK_STATUS_LABELS[task.status];
                const riskMeta = RISK_LEVEL_LABELS[contract.riskLevel];
                const isBusy = busyTaskId === contract.taskId;
                const canApprove = task.status === 'WAITING_APPROVAL';
                const canCancel = ![
                  'COMPLETED',
                  'CANCELLED',
                  'FAILED',
                  'BLOCKED',
                  'EXPIRED',
                ].includes(task.status);

                return (
                  <article key={contract.taskId} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedTaskId(
                              selectedTaskId === contract.taskId ? '' : contract.taskId
                            )
                          }
                          className="font-mono font-semibold text-slate-900 hover:text-blue-600"
                        >
                          {contract.intent}
                        </button>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className={`font-medium ${stMeta.color}`}>{stMeta.label}</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className={riskMeta.color}>{riskMeta.label}</span>
                      </div>
                      <span className="font-mono tabular-nums text-slate-400">
                        {formatDateTimeShort(task.updatedAt)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 bg-slate-50 rounded p-2.5">
                      <div>taskId: {contract.taskId}</div>
                      <div>route: {TASK_ROUTE_LABELS[contract.route]}</div>
                      <div>apps: {contract.targetApps.join(', ') || '—'}</div>
                      <div>actions: {contract.allowedActions.join(', ') || '—'}</div>
                      <div>idemKey: {contract.execution.idempotencyKey}</div>
                      <div>consentVersion: v{contract.consentVersion} · attempt #{task.attempt}</div>
                    </div>

                    {task.status === 'UNKNOWN_RESULT' && (
                      <div className="bg-rose-50 rounded-md p-2.5 text-rose-800 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          执行超时或回执丢失（UNKNOWN_RESULT）：系统严格禁止盲目自动重试，请人工核对目标应用实际状态后再决定取消或另建幂等任务。
                        </span>
                      </div>
                    )}

                    {task.status === 'BLOCKED' && (
                      <div className="bg-rose-50 rounded-md p-2.5 text-rose-800 flex items-start gap-2">
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          任务已被权限或风险策略拦截（critical 级动作或相关数据授权已撤销）。
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedTaskId(
                            selectedTaskId === contract.taskId ? '' : contract.taskId
                          )
                        }
                        className="text-blue-700 hover:underline whitespace-nowrap shrink-0"
                      >
                        {selectedTaskId === contract.taskId
                          ? '显示全部责任账本'
                          : '筛选该任务责任账本'}
                      </button>

                      <div className="flex items-center gap-2">
                        {canApprove && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApprove(contract.taskId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>审批通过</span>
                          </button>
                        )}
                        {canCancel && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleCancel(contract.taskId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 disabled:opacity-45 rounded whitespace-nowrap shrink-0"
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>取消任务</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
              {hasMoreTasks && onLoadMoreTasks && (
                <div className="p-3 bg-slate-50/60">
                  <button
                    type="button"
                    onClick={() => void onLoadMoreTasks()}
                    className="w-full py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                  >
                    加载更多任务
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* R25 Agent 责任账本 */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                R25 Agent 责任账本（GET /api/dao/orchestrator/ledger）
              </h2>
              <p className="text-xs text-slate-500">
                全链路追踪 proposed → dispatched → executed → reviewed → accepted 责任主体与验收条件。
              </p>
            </div>
          </div>
          {selectedTaskId && (
            <button
              type="button"
              onClick={() => setSelectedTaskId('')}
              className="px-2.5 py-1 text-xs text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap shrink-0"
            >
              清除筛选（{selectedTaskId}）
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600">
                <th className="py-2.5 px-4 font-medium">序号 / 阶段</th>
                <th className="py-2.5 px-3 font-medium">任务 / 目标</th>
                <th className="py-2.5 px-3 font-medium">责任链（提案 → 派发 → 执行 → 审查 → 验收）</th>
                <th className="py-2.5 px-3 font-medium">验收条件与证据</th>
                <th className="py-2.5 px-4 font-medium text-right">终态 / 时间</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredLedger.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    暂无责任账本记录。
                  </td>
                </tr>
              ) : (
                filteredLedger.map((entry) => {
                  const chain = [
                    entry.proposedBy,
                    entry.dispatchedBy,
                    entry.executedBy,
                    entry.reviewedBy,
                    entry.acceptedBy,
                  ]
                    .filter(Boolean)
                    .join(' → ');
                  const outcomeMeta = entry.finalOutcome
                    ? TASK_STATUS_LABELS[entry.finalOutcome]
                    : null;

                  return (
                    <tr key={entry.entryId} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-medium text-slate-900">
                          #{entry.sequence} · {ACCOUNTABILITY_PHASE_LABELS[entry.phase]}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400">
                          consent v{entry.consentVersion}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono">
                        <div className="text-slate-900">{entry.taskId}</div>
                        <div className="text-[11px] text-slate-500">{entry.goalId}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700">{chain}</td>
                      <td className="py-3 px-3 text-slate-600">
                        <div>{entry.acceptanceCriteria.join('；') || '—'}</div>
                        {entry.evidenceRefs.length > 0 && (
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                            证据：{entry.evidenceRefs.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {outcomeMeta ? (
                          <div className={`font-medium ${outcomeMeta.color}`}>
                            {outcomeMeta.label}
                          </div>
                        ) : (
                          <div className="text-slate-400">流转中</div>
                        )}
                        <div className="text-[11px] font-mono tabular-nums text-slate-400">
                          {formatDateTimeShort(entry.occurredAt)}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {hasMoreLedger && onLoadMoreLedger && (
          <div className="p-3 border-t border-slate-200 bg-slate-50/60">
            <button
              type="button"
              onClick={() => void onLoadMoreLedger()}
              className="w-full py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
            >
              加载更多责任账本记录
            </button>
          </div>
        )}
      </section>
    </div>
  );
};

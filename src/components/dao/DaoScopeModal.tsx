import React, { useState } from 'react';
import { Activity, CheckCircle2, Play, RefreshCw, Server, X } from 'lucide-react';
import {
  DAO_CONTRACT_VERSION,
  DAO_PROJECTION_VERSION,
  type DaoHealth,
} from '../../services/daoV31Types';
import type { DaoConnectionConfig } from '../../services/daoClientCache';
import type { M1SmokeReport } from '../../services/daoM1Smoke';

interface DaoScopeModalProps {
  open: boolean;
  config: DaoConnectionConfig;
  health: DaoHealth | null;
  healthError: string | null;
  streamState: 'connecting' | 'open' | 'closed' | 'error';
  lastEventId: string | null;
  consentVersion: number;
  onClose: () => void;
  onApplyConfig: (next: DaoConnectionConfig) => void;
  onCheckHealth: () => Promise<void>;
  onRunSmokeCheck: () => Promise<M1SmokeReport>;
  onReconnectStream: () => void;
}

export const DaoScopeModal: React.FC<DaoScopeModalProps> = ({
  open,
  config,
  health,
  healthError,
  streamState,
  lastEventId,
  consentVersion,
  onClose,
  onApplyConfig,
  onCheckHealth,
  onRunSmokeCheck,
  onReconnectStream,
}) => {
  const [draft, setDraft] = useState<DaoConnectionConfig>(config);
  const [checking, setChecking] = useState(false);
  const [runningSmoke, setRunningSmoke] = useState(false);
  const [smokeReport, setSmokeReport] = useState<M1SmokeReport | null>(null);

  React.useEffect(() => {
    if (open) {
      setDraft(config);
    }
  }, [open, config]);

  if (!open) return null;

  const streamLabel =
    streamState === 'open'
      ? { text: '已连接', cls: 'text-emerald-700' }
      : streamState === 'connecting'
        ? { text: '连接中', cls: 'text-amber-700' }
        : streamState === 'error'
          ? { text: '异常中断', cls: 'text-rose-700' }
          : { text: '已关闭', cls: 'text-slate-500' };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onApplyConfig({
      ...draft,
      baseUrl: draft.baseUrl.trim().replace(/\/+$/, ''),
      bearerToken:
        draft.mode === 'sandbox'
          ? draft.bearerToken.trim() || 'dao-dev-session-token'
          : draft.bearerToken.trim(),
      characterId: draft.characterId.trim() || 'local-character',
      sessionId: draft.sessionId.trim() || 'local-session',
    });
    onClose();
  };

  const applyM1LocalPreset = () => {
    setDraft((prev) => ({
      ...prev,
      mode: 'live',
      baseUrl: '',
      env: 'prod',
      characterId: 'local-character',
      sessionId: 'local-session',
    }));
  };

  const handleHealthClick = async () => {
    setChecking(true);
    try {
      await onCheckHealth();
    } finally {
      setChecking(false);
    }
  };

  const handleRunSmoke = async () => {
    setRunningSmoke(true);
    try {
      const report = await onRunSmokeCheck();
      setSmokeReport(report);
    } finally {
      setRunningSmoke(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="连接与请求作用域配置"
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-lg">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              后端连接与请求作用域
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              契约版本 <span className="font-mono">{DAO_CONTRACT_VERSION}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              投影版本 <span className="font-mono">{DAO_PROJECTION_VERSION}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              当前授权版本 <span className="font-mono tabular-nums">v{consentVersion}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭配置窗口"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          {/* 传输模式切换 */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">
              数据通道模式
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, mode: 'sandbox' }))}
                className={`text-left px-3.5 py-3 rounded-md border transition-colors ${
                  draft.mode === 'sandbox'
                    ? 'border-blue-600 bg-blue-50/50 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <div className="text-sm font-medium text-slate-900">
                  契约联调沙箱
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  前端本地按 M0 OpenAPI 3.1.0 契约模拟全部 26 个接口与双通道 SSE，供后端合入前联调演示。
                </p>
              </button>
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, mode: 'live' }))}
                className={`text-left px-3.5 py-3 rounded-md border transition-colors ${
                  draft.mode === 'live'
                    ? 'border-blue-600 bg-blue-50/50 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <div className="text-sm font-medium text-slate-900">
                  直连后端 /api/dao
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  发送真实 fetch 与 fetch-SSE 请求至 Personal AI Server（同源或腾讯云 4C8G 服务地址）。
                </p>
              </button>
            </div>
          </div>

          {/* 连接地址与会话令牌 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="dao-base-url"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                服务基地址（留空表示同源）
              </label>
              <input
                id="dao-base-url"
                type="text"
                value={draft.baseUrl}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, baseUrl: e.target.value }))
                }
                placeholder="例如 https://your-server.example.com"
                disabled={draft.mode === 'sandbox'}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="dao-bearer"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                短期会话令牌（仅存内存，不落盘）
              </label>
              <input
                id="dao-bearer"
                type="password"
                value={draft.bearerToken}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, bearerToken: e.target.value }))
                }
                placeholder="粘贴 sessionAuth.ts 签发的短期 Bearer 令牌"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {/* 作用域头字段 */}
          <div className="pt-4 border-t border-slate-200">
            <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
              <p className="text-xs font-medium text-slate-700">
                请求作用域头（X-Dao-Env / X-Dao-Character-Id / X-Dao-Session-Id）
              </p>
              <button
                type="button"
                onClick={applyM1LocalPreset}
                className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors whitespace-nowrap shrink-0"
              >
                填入 M1 本地联调默认作用域
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="dao-env"
                  className="block text-xs text-slate-500 mb-1"
                >
                  环境隔离（X-Dao-Env）
                </label>
                <select
                  id="dao-env"
                  value={draft.env}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      env: e.target.value === 'exp' ? 'exp' : 'prod',
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:border-blue-600"
                >
                  <option value="prod">prod（生产作用域）</option>
                  <option value="exp">exp（实验作用域）</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="dao-character"
                  className="block text-xs text-slate-500 mb-1"
                >
                  角色标识（Character-Id）
                </label>
                <input
                  id="dao-character"
                  type="text"
                  value={draft.characterId}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, characterId: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="dao-session"
                  className="block text-xs text-slate-500 mb-1"
                >
                  会话标识（Session-Id）
                </label>
                <input
                  id="dao-session"
                  type="text"
                  value={draft.sessionId}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, sessionId: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
          </div>

          {/* 实时健康检查与运行流诊断 */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <Server className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>服务端健康核验（GET /api/dao/health）与运行流 SSE</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleHealthClick}
                  disabled={checking}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{checking ? '检测中…' : '检测健康状态'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleRunSmoke}
                  disabled={runningSmoke}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{runningSmoke ? '全量自检中…' : '一键 V3.1 联通自检 (M1–M5)'}</span>
                </button>
                <button
                  type="button"
                  onClick={onReconnectStream}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>重连运行流</span>
                </button>
              </div>
            </div>

            <div className="bg-slate-50 rounded-md p-3.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                <span>
                  SSE 通道：<strong className={streamLabel.cls}>{streamLabel.text}</strong>
                </span>
                <span>
                  Last-Event-ID：<span className="font-mono text-slate-900">{lastEventId || '—'}</span>
                </span>
                <span>
                  当前通道：<span className="font-mono text-slate-900">{config.mode === 'live' ? '直连 /api/dao' : '契约联调沙箱'}</span>
                </span>
              </div>

              {health ? (
                <div className="pt-2 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono tabular-nums text-slate-700">
                  <div>journalMode: {health.sqlite.journalMode}</div>
                  <div>foreignKeys: {String(health.sqlite.foreignKeys)}</div>
                  <div>fts5: {String(health.sqlite.fts5)}</div>
                  <div>busyTimeout: {health.sqlite.busyTimeoutMs}ms</div>
                  <div>schemaVersion: {health.sqlite.schemaVersion}</div>
                  <div className="text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>v{health.contractVersion}</span>
                  </div>
                </div>
              ) : healthError ? (
                <p className="text-rose-700 pt-1">{healthError}</p>
              ) : (
                <p className="text-slate-500 pt-1">尚未读取健康快照。</p>
              )}

              {smokeReport && (
                <div className="pt-2.5 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span
                      className={
                        smokeReport.passed
                          ? 'font-medium text-emerald-700'
                          : 'font-medium text-rose-700'
                      }
                    >
                      {smokeReport.passed
                        ? 'V3.1 全链路联通自检通过（M1–M5）'
                        : 'V3.1 联通自检存在失败步骤'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      共 {smokeReport.steps.length} 步 · {smokeReport.totalDurationMs}ms
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200">
                    {smokeReport.steps.map((step) => (
                      <div
                        key={step.id}
                        className="py-1.5 flex items-start justify-between gap-3 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800">
                            {step.label}{' '}
                            <span className="font-mono font-normal text-slate-400">
                              ({step.endpoint})
                            </span>
                          </div>
                          <div className="text-slate-600 font-mono truncate">
                            {step.detail}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <span
                            className={
                              step.status === 'passed'
                                ? 'text-emerald-700 font-sans font-medium'
                                : 'text-rose-700 font-sans font-medium'
                            }
                          >
                            {step.status === 'passed' ? '通过' : '失败'}
                          </span>{' '}
                          <span className="text-slate-400">{step.durationMs}ms</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              保存并重连作用域
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

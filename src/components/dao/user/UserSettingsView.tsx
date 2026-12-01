import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Loader2,
  LogIn,
  LogOut,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type { AppSettings } from '../../SettingsView';
import type { DaoConnectionConfig } from '../../../services/daoClientCache';
import type { AffinityThemeTokens } from './affinityTheme';

interface UserSettingsViewProps {
  appSettings: AppSettings;
  onChangeAppSettings: (next: AppSettings) => void;
  connectionConfig: DaoConnectionConfig;
  streamState: 'connecting' | 'open' | 'closed' | 'error';
  onApplyConnectionConfig: (next: DaoConnectionConfig) => void;
  affinityTheme: AffinityThemeTokens;
  cloudUser: User | null;
  authReady: boolean;
  isAuthBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

export const UserSettingsView: React.FC<UserSettingsViewProps> = ({
  appSettings,
  onChangeAppSettings,
  connectionConfig,
  streamState,
  onApplyConnectionConfig,
  affinityTheme,
  cloudUser,
  authReady,
  isAuthBusy,
  onSignIn,
  onSignOut,
}) => {
  const [draft, setDraft] = useState<DaoConnectionConfig>(connectionConfig);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [isTestingModel, setIsTestingModel] = useState(false);
  const [modelTestResult, setModelTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    setDraft(connectionConfig);
  }, [connectionConfig]);

  const handleTestModel = async () => {
    setIsTestingModel(true);
    setModelTestResult(null);
    try {
      const response = await fetch('/api/deepseek/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: appSettings.deepseekModel }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        model?: string;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        setModelTestResult({
          ok: false,
          message: payload.error || '模型连接检测未通过，请确认服务端密钥已配置。',
        });
        return;
      }
      setModelTestResult({
        ok: true,
        message: `模型连接正常（当前使用 ${payload.model ?? appSettings.deepseekModel}）。`,
      });
    } catch {
      setModelTestResult({
        ok: false,
        message: '未能连接到服务端，请稍后重试。',
      });
    } finally {
      setIsTestingModel(false);
    }
  };

  const handleSaveConnection = (e: React.FormEvent) => {
    e.preventDefault();
    onApplyConnectionConfig({
      ...draft,
      env: 'prod',
      baseUrl: draft.baseUrl.trim().replace(/\/+$/, ''),
      bearerToken:
        draft.mode === 'sandbox'
          ? draft.bearerToken.trim() || 'dao-dev-session-token'
          : draft.bearerToken.trim(),
      characterId: draft.characterId.trim() || 'local-character',
      sessionId: draft.sessionId.trim() || 'local-session',
    });
    setSavedNotice(
      draft.mode === 'live'
        ? '已更新个人服务器连接设置。'
        : '已切换为本地体验模式。'
    );
  };

  const connectionStatusText =
    connectionConfig.mode === 'sandbox'
      ? '本地体验模式'
      : streamState === 'open'
        ? '个人服务器已连接'
        : streamState === 'connecting'
          ? '正在连接个人服务器…'
          : streamState === 'error'
            ? '连接中断，请检查地址或访问令牌'
            : '尚未连接';

  const connectionStatusTone =
    connectionConfig.mode === 'sandbox'
      ? affinityTheme.textSecondary
      : streamState === 'open'
        ? affinityTheme.statusSuccessText
        : streamState === 'error'
          ? affinityTheme.statusErrorText
          : affinityTheme.textMuted;

  const inputClassName = `w-full px-3.5 py-2.5 text-xs ${affinityTheme.inputText} ${affinityTheme.inputPlaceholder} ${affinityTheme.inputBg} ${affinityTheme.inputFocusBg} border ${affinityTheme.inputBorder} ${affinityTheme.inputFocusBorder} rounded-lg focus:outline-none transition-colors`;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* 1. 基本模型配置 */}
      <section
        className={`${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl p-6 space-y-5 transition-colors duration-500`}
      >
        <div
          className={`pb-4 border-b ${affinityTheme.cardDivider} flex items-start gap-3`}
        >
          <span
            className={`w-9 h-9 rounded-lg ${affinityTheme.iconBadgeActive} flex items-center justify-center shrink-0 mt-0.5 transition-colors duration-500`}
          >
            <Cpu className="w-4 h-4" aria-hidden="true" />
          </span>
          <div>
            <h2
              className={`font-serif text-base font-semibold ${affinityTheme.textPrimary}`}
            >
              模型配置
            </h2>
            <p className={`text-xs ${affinityTheme.textMuted} mt-0.5`}>
              选择日常陪伴偏好的语言模型，密钥由个人服务器托管，无需在浏览器填写。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {(
            [
              {
                id: 'deepseek-chat',
                title: '轻柔陪伴',
                subtitle: 'deepseek-chat',
                desc: '回应轻快自然，适合日常聊天、情绪倾诉与轻松陪伴。',
              },
              {
                id: 'deepseek-reasoner',
                title: '细腻深谈',
                subtitle: 'deepseek-reasoner',
                desc: '思考更充分深入，适合深夜长谈与复杂心事梳理。',
              },
            ] as const
          ).map((item) => {
            const active = appSettings.deepseekModel === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChangeAppSettings({ ...appSettings, deepseekModel: item.id });
                  setModelTestResult(null);
                }}
                className={`text-left p-4 rounded-xl transition-colors ${
                  active
                    ? `${affinityTheme.selectedSurface} ${affinityTheme.selectedRing}`
                    : `${affinityTheme.subtleSurface} ${affinityTheme.subtleSurfaceHover}`
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div
                      className={`font-serif text-sm font-semibold ${affinityTheme.textPrimary}`}
                    >
                      {item.title}
                    </div>
                    <div
                      className={`text-[11px] font-mono ${affinityTheme.textMuted} mt-0.5`}
                    >
                      {item.subtitle}
                    </div>
                  </div>
                  {active && (
                    <CheckCircle2
                      className={`w-4 h-4 ${affinityTheme.accentText} shrink-0`}
                      aria-hidden="true"
                    />
                  )}
                </div>
                <p
                  className={`text-xs ${affinityTheme.textSecondary} mt-2.5 leading-relaxed`}
                >
                  {item.desc}
                </p>
              </button>
            );
          })}
        </div>

        <div
          className={`pt-4 border-t ${affinityTheme.cardDivider} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
        >
          <div
            className={`text-xs ${affinityTheme.textMuted} flex items-center gap-1.5`}
          >
            <ShieldCheck
              className={`w-4 h-4 ${affinityTheme.accentText} shrink-0`}
              aria-hidden="true"
            />
            <span>模型密钥由个人服务器安全保管，不会暴露在前端页面中。</span>
          </div>
          <button
            type="button"
            onClick={() => void handleTestModel()}
            disabled={isTestingModel}
            className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium ${affinityTheme.primaryButton} disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0`}
          >
            {isTestingModel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isTestingModel ? '检测中…' : '测试模型连接'}</span>
          </button>
        </div>

        {modelTestResult && (
          <div
            role={modelTestResult.ok ? 'status' : 'alert'}
            className={`px-4 py-2.5 text-xs rounded-lg ${
              modelTestResult.ok
                ? affinityTheme.statusSuccessBox
                : affinityTheme.statusErrorBox
            }`}
          >
            {modelTestResult.message}
          </div>
        )}
      </section>

      {/* 2. 个人服务连接 */}
      <section
        className={`${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl p-6 transition-colors duration-500`}
      >
        <form onSubmit={handleSaveConnection} className="space-y-5">
          <div
            className={`pb-4 border-b ${affinityTheme.cardDivider} flex items-start justify-between gap-3 flex-wrap`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`w-9 h-9 rounded-lg ${affinityTheme.iconBadgeMuted} flex items-center justify-center shrink-0 mt-0.5`}
              >
                <Server className="w-4 h-4" aria-hidden="true" />
              </span>
              <div>
                <h2
                  className={`font-serif text-base font-semibold ${affinityTheme.textPrimary}`}
                >
                  个人服务连接
                </h2>
                <p className={`text-xs ${affinityTheme.textMuted} mt-0.5`}>
                  选择本地体验，或连接部署在自己服务器上的道·AI 个人服务。
                </p>
              </div>
            </div>
            <span className={`text-xs font-medium ${connectionStatusTone}`}>
              {connectionStatusText}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => setDraft((prev) => ({ ...prev, mode: 'sandbox' }))}
              className={`text-left p-4 rounded-xl transition-colors ${
                draft.mode === 'sandbox'
                  ? `${affinityTheme.selectedSurface} ${affinityTheme.selectedRing}`
                  : `${affinityTheme.subtleSurface} ${affinityTheme.subtleSurfaceHover}`
              }`}
            >
              <div
                className={`font-serif text-sm font-semibold ${affinityTheme.textPrimary}`}
              >
                本地体验
              </div>
              <p
                className={`text-xs ${affinityTheme.textSecondary} mt-1 leading-relaxed`}
              >
                无需服务器即可直接体验情感陪伴对话与权限设置。
              </p>
            </button>

            <button
              type="button"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  mode: 'live',
                  characterId: prev.characterId || 'local-character',
                  sessionId: prev.sessionId || 'local-session',
                }))
              }
              className={`text-left p-4 rounded-xl transition-colors ${
                draft.mode === 'live'
                  ? `${affinityTheme.selectedSurface} ${affinityTheme.selectedRing}`
                  : `${affinityTheme.subtleSurface} ${affinityTheme.subtleSurfaceHover}`
              }`}
            >
              <div
                className={`font-serif text-sm font-semibold ${affinityTheme.textPrimary}`}
              >
                连接个人服务器
              </div>
              <p
                className={`text-xs ${affinityTheme.textSecondary} mt-1 leading-relaxed`}
              >
                连接你的云端个人服务，与手机端共享记忆与授权。
              </p>
            </button>
          </div>

          {draft.mode === 'live' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="user-server-url"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  服务器地址（当前域名打开可留空）
                </label>
                <input
                  id="user-server-url"
                  type="text"
                  value={draft.baseUrl}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, baseUrl: e.target.value }))
                  }
                  placeholder="https://dao.example.com"
                  className={inputClassName}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="user-server-token"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  访问令牌（仅保存在当前会话内存）
                </label>
                <input
                  id="user-server-token"
                  type="password"
                  value={draft.bearerToken}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, bearerToken: e.target.value }))
                  }
                  placeholder="粘贴服务端签发的短期访问令牌"
                  className={inputClassName}
                />
              </div>
            </div>
          )}

          {savedNotice && (
            <p role="status" className={`text-xs ${affinityTheme.accentText}`}>
              {savedNotice}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              className={`px-5 py-2.5 text-xs font-medium ${affinityTheme.primaryButton} rounded-lg transition-colors whitespace-nowrap shrink-0`}
            >
              保存连接设置
            </button>
          </div>
        </form>
      </section>

      {/* 3. 云端账号同步（可选） */}
      <section
        className={`${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl p-6 transition-colors duration-500`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span
              className={`w-9 h-9 rounded-lg ${affinityTheme.iconBadgeMuted} flex items-center justify-center shrink-0 mt-0.5`}
            >
              <Cloud className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="space-y-0.5">
              <h2
                className={`font-serif text-sm font-semibold ${affinityTheme.textPrimary}`}
              >
                账号同步
              </h2>
              <p className={`text-xs ${affinityTheme.textMuted}`}>
                {cloudUser
                  ? `已登录：${cloudUser.displayName || cloudUser.email || '已登录用户'}`
                  : '可选登录 Google 账号，用于跨设备同步你的个人偏好。'}
              </p>
            </div>
          </div>

          {cloudUser ? (
            <button
              type="button"
              onClick={onSignOut}
              disabled={isAuthBusy}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium ${affinityTheme.secondaryButton} disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0`}
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>退出登录</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={isAuthBusy || !authReady}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium ${affinityTheme.secondaryButton} disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0`}
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAuthBusy ? '登录中…' : '使用 Google 账号登录'}</span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
};

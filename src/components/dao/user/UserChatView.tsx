import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  MessageSquarePlus,
  RotateCcw,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import type { ChatPersonaProfile } from '../../../data/personaProfiles';
import {
  clearClientCacheKey,
  readClientCache,
  writeClientCache,
} from '../../../services/daoClientCache';
import {
  generateIdempotencyKey,
  type DaoV31Client,
} from '../../../services/daoV31Client';
import {
  getStageSalutation,
  getStageStarterPrompts,
  resolveAffinityStage,
  type AffinityStageInfo,
  type AffinityThemeTokens,
} from './affinityTheme';
import {
  PersonaAvatar,
  getBannerSrcForKind,
  getPersonaSceneForStage,
} from './personaVisuals';

interface UserChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  safetyAdjusted?: boolean;
  error?: string;
  retryPayload?: {
    message: string;
    idempotencyKey: string;
  };
}

interface UserChatViewProps {
  client: DaoV31Client;
  persona: ChatPersonaProfile;
  personas: ChatPersonaProfile[];
  onSelectPersona: (id: string) => void;
  consentVersion: number;
  scopeKey: string;
  affinityStage: AffinityStageInfo;
  affinityTheme: AffinityThemeTokens;
  getPersonaAffinityScore: (personaId: string) => number;
  onRecordAffinityTurn: (
    personaId: string,
    userText: string,
    safetyReplaced: boolean
  ) => { upgradedTo: AffinityStageInfo | null };
  onOpenCharacterSettings: () => void;
  onRefreshAll: () => Promise<void>;
}

function formatHourMinute(iso: string): string {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export const UserChatView: React.FC<UserChatViewProps> = ({
  client,
  persona,
  personas,
  onSelectPersona,
  consentVersion,
  scopeKey,
  affinityStage,
  affinityTheme,
  getPersonaAffinityScore,
  onRecordAffinityTurn,
  onOpenCharacterSettings,
  onRefreshAll,
}) => {
  const [messages, setMessages] = useState<UserChatMessage[]>([
    {
      id: `greeting-${persona.id}`,
      role: 'assistant',
      text: persona.greeting,
      createdAt: new Date().toISOString(),
    },
  ]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [startingFresh, setStartingFresh] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [bannerFailed, setBannerFailed] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastPersonaIdRef = useRef<string>(persona.id);

  const draftCacheKey = `user_chat_draft_${scopeKey}`;
  const salutation = getStageSalutation(affinityStage.stageId);
  const starterPrompts = getStageStarterPrompts(affinityStage.stageId);
  const sceneLabel = getPersonaSceneForStage(persona.id, affinityStage.stageId);
  const bannerSrc = getBannerSrcForKind(affinityTheme.bannerKind);

  useEffect(() => {
    setBannerFailed(false);
  }, [bannerSrc]);

  useEffect(() => {
    if (lastPersonaIdRef.current !== persona.id) {
      lastPersonaIdRef.current = persona.id;
      setNotice(null);
      setMessages((prev) => {
        if (prev.length <= 1 && prev[0]?.role === 'assistant') {
          return [
            {
              id: `greeting-${persona.id}-${Date.now()}`,
              role: 'assistant',
              text: persona.greeting,
              createdAt: new Date().toISOString(),
            },
          ];
        }
        return prev;
      });
    }
  }, [persona.id, persona.greeting]);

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
  }, [messages]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const sendMessage = async (rawText: string, reuseIdempotencyKey?: string) => {
    const text = rawText.trim();
    if (!text || sending) return;

    const idemKey = reuseIdempotencyKey || generateIdempotencyKey('chat');
    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now() + 1}`;
    const now = new Date().toISOString();

    setSending(true);
    setNotice(null);

    if (!reuseIdempotencyKey) {
      setDraft('');
      void clearClientCacheKey(draftCacheKey);
      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', text, createdAt: now },
        { id: assistantMsgId, role: 'assistant', text: '', createdAt: now },
      ]);
    } else {
      setMessages((prev) => [
        ...prev,
        { id: assistantMsgId, role: 'assistant', text: '', createdAt: now },
      ]);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    let turnHadError = false;
    let turnSafetyReplaced = false;

    try {
      await client.chatReply(
        {
          turnType: 'message',
          message: text,
          expectedConsentVersion: consentVersion,
        },
        {
          onDelta: (frame) => {
            setMessages((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId && !item.safetyAdjusted
                  ? { ...item, text: item.text + frame.data.text }
                  : item
              )
            );
          },
          onSafetyReplaced: (frame) => {
            turnSafetyReplaced = true;
            setMessages((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId
                  ? {
                      ...item,
                      text: frame.data.replacement,
                      safetyAdjusted: true,
                    }
                  : item
              )
            );
          },
          onError: (frame) => {
            turnHadError = true;
            setMessages((prev) =>
              prev.map((item) =>
                item.id === assistantMsgId
                  ? {
                      ...item,
                      error: frame.data.message || '消息暂时未能送达，请稍后重试。',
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

      if (!turnHadError) {
        const { upgradedTo } = onRecordAffinityTurn(
          persona.id,
          text,
          turnSafetyReplaced
        );
        if (upgradedTo) {
          setNotice(
            `与 ${persona.name} 的默契悄然迈入「${upgradedTo.label}」，界面氛围已随之轻轻升温。`
          );
        }
      }

      await onRefreshAll();
    } catch {
      setMessages((prev) =>
        prev.map((item) =>
          item.id === assistantMsgId
            ? {
                ...item,
                error: '连接中断，请检查服务设置后重试。',
                retryPayload: { message: text, idempotencyKey: idemKey },
              }
            : item
        )
      );
    } finally {
      setSending(false);
    }
  };

  const handleStartFreshConversation = async () => {
    if (sending || startingFresh) return;
    setStartingFresh(true);
    setNotice(null);
    try {
      if (messages.length > 1) {
        await client.chatReply(
          {
            turnType: 'session_end',
            expectedConsentVersion: consentVersion,
          },
          {
            onError: () => {
              // 静默开启新对话
            },
          }
        );
      }
      setMessages([
        {
          id: `greeting-${persona.id}-${Date.now()}`,
          role: 'assistant',
          text: persona.greeting,
          createdAt: new Date().toISOString(),
        },
      ]);
      await onRefreshAll();
      setNotice('已为你开启一段新的对话。');
    } finally {
      setStartingFresh(false);
    }
  };

  const isFreshConversation = messages.length <= 1 && !sending;

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {notice && (
        <div
          role="status"
          className={`${affinityTheme.noticeBar} border rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-3 transition-colors duration-500`}
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className={`${affinityTheme.noticeDismiss} transition-colors whitespace-nowrap shrink-0`}
          >
            关闭
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* 左侧：情感陪伴主对话区 */}
        <section
          className={`lg:col-span-8 ${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl flex flex-col h-[calc(100vh-8.5rem)] min-h-[580px] overflow-hidden transition-colors duration-500`}
        >
          {/* 对话顶栏 */}
          <div
            className={`px-6 py-4 border-b ${affinityTheme.cardDivider} flex items-center justify-between gap-4 transition-colors duration-500`}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <PersonaAvatar
                personaId={persona.id}
                name={persona.name}
                className={`w-11 h-11 ${affinityTheme.portraitRing}`}
                imageFilterClassName={affinityTheme.portraitFilter}
                isDarkTheme={affinityTheme.isDark}
              />
              <div className="min-w-0">
                <div className="flex items-baseline gap-2.5">
                  <h2
                    className={`font-serif text-base font-semibold ${affinityTheme.textPrimary} tracking-wide truncate`}
                  >
                    {persona.name}
                  </h2>
                  <span
                    className={`text-xs ${affinityTheme.accentText} truncate hidden sm:inline`}
                  >
                    {affinityStage.label}
                  </span>
                </div>
                <p
                  className={`text-xs ${affinityTheme.textMuted} truncate mt-0.5`}
                >
                  {persona.roleTitle}
                  <span aria-hidden="true" className="mx-1.5 opacity-60">
                    ·
                  </span>
                  <span>{sceneLabel}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenCharacterSettings}
                className={`lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium ${affinityTheme.secondaryButton} rounded-lg transition-colors whitespace-nowrap shrink-0`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>角色设定</span>
              </button>
              <button
                type="button"
                onClick={() => void handleStartFreshConversation()}
                disabled={sending || startingFresh}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium ${affinityTheme.secondaryButton} disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0`}
              >
                <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{startingFresh ? '准备中…' : '开启新对话'}</span>
              </button>
            </div>
          </div>

          {/* 移动端精简关系进度条 */}
          <div
            className={`lg:hidden px-6 py-2.5 border-b ${affinityTheme.cardDivider} flex items-center gap-3`}
          >
            <span
              className={`font-serif text-xs font-medium ${affinityTheme.accentText} whitespace-nowrap shrink-0`}
            >
              {affinityStage.label}
            </span>
            <div
              className={`flex-1 h-1.5 ${affinityTheme.progressTrack} rounded-full overflow-hidden`}
              aria-label={`当前关系阶段 ${affinityStage.label}`}
            >
              <div
                className={`h-full ${affinityTheme.progressFill} rounded-full transition-all duration-500`}
                style={{
                  width: `${Math.max(8, affinityStage.overallProgress)}%`,
                }}
              />
            </div>
            <span
              className={`text-[11px] ${affinityTheme.textMuted} whitespace-nowrap shrink-0`}
            >
              {affinityStage.nextStageLabel
                ? `向「${affinityStage.nextStageLabel}」靠近`
                : '相伴如常'}
            </span>
          </div>

          {/* 消息流区域 */}
          <div
            ref={listRef}
            className="flex-1 overflow-y-auto px-6 py-6 space-y-6"
          >
            {/* 随好感度阶段演变的场景头图 */}
            {isFreshConversation && (
              <div
                className={`relative rounded-xl overflow-hidden h-48 sm:h-52 ${affinityTheme.bannerBg} transition-colors duration-500`}
              >
                {!bannerFailed ? (
                  <img
                    src={bannerSrc}
                    alt={`${affinityStage.label}氛围场景`}
                    referrerPolicy="no-referrer"
                    onError={() => setBannerFailed(true)}
                    className={`w-full h-full object-cover ${affinityTheme.bannerImageFilter} transition-[filter] duration-500`}
                  />
                ) : (
                  <div
                    className={`w-full h-full ${
                      affinityTheme.isDark
                        ? 'bg-gradient-to-br from-[#351F28] via-[#22161B] to-[#171115]'
                        : 'bg-gradient-to-br from-[#EAE3D5] via-[#DFD5C3] to-[#D2C6B2]'
                    }`}
                  />
                )}
                <div
                  className={`absolute inset-0 bg-gradient-to-t ${affinityTheme.bannerScrim} flex flex-col justify-end p-5 sm:p-6 transition-colors duration-500`}
                >
                  <p
                    className={`text-xs ${affinityTheme.bannerKicker} tracking-wider`}
                  >
                    {sceneLabel}
                  </p>
                  <p
                    className={`font-serif text-xl sm:text-2xl font-medium ${affinityTheme.bannerTitle} tracking-wide mt-1`}
                  >
                    {salutation.label}
                  </p>
                  <p
                    className={`text-xs sm:text-sm ${affinityTheme.bannerSubtext} mt-1.5 max-w-lg leading-relaxed`}
                  >
                    {salutation.subtext}
                  </p>
                </div>
              </div>
            )}

            {messages.map((item) => {
              const isUser = item.role === 'user';
              return (
                <div
                  key={item.id}
                  className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <PersonaAvatar
                      personaId={persona.id}
                      name={persona.name}
                      className={`w-9 h-9 mt-5 ${affinityTheme.portraitRing}`}
                      imageFilterClassName={affinityTheme.portraitFilter}
                      isDarkTheme={affinityTheme.isDark}
                    />
                  )}

                  <div
                    className={`flex flex-col max-w-[82%] sm:max-w-[78%] ${
                      isUser ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`flex items-center gap-2 text-xs ${affinityTheme.textMuted} mb-1.5 px-1`}
                    >
                      <span
                        className={`font-medium ${affinityTheme.textSecondary}`}
                      >
                        {isUser ? '我' : persona.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatHourMinute(item.createdAt)}
                      </span>
                    </div>

                    <div
                      className={`rounded-2xl px-4.5 py-3.5 text-[15px] leading-[1.78] tracking-[0.01em] whitespace-pre-wrap transition-colors duration-500 ${
                        isUser
                          ? `${affinityTheme.userBubble} rounded-tr-sm`
                          : `${affinityTheme.assistantBubble} rounded-tl-sm`
                      }`}
                    >
                      {item.text || (sending ? '正在轻声回复…' : '')}
                    </div>

                    {item.safetyAdjusted && (
                      <p
                        className={`mt-1.5 px-1 text-xs ${affinityTheme.textMuted}`}
                      >
                        为保障交流安全，这条回复已温和调整。
                      </p>
                    )}

                    {item.error && (
                      <div
                        className={`mt-2 ${affinityTheme.errorBanner} rounded-lg px-3.5 py-2.5 text-xs flex items-center justify-between gap-3`}
                      >
                        <span className="flex items-center gap-1.5">
                          <AlertCircle
                            className="w-3.5 h-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{item.error}</span>
                        </span>
                        {item.retryPayload && (
                          <button
                            type="button"
                            onClick={() =>
                              void sendMessage(
                                item.retryPayload!.message,
                                item.retryPayload!.idempotencyKey
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 ${affinityTheme.errorRetryBtn} rounded transition-colors whitespace-nowrap shrink-0`}
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            <span>重试</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 底部输入区 */}
          <div
            className={`px-6 py-4 border-t ${affinityTheme.cardDivider} ${affinityTheme.sidebarBg} space-y-3 transition-colors duration-500`}
          >
            {isFreshConversation && (
              <div className="flex items-center gap-2 flex-wrap">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setDraft(prompt)}
                    className={`px-3.5 py-1.5 text-xs ${affinityTheme.secondaryButton} rounded-lg transition-colors text-left`}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(draft);
              }}
              className="flex items-end gap-3"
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
                placeholder={`和 ${persona.name} 说说此刻的心情…（Enter 发送，Shift + Enter 换行）`}
                className={`flex-1 resize-none px-4 py-3 text-sm ${affinityTheme.inputText} ${affinityTheme.inputPlaceholder} ${affinityTheme.inputBg} ${affinityTheme.inputFocusBg} border ${affinityTheme.inputBorder} ${affinityTheme.inputFocusBorder} rounded-xl focus:outline-none transition-colors duration-300`}
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className={`inline-flex items-center gap-1.5 px-5 py-3 text-sm font-medium ${affinityTheme.primaryButton} disabled:opacity-40 disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap shrink-0`}
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>{sending ? '回复中…' : '发送'}</span>
              </button>
            </form>
          </div>
        </section>

        {/* 右侧：伴侣大图肖像 + 优雅关系进度 + 快速切换 */}
        <aside
          className={`hidden lg:flex lg:col-span-4 flex-col ${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl overflow-hidden h-[calc(100vh-8.5rem)] min-h-[580px] transition-colors duration-500`}
        >
          <div
            className={`relative h-68 ${affinityTheme.bannerBg} shrink-0 overflow-hidden`}
          >
            <PersonaAvatar
              personaId={persona.id}
              name={persona.name}
              className="w-full h-full text-4xl"
              roundedClassName="rounded-none"
              imageFilterClassName={affinityTheme.portraitFilter}
              isDarkTheme={affinityTheme.isDark}
            />
            <div
              className={`absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t ${affinityTheme.portraitOverlayGradient} flex flex-col justify-end px-5 pb-4 transition-colors duration-500`}
            >
              <p
                className={`text-[11px] ${affinityTheme.bannerKicker} tracking-wider`}
              >
                {sceneLabel}
              </p>
              <h3
                className={`font-serif text-2xl font-semibold ${affinityTheme.portraitCardTitle} mt-0.5`}
              >
                {persona.name}
              </h3>
              <p className={`text-xs ${affinityTheme.portraitCardSubtitle} mt-0.5`}>
                {persona.roleTitle}
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 pb-5 pt-4 space-y-5">
            {/* 优雅关系称谓 + 细腻进度条 */}
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`font-serif text-sm font-semibold ${affinityTheme.accentText}`}
                >
                  {affinityStage.label}
                </span>
                <span className={`text-xs ${affinityTheme.textMuted}`}>
                  {affinityStage.nextStageLabel
                    ? `距「${affinityStage.nextStageLabel}」更近一步`
                    : '心意相通 · 相伴如常'}
                </span>
              </div>
              <div
                className={`w-full h-1.5 ${affinityTheme.progressTrack} rounded-full overflow-hidden transition-colors duration-500`}
                aria-label={`与 ${persona.name} 的关系阶段：${affinityStage.label}`}
              >
                <div
                  className={`h-full ${affinityTheme.progressFill} rounded-full transition-all duration-500`}
                  style={{
                    width: `${Math.max(8, affinityStage.overallProgress)}%`,
                  }}
                />
              </div>
              <p className={`text-xs ${affinityTheme.textMuted} leading-relaxed`}>
                {affinityStage.subtitle}
              </p>
            </div>

            <div
              className={`pt-4 border-t ${affinityTheme.cardDivider} space-y-1.5 transition-colors duration-500`}
            >
              <p className={`text-xs font-medium ${affinityTheme.textMuted}`}>
                性格与语调
              </p>
              <p
                className={`text-sm ${affinityTheme.textPrimary} leading-relaxed`}
              >
                {persona.personality}
              </p>
              <p
                className={`text-xs ${affinityTheme.textSecondary} leading-relaxed pt-0.5`}
              >
                {persona.speakingStyle}
              </p>
            </div>

            <div
              className={`pt-4 border-t ${affinityTheme.cardDivider} space-y-3 transition-colors duration-500`}
            >
              <div className="flex items-center justify-between">
                <p className={`text-xs font-medium ${affinityTheme.textMuted}`}>
                  切换陪伴角色
                </p>
                <button
                  type="button"
                  onClick={onOpenCharacterSettings}
                  className={`text-xs font-medium ${affinityTheme.accentText} ${affinityTheme.accentTextHover} transition-colors whitespace-nowrap shrink-0`}
                >
                  调整角色设定
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {personas.slice(0, 6).map((item) => {
                  const active = item.id === persona.id;
                  const itemStage = resolveAffinityStage(
                    getPersonaAffinityScore(item.id)
                  );
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectPersona(item.id)}
                      className={`flex items-center gap-2.5 p-2 rounded-xl text-left transition-colors ${
                        active
                          ? `${affinityTheme.selectedSurface} ${affinityTheme.selectedRing} ${affinityTheme.textPrimary}`
                          : `${affinityTheme.subtleSurface} ${affinityTheme.subtleSurfaceHover} ${affinityTheme.textSecondary}`
                      }`}
                    >
                      <PersonaAvatar
                        personaId={item.id}
                        name={item.name}
                        className="w-10 h-10 text-xs"
                        roundedClassName="rounded-lg"
                        imageFilterClassName={affinityTheme.portraitFilter}
                        isDarkTheme={affinityTheme.isDark}
                      />
                      <div className="min-w-0">
                        <div
                          className={`font-serif text-xs font-semibold truncate ${affinityTheme.textPrimary}`}
                        >
                          {item.name}
                        </div>
                        <div
                          className={`text-[11px] truncate mt-0.5 ${
                            active
                              ? affinityTheme.accentText
                              : affinityTheme.textMuted
                          }`}
                        >
                          {itemStage.label}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};

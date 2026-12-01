import React, { useEffect, useState } from 'react';
import {
  Check,
  MessageSquare,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  PRESET_PERSONA_PROFILES,
  createCustomPersonaTemplate,
  type ChatPersonaProfile,
} from '../../../data/personaProfiles';
import {
  resolveAffinityStage,
  type AffinityStageInfo,
  type AffinityThemeTokens,
} from './affinityTheme';
import { PersonaAvatar, getPersonaSceneForStage } from './personaVisuals';

interface UserCharacterViewProps {
  profiles: ChatPersonaProfile[];
  activePersonaId: string;
  affinityStage: AffinityStageInfo;
  affinityTheme: AffinityThemeTokens;
  getPersonaAffinityScore: (personaId: string) => number;
  onSelectPersona: (id: string) => void;
  onUpdateProfiles: (nextProfiles: ChatPersonaProfile[], nextActiveId?: string) => void;
  onStartChat: () => void;
}

export const UserCharacterView: React.FC<UserCharacterViewProps> = ({
  profiles,
  activePersonaId,
  affinityStage,
  affinityTheme,
  getPersonaAffinityScore,
  onSelectPersona,
  onUpdateProfiles,
  onStartChat,
}) => {
  const activeProfile =
    profiles.find((p) => p.id === activePersonaId) ??
    profiles[0] ??
    PRESET_PERSONA_PROFILES[0];

  const [name, setName] = useState(activeProfile.name);
  const [roleTitle, setRoleTitle] = useState(activeProfile.roleTitle);
  const [identity, setIdentity] = useState(activeProfile.identity);
  const [personality, setPersonality] = useState(activeProfile.personality);
  const [speakingStyle, setSpeakingStyle] = useState(activeProfile.speakingStyle);
  const [greeting, setGreeting] = useState(activeProfile.greeting);
  const [valuesText, setValuesText] = useState(activeProfile.values.join('\n'));
  const [boundariesText, setBoundariesText] = useState(
    activeProfile.hardBoundaries.join('\n')
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setName(activeProfile.name);
    setRoleTitle(activeProfile.roleTitle);
    setIdentity(activeProfile.identity);
    setPersonality(activeProfile.personality);
    setSpeakingStyle(activeProfile.speakingStyle);
    setGreeting(activeProfile.greeting);
    setValuesText(activeProfile.values.join('\n'));
    setBoundariesText(activeProfile.hardBoundaries.join('\n'));
    setFeedback(null);
  }, [activeProfile]);

  const presetMatch = PRESET_PERSONA_PROFILES.find((p) => p.id === activeProfile.id);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedValues = valuesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 5);
    const cleanedBoundaries = boundariesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 5);

    const updated: ChatPersonaProfile = {
      ...activeProfile,
      name: name.trim() || activeProfile.name,
      roleTitle: roleTitle.trim() || activeProfile.roleTitle,
      identity: identity.trim() || activeProfile.identity,
      personality: personality.trim() || activeProfile.personality,
      speakingStyle: speakingStyle.trim() || activeProfile.speakingStyle,
      greeting: greeting.trim() || activeProfile.greeting,
      values: cleanedValues.length > 0 ? cleanedValues : activeProfile.values,
      hardBoundaries:
        cleanedBoundaries.length > 0 ? cleanedBoundaries : activeProfile.hardBoundaries,
    };

    const nextList = profiles.map((item) =>
      item.id === activeProfile.id ? updated : item
    );
    onUpdateProfiles(nextList, updated.id);
    setFeedback(`已保存「${updated.name}」的角色设定。`);
  };

  const handleCreateCustom = () => {
    if (profiles.length >= 12) {
      setFeedback('最多可保留 12 个角色设定。');
      return;
    }
    const customCount = profiles.filter((p) => p.isCustom).length + 1;
    const created = createCustomPersonaTemplate(customCount);
    onUpdateProfiles([...profiles, created], created.id);
    setFeedback(`已新建角色「${created.name}」，可按需修改后保存。`);
  };

  const handleResetPreset = () => {
    if (!presetMatch) return;
    const nextList = profiles.map((item) =>
      item.id === presetMatch.id ? presetMatch : item
    );
    onUpdateProfiles(nextList, presetMatch.id);
    setFeedback(`已恢复「${presetMatch.name}」的默认设定。`);
  };

  const handleDeleteCustom = () => {
    if (!activeProfile.isCustom || profiles.length <= 1) return;
    const remaining = profiles.filter((item) => item.id !== activeProfile.id);
    const fallbackId = remaining[0]?.id ?? PRESET_PERSONA_PROFILES[0].id;
    onUpdateProfiles(remaining, fallbackId);
    setFeedback(`已删除自定义角色「${activeProfile.name}」。`);
  };

  const fieldClassName = `w-full px-3.5 py-2.5 text-sm ${affinityTheme.inputText} ${affinityTheme.inputBg} ${affinityTheme.inputFocusBg} border ${affinityTheme.inputBorder} ${affinityTheme.inputFocusBorder} rounded-lg focus:outline-none transition-colors`;

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {feedback && (
        <div
          role="status"
          className={`${affinityTheme.noticeBar} border rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-3 transition-colors duration-500`}
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className={`${affinityTheme.noticeDismiss} whitespace-nowrap shrink-0`}
          >
            关闭
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 左侧：陪伴角色肖像画廊 */}
        <section
          className={`lg:col-span-4 ${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl overflow-hidden transition-colors duration-500`}
        >
          <div
            className={`px-5 py-4 border-b ${affinityTheme.cardDivider} flex items-center justify-between gap-3`}
          >
            <div>
              <h2
                className={`font-serif text-base font-semibold ${affinityTheme.textPrimary}`}
              >
                陪伴角色
              </h2>
              <p className={`text-xs ${affinityTheme.textMuted} mt-0.5`}>
                每位角色拥有独立默契与专属氛围
              </p>
            </div>
            <button
              type="button"
              onClick={handleCreateCustom}
              className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium ${affinityTheme.secondaryButton} rounded-lg transition-colors whitespace-nowrap shrink-0`}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>新建角色</span>
            </button>
          </div>

          <div className={`divide-y ${affinityTheme.cardDivider}`}>
            {profiles.map((profile) => {
              const selected = profile.id === activeProfile.id;
              const profileStage = resolveAffinityStage(
                getPersonaAffinityScore(profile.id)
              );
              return (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() => onSelectPersona(profile.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors flex items-center justify-between gap-3 ${
                    selected
                      ? `${affinityTheme.selectedSurface} ${affinityTheme.textPrimary}`
                      : `${affinityTheme.cardBg} ${affinityTheme.textSecondary} ${affinityTheme.subtleSurfaceHover}`
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    <PersonaAvatar
                      personaId={profile.id}
                      name={profile.name}
                      className={`w-14 h-14 text-base ${
                        selected ? affinityTheme.portraitRing : ''
                      }`}
                      roundedClassName="rounded-xl"
                      imageFilterClassName={affinityTheme.portraitFilter}
                      isDarkTheme={affinityTheme.isDark}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={`font-serif text-sm font-semibold truncate ${affinityTheme.textPrimary}`}
                        >
                          {profile.name}
                        </span>
                        <span
                          className={`text-[11px] whitespace-nowrap shrink-0 ${
                            selected
                              ? affinityTheme.accentText
                              : affinityTheme.textMuted
                          }`}
                        >
                          {profileStage.label}
                        </span>
                      </div>
                      <div
                        className={`text-xs mt-0.5 truncate ${affinityTheme.textMuted}`}
                      >
                        {profile.roleTitle}
                        {profile.isCustom ? ' · 自定义' : ''}
                      </div>
                      <div
                        className={`mt-2 w-full h-1 ${affinityTheme.progressTrack} rounded-full overflow-hidden`}
                      >
                        <div
                          className={`h-full ${affinityTheme.progressFill} rounded-full transition-all duration-500`}
                          style={{
                            width: `${Math.max(8, profileStage.overallProgress)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  {selected && (
                    <Check
                      className={`w-4 h-4 ${affinityTheme.accentText} shrink-0`}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* 右侧：实时伴侣名片预览 + 设定表单 */}
        <section
          className={`lg:col-span-8 ${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl overflow-hidden transition-colors duration-500`}
        >
          <div
            className={`px-6 py-5 ${affinityTheme.cardHeaderTint} border-b ${affinityTheme.cardDivider} flex flex-col sm:flex-row sm:items-center justify-between gap-5 transition-colors duration-500`}
          >
            <div className="flex items-start gap-4 min-w-0">
              <PersonaAvatar
                personaId={activeProfile.id}
                name={name || activeProfile.name}
                className={`w-24 h-24 text-2xl ${affinityTheme.portraitRing}`}
                roundedClassName="rounded-xl"
                imageFilterClassName={affinityTheme.portraitFilter}
                isDarkTheme={affinityTheme.isDark}
              />
              <div className="min-w-0 space-y-1.5">
                <p
                  className={`text-xs ${affinityTheme.accentText} tracking-wider`}
                >
                  {affinityStage.label}
                  <span aria-hidden="true" className="mx-1.5 opacity-60">
                    ·
                  </span>
                  <span>
                    {getPersonaSceneForStage(
                      activeProfile.id,
                      affinityStage.stageId
                    )}
                  </span>
                </p>
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <h2
                    className={`font-serif text-2xl font-semibold ${affinityTheme.textPrimary}`}
                  >
                    {name.trim() || activeProfile.name}
                  </h2>
                  <span className={`text-xs ${affinityTheme.textMuted}`}>
                    {roleTitle.trim() || activeProfile.roleTitle}
                  </span>
                </div>
                <p
                  className={`font-serif text-xs sm:text-sm ${affinityTheme.textSecondary} leading-relaxed line-clamp-2`}
                >
                  “{greeting.trim() || activeProfile.greeting}”
                </p>
                <div className="pt-1 flex items-center gap-3">
                  <div
                    className={`w-36 h-1.5 ${affinityTheme.progressTrack} rounded-full overflow-hidden`}
                  >
                    <div
                      className={`h-full ${affinityTheme.progressFill} rounded-full transition-all duration-500`}
                      style={{
                        width: `${Math.max(8, affinityStage.overallProgress)}%`,
                      }}
                    />
                  </div>
                  <span className={`text-[11px] ${affinityTheme.textMuted}`}>
                    {affinityStage.nextStageLabel
                      ? `下一阶段：${affinityStage.nextStageLabel}`
                      : '已达最深默契'}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onStartChat}
              className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium ${affinityTheme.primaryButton} rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center`}
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>去和 {name.trim() || activeProfile.name} 聊天</span>
            </button>
          </div>

          <form onSubmit={handleSave} className="p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="char-name"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  角色名称
                </label>
                <input
                  id="char-name"
                  type="text"
                  maxLength={32}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={fieldClassName}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="char-role"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  角色定位
                </label>
                <input
                  id="char-role"
                  type="text"
                  maxLength={48}
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  className={fieldClassName}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="char-identity"
                className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
              >
                身份背景
              </label>
              <textarea
                id="char-identity"
                rows={2}
                maxLength={200}
                value={identity}
                onChange={(e) => setIdentity(e.target.value)}
                className={`${fieldClassName} leading-relaxed resize-none`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="char-personality"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  性格特质
                </label>
                <textarea
                  id="char-personality"
                  rows={3}
                  maxLength={200}
                  value={personality}
                  onChange={(e) => setPersonality(e.target.value)}
                  className={`${fieldClassName} leading-relaxed resize-none`}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="char-style"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  说话风格
                </label>
                <textarea
                  id="char-style"
                  rows={3}
                  maxLength={160}
                  value={speakingStyle}
                  onChange={(e) => setSpeakingStyle(e.target.value)}
                  className={`${fieldClassName} leading-relaxed resize-none`}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="char-greeting"
                className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
              >
                开场问候语
              </label>
              <textarea
                id="char-greeting"
                rows={2}
                maxLength={180}
                value={greeting}
                onChange={(e) => setGreeting(e.target.value)}
                className={`${fieldClassName} leading-relaxed resize-none`}
              />
            </div>

            <div
              className={`grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t ${affinityTheme.cardDivider}`}
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="char-values"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  相处原则（每行一条）
                </label>
                <textarea
                  id="char-values"
                  rows={3}
                  value={valuesText}
                  onChange={(e) => setValuesText(e.target.value)}
                  className={`${fieldClassName} text-xs leading-relaxed resize-none`}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="char-boundaries"
                  className={`block text-xs font-medium ${affinityTheme.textSecondary}`}
                >
                  边界与底线（每行一条）
                </label>
                <textarea
                  id="char-boundaries"
                  rows={3}
                  value={boundariesText}
                  onChange={(e) => setBoundariesText(e.target.value)}
                  className={`${fieldClassName} text-xs leading-relaxed resize-none`}
                />
              </div>
            </div>

            <div
              className={`pt-4 border-t ${affinityTheme.cardDivider} flex items-center justify-between gap-3 flex-wrap`}
            >
              <div className="flex items-center gap-2">
                {presetMatch && (
                  <button
                    type="button"
                    onClick={handleResetPreset}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium ${affinityTheme.secondaryButton} rounded-lg transition-colors whitespace-nowrap shrink-0`}
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>恢复预设</span>
                  </button>
                )}
                {activeProfile.isCustom && profiles.length > 1 && (
                  <button
                    type="button"
                    onClick={handleDeleteCustom}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium ${affinityTheme.dangerButton} rounded-lg transition-colors whitespace-nowrap shrink-0`}
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>删除角色</span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                className={`inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-medium ${affinityTheme.primaryButton} rounded-lg transition-colors whitespace-nowrap shrink-0`}
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>保存设定</span>
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
};

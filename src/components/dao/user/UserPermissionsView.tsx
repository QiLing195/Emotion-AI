import React, { useMemo, useState } from 'react';
import {
  Calendar,
  HeartPulse,
  MapPin,
  MessageCircle,
  NotebookPen,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from 'lucide-react';
import {
  DATA_CATEGORIES,
  normalizeConsentPermissions,
  type ConsentPermissionKey,
  type DataCategory,
  type DataConsent,
} from '../../../services/daoV31Types';
import type { DaoV31Client } from '../../../services/daoV31Client';
import { CONSENT_PERMISSION_KEYS, DATA_CATEGORY_LABELS } from '../daoLabels';
import type { AffinityThemeTokens } from './affinityTheme';

interface UserPermissionsViewProps {
  client: DaoV31Client;
  consents: DataConsent[];
  consentVersion: number;
  affinityTheme: AffinityThemeTokens;
  onRefreshAll: () => Promise<void>;
}

const CATEGORY_META: Record<
  DataCategory,
  { desc: string; icon: React.ReactNode }
> = {
  UserProvided: {
    desc: '你在对话或随笔中主动分享的生活片段与想法。',
    icon: <NotebookPen className="w-4 h-4" aria-hidden="true" />,
  },
  CalendarTask: {
    desc: '日历中的日程安排与待办提醒数量，用于贴合你的忙闲节奏。',
    icon: <Calendar className="w-4 h-4" aria-hidden="true" />,
  },
  HealthFitness: {
    desc: '睡眠与运动等日常健康节律摘要，帮助伴侣关心你的作息。',
    icon: <HeartPulse className="w-4 h-4" aria-hidden="true" />,
  },
  DeviceUsage: {
    desc: '屏幕使用频次与作息时段统计，不包含具体应用内容。',
    icon: <Smartphone className="w-4 h-4" aria-hidden="true" />,
  },
  LocationTrace: {
    desc: '粗略的城市或区域活动范围，不保存精确街区坐标。',
    icon: <MapPin className="w-4 h-4" aria-hidden="true" />,
  },
  CommunicationSocial: {
    desc: '社交活跃度与互动节奏偏好，默认保持关闭。',
    icon: <MessageCircle className="w-4 h-4" aria-hidden="true" />,
  },
};

const USER_PERMISSION_LABELS: Record<
  ConsentPermissionKey,
  { title: string; hint: string }
> = {
  allowRead: { title: '允许读取', hint: '基础开关，关闭后其余项同步关闭' },
  allowUpload: { title: '允许同步', hint: '从设备同步到你的个人服务' },
  allowAnalysis: { title: '允许分析', hint: '整理日常作息与习惯规律' },
  allowPsychologicalInference: {
    title: '允许理解偏好',
    hint: '结合语境更细腻地体察你的状态',
  },
  allowLongTermMemory: { title: '允许长期记忆', hint: '记住重要的生活习惯与偏好' },
  allowCharacterUse: { title: '允许对话参考', hint: '让陪伴角色在聊天时自然顾及' },
};

const EMPTY_PERMISSIONS: DataConsent['permissions'] = {
  allowRead: false,
  allowUpload: false,
  allowAnalysis: false,
  allowPsychologicalInference: false,
  allowLongTermMemory: false,
  allowCharacterUse: false,
};

export const UserPermissionsView: React.FC<UserPermissionsViewProps> = ({
  client,
  consents,
  consentVersion,
  affinityTheme,
  onRefreshAll,
}) => {
  const [drafts, setDrafts] = useState<
    Partial<Record<DataCategory, DataConsent['permissions']>>
  >({});
  const [savingCategory, setSavingCategory] = useState<DataCategory | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(
    null
  );

  const consentByCategory = useMemo(() => {
    const map = new Map<DataCategory, DataConsent>();
    for (const c of consents) {
      map.set(c.category, c);
    }
    return map;
  }, [consents]);

  const getPermissions = (cat: DataCategory): DataConsent['permissions'] => {
    return drafts[cat] ?? consentByCategory.get(cat)?.permissions ?? EMPTY_PERMISSIONS;
  };

  const activeCategoryCount = useMemo(() => {
    return DATA_CATEGORIES.filter((cat) => getPermissions(cat).allowRead).length;
  }, [consents, drafts]);

  const handleToggle = (cat: DataCategory, key: ConsentPermissionKey) => {
    const current = getPermissions(cat);
    const next = normalizeConsentPermissions(current, key, !current[key]);
    setDrafts((prev) => ({ ...prev, [cat]: next }));
    setNotice(null);
  };

  const handleSaveCategory = async (cat: DataCategory) => {
    const existing = consentByCategory.get(cat);
    const permissions = getPermissions(cat);
    setSavingCategory(cat);
    setNotice(null);
    try {
      const res = await client.putConsent(cat, {
        sourceId: existing?.sourceId ?? `src-${cat.toLowerCase()}`,
        sensitivity: existing?.sensitivity ?? 'Personal',
        purposes: existing?.purposes ?? ['companion_context'],
        collectionMode: existing?.collectionMode ?? 'manual',
        permissions,
        retentionPolicy: existing?.retentionPolicy ?? {
          rawDataRetentionDays: 30,
          derivedDataRetentionDays: 90,
        },
        expectedConsentVersion: consentVersion,
      });
      if (res.ok) {
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[cat];
          return next;
        });
        setNotice({
          tone: 'info',
          text: `已保存「${DATA_CATEGORY_LABELS[cat]}」的权限设置。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: res.error.message || '保存权限失败，请稍后重试。',
        });
      }
    } finally {
      setSavingCategory(null);
    }
  };

  const handleRevokeAll = async () => {
    if (!confirmRevokeAll) {
      setConfirmRevokeAll(true);
      return;
    }
    setRevokingAll(true);
    setConfirmRevokeAll(false);
    setNotice(null);
    let currentVersion = consentVersion;
    try {
      for (const cat of DATA_CATEGORIES) {
        const existing = consentByCategory.get(cat);
        if (!existing?.permissions.allowRead) continue;
        const res = await client.putConsent(cat, {
          sourceId: existing.sourceId,
          sensitivity: existing.sensitivity,
          purposes: existing.purposes,
          collectionMode: existing.collectionMode,
          permissions: { ...EMPTY_PERMISSIONS },
          retentionPolicy: existing.retentionPolicy,
          expectedConsentVersion: currentVersion,
        });
        if (res.ok) {
          currentVersion = res.data.consentVersion;
        }
      }
      setDrafts({});
      await onRefreshAll();
      setNotice({
        tone: 'info',
        text: '已暂停所有数据类别的读取与使用权限。',
      });
    } finally {
      setRevokingAll(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {notice && (
        <div
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`border rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-3 transition-colors duration-500 ${
            notice.tone === 'error'
              ? affinityTheme.alertBar
              : affinityTheme.noticeBar
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className={`${affinityTheme.noticeDismiss} whitespace-nowrap shrink-0`}
          >
            关闭
          </button>
        </div>
      )}

      {/* 顶部边界总览 */}
      <section
        className={`${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-5 transition-colors duration-500`}
      >
        <div className="space-y-2.5 max-w-xl">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-9 h-9 rounded-lg ${affinityTheme.iconBadgeActive} flex items-center justify-center shrink-0 transition-colors duration-500`}
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </span>
            <h2
              className={`font-serif text-lg font-semibold ${affinityTheme.textPrimary}`}
            >
              你始终掌握每一份信息的边界
            </h2>
          </div>
          <p
            className={`text-xs sm:text-sm ${affinityTheme.textSecondary} leading-relaxed`}
          >
            所有信息默认保持最小授权。你可以按类别自由开启或撤回，关闭「允许读取」后该类别下的其余授权将同步停止。
          </p>
          <div className="pt-1 flex items-center gap-3">
            <div
              className={`w-44 h-1.5 ${affinityTheme.progressTrack} rounded-full overflow-hidden`}
            >
              <div
                className={`h-full ${affinityTheme.progressFill} transition-all duration-300`}
                style={{
                  width: `${(activeCategoryCount / DATA_CATEGORIES.length) * 100}%`,
                }}
              />
            </div>
            <span
              className={`text-xs ${affinityTheme.textSecondary} tabular-nums`}
            >
              已开启 {activeCategoryCount} / {DATA_CATEGORIES.length} 类信息
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {confirmRevokeAll && (
            <button
              type="button"
              onClick={() => setConfirmRevokeAll(false)}
              className={`px-3.5 py-2 text-xs font-medium ${affinityTheme.secondaryButton} rounded-lg whitespace-nowrap shrink-0`}
            >
              取消
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleRevokeAll()}
            disabled={revokingAll}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              confirmRevokeAll
                ? affinityTheme.dangerButtonSolid
                : affinityTheme.secondaryButton
            }`}
          >
            <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {revokingAll
                ? '正在关闭…'
                : confirmRevokeAll
                  ? '确认关闭全部权限'
                  : '一键关闭全部权限'}
            </span>
          </button>
        </div>
      </section>

      {/* 按类别授权列表 */}
      <section
        className={`${affinityTheme.cardBg} border ${affinityTheme.cardBorder} rounded-xl divide-y ${affinityTheme.cardDivider} transition-colors duration-500`}
      >
        {DATA_CATEGORIES.map((cat) => {
          const perms = getPermissions(cat);
          const dirty = Boolean(drafts[cat]);
          const enabledCount = CONSENT_PERMISSION_KEYS.filter((k) => perms[k]).length;
          const isSaving = savingCategory === cat;
          const meta = CATEGORY_META[cat];

          return (
            <div key={cat} className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex items-start gap-3.5 min-w-0">
                  <span
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 transition-colors duration-500 ${
                      enabledCount > 0
                        ? affinityTheme.iconBadgeActive
                        : affinityTheme.iconBadgeMuted
                    }`}
                  >
                    {meta.icon}
                  </span>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3
                        className={`font-serif text-base font-semibold ${affinityTheme.textPrimary}`}
                      >
                        {DATA_CATEGORY_LABELS[cat]}
                      </h3>
                      <span
                        className={`text-xs ${affinityTheme.textMuted} opacity-60`}
                        aria-hidden="true"
                      >
                        ·
                      </span>
                      <span
                        className={`text-xs font-medium tabular-nums ${
                          enabledCount > 0
                            ? affinityTheme.accentText
                            : affinityTheme.textMuted
                        }`}
                      >
                        {enabledCount > 0 ? `已开启 ${enabledCount} / 6 项` : '暂未授权'}
                      </span>
                    </div>
                    <p
                      className={`text-xs ${affinityTheme.textMuted} leading-relaxed`}
                    >
                      {meta.desc}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isSaving || !dirty}
                  onClick={() => void handleSaveCategory(cat)}
                  className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    dirty
                      ? affinityTheme.primaryButton
                      : affinityTheme.disabledButton
                  }`}
                >
                  {isSaving ? '保存中…' : dirty ? '保存权限' : '已同步'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {CONSENT_PERMISSION_KEYS.map((key) => {
                  const checked = perms[key];
                  const permMeta = USER_PERMISSION_LABELS[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      onClick={() => handleToggle(cat, key)}
                      className={`flex items-center justify-between gap-3 px-4 py-3 rounded-lg text-left transition-colors ${
                        checked
                          ? `${affinityTheme.selectedSurface} ${affinityTheme.textPrimary}`
                          : `${affinityTheme.subtleSurface} ${affinityTheme.subtleSurfaceHover} ${affinityTheme.textSecondary}`
                      }`}
                    >
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-medium ${affinityTheme.textPrimary}`}
                        >
                          {permMeta.title}
                        </div>
                        <div
                          className={`text-[11px] ${affinityTheme.textMuted} truncate mt-0.5`}
                        >
                          {permMeta.hint}
                        </div>
                      </div>
                      <span
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          checked
                            ? affinityTheme.switchTrackOn
                            : affinityTheme.switchTrackOff
                        }`}
                        aria-hidden="true"
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 rounded-full ${affinityTheme.switchKnob} transition-transform ${
                            checked ? 'translate-x-4.5' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
};

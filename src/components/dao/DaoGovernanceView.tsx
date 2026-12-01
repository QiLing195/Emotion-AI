import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookMarked,
  Database,
  FileUp,
  GitBranch,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  COLLECTION_MODES,
  DATA_CATEGORIES,
  SENSITIVITY_LEVELS,
  normalizeConsentPermissions,
  type BackupBundle,
  type CollectionMode,
  type ConsentPermissionKey,
  type DataCategory,
  type DataConsent,
  type ForgetRequest,
  type ObsidianExport,
  type ObsidianSectionKey,
  type Observation,
  type ProvenanceGraphResponse,
  type SensitivityLevel,
} from '../../services/daoV31Types';
import type { DaoV31Client } from '../../services/daoV31Client';
import {
  COLLECTION_MODE_LABELS,
  CONSENT_PERMISSION_KEYS,
  CONSENT_PERMISSION_LABELS,
  DATA_CATEGORY_LABELS,
  OBSIDIAN_SECTION_KEYS,
  SENSITIVITY_LABELS,
  downloadTextFile,
  formatDateTimeShort,
} from './daoLabels';

interface DaoGovernanceViewProps {
  client: DaoV31Client;
  consents: DataConsent[];
  observations: Observation[];
  observationsNotice?: string | null;
  hasMoreObservations?: boolean;
  onLoadMoreObservations?: () => Promise<void>;
  consentVersion: number;
  stateVersion: number;
  onRefreshAll: () => Promise<void>;
}

export const DaoGovernanceView: React.FC<DaoGovernanceViewProps> = ({
  client,
  consents,
  observations,
  observationsNotice,
  hasMoreObservations,
  onLoadMoreObservations,
  consentVersion,
  stateVersion,
  onRefreshAll,
}) => {
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [savingCategory, setSavingCategory] = useState<DataCategory | null>(null);
  const [localDrafts, setLocalDrafts] = useState<
    Partial<
      Record<
        DataCategory,
        {
          sensitivity: SensitivityLevel;
          collectionMode: CollectionMode;
          permissions: DataConsent['permissions'];
        }
      >
    >
  >({});

  // 手动生活记录录入
  const [recCategory, setRecCategory] = useState<DataCategory>('UserProvided');
  const [recSensitivity, setRecSensitivity] = useState<SensitivityLevel>('Personal');
  const [recType, setRecType] = useState('sleep_journal');
  const [recSummary, setRecSummary] = useState('');
  const [submittingRecord, setSubmittingRecord] = useState(false);

  // 观察过滤与 R16 血缘图
  const [filterCategory, setFilterCategory] = useState<DataCategory | ''>('');
  const [provenance, setProvenance] = useState<ProvenanceGraphResponse | null>(null);
  const [loadingProvenance, setLoadingProvenance] = useState(false);

  // R23 纠正推理输入
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState('');

  // Obsidian 导出状态
  const [includeSensitiveRaw, setIncludeSensitiveRaw] = useState(false);
  const [obsidianPreview, setObsidianPreview] = useState<ObsidianExport | null>(null);
  const [activeObsidianSection, setActiveObsidianSection] =
    useState<ObsidianSectionKey>('02-Observation');

  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const consentByCategory = useMemo(() => {
    const map = new Map<DataCategory, DataConsent>();
    for (const c of consents) {
      map.set(c.category, c);
    }
    return map;
  }, [consents]);

  const getRowState = (cat: DataCategory) => {
    const existing = consentByCategory.get(cat);
    const draft = localDrafts[cat];
    return {
      sourceId: existing?.sourceId ?? `src-${cat.toLowerCase()}`,
      sensitivity: draft?.sensitivity ?? existing?.sensitivity ?? 'Personal',
      collectionMode: draft?.collectionMode ?? existing?.collectionMode ?? 'manual',
      permissions: draft?.permissions ??
        existing?.permissions ?? {
          allowRead: false,
          allowUpload: false,
          allowAnalysis: false,
          allowPsychologicalInference: false,
          allowLongTermMemory: false,
          allowCharacterUse: false,
        },
      purposes: existing?.purposes ?? ['companion_context', 'user_self_tracking'],
      retentionPolicy: existing?.retentionPolicy ?? {
        rawDataRetentionDays: 30,
        derivedDataRetentionDays: 90,
      },
      consentVersion: existing?.consentVersion ?? consentVersion,
    };
  };

  const togglePermission = (cat: DataCategory, key: ConsentPermissionKey) => {
    const current = getRowState(cat);
    const nextPermissions = normalizeConsentPermissions(
      current.permissions,
      key,
      !current.permissions[key]
    );
    setLocalDrafts((prev) => ({
      ...prev,
      [cat]: {
        sensitivity: current.sensitivity,
        collectionMode: current.collectionMode,
        permissions: nextPermissions,
      },
    }));
  };

  const handleSaveConsent = async (cat: DataCategory) => {
    const row = getRowState(cat);
    setSavingCategory(cat);
    setNotice(null);
    try {
      const res = await client.putConsent(cat, {
        sourceId: row.sourceId,
        sensitivity: row.sensitivity,
        purposes: row.purposes,
        collectionMode: row.collectionMode,
        permissions: row.permissions,
        retentionPolicy: row.retentionPolicy,
        expectedConsentVersion: consentVersion,
      });
      if (res.ok) {
        setLocalDrafts((prev) => {
          const copy = { ...prev };
          delete copy[cat];
          return copy;
        });
        setNotice({
          tone: 'info',
          text: `已保存 ${DATA_CATEGORY_LABELS[cat]} 授权配置，最新 consentVersion = v${res.data.consentVersion}。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `保存授权失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setSavingCategory(null);
    }
  };

  const handleCreateRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recSummary.trim() || submittingRecord) return;
    setSubmittingRecord(true);
    setNotice(null);
    try {
      const consent = consentByCategory.get(recCategory);
      const res = await client.createDataRecord({
        sourceId: consent?.sourceId ?? `src-${recCategory.toLowerCase()}`,
        category: recCategory,
        sensitivity: consent?.sensitivity ?? recSensitivity,
        purpose: consent?.purposes[0] ?? 'companion_context',
        occurredAt: new Date().toISOString(),
        type: recType.trim() || 'manual_note',
        data: { summary: recSummary.trim() },
        expectedConsentVersion: consentVersion,
      });
      if (res.ok) {
        setRecSummary('');
        setNotice({
          tone: 'info',
          text: `已写入记录 ${res.data.recordId}（事件 ${res.data.eventId}，生成 ${res.data.provenanceIds.length} 条血缘记录）。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `录入被拦截（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setSubmittingRecord(false);
    }
  };

  const handleInspectProvenance = async (entityId: string) => {
    setLoadingProvenance(true);
    setNotice(null);
    try {
      const res = await client.getProvenance(entityId);
      if (res.ok) {
        setProvenance(res.data);
      } else {
        setNotice({
          tone: 'error',
          text: `查询血缘失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } finally {
      setLoadingProvenance(false);
    }
  };

  const handleForget = async (req: ForgetRequest, label: string) => {
    setNotice(null);
    const res = await client.forget(req);
    if (res.ok) {
      setCorrectingId(null);
      setCorrectionText('');
      setNotice({
        tone: 'info',
        text: `已执行「${label}」：影响 ${res.data.affectedCount} 个下游实体 · 新授权版本 v${res.data.consentVersion}${
          res.data.tombstoneId ? ` · 墓碑 ${res.data.tombstoneId}` : ''
        }。`,
      });
      await onRefreshAll();
    } else {
      setNotice({
        tone: 'error',
        text: `遗忘治理失败（${res.error.code}）：${res.error.message}`,
      });
    }
  };

  const handleExportBackup = async () => {
    setNotice(null);
    const res = await client.exportBackup();
    if (res.ok) {
      downloadTextFile(
        JSON.stringify(res.data, null, 2),
        `dao-v31-backup-${res.data.scope.env}-${res.data.sha256.slice(0, 8)}.json`,
        'application/json;charset=utf-8'
      );
      setNotice({
        tone: 'info',
        text: `已导出加密校验备份（SHA-256: ${res.data.sha256.slice(0, 16)}…）。`,
      });
    } else {
      setNotice({
        tone: 'error',
        text: `备份导出失败（${res.error.code}）：${res.error.message}`,
      });
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    try {
      const parsed = JSON.parse(await file.text()) as BackupBundle;
      const res = await client.restoreBackup({
        backup: parsed,
        expectedStateVersion: stateVersion,
        expectedConsentVersion: consentVersion,
      });
      if (res.ok) {
        setNotice({
          tone: 'info',
          text: `事务备份恢复成功，当前 stateVersion = v${res.data.stateVersion}。`,
        });
        await onRefreshAll();
      } else {
        setNotice({
          tone: 'error',
          text: `恢复失败（${res.error.code}）：${res.error.message}`,
        });
      }
    } catch {
      setNotice({ tone: 'error', text: '备份文件不是合法的 JSON 格式。' });
    }
  };

  const handleExportObsidian = async () => {
    setNotice(null);
    const res = await client.exportObsidian({ includeSensitiveRaw });
    if (res.ok) {
      setObsidianPreview(res.data);
      setNotice({
        tone: 'info',
        text: `已生成 Obsidian 七分区知识库导出（includeSensitiveRaw=${String(includeSensitiveRaw)}）。`,
      });
    } else {
      setNotice({
        tone: 'error',
        text: `Obsidian 导出失败（${res.error.code}）：${res.error.message}`,
      });
    }
  };

  const filteredObservations = useMemo(() => {
    if (!filterCategory) return observations;
    return observations.filter((o) => o.category === filterCategory);
  }, [observations, filterCategory]);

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

      {/* 顶部治理工具条：授权版本、备份/恢复、Obsidian 七分区导出 */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span>个人数据治理、校验备份与 Obsidian 导出</span>
          </div>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            consentVersion v{consentVersion} · stateVersion v{stateVersion} · 观察记录 {observations.length} 条
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Archive className="w-3.5 h-3.5" aria-hidden="true" />
            <span>导出 SHA-256 备份</span>
          </button>

          <input
            ref={restoreInputRef}
            type="file"
            accept="application/json"
            onChange={handleRestoreFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => restoreInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>事务恢复备份</span>
          </button>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 pl-2">
            <input
              type="checkbox"
              checked={includeSensitiveRaw}
              onChange={(e) => setIncludeSensitiveRaw(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>含敏感原文</span>
          </label>

          <button
            type="button"
            onClick={handleExportObsidian}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <BookMarked className="w-3.5 h-3.5" aria-hidden="true" />
            <span>预览 Obsidian 7 分区</span>
          </button>
        </div>
      </section>

      {/* R14 正交六维授权矩阵 */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            正交六维授权矩阵（PUT /api/dao/consents/:category · R14）
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            关闭「读取」将自动级联撤销其余 5 项权限；开启「心理推断」必须同时启用「分析」。提交时附带 expectedConsentVersion 防过期覆盖。
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600">
                <th className="py-2.5 px-4 font-medium">数据类别</th>
                <th className="py-2.5 px-3 font-medium">敏感级</th>
                <th className="py-2.5 px-3 font-medium">采集模式</th>
                {CONSENT_PERMISSION_KEYS.map((key) => (
                  <th key={key} className="py-2.5 px-2 font-medium text-center whitespace-nowrap">
                    {CONSENT_PERMISSION_LABELS[key].short}
                  </th>
                ))}
                <th className="py-2.5 px-4 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {DATA_CATEGORIES.map((cat) => {
                const row = getRowState(cat);
                const dirty = Boolean(localDrafts[cat]);
                return (
                  <tr key={cat} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 whitespace-nowrap">
                        {DATA_CATEGORY_LABELS[cat]}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {cat} · {row.sourceId}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={row.sensitivity}
                        onChange={(e) =>
                          setLocalDrafts((prev) => ({
                            ...prev,
                            [cat]: {
                              sensitivity: e.target.value as SensitivityLevel,
                              collectionMode: row.collectionMode,
                              permissions: row.permissions,
                            },
                          }))
                        }
                        className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                      >
                        {SENSITIVITY_LEVELS.map((lv) => (
                          <option key={lv} value={lv}>
                            {SENSITIVITY_LABELS[lv]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={row.collectionMode}
                        onChange={(e) =>
                          setLocalDrafts((prev) => ({
                            ...prev,
                            [cat]: {
                              sensitivity: row.sensitivity,
                              collectionMode: e.target.value as CollectionMode,
                              permissions: row.permissions,
                            },
                          }))
                        }
                        className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                      >
                        {COLLECTION_MODES.map((m) => (
                          <option key={m} value={m}>
                            {COLLECTION_MODE_LABELS[m]}
                          </option>
                        ))}
                      </select>
                    </td>
                    {CONSENT_PERMISSION_KEYS.map((key) => (
                      <td key={key} className="py-3 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${DATA_CATEGORY_LABELS[cat]} ${CONSENT_PERMISSION_LABELS[key].label}`}
                          checked={row.permissions[key]}
                          onChange={() => togglePermission(cat, key)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 cursor-pointer"
                        />
                      </td>
                    ))}
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={savingCategory === cat}
                        onClick={() => void handleSaveConsent(cat)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          dirty
                            ? 'bg-blue-600 text-white hover:bg-blue-700'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {savingCategory === cat ? '保存中…' : dirty ? '保存变更' : '重新提交'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 手动录入 + 观察台账 + R16 血缘 + R23 四类遗忘 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 左侧：手动记录录入与 R16 血缘图 */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Database className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
              <span>手动录入生活记录（POST /api/dao/data/records）</span>
            </div>
            <form onSubmit={handleCreateRecord} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">数据类别</label>
                  <select
                    value={recCategory}
                    onChange={(e) => setRecCategory(e.target.value as DataCategory)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {DATA_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {DATA_CATEGORY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">敏感级</label>
                  <select
                    value={recSensitivity}
                    onChange={(e) => setRecSensitivity(e.target.value as SensitivityLevel)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {SENSITIVITY_LEVELS.map((s) => (
                      <option key={s} value={s}>
                        {SENSITIVITY_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1">记录类型（type）</label>
                <input
                  type="text"
                  value={recType}
                  onChange={(e) => setRecType(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>

              <div>
                <label className="block text-slate-600 mb-1">记录内容摘要</label>
                <textarea
                  rows={3}
                  value={recSummary}
                  onChange={(e) => setRecSummary(e.target.value)}
                  placeholder="例如：昨晚 01:20 入睡，今早 07:10 起床，午后注意力略下降。"
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={submittingRecord || !recSummary.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-md transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{submittingRecord ? '写入中…' : '写入并登记血缘'}</span>
              </button>
            </form>
          </section>

          {/* R16 血缘依赖图检视器 */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <GitBranch className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
              <span>R16 血缘图（GET /api/dao/provenance/:entityId）</span>
            </div>
            {loadingProvenance ? (
              <p className="text-xs text-slate-500">正在加载血缘依赖图…</p>
            ) : !provenance ? (
              <p className="text-xs text-slate-500">
                在右侧观察列表中点击任意条目的「查看血缘」，即可追溯上游来源、采集模式与下游派生实体。
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="font-mono text-slate-900 bg-slate-50 px-3 py-2 rounded">
                  root: {provenance.root.kind} / {provenance.root.entityId}
                </div>
                <div>
                  <p className="font-medium text-slate-700 mb-1.5">
                    上游来源记录（{provenance.upstream.length}）
                  </p>
                  {provenance.upstream.length === 0 ? (
                    <p className="text-slate-400">无上游记录</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {provenance.upstream.map((rec) => (
                        <li key={rec.recordId} className="py-1.5 space-y-0.5">
                          <div className="font-mono text-slate-800">
                            {rec.kind} · {rec.entity.kind}:{rec.entity.entityId}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            actor={rec.actor.kind}:{rec.actor.actorId} · consent v{rec.consentVersion}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="pt-2 border-t border-slate-200">
                  <p className="font-medium text-slate-700 mb-1.5">
                    下游派生与消费记录（{provenance.downstream.length}）
                  </p>
                  {provenance.downstream.length === 0 ? (
                    <p className="text-slate-400">无下游派生实体</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {provenance.downstream.map((rec) => (
                        <li key={rec.recordId} className="py-1.5 space-y-0.5">
                          <div className="font-mono text-slate-800">
                            {rec.kind} · {rec.entity.kind}:{rec.entity.entityId}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            actor={rec.actor.kind}:{rec.actor.actorId} · {formatDateTimeShort(rec.occurredAt)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* 右侧：脱敏观察列表与 R23 四类遗忘治理 */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                脱敏观察台账与 R23 四类遗忘治理
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                每条观察支持追溯血缘，并直接发起撤权、级联删除、纠正推理或禁止角色使用。
              </p>
            </div>
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value as DataCategory | '')}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">全部类别</option>
              {DATA_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {DATA_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </div>

          {observationsNotice ? (
            <div className="p-6 text-xs text-amber-800 bg-amber-50/50">
              {observationsNotice}
            </div>
          ) : filteredObservations.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              当前筛选条件下暂无脱敏观察记录。
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredObservations.map((obs) => (
                <article key={obs.observationId} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-slate-500">
                      <span className="font-medium text-slate-900">
                        {DATA_CATEGORY_LABELS[obs.category]}
                      </span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>{SENSITIVITY_LABELS[obs.sensitivity]}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono">{obs.observationId}</span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-400">
                      {formatDateTimeShort(obs.observedAt)}
                    </span>
                  </div>

                  <p className="text-sm text-slate-800 leading-relaxed">{obs.summary}</p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleInspectProvenance(obs.observationId)}
                      className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      查看血缘
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleForget(
                          {
                            action: 'revoke_future_collection',
                            sourceId: obs.sourceId,
                            category: obs.category,
                            sensitivity: obs.sensitivity,
                            expectedConsentVersion: consentVersion,
                          },
                          '停止后续采集'
                        )
                      }
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      停止后续采集
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleForget(
                          {
                            action: 'prohibit_character_use',
                            target: { kind: 'observation', entityId: obs.observationId },
                            expectedConsentVersion: consentVersion,
                          },
                          '禁止角色使用'
                        )
                      }
                      className="px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      禁止角色使用
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCorrectingId(
                          correctingId === obs.observationId ? null : obs.observationId
                        );
                        setCorrectionText(obs.summary);
                      }}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      纠正推理
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleForget(
                          {
                            action: 'delete_collected_data',
                            target: { kind: 'observation', entityId: obs.observationId },
                            expectedConsentVersion: consentVersion,
                          },
                          '级联硬删除'
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>级联删除</span>
                    </button>
                  </div>

                  {correctingId === obs.observationId && (
                    <div className="pt-2 flex items-center gap-2">
                      <input
                        type="text"
                        value={correctionText}
                        onChange={(e) => setCorrectionText(e.target.value)}
                        placeholder="输入纠正后的准确描述…"
                        className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <button
                        type="button"
                        disabled={!correctionText.trim()}
                        onClick={() =>
                          void handleForget(
                            {
                              action: 'correct_inference',
                              target: { kind: 'observation', entityId: obs.observationId },
                              correction: correctionText.trim(),
                              expectedConsentVersion: consentVersion,
                            },
                            '纠正推理并标记上游'
                          )
                        }
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-md whitespace-nowrap shrink-0"
                      >
                        提交纠正
                      </button>
                    </div>
                  )}
                </article>
              ))}
              {hasMoreObservations && onLoadMoreObservations && (
                <div className="p-3 bg-slate-50/60">
                  <button
                    type="button"
                    onClick={() => void onLoadMoreObservations()}
                    className="w-full py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                  >
                    加载更多脱敏观察
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Obsidian 七分区预览与导出 */}
      {obsidianPreview && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Obsidian 知识库七分区导出预览（GET /api/dao/export/obsidian）
              </h3>
              <p className="text-xs text-slate-500 font-mono">
                生成时间 {formatDateTimeShort(obsidianPreview.generatedAt)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    JSON.stringify(obsidianPreview, null, 2),
                    `dao-v31-obsidian-export.json`,
                    'application/json;charset=utf-8'
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0"
              >
                下载完整导出 JSON
              </button>
              <button
                type="button"
                onClick={() => setObsidianPreview(null)}
                className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900"
              >
                收起
              </button>
            </div>
          </div>

          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto bg-slate-50/70">
            {OBSIDIAN_SECTION_KEYS.map((sec) => {
              const count = obsidianPreview.sections[sec]?.length ?? 0;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setActiveObsidianSection(sec)}
                  className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    activeObsidianSection === sec
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  {sec} ({count})
                </button>
              );
            })}
          </div>

          <div className="p-4 space-y-4">
            {(obsidianPreview.sections[activeObsidianSection] ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">该分区当前无导出文件（已按默认脱敏策略跳过敏感原文）。</p>
            ) : (
              (obsidianPreview.sections[activeObsidianSection] ?? []).map((file) => (
                <div key={file.filename} className="space-y-1.5">
                  <div className="text-xs font-mono font-medium text-slate-900">
                    {activeObsidianSection}/{file.filename}
                  </div>
                  <pre className="p-3 bg-slate-50 rounded-md text-xs font-mono text-slate-700 overflow-x-auto whitespace-pre-wrap">
                    {file.markdown}
                  </pre>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
};

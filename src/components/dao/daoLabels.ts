import type {
  AccountabilityPhase,
  CollectionMode,
  CommitOutcome,
  ConsentPermissionKey,
  DataCategory,
  ObsidianSectionKey,
  OutputMode,
  ProfileItemStatus,
  ProfileLayer,
  RiskLevel,
  RuntimeTrack,
  SensitivityLevel,
  TaskRoute,
  TaskStatus,
} from '../../services/daoV31Types';

export const DATA_CATEGORY_LABELS: Record<DataCategory, string> = {
  UserProvided: '用户主动提供',
  CalendarTask: '日程与任务',
  HealthFitness: '健康与睡眠',
  DeviceUsage: '设备使用节律',
  LocationTrace: '位置轨迹',
  CommunicationSocial: '通讯与社交',
};

export const SENSITIVITY_LABELS: Record<SensitivityLevel, string> = {
  Public: '公开 (Public)',
  Personal: '个人 (Personal)',
  Sensitive: '敏感 (Sensitive)',
  HighlySensitive: '高度敏感 (HighlySensitive)',
};

export const COLLECTION_MODE_LABELS: Record<CollectionMode, string> = {
  manual: '手动录入',
  on_demand: '按需读取',
  scheduled: '定时拉取',
  event_triggered: '事件触发',
};

export const CONSENT_PERMISSION_LABELS: Record<ConsentPermissionKey, { label: string; short: string }> = {
  allowRead: { label: '允许读取', short: '读取' },
  allowUpload: { label: '允许上传至服务端', short: '上传' },
  allowAnalysis: { label: '允许行为分析', short: '分析' },
  allowPsychologicalInference: { label: '允许心理推断', short: '心理推断' },
  allowLongTermMemory: { label: '允许长期记忆沉淀', short: '长期记忆' },
  allowCharacterUse: { label: '允许角色互动参考', short: '角色使用' },
};

export const CONSENT_PERMISSION_KEYS: readonly ConsentPermissionKey[] = [
  'allowRead',
  'allowUpload',
  'allowAnalysis',
  'allowPsychologicalInference',
  'allowLongTermMemory',
  'allowCharacterUse',
] as const;

export const TRACK_LABELS: Record<RuntimeTrack, { name: string; desc: string }> = {
  A: { name: 'Track A · 前台实时对话', desc: '交互回复与 L3 流式安全护栏' },
  B1: { name: 'Track B1 · 快生理/快情动', desc: '毫秒级两仪 A/B 与三层情绪投影' },
  B2: { name: 'Track B2 · 生理节律/恢复', desc: '稳态调节、压力负荷与昼夜衰减' },
  C: { name: 'Track C · 慢认知反思', desc: '五因子因果评价与角色独立观察' },
  D: { name: 'Track D · 任务与离线整合', desc: 'Mika 任务网关与 Shadow 窗口批次' },
};

export const OUTPUT_MODE_LABELS: Record<OutputMode, { label: string; color: string }> = {
  Fast: { label: 'Fast 直通', color: 'text-emerald-700' },
  Buffered: { label: 'Buffered 缓冲审核', color: 'text-amber-700' },
  Strict: { label: 'Strict 严格护栏', color: 'text-rose-700' },
};

export const COMMIT_OUTCOME_LABELS: Record<CommitOutcome, { label: string; color: string }> = {
  COMMITTED: { label: '已提交', color: 'text-emerald-700' },
  NOOP_DUPLICATE: { label: '幂等跳过', color: 'text-slate-500' },
  RECOMPUTE_REQUIRED: { label: '需重算', color: 'text-amber-700' },
  CONFLICT: { label: '版本冲突', color: 'text-rose-700' },
  DISCARDED_BY_REVOCATION: { label: '撤权丢弃', color: 'text-rose-700' },
};

export const PROFILE_LAYER_LABELS: Record<ProfileLayer, string> = {
  U0: 'U0 · 原始观察与事实约束',
  U1: 'U1 · 短期情境与节律状态',
  U2: 'U2 · 稳定习惯与偏好模式',
  U3: 'U3 · 沟通风格与互动倾向',
  U4: 'U4 · 长期价值观与人生目标',
};

export const PROFILE_STATUS_LABELS: Record<ProfileItemStatus, { label: string; color: string }> = {
  unknown: { label: '证据不足 · 暂不推断', color: 'text-slate-500' },
  candidate: { label: '待用户审查', color: 'text-amber-700' },
  confirmed: { label: '已确认', color: 'text-emerald-700' },
  corrected: { label: '已纠正', color: 'text-blue-700' },
  rejected: { label: '已拒绝', color: 'text-rose-700' },
  expired: { label: '已过期', color: 'text-slate-400' },
};

export const RISK_LEVEL_LABELS: Record<RiskLevel, { label: string; color: string }> = {
  low: { label: '低风险', color: 'text-emerald-700' },
  medium: { label: '中风险', color: 'text-amber-700' },
  high: { label: '高风险', color: 'text-rose-700' },
  critical: { label: '极高风险（拦截）', color: 'text-rose-800 font-semibold' },
};

export const TASK_ROUTE_LABELS: Record<TaskRoute, string> = {
  official_api: '官方 API 直连',
  android_native: 'Android 原生桥接',
  mika_sandbox: 'Mika 沙箱执行',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, { label: string; color: string }> = {
  CREATED: { label: '已创建', color: 'text-slate-600' },
  VALIDATING: { label: '校验中', color: 'text-slate-600' },
  WAITING_APPROVAL: { label: '等待用户审批', color: 'text-amber-700' },
  QUEUED: { label: '排队中', color: 'text-blue-700' },
  RUNNING: { label: '执行中', color: 'text-blue-700' },
  VERIFYING: { label: '验收核查中', color: 'text-blue-700' },
  COMPLETED: { label: '已完成', color: 'text-emerald-700' },
  FAILED: { label: '执行失败', color: 'text-rose-700' },
  CANCELLED: { label: '已取消', color: 'text-slate-500' },
  EXPIRED: { label: '已超时过期', color: 'text-slate-500' },
  BLOCKED: { label: '策略拦截', color: 'text-rose-700' },
  WAITING_USER_INPUT: { label: '等待补充输入', color: 'text-amber-700' },
  UNKNOWN_RESULT: { label: '结果未知 · 待核验', color: 'text-rose-700' },
};

export const ACCOUNTABILITY_PHASE_LABELS: Record<AccountabilityPhase, string> = {
  proposed: '提案',
  dispatched: '派发',
  executed: '执行',
  reviewed: '审查',
  accepted: '验收',
  evaluated: '评估',
  recovery: '异常恢复',
};

export const OBSIDIAN_SECTION_KEYS: readonly ObsidianSectionKey[] = [
  '00-Inbox',
  '01-Raw',
  '02-Observation',
  '03-Cognitive',
  '04-Memory',
  '05-Character',
  '06-Experiment',
] as const;

export function formatTimeShort(iso?: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function formatDateTimeShort(iso?: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function downloadTextFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

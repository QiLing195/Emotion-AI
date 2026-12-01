/**
 * 道·AI V3.1 实机联通冒烟自检器：
 * - runM1LiveSmokeCheck：验证 M1 核心 7 步（健康、授权、录入、观察、血缘、快照/事件/备份）
 * - runFullV31SmokeCheck：在 M1 基础上追加 M2b/M3/M4/M5 验证（任务与账本、Shadow、U0–U4 画像、State Replay、Obsidian 7 分区）
 */

import type { DaoV31Client } from './daoV31Client';

export interface SmokeCheckStep {
  id: string;
  label: string;
  endpoint: string;
  status: 'passed' | 'failed';
  durationMs: number;
  detail: string;
}

export interface M1SmokeReport {
  passed: boolean;
  totalDurationMs: number;
  steps: SmokeCheckStep[];
}

async function runStep(
  id: string,
  label: string,
  endpoint: string,
  fn: () => Promise<{ ok: boolean; detail: string }>
): Promise<SmokeCheckStep> {
  const started = performance.now();
  try {
    const res = await fn();
    return {
      id,
      label,
      endpoint,
      status: res.ok ? 'passed' : 'failed',
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      detail: res.detail,
    };
  } catch (err) {
    return {
      id,
      label,
      endpoint,
      status: 'failed',
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      detail: err instanceof Error ? err.message : '执行异常',
    };
  }
}

export async function runM1LiveSmokeCheck(
  client: DaoV31Client
): Promise<M1SmokeReport> {
  const overallStart = performance.now();
  const steps: SmokeCheckStep[] = [];

  let consentVersion = 0;
  let sourceId = 'src-userprovided';
  let recordEntityId = '';

  const healthStep = await runStep(
    'health',
    'M1 · 健康检查与 SQLite 状态',
    'GET /api/dao/health',
    async () => {
      const res = await client.getHealth();
      if (!res.ok) {
        return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
      }
      consentVersion = res.meta.consentVersion;
      return {
        ok: true,
        detail: `WAL=${res.data.sqlite.journalMode}, schema v${res.data.sqlite.schemaVersion}, consent v${consentVersion}`,
      };
    }
  );
  steps.push(healthStep);
  if (healthStep.status === 'failed') {
    return {
      passed: false,
      totalDurationMs: Math.max(1, Math.round(performance.now() - overallStart)),
      steps,
    };
  }

  const consentsStep = await runStep(
    'consents_list',
    'M1 · 拉取当前授权列表',
    'GET /api/dao/consents',
    async () => {
      const res = await client.listConsents();
      if (!res.ok) {
        return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
      }
      consentVersion = res.meta.consentVersion;
      const existing = res.data.items.find((c) => c.category === 'UserProvided');
      if (existing) {
        sourceId = existing.sourceId;
      }
      return {
        ok: true,
        detail: `已读 ${res.data.items.length} 条授权，consent v${consentVersion}`,
      };
    }
  );
  steps.push(consentsStep);
  if (consentsStep.status === 'failed') {
    return {
      passed: false,
      totalDurationMs: Math.max(1, Math.round(performance.now() - overallStart)),
      steps,
    };
  }

  const putConsentStep = await runStep(
    'consent_put',
    'M1 · 更新 UserProvided 授权（读取+上传+分析）',
    'PUT /api/dao/consents/UserProvided',
    async () => {
      const res = await client.putConsent('UserProvided', {
        sourceId,
        sensitivity: 'Personal',
        purposes: ['companion_context', 'user_self_tracking'],
        collectionMode: 'manual',
        permissions: {
          allowRead: true,
          allowUpload: true,
          allowAnalysis: true,
          allowPsychologicalInference: false,
          allowLongTermMemory: true,
          allowCharacterUse: true,
        },
        retentionPolicy: {
          rawDataRetentionDays: 30,
          derivedDataRetentionDays: 90,
        },
        expectedConsentVersion: consentVersion,
      });
      if (!res.ok) {
        return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
      }
      consentVersion = res.data.consentVersion;
      return {
        ok: true,
        detail: `授权已递增至 consent v${consentVersion}`,
      };
    }
  );
  steps.push(putConsentStep);
  if (putConsentStep.status === 'failed') {
    return {
      passed: false,
      totalDurationMs: Math.max(1, Math.round(performance.now() - overallStart)),
      steps,
    };
  }

  const recordStep = await runStep(
    'data_record',
    'M1 · 写入手动生活记录并生成血缘',
    'POST /api/dao/data/records',
    async () => {
      const res = await client.createDataRecord({
        sourceId,
        category: 'UserProvided',
        sensitivity: 'Personal',
        purpose: 'companion_context',
        occurredAt: new Date().toISOString(),
        type: 'm1_smoke_check',
        data: { summary: 'V3.1 前后端联通自检记录（自动验证）' },
        expectedConsentVersion: consentVersion,
      });
      if (!res.ok) {
        return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
      }
      recordEntityId = res.data.recordId;
      return {
        ok: true,
        detail: `record=${res.data.recordId}, provenance=${res.data.provenanceIds.length}`,
      };
    }
  );
  steps.push(recordStep);

  let observationIdForProvenance = recordEntityId;
  const obsStep = await runStep(
    'observations',
    'M1 · 读取已授权脱敏观察列表',
    'GET /api/dao/data/observations',
    async () => {
      const res = await client.listObservations({ limit: 5 });
      if (!res.ok) {
        return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
      }
      if (res.data.items[0]) {
        observationIdForProvenance = res.data.items[0].observationId;
      }
      return {
        ok: true,
        detail: `返回 ${res.data.items.length} 条观察记录`,
      };
    }
  );
  steps.push(obsStep);

  const provStep = await runStep(
    'provenance',
    'M1 · 校验 R16 血缘依赖图',
    'GET /api/dao/provenance/:entityId',
    async () => {
      if (!observationIdForProvenance) {
        return { ok: false, detail: '无可供查询的实体 ID' };
      }
      const res = await client.getProvenance(observationIdForProvenance);
      if (!res.ok) {
        return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
      }
      return {
        ok: true,
        detail: `root=${res.data.root.kind}, upstream=${res.data.upstream.length}, downstream=${res.data.downstream.length}`,
      };
    }
  );
  steps.push(provStep);

  const snapBackupStep = await runStep(
    'snapshot_events_backup',
    'M1/M2a · 核验状态快照、事件日志与 SHA-256 备份',
    'GET /api/dao/state/snapshot + /events + /backup/export',
    async () => {
      const [snapRes, evtRes, bakRes] = await Promise.all([
        client.getStateSnapshot(),
        client.listEvents({ limit: 5 }),
        client.exportBackup(),
      ]);
      if (!snapRes.ok) {
        return { ok: false, detail: `snapshot: ${snapRes.error.code}` };
      }
      if (!evtRes.ok) {
        return { ok: false, detail: `events: ${evtRes.error.code}` };
      }
      if (!bakRes.ok) {
        return { ok: false, detail: `backup: ${bakRes.error.code}` };
      }
      return {
        ok: true,
        detail: `seq #${snapRes.data.sequence}, tracks=${snapRes.data.trackMetrics.length}, sha256=${bakRes.data.sha256.slice(0, 10)}…`,
      };
    }
  );
  steps.push(snapBackupStep);

  return {
    passed: steps.every((s) => s.status === 'passed'),
    totalDurationMs: Math.max(1, Math.round(performance.now() - overallStart)),
    steps,
  };
}

export async function runFullV31SmokeCheck(
  client: DaoV31Client
): Promise<M1SmokeReport> {
  const overallStart = performance.now();
  const base = await runM1LiveSmokeCheck(client);
  const steps = [...base.steps];
  if (!base.passed) {
    return base;
  }

  let latestConsentVersion = 0;
  const healthRefresh = await client.getHealth();
  if (healthRefresh.ok) {
    latestConsentVersion = healthRefresh.meta.consentVersion;
  }

  // M2b: 任务队列与 R25 责任账本
  steps.push(
    await runStep(
      'm2b_tasks_ledger',
      'M2b · 任务队列与 R25 责任账本',
      'GET /api/dao/tasks + /orchestrator/ledger',
      async () => {
        const [tasksRes, ledgerRes] = await Promise.all([
          client.listTasks({ limit: 5 }),
          client.listAccountabilityEntries({ limit: 5 }),
        ]);
        if (!tasksRes.ok) {
          return { ok: false, detail: `tasks: ${tasksRes.error.code}` };
        }
        if (!ledgerRes.ok) {
          return { ok: false, detail: `ledger: ${ledgerRes.error.code}` };
        }
        return {
          ok: true,
          detail: `tasks=${tasksRes.data.items.length}, ledger=${ledgerRes.data.items.length}`,
        };
      }
    )
  );

  // M3: Shadow 心理分析假设读取
  steps.push(
    await runStep(
      'm3_shadow',
      'M3 · Shadow 心理假设台账读取',
      'GET /api/dao/psychology/hypotheses',
      async () => {
        const res = await client.listHypotheses({ limit: 5 });
        if (!res.ok) {
          return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
        }
        return { ok: true, detail: `hypotheses=${res.data.items.length}` };
      }
    )
  );

  // M4: U0–U4 用户画像读取
  steps.push(
    await runStep(
      'm4_profile',
      'M4 · U0–U4 用户理解画像读取',
      'GET /api/dao/user-profile',
      async () => {
        const res = await client.getUserProfile();
        if (!res.ok) {
          return { ok: false, detail: `${res.error.code} · ${res.error.message}` };
        }
        return {
          ok: true,
          detail: `profile v${res.data.version}, items=${res.data.items.length}`,
        };
      }
    )
  );

  // M5: State Replay 与 Obsidian 七分区脱敏导出
  steps.push(
    await runStep(
      'm5_replay_obsidian',
      'M5 · State Replay 零副作用与 Obsidian 七分区导出',
      'POST /api/dao/replay/run + GET /api/dao/export/obsidian',
      async () => {
        const [replayRes, obsExportRes] = await Promise.all([
          client.runReplay({
            mode: 'state',
            expectedConsentVersion: latestConsentVersion,
          }),
          client.exportObsidian({ includeSensitiveRaw: false }),
        ]);
        if (!replayRes.ok) {
          return { ok: false, detail: `replay: ${replayRes.error.code} · ${replayRes.error.message}` };
        }
        if (
          replayRes.data.realSideEffects !== 0 ||
          replayRes.data.resurrectedEntities !== 0
        ) {
          return { ok: false, detail: 'Replay 违反零副作用或零复活不变量' };
        }
        if (!obsExportRes.ok) {
          return { ok: false, detail: `obsidian: ${obsExportRes.error.code}` };
        }
        const sectionCount = Object.keys(obsExportRes.data.sections).length;
        return {
          ok: sectionCount === 7,
          detail: `hash=${replayRes.data.stateHash?.slice(0, 10) ?? 'ok'}, sideEffects=0, obsidianSections=${sectionCount}`,
        };
      }
    )
  );

  return {
    passed: steps.every((s) => s.status === 'passed'),
    totalDurationMs: Math.max(1, Math.round(performance.now() - overallStart)),
    steps,
  };
}

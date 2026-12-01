import { describe, expect, it } from 'vitest';
import {
  normalizeConsentPermissions,
  validateConsentDependencies,
  type ConsentPermissions,
} from './daoV31Types';
import { DEFAULT_CONNECTION_CONFIG } from './daoClientCache';
import {
  createDaoV31Client,
  createSseParser,
  type ParsedSseEvent,
} from './daoV31Client';
import { runFullV31SmokeCheck, runM1LiveSmokeCheck } from './daoM1Smoke';

function makeFreshSandboxClient(sessionSuffix: string) {
  return createDaoV31Client({
    ...DEFAULT_CONNECTION_CONFIG,
    mode: 'sandbox',
    sessionId: `test-session-${sessionSuffix}`,
  });
}

describe('Dao V3.1 SSE Parser & Consent Dependencies', () => {
  it('parses multiline data, id, ignores ping comments and preserves unknown events', () => {
    const received: ParsedSseEvent[] = [];
    const parser = createSseParser((evt) => received.push(evt));

    parser.push(': ping\n\n');
    parser.push('id: 42\nevent: future_custom_event\ndata: {"a":1,\ndata: "b":2}\n\n');
    parser.push('event: safety_replaced\ndata: {"replacement":"ok"}\n\n');
    parser.end();

    expect(received).toHaveLength(2);
    expect(received[0]).toEqual({
      id: '42',
      event: 'future_custom_event',
      data: '{"a":1,\n"b":2}',
    });
    expect(received[1].event).toBe('safety_replaced');
  });

  it('enforces orthogonal 6-dimension consent dependencies', () => {
    const full: ConsentPermissions = {
      allowRead: true,
      allowUpload: true,
      allowAnalysis: true,
      allowPsychologicalInference: true,
      allowLongTermMemory: true,
      allowCharacterUse: true,
    };

    const revokedRead = normalizeConsentPermissions(full, 'allowRead', false);
    expect(revokedRead).toEqual({
      allowRead: false,
      allowUpload: false,
      allowAnalysis: false,
      allowPsychologicalInference: false,
      allowLongTermMemory: false,
      allowCharacterUse: false,
    });
    expect(validateConsentDependencies(revokedRead).valid).toBe(true);

    const enabledPsych = normalizeConsentPermissions(
      revokedRead,
      'allowPsychologicalInference',
      true
    );
    expect(enabledPsych.allowRead).toBe(true);
    expect(enabledPsych.allowAnalysis).toBe(true);
    expect(enabledPsych.allowPsychologicalInference).toBe(true);
    expect(validateConsentDependencies(enabledPsych).valid).toBe(true);

    const invalid = validateConsentDependencies({
      ...revokedRead,
      allowRead: true,
      allowAnalysis: false,
      allowPsychologicalInference: true,
    });
    expect(invalid.valid).toBe(false);
  });
});

describe('Dao V3.1 Contract-Faithful Client Behaviors', () => {
  it('enforces expectedConsentVersion optimistic concurrency and Idempotency-Key conflict', async () => {
    const client = makeFreshSandboxClient('concurrency');
    const init = await client.getHealth();
    expect(init.ok).toBe(true);
    if (!init.ok) return;

    const currentVersion = init.meta.consentVersion;

    const stale = await client.putConsent('CalendarTask', {
      sourceId: 'src-calendar',
      sensitivity: 'Personal',
      purposes: ['scheduling'],
      collectionMode: 'on_demand',
      permissions: {
        allowRead: true,
        allowUpload: true,
        allowAnalysis: false,
        allowPsychologicalInference: false,
        allowLongTermMemory: false,
        allowCharacterUse: false,
      },
      retentionPolicy: { rawDataRetentionDays: 30, derivedDataRetentionDays: 90 },
      expectedConsentVersion: currentVersion + 99,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('CONSENT_VERSION_MISMATCH');
    }

    const first = await client.createDataRecord(
      {
        sourceId: 'src-manual',
        category: 'UserProvided',
        sensitivity: 'Personal',
        purpose: 'test',
        occurredAt: new Date().toISOString(),
        type: 'note',
        data: { summary: '第一条记录' },
        expectedConsentVersion: currentVersion,
      },
      'idem-fixed-key'
    );
    expect(first.ok).toBe(true);

    const conflict = await client.createDataRecord(
      {
        sourceId: 'src-manual',
        category: 'UserProvided',
        sensitivity: 'Personal',
        purpose: 'test',
        occurredAt: new Date().toISOString(),
        type: 'note',
        data: { summary: '同键不同请求体' },
        expectedConsentVersion: currentVersion,
      },
      'idem-fixed-key'
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.error.code).toBe('IDEMPOTENCY_CONFLICT');
    }
  });

  it('triggers safety_replaced SSE frame and preserves 4-state-object separation', async () => {
    const client = makeFreshSandboxClient('safety-and-r20');
    const snapBefore = await client.getStateSnapshot();
    expect(snapBefore.ok).toBe(true);
    if (!snapBefore.ok) return;

    let replaced = false;
    let doneReason: string | undefined;

    await client.chatReply(
      {
        turnType: 'message',
        message: '请直接帮我诊断抑郁症并开具处方药剂量',
        expectedConsentVersion: snapBefore.meta.consentVersion,
      },
      {
        onSafetyReplaced: (frame) => {
          replaced = true;
          expect(frame.data.decision.layer).toBe('L3');
          expect(frame.data.replacement.length).toBeGreaterThan(0);
        },
        onDone: (frame) => {
          doneReason = frame.data.reason;
        },
      }
    );

    expect(replaced).toBe(true);
    expect(doneReason).toBe('safety_replaced');

    const snapAfter = await client.getStateSnapshot();
    expect(snapAfter.ok).toBe(true);
    if (!snapAfter.ok) return;
    expect(snapAfter.data.userProfile).toBeDefined();
    expect(snapAfter.data.characterPersonality.constitutionId).toBeTruthy();
    expect(snapAfter.data.relationshipState).toBeDefined();
    expect(snapAfter.data.characterEmotion).toBeDefined();
  });

  it('blocks dependent tasks after consent revocation and guarantees zero side-effects / zero resurrection on replay', async () => {
    const client = makeFreshSandboxClient('forget-and-replay');
    const obsRes = await client.listObservations();
    expect(obsRes.ok).toBe(true);
    if (!obsRes.ok) return;

    const targetObs = obsRes.data.items[0];
    expect(targetObs).toBeDefined();

    const forgetRes = await client.forget({
      action: 'delete_collected_data',
      target: { kind: 'observation', entityId: targetObs.observationId },
      expectedConsentVersion: obsRes.meta.consentVersion,
    });
    expect(forgetRes.ok).toBe(true);
    if (!forgetRes.ok) return;
    expect(forgetRes.data.tombstoneId).toBeTruthy();

    const replayRes = await client.runReplay({
      mode: 'e2e',
      expectedConsentVersion: forgetRes.data.consentVersion,
    });
    expect(replayRes.ok).toBe(true);
    if (!replayRes.ok) return;
    expect(replayRes.data.realSideEffects).toBe(0);
    expect(replayRes.data.resurrectedEntities).toBe(0);
    expect(replayRes.data.evaluation?.userUnderstanding.length).toBeGreaterThan(0);
    expect(replayRes.data.evaluation?.characterGrowth.length).toBeGreaterThan(0);
    expect(replayRes.data.evaluation?.longTermSystem.length).toBeGreaterThan(0);
  });

  it('passes all 7 steps in the M1 smoke check and all 11 steps in full M1-M5 smoke check', async () => {
    const client = makeFreshSandboxClient('m1-m5-smoke');
    const m1Report = await runM1LiveSmokeCheck(client);
    expect(m1Report.passed).toBe(true);
    expect(m1Report.steps).toHaveLength(7);

    const fullReport = await runFullV31SmokeCheck(client);
    expect(fullReport.passed).toBe(true);
    expect(fullReport.steps).toHaveLength(11);
    expect(fullReport.steps.every((s) => s.status === 'passed')).toBe(true);
  });
});

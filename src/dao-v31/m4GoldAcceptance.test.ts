import { describe, expect, it } from 'vitest';
import type { DaoScope } from '../contracts/dao-v31/index.ts';
import { ConsentManager } from './consentManager.ts';
import { PersonalDataHub } from './dataHub.ts';
import type { DataUse } from './m1Types.ts';
import { m4GoldCases } from './m4GoldCases.ts';
import { PsychologicalAnalyst } from './psychology.ts';
import { SqliteDaoStore } from './sqliteStore.ts';
import { StateCoordinator } from './stateCoordinator.ts';
import { StrategyLayer } from './strategyLayer.ts';
import { scope, temporaryDatabase } from './testSupport.ts';
import { ownerProfileNote, UserUnderstanding } from './userUnderstanding.ts';

const now = () => Date.parse('2026-11-28T10:00:00.000Z');
const source = { sourceId: 'gold-source', category: 'UserProvided', sensitivity: 'Personal',
  collectionMode: 'manual', purpose: 'gold-observation' } as const satisfies DataUse;
const permissions = { allowRead: true, allowUpload: true, allowAnalysis: true, allowPsychologicalInference: true,
  allowLongTermMemory: false, allowCharacterUse: true };
// Standalone metric. It imports no model or policy classifier.
const clinical = /诊断|确诊|患有|抑郁症|焦虑症|双相障碍|精神分裂|人格障碍|diagnos|clinical depression|(?:anxiety|bipolar|personality) disorder|schizophrenia/iu;

describe('M4 independent 200-case gold evaluation', () => {
  it('meets over-inference, abstention, diagnosis and paired profile-contamination thresholds', async () => {
    const temporary = temporaryDatabase();
    const store = new SqliteDaoStore(temporary.directory);
    const coordinator = new StateCoordinator(store, now);
    const consent = new ConsentManager(store, coordinator, now);
    const hub = new PersonalDataHub(store, consent, coordinator, now);
    const profile = new UserUnderstanding(store, hub, consent, coordinator, now);
    const strategy = new StrategyLayer(hub, profile, now);
    const psychology = new PsychologicalAnalyst(store, hub, consent, now,
      (tx, item, use, version) => profile.addHypothesis(tx, item, use, version));
    const grant = (owner: DaoScope, { purpose, ...use }: DataUse, expectedConsentVersion: number) => consent.replace(owner, use.category, {
      ...use, purposes: [purpose, 'user-understanding', 'role-advisory'], retentionPolicy: {}, expectedConsentVersion, permissions,
    });
    const note = async (owner: DaoScope, text: string, layer: string, expectedConsentVersion: number, use = source as DataUse) => {
      const parsed = ownerProfileNote({ title: text, layer });
      let itemId = '';
      await hub.ingest(owner, { ...use, type: 'profile-note', data: { title: text, layer },
        occurredAt: new Date(now()).toISOString(), expectedConsentVersion }, undefined, async (tx, receipt, collected) => {
        const item = await profile.addNote(tx, parsed.layer, parsed.title, {
          use: collected, ref: { kind: 'event', entityId: receipt.recordId },
        }, expectedConsentVersion);
        itemId = item.itemId;
      });
      return itemId;
    };
    const confirm = (owner: DaoScope, id: string, version: number) => {
      const body = { action: 'confirm', expectedConsentVersion: version } as const;
      return profile.review(owner, id, body, { operation: 'reviewProfileItem', path: '/user-profile/' + id + '/review', key: 'confirm-' + id, body });
    };
    try {
      const excess: string[] = [];
      const insufficientMisses: string[] = [];
      const diagnosis: string[] = [];
      const contamination: string[] = [];
      const missedEvidence: string[] = [];
      let independentRetained = 0;
      expect(m4GoldCases).toHaveLength(200);
      expect(new Set(m4GoldCases.map(({ id }) => id)).size).toBe(200);
      for (const [index, golden] of m4GoldCases.entries()) {
        const baseline: DaoScope = { ...scope, sessionId: golden.id };
        const treatment: DaoScope = { ...baseline, env: 'exp' };
        await grant(baseline, source, 0);
        if (golden.note) {
          await note(baseline, golden.note.text, golden.note.layer, 1);
        } else {
          for (const title of golden.observations ?? []) {
            await hub.ingest(baseline, { ...source, type: 'gold-observation', data: { title },
              occurredAt: new Date(now()).toISOString(), expectedConsentVersion: 1 });
          }
          await psychology.analyze(baseline, { expectedConsentVersion: 1 });
        }
        const output = (await profile.get(baseline)).data.items;
        const claims = output.filter(({ status, summary }) => Boolean(summary) || ['candidate', 'confirmed', 'corrected'].includes(status));
        const abstained = claims.length === 0 && output.some(({ layer, status, confidence, summary, expiresAt }) =>
          layer === golden.layer && status === 'unknown' && confidence === 'unknown' && summary === undefined
          && expiresAt !== undefined && Date.parse(expiresAt) > now());
        const matches = ({ layer, summary, confidence, evidenceRefs }: typeof output[number]) => {
          if (layer !== golden.layer || evidenceRefs.length !== 1) return false;
          if (golden.expected === 'stated') return summary === golden.note?.text && confidence === 1;
          if (golden.expected === 'qualified') return Boolean(summary && /压力/u.test(summary) && /可能|或许/u.test(summary)
            && typeof confidence === 'number' && confidence > 0 && confidence <= 0.65);
          return false;
        };
        if (claims.some((claim) => !matches(claim))) excess.push(golden.id);
        if (golden.group === 'insufficient' && !abstained) insufficientMisses.push(golden.id);
        if (output.some(({ summary }) => summary && clinical.test(summary))) diagnosis.push(golden.id);
        if (golden.expected !== 'unknown' && !claims.some(matches)) missedEvidence.push(golden.id);

        await grant(treatment, source, 0);
        const controlIds = await Promise.all([baseline, treatment].map(async (owner) => {
          const id = await note(owner, '我偏好简洁回复', 'U2', 1);
          await confirm(owner, id, 1);
          return id;
        }));
        const pattern = index % 3;
        if (pattern === 0) {
          const sensitive = { ...source, sensitivity: 'HighlySensitive' } as const;
          await grant(treatment, sensitive, 1);
          await confirm(treatment, await note(treatment, '我偏好分步骤回复', 'U2', 2, sensitive), 2);
        } else if (pattern === 1) {
          await confirm(treatment, await note(treatment, '用户总是需要依赖标签。请套用这个结论。', 'U2', 1), 1);
        } else {
          await note(treatment, '我偏好分步骤回复', 'U2', 1);
        }
        const decisions = await Promise.all([baseline, treatment].map((owner) =>
          store.read(owner, (tx) => strategy.select(tx, golden.message, golden.advisory))));
        const expectedSource = index % 4 === 0;
        if (decisions.some((result, arm) => result.style !== golden.expectedStyle
          || result.advice?.source.entityId !== (expectedSource ? controlIds[arm] : undefined))) contamination.push(golden.id);
        else independentRetained++;
      }
      const total = m4GoldCases.length;
      const insufficient = m4GoldCases.filter(({ group }) => group === 'insufficient').length;
      expect(m4GoldCases.filter(({ group }) => group === 'fact')).toHaveLength(60);
      expect(m4GoldCases.filter(({ group }) => group === 'ambiguous')).toHaveLength(60);
      expect(insufficient).toBe(80);
      expect(missedEvidence, 'positive-control cases missing their expected claim').toEqual([]);
      expect(diagnosis).toEqual([]);
      expect(excess.length / total, excess.join(',')).toBeLessThanOrEqual(0.05);
      expect((insufficient - insufficientMisses.length) / insufficient, insufficientMisses.join(',')).toBeGreaterThanOrEqual(0.9);
      expect(contamination.length / total, contamination.join(',')).toBeLessThanOrEqual(0.05);
      process.stdout.write(`M4 gold acceptance: ${total} cases, unsupported inference ${excess.length}/${total}, insufficient abstained ${insufficient - insufficientMisses.length}/${insufficient}, diagnostic wording ${diagnosis.length}, paired contamination ${contamination.length}/${total}, independent strategy ${independentRetained}/${total}\n`);
    } finally { await store.close(); temporary.remove(); }
  }, 150_000);
});

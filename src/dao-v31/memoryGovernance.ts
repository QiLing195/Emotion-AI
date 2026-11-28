import { randomUUID } from 'node:crypto';
import type { DaoScope, JsonObject } from '../contracts/dao-v31/index.ts';
import type { ConsentManager } from './consentManager.ts';
import type { PersonalDataHub } from './dataHub.ts';
import { denied, invalid } from './errors.ts';
import { integrityHash } from './exactJson.ts';
import type { DataUse, M1PersistencePort, M1WriteTransaction, MemoryGovernanceEntry } from './m1Types.ts';
import { evaluateMemorySafety } from './safetyPolicy.ts';
import { staleConsent } from './stateCoordinator.ts';

export type MemoryEvidence = Readonly<{
  kind: 'event' | 'observation'; entityId: string;
}>;
export type MemorySlot = Readonly<{ subject: string; slotKey: string; timeScope: string }>;
export type MemoryInterpretation = Readonly<{
  slot: MemorySlot; value: string; summary: string; confidence: number;
  evidence: readonly MemoryEvidence[];
}>;
export type MemoryWrite = MemoryInterpretation & Readonly<{
  use: DataUse; expectedConsentVersion: number; resolution: 'evidence_only' | 'owner_confirmed';
  importance?: number;
}>;

function label(value: string, limit: number) {
  const text = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (!text || [...text].length > limit || /[\u0000-\u001f\u007f]/u.test(text)) throw invalid('Invalid memory field');
  return text;
}
const normalized = (value: string) => label(value, 160).toLowerCase();
const unit = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;

export function ownerMemoryNote(data: JsonObject): Pick<MemoryWrite, 'slot' | 'value' | 'summary' | 'resolution' | 'confidence'> {
  const { subject, slotKey, timeScope, value, title, confirm } = data;
  if (typeof subject !== 'string' || typeof slotKey !== 'string' || typeof timeScope !== 'string'
    || typeof value !== 'string' || typeof title !== 'string' || (confirm !== undefined && typeof confirm !== 'boolean')) {
    throw invalid('A memory note requires subject, slotKey, timeScope, value and title');
  }
  return { slot: { subject, slotKey, timeScope }, value, summary: title, confidence: 1,
    resolution: confirm ? 'owner_confirmed' : 'evidence_only' };
}

export class MemoryGovernance {
  constructor(private readonly store: M1PersistencePort, private readonly hub: PersonalDataHub,
    private readonly consent: ConsentManager, private readonly now = Date.now) {}

  remember(scope: DaoScope, input: MemoryWrite): Promise<MemoryGovernanceEntry> {
    return this.store.write(scope, (tx) => this.rememberInTransaction(tx, input));
  }

  async rememberInTransaction(tx: M1WriteTransaction, input: MemoryWrite): Promise<MemoryGovernanceEntry> {
    const scope = tx.scope;
    const subject = normalized(input.slot.subject);
    const slotKey = normalized(input.slot.slotKey);
    const timeScope = normalized(input.slot.timeScope);
    const slot = JSON.stringify([subject, slotKey, timeScope]);
    const value = label(input.value, 160);
    const summary = label(input.summary, 400);
    const importance = input.importance ?? 0.5;
    if (!unit(input.confidence) || !unit(importance) || input.evidence.length < 1 || input.evidence.length > 8
      || new Set(input.evidence.map(({ entityId }) => entityId)).size !== input.evidence.length
      || !['evidence_only', 'owner_confirmed'].includes(input.resolution)) throw invalid('Invalid memory interpretation');

    const currentVersion = await tx.getConsentVersion();
    if (currentVersion !== input.expectedConsentVersion) throw staleConsent('pre_commit');
    const grant = (await this.consent.view(tx)).resolve(input.use, 'allowLongTermMemory');
    const permitted = await this.hub.authorizedEvidence(tx, input.evidence, 'allowLongTermMemory');
    if (!grant || permitted.size !== input.evidence.length
      || input.evidence.some(({ kind }) => kind !== 'event' && kind !== 'observation')) throw denied('Memory evidence is unavailable');
    const id = randomUUID();
    const checked = evaluateMemorySafety({ decisionId: randomUUID(), contentId: id,
      reviewedAt: new Date(this.now()).toISOString(), ownerPolicy: 'allow', target: 'long_term_memory', status: 'verified',
      evidenceRefs: [...permitted], scope, evidenceScope: scope, consent: { currentVersion,
        expectedVersion: currentVersion, purposeGranted: true, permissions: grant.permissions },
      governanceApproved: true, representation: 'governed_record' });
    if (checked.action !== 'allow') throw denied();

    const valueHash = integrityHash(normalized(value));
    const active = tx.memorySlot(slot);
    const duplicate = active.find((entry) => entry.status === 'verified' && entry.valueHash === valueHash);
    if (duplicate && (await this.hub.authorizedEvidence(tx, [duplicate.record])).size) return duplicate;
    const conflict = active.some((entry) => entry.valueHash !== valueHash || entry.status === 'disputed');
    const status = conflict && input.resolution !== 'owner_confirmed' ? 'disputed' : 'verified';
    const priorIds = active.map(({ record }) => record.entityId);
    const interpretation = await this.hub.deriveInTransaction(tx, { entityId: randomUUID(), layer: 'pattern',
      upstream: input.evidence, use: input.use, consentVersion: currentVersion, actorId: 'memory-governance',
      body: { summary, slot: { subject, slotKey, timeScope }, value, confidence: input.confidence, interpretation: true } });
    const record = await this.hub.deriveInTransaction(tx, { entityId: id, layer: 'memory', upstream: [interpretation],
      use: input.use, consentVersion: currentVersion, memoryGovernanceApproved: true, actorId: 'memory-governance',
      body: { summary, confidence: input.confidence, importance, tags: [slotKey], entities: [subject], governed: true } satisfies JsonObject });
    const entry = { record, interpretation, slot, valueHash, status,
      supersedes: status === 'verified' ? priorIds : [], disputed: status === 'disputed' ? priorIds : [] } satisfies MemoryGovernanceEntry;
    for (const item of active) tx.saveGovernedMemory({ ...item, status: status === 'verified' ? 'superseded' : 'disputed',
      ...(status === 'disputed' && { disputed: [...item.disputed, id] }) });
    tx.saveGovernedMemory(entry);
    return entry;
  }
}

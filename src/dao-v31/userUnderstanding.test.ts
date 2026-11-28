import { describe, expect, it } from 'vitest';
import { ConsentManager } from './consentManager.ts';
import { PersonalDataHub } from './dataHub.ts';
import { SqliteDaoStore } from './sqliteStore.ts';
import { StateCoordinator } from './stateCoordinator.ts';
import { scope, temporaryDatabase } from './testSupport.ts';
import { layers, UserUnderstanding } from './userUnderstanding.ts';

describe('M4 U0–U4 lifetime and role write authorization', () => {
  it('gives each profile layer a distinct lifetime and hides expired summaries and evidence', async () => {
    const temp = temporaryDatabase();
    const store = new SqliteDaoStore(temp.directory);
    const start = Date.parse('2026-11-28T00:00:00Z');
    let timestamp = start;
    const now = () => timestamp;
    const coordinator = new StateCoordinator(store, now);
    const consent = new ConsentManager(store, coordinator, now);
    const hub = new PersonalDataHub(store, consent, coordinator, now);
    const profile = new UserUnderstanding(store, hub, consent, coordinator, now);
    const use = { sourceId: 'profile-source', category: 'UserProvided', sensitivity: 'Personal', collectionMode: 'manual', purpose: 'user-understanding' } as const;
    try {
      await consent.replace(scope, 'UserProvided', { ...use, purposes: [use.purpose], retentionPolicy: {}, expectedConsentVersion: 0,
        permissions: { allowRead: true, allowUpload: true, allowAnalysis: false, allowLongTermMemory: false,
          allowPsychologicalInference: false, allowCharacterUse: false } });
      for (const layer of layers) {
        const title = 'Source for ' + layer;
        await hub.ingest(scope, { ...use, type: 'profile-note', occurredAt: new Date(now()).toISOString(), data: { title, layer },
          expectedConsentVersion: 1 }, undefined, (tx, result, grantUse) =>
          profile.addNote(tx, layer, title, { ref: { kind: 'event', entityId: result.recordId }, use: grantUse }, 1));
      }
      const first = (await profile.get(scope)).data;
      expect(first.items.every(({ status }) => status === 'candidate')).toBe(true);
      expect(new Set(first.items.map(({ expiresAt }) => expiresAt)).size).toBe(5);
      for (const [days, expired] of [
        [2, ['U1']], [30, ['U1', 'U3']], [90, ['U1', 'U2', 'U3']], [180, ['U0', 'U1', 'U2', 'U3']],
        [365, [...layers]],
      ] as const) {
        timestamp = start + days * 86_400_000;
        const { items } = (await profile.get(scope)).data;
        const hidden = items.filter(({ status }) => status === 'expired');
        expect(hidden.map(({ layer }) => layer)).toEqual(expired);
        expect(hidden.every(({ summary, evidenceRefs, confidence }) => summary === undefined && !evidenceRefs.length && confidence === 'unknown')).toBe(true);
      }
      const before = await coordinator.current(scope);
      await expect(coordinator.commit(scope, { eventId: 'role-attacker', eventType: 'RoleInteractionObserved', source: 'user-understanding',
        occurredAt: new Date(now()).toISOString(), baseVersion: before.state.stateVersion, consentVersion: 1, writeKind: 'exclusive', turnId: 'attacker',
        change: { kind: 'role_observed', observationId: first.items[0].itemId, signal: 'appreciation', rules: '1.0.0' } }))
        .rejects.toMatchObject({ status: 403 });
      expect(await coordinator.current(scope)).toEqual(before);
    } finally { await store.close(); temp.remove(); }
  });
});

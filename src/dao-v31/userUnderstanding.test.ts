import { describe, expect, it } from 'vitest';
import { ConsentManager } from './consentManager.ts';
import { PersonalDataHub } from './dataHub.ts';
import { SqliteDaoStore } from './sqliteStore.ts';
import { StateCoordinator } from './stateCoordinator.ts';
import { scope, temporaryDatabase } from './testSupport.ts';
import { layers, UserUnderstanding } from './userUnderstanding.ts';
import { BackupService } from './backupService.ts';
import { PsychologicalAnalyst } from './psychology.ts';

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

  it('rejects a profile hypothesis atomically, removes its indexed descendants and preserves the R16 audit over reopen', async () => {
    const temporary = temporaryDatabase();
    const store = new SqliteDaoStore(temporary.directory);
    const now = () => Date.parse('2026-11-28T10:00:00.000Z');
    const coordinator = new StateCoordinator(store, now);
    const consent = new ConsentManager(store, coordinator, now);
    const hub = new PersonalDataHub(store, consent, coordinator, now);
    const profile = new UserUnderstanding(store, hub, consent, coordinator, now);
    const shadow = new PsychologicalAnalyst(store, hub, consent, now, (tx, item, use, version) => profile.addHypothesis(tx, item, use, version));
    const archives = new BackupService(store, consent, coordinator, now);
    const use = { sourceId: 'reject-scope', category: 'UserProvided', sensitivity: 'Personal', collectionMode: 'manual', purpose: 'user-understanding' } as const;
    const { purpose, ...grant } = use;
    try {
      await consent.replace(scope, 'UserProvided', { ...grant, purposes: [purpose], retentionPolicy: {}, expectedConsentVersion: 0,
        permissions: { allowRead: true, allowUpload: true, allowAnalysis: true, allowLongTermMemory: true,
          allowPsychologicalInference: true, allowCharacterUse: false } });
      const origin = await hub.ingest(scope, { ...use, type: 'journal', data: { title: '我最近感到明显的压力。' },
        occurredAt: new Date(now()).toISOString(), expectedConsentVersion: 1 });
      await shadow.analyze(scope, { expectedConsentVersion: 1 });
      const item = (await profile.get(scope)).data.items.find(({ layer }) => layer === 'U1')!;
      const hypothesis = { kind: 'hypothesis', entityId: item.evidenceRefs[0] } as const;
      const memory = await hub.derive(scope, { entityId: 'reject-memory-marker', layer: 'memory', upstream: [hypothesis],
        use, body: { summary: 'discardable memory marker' }, consentVersion: 1, memoryGovernanceApproved: true });
      expect(await hub.searchMemory(scope, 'discardable')).toHaveLength(1);
      const oldArchive = await archives.export(scope);
      const input = { action: 'reject', expectedConsentVersion: 1 } as const;
      const key = { operation: 'reviewProfileItem', path: '/user-profile/' + item.itemId + '/review', key: 'reject-dependent', body: input } as const;
      const reviewed = await profile.review(scope, item.itemId, input, key);
      expect(reviewed.invalidated).toEqual(expect.arrayContaining([hypothesis, memory, { kind: 'profile_item', entityId: item.itemId }]));
      expect(await profile.review(scope, item.itemId, input, key)).toEqual(reviewed);
      expect(await hub.searchMemory(scope, 'discardable')).toEqual([]);
      expect((await shadow.list(scope, { sequence: 0, id: '' }, 10)).items).toEqual([]);
      const stateVersion = (await coordinator.current(scope)).state.stateVersion;
      await expect(archives.restore(scope, { backup: oldArchive, expectedStateVersion: stateVersion, expectedConsentVersion: 1 }))
        .rejects.toMatchObject({ status: 409 });
      const cleanArchive = await archives.export(scope);
      await expect(archives.restore(scope, { backup: cleanArchive, expectedStateVersion: stateVersion, expectedConsentVersion: 1 }))
        .resolves.toMatchObject({ restored: true });
      await store.close();
      const reopened = new SqliteDaoStore(temporary.directory);
      try {
        const state = new StateCoordinator(reopened, now);
        const grants = new ConsentManager(reopened, state, now);
        const data = new PersonalDataHub(reopened, grants, state, now);
        const graph = await data.provenance(scope, origin.recordId);
        const entries = graph.downstream.filter(({ kind }) => kind === 'invalidated');
        expect(entries).toHaveLength(1);
        expect(entries[0].invalidation).toMatchObject({ reason: 'profile-rejected', affected: reviewed.invalidated });
        expect(await data.searchMemory(scope, 'discardable')).toEqual([]);
      } finally { await reopened.close(); }
    } finally { await store.close(); temporary.remove(); }
  });
});

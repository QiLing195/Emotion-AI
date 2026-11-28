import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConsentManager } from './consentManager.ts';
import { PersonalDataHub } from './dataHub.ts';
import { MemoryGovernance } from './memoryGovernance.ts';
import { SqliteDaoStore } from './sqliteStore.ts';
import { StateCoordinator } from './stateCoordinator.ts';
import { scope, temporaryDatabase } from './testSupport.ts';

describe('M3 memory governance', () => {
  it('quarantines conflicts and deletes the evidence-derived memory graph without reviving old candidates', async () => {
    const temporary = temporaryDatabase();
    const db = new SqliteDaoStore(temporary.directory);
    const coordinator = new StateCoordinator(db);
    const consent = new ConsentManager(db, coordinator);
    const hub = new PersonalDataHub(db, consent, coordinator);
    const governance = new MemoryGovernance(db, hub, consent);
    const use = { sourceId: 'journal', category: 'UserProvided', sensitivity: 'Personal', collectionMode: 'manual', purpose: 'journal' } as const;
    try {
      await consent.replace(scope, use.category, { ...use, purposes: ['journal'], expectedConsentVersion: 0, retentionPolicy: {},
        permissions: { allowRead: true, allowUpload: true, allowAnalysis: true, allowPsychologicalInference: true,
          allowLongTermMemory: true, allowCharacterUse: true } });
      for (let n = 0; n < 500; n++) {
        const key = 'Marker' + String(n).padStart(4, '0');
        const evidence = (title: string) => hub.ingest(scope, { ...use, type: 'journal', occurredAt: '2026-11-28T01:00:00.000Z',
          expectedConsentVersion: 1, data: { title } });
        const old = await evidence(key + ' retired');
        const newer = await evidence(key + ' current');
        const remember = (id: string, value: string, approved: boolean, slotKey: string) => governance.remember(scope, {
          evidence: [{ kind: 'event', entityId: id }], use, expectedConsentVersion: 1,
          slot: { subject: 'Owner', slotKey, timeScope: 'Current' }, value, summary: key + ' ' + value, confidence: 0.7,
          resolution: approved ? 'owner_confirmed' : 'evidence_only',
        });
        const first = await remember(old.recordId, 'retired', false, '  Preference-' + n + ' ');
        expect(first.status).toBe('verified');
        const disputed = await remember(newer.recordId, 'current', false, 'PREFERENCE-' + n);
        expect(disputed.disputed).toContain(first.record.entityId);
        expect(await hub.searchMemory(scope, key)).toEqual([]);
        const verified = await remember(newer.recordId, 'current', true, 'Preference-' + n);
        expect(verified.supersedes).toEqual(expect.arrayContaining([first.record.entityId, disputed.record.entityId]));
        expect((await hub.searchMemory(scope, key)).map(({ref}) => ref)).toEqual([verified.record]);
        const result = await hub.govern(scope, { action: 'delete_collected_data', target: { kind: 'event', entityId: newer.recordId },
          expectedConsentVersion: 1 });
        expect(result.affectedCount).toBeGreaterThanOrEqual(5);
        expect(await hub.searchMemory(scope, key)).toEqual([]);
        await expect(hub.provenance(scope, verified.record.entityId)).rejects.toMatchObject({ status: 404 });
      }
      for (const name of ['dao-prod.sqlite', 'dao-prod.sqlite-wal']) {
        const path = join(temporary.directory, name);
        if (existsSync(path)) expect(readFileSync(path).includes('Marker0499 current')).toBe(false);
      }
      process.stdout.write('M3 acceptance: 500/500 memory conflict, correction and hard-deletion traces passed\n');
    } finally { await db.close(); temporary.remove(); }
  }, 180_000);
});

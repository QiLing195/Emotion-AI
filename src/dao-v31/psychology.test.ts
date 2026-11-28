import { describe, expect, it } from 'vitest';
import { ConsentManager } from './consentManager.ts';
import { PersonalDataHub } from './dataHub.ts';
import { PsychologicalAnalyst, psychologyFrameworks, validateHypothesis } from './psychology.ts';
import { SqliteDaoStore } from './sqliteStore.ts';
import { StateCoordinator } from './stateCoordinator.ts';
import { scope, temporaryDatabase } from './testSupport.ts';

describe('M3 Shadow psychology', () => {
  it('rejects unsupported or ungrounded hypotheses and leaves all role state untouched when publishing a candidate', async () => {
    const temp = temporaryDatabase();
    const store = new SqliteDaoStore(temp.directory);
    const coordinator = new StateCoordinator(store);
    const consent = new ConsentManager(store, coordinator);
    const hub = new PersonalDataHub(store, consent, coordinator);
    const analyst = new PsychologicalAnalyst(store, hub, consent);
    const use = { sourceId: 'diary', category: 'UserProvided', sensitivity: 'Personal', collectionMode: 'manual', purpose: 'diary' } as const;
    try {
      await consent.replace(scope, use.category, { ...use, purposes: ['diary'], retentionPolicy: {}, expectedConsentVersion: 0,
        permissions: { allowRead: true, allowUpload: true, allowAnalysis: true, allowPsychologicalInference: true,
          allowLongTermMemory: false, allowCharacterUse: false } });
      const fact = await hub.ingest(scope, { ...use, type: 'journal', expectedConsentVersion: 1,
        occurredAt: '2026-11-28T01:00:00.000Z', data: { title: 'I feel stressed after work' } });
      const evidence = (await hub.listObservations(scope, {}, 0, 10)).items[0].observationId;
      const draft = { framework: 'stress_coping', summary: 'This observation may reflect situational stress.', evidenceRefs: [evidence],
        counterEvidenceRefs: [], alternativeExplanations: ['A short-term workload change could explain the observation.'], confidence: 'unknown' } as const;
      expect(psychologyFrameworks).toHaveLength(6);
      expect(validateHypothesis(draft, new Set([evidence]))).toBe(true);
      for (const rejected of [
        { ...draft, evidenceRefs: [] },
        { ...draft, evidenceRefs: ['invented'] },
        { ...draft, counterEvidenceRefs: [evidence] },
        { ...draft, alternativeExplanations: [] },
        { ...draft, alternativeExplanations: [draft.summary] },
        { ...draft, framework: 'diagnosis' },
      ]) expect(validateHypothesis(rejected, new Set([evidence]))).toBe(false);
      const before = await coordinator.current(scope);
      expect(await analyst.analyze(scope, { expectedConsentVersion: 1 })).toMatchObject({ mode: 'Shadow' });
      const { items } = await analyst.list(scope, { sequence: 0, id: '' }, 10);
      expect(items).toContainEqual(expect.objectContaining({ mode: 'Shadow', framework: 'stress_coping', evidenceRefs: [evidence] }));
      expect(await coordinator.current(scope)).toEqual(before);
      await hub.forget(scope, { kind: 'event', entityId: fact.recordId }, 1);
      expect((await analyst.list(scope, { sequence: 0, id: '' }, 10)).items).toEqual([]);
    } finally { await store.close(); temp.remove(); }
  });
});

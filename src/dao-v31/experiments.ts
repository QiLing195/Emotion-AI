import { randomUUID } from 'node:crypto';
import type { DaoRequestBody, DaoScope } from '../contracts/dao-v31/index.ts';
import { conflict, denied, missing } from './errors.ts';
import { integrityHash, jsonValue } from './exactJson.ts';
import { idempotent } from './idempotency.ts';
import type { IdempotencyKey } from './idempotency.ts';
import type { M1PersistencePort } from './m1Types.ts';
import type { ExperimentRecord, Snapshot } from './m5Types.ts';
import { verifyPromotionApproval } from './promotionApproval.ts';
import type { ReplayEngine } from './replay.ts';
import { sameScope } from './sessionAuth.ts';
import { staleConsent } from './stateCoordinator.ts';

const hash = (value: unknown) => integrityHash(jsonValue(value));

export class Experiments {
  constructor(private readonly store: M1PersistencePort, private readonly replay: ReplayEngine,
    private readonly approvalSecret?: string, private readonly now = Date.now) {}

  create(sourceScope: DaoScope, input: DaoRequestBody<'createExperimentSnapshot'>, key: IdempotencyKey) {
    if (sourceScope.env !== 'prod') throw denied('Experiment snapshots require a production source');
    const scope: DaoScope = { ownerId: sourceScope.ownerId, ...input.target };
    const sourceKey = hash([sourceScope.ownerId, sourceScope.env, sourceScope.characterId, sourceScope.sessionId, key.key]);
    const requestHash = hash(input);
    return this.store.read(sourceScope, async (source) => {
      if (await source.getConsentVersion() !== input.expectedConsentVersion) throw staleConsent('pre_commit');
      const capture = await this.replay.capture(source, input.throughSequence);
      // When both files are involved, acquire the production read before the experiment write.
      return this.store.writeExperiment(scope, (tx) => {
        const previous = tx.experimentBySourceKey(sourceKey);
        if (previous) {
          if (previous.requestHash !== requestHash || !sameScope(previous.snapshot.scope, scope)) {
            throw conflict('Snapshot idempotency key has already been used');
          }
          return previous.snapshot;
        }
        if (tx.hasScopeData()) throw conflict('The experiment target already contains data');
        const snapshot: Snapshot = { experimentId: randomUUID(), scope, sourceScope,
          sourceSequence: capture.sequence, sourceHash: capture.replayed.hash, createdAt: new Date(this.now()).toISOString(), status: 'isolated' };
        const row: ExperimentRecord = { snapshot, sourceConsentVersion: capture.sourceConsentVersion, sourceKey, requestHash,
          projection: capture.projection, seal: capture.seal };
        tx.saveExperiment(row);
        return snapshot;
      });
    });
  }

  async promote(scope: DaoScope, experimentId: string, input: DaoRequestBody<'promoteExperiment'>, key: IdempotencyKey) {
    if (scope.env !== 'prod') throw denied('Promotions must be submitted in the production source scope');
    const experiment = await this.store.experimentForSource(scope, experimentId);
    if (!experiment) throw missing();
    const evaluation = await this.store.read(experiment.snapshot.scope, (tx) => tx.replayRun(input.evaluationRunId));
    if (!evaluation || evaluation.experimentId !== experimentId || evaluation.result.mode !== 'e2e'
      || evaluation.result.status !== 'completed' || evaluation.throughSequence !== experiment.snapshot.sourceSequence
      || evaluation.seal !== experiment.seal || evaluation.policy !== 'evidence-strict-v1'
      || !evaluation.result.evaluation || evaluation.result.realSideEffects !== 0 || evaluation.result.resurrectedEntities !== 0) {
      throw denied('Promotion requires a completed E2E evaluation of the same experiment snapshot');
    }
    return this.store.write(scope, async (tx) => {
      const { result } = await idempotent(tx, key, async () => {
        const version = await tx.getConsentVersion();
        if (version !== input.expectedConsentVersion) throw staleConsent('pre_commit');
        if ((tx.runtime()?.state.stateVersion ?? 0) !== input.expectedStateVersion) throw conflict('Production state changed before promotion');
        verifyPromotionApproval(this.approvalSecret, input.approvalId, { scope, experimentId, evaluationRunId: input.evaluationRunId,
          stateVersion: input.expectedStateVersion, consentVersion: version }, this.now());
        const captured = await this.replay.capture(tx, experiment.snapshot.sourceSequence);
        this.replay.assertSnapshot(captured, experiment);
        if (tx.promotions().some((entry) => entry.snapshot.experimentId === experimentId || entry.approvalHash === hash(input.approvalId))) {
          throw conflict('This experiment or approval has already been promoted');
        }
        const snapshot: Snapshot = { ...experiment.snapshot, status: 'promoted' };
        tx.savePromotion({ snapshot, approvalHash: hash(input.approvalId), evaluationRunId: input.evaluationRunId, policy: evaluation.policy,
          stateVersion: input.expectedStateVersion, consentVersion: version, promotedAt: new Date(this.now()).toISOString() });
        return snapshot;
      });
      return result;
    });
  }
}

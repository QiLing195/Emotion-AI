import { randomUUID } from 'node:crypto';
import { DAO_PROJECTION_VERSION } from '../contracts/dao-v31/index.ts';
import type { DaoRequestBody, DaoScope, JsonObject } from '../contracts/dao-v31/index.ts';
import { appraisalInput, assess } from './appraisal.ts';
import { constitution } from './characterIsolation.ts';
import { isChatMessage } from './chatTypes.ts';
import type { ConsentManager } from './consentManager.ts';
import { eventView } from './dataHub.ts';
import type { PersonalDataHub } from './dataHub.ts';
import { round6 } from './determinism.ts';
import { conflict, DaoError, invalid, missing } from './errors.ts';
import { integrityHash, jsonValue } from './exactJson.ts';
import { idempotent } from './idempotency.ts';
import type { IdempotencyKey } from './idempotency.ts';
import type { ConsentedEntity, M1PersistencePort, M1ReadTransaction, M1WriteTransaction, ProjectionChange } from './m1Types.ts';
import type { Axes, ExperimentRecord, ReplayPolicy, ReplayResult, ReplayRun } from './m5Types.ts';
import { initialRuntime } from './projection.ts';
import { replayEntry, staleConsent } from './stateCoordinator.ts';
import { matchesReceipt, taskPolicy } from './taskPolicy.ts';

type Request = DaoRequestBody<'runReplay'>;
type Capture = Awaited<ReturnType<ReplayEngine['capture']>>;
const digest = (value: unknown) => integrityHash(jsonValue(value));
const metric = (metricId: string, value: number | 'unknown', unit: string, sampleSize: number): Axes['userUnderstanding'][number] =>
  ({ metric: metricId, value, unit, sampleSize, evidenceRefs: [] });
const fraction = (count: number, total: number) => total ? round6(count / total) : 'unknown';

function expires(entity: ConsentedEntity) {
  const detail = entity.body.item ?? entity.body.hypothesis;
  if (detail && typeof detail === 'object' && 'expiresAt' in detail && typeof detail.expiresAt === 'string') return Date.parse(detail.expiresAt);
  return typeof entity.body.expiresAt === 'number' ? entity.body.expiresAt : Infinity;
}

/** Replay consumes frozen inputs and reviewed artifacts. This module has no network or execution ports. */
export class ReplayEngine {
  constructor(private readonly store: M1PersistencePort, private readonly hub: PersonalDataHub,
    private readonly consent: ConsentManager, private readonly now = Date.now) {}

  async #mockTaskReceipts(tx: M1ReadTransaction, throughTime: number, version: number) {
    const grants = await this.consent.view(tx);
    const artifacts: string[] = [];
    for (const task of tx.taskRecords('', Number.MAX_SAFE_INTEGER, 'COMPLETED')) {
      const { contract } = task;
      if (contract.consentVersion !== version || contract.riskLevel === 'critical') continue;
      const control = tx.taskControl(contract.taskId);
      const receipt = tx.taskReceipt(contract.execution.idempotencyKey);
      if (!control || !receipt || Date.parse(receipt.committedAt) > throughTime) continue;
      try {
        const policy = taskPolicy(control.request, [contract.route]);
        if (policy.grants.every((use) => grants.resolve(use, use.permission)) && matchesReceipt(receipt, contract, control.requestHash)) {
          artifacts.push(digest({ action: receipt.action, simulated: true, key: receipt.executionKey }));
        }
      } catch (error) {
        if (!(error instanceof DaoError)) throw error;
      }
    }
    return artifacts;
  }

  async capture(tx: M1ReadTransaction, through?: number) {
    const head = tx.runtime() ?? initialRuntime;
    const sequence = through ?? head.state.sequence;
    if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence > head.state.sequence) throw invalid('Replay sequence exceeds the committed head');
    const { entities: visible, proofIds } = await this.hub.visible(tx);
    const time = this.now();
    const blocked = new Set(tx.characterUseBlocks());
    const rowsAtSource = tx.entities();
    const available = rowsAtSource.filter((row) => row.sequence <= sequence && visible.has(row.ref.entityId)
      && !tx.tombstone(row.ref.entityId) && expires(row) > time);
    const allowed = new Set(available.map(({ ref }) => ref.entityId));
    // Expiry of a profile or a role context narrows all of its dependent artifacts.
    for (const row of rowsAtSource) {
      if (row.sequence <= sequence && (expires(row) <= time || blocked.has(row.ref.entityId))) {
        for (const dependent of tx.descendants(row.ref.entityId)) allowed.delete(dependent);
      }
    }
    const inputs = available.filter(({ ref }) => allowed.has(ref.entityId));
    const jobs = new Set(tx.appraisalJobs().filter(({ status }) => status === 'completed').map(({ commitEventId }) => commitEventId));
    let replayed = initialRuntime;
    const authorized = new Set<string>();
    const records: { model: boolean; appraisal: ReturnType<typeof appraisalInput> }[] = [];
    let roleEvents = 0;
    let visibleRoleEvents = 0;
    let chatReplies = 0;
    let replacements = 0;
    let withheld = 0;
    let throughTime = -Infinity;
    while (replayed.state.sequence < sequence) {
      const rows = tx.history(replayed.state.sequence, Math.min(256, sequence - replayed.state.sequence));
      if (!rows.length) throw conflict('Replay history has a gap');
      for (const entry of rows) {
        replayed = replayEntry(replayed, entry);
        const event = entry.event;
        throughTime = Math.max(throughTime, Date.parse(entry.commit.committedAt));
        const change = (event.payload as JsonObject).change as unknown as ProjectionChange;
        if (change.kind === 'role_observed') roleEvents++;
        if (!eventView(event, allowed, proofIds) || (event.parentEventId && !authorized.has(event.parentEventId))) {
          withheld++;
          continue;
        }
        authorized.add(event.eventId);
        if (change.kind === 'role_observed') visibleRoleEvents++;
        if (change.kind === 'emotion') {
          const evidence = event.provenance.evidenceIds.map((id) => tx.entity(id)!.ref);
          if ((await this.hub.authorizedEvidence(tx, evidence, 'allowAnalysis')).size === evidence.length
            && (await this.hub.authorizedEvidence(tx, evidence, 'allowCharacterUse')).size === evidence.length) {
            records.push({ model: jobs.has(event.eventId), appraisal: appraisalInput(change.appraisal) });
          }
        }
        if (event.eventType === 'ChatTurnReviewed') {
          const row = event.provenance.evidenceIds.length === 1 ? tx.entity(event.provenance.evidenceIds[0]) : null;
          const reply = row?.body.data;
          const turn = row && tx.chatTurnForEntity(row.ref.entityId);
          if (row && turn?.status === 'completed' && (!turn.advisoryContextId || allowed.has(turn.advisoryContextId))
            && isChatMessage(row) && (await this.hub.authorizedEvidence(tx, [row.ref], 'allowCharacterUse')).size
            && reply && typeof reply === 'object' && 'chunks' in reply && Array.isArray(reply.chunks)
            && reply.chunks.every((chunk) => typeof chunk === 'string')) {
            chatReplies++;
            if ('replacement' in reply) replacements++;
          }
        }
      }
    }
    if (sequence === head.state.sequence && (replayed.hash !== head.hash
      || digest(replayed.state) !== digest(head.state) || (await tx.listEvents(sequence, 1)).length)) {
      throw conflict('Replay does not match the committed head');
    }
    const sourceConsentVersion = await tx.getConsentVersion();
    const taskArtifacts = await this.#mockTaskReceipts(tx, throughTime, sourceConsentVersion);
    const comparisonHash = digest({ events: [...authorized], entities: inputs.map((row) => [row.ref.entityId, digest(row.body)]), taskArtifacts });
    return { replayed, sequence, sourceConsentVersion, inputs, chatReplies, replacements, roleEvents, visibleRoleEvents, records, withheld,
      mockTaskActions: taskArtifacts.length, projection: { authorizedEntities: inputs.length, authorizedEvents: authorized.size, comparisonHash },
      seal: digest({ sequence, stateHash: replayed.hash, comparisonHash, sourceConsentVersion, blocked: [...blocked].sort() }) };
  }

  assertSnapshot(capture: Capture, experiment: ExperimentRecord) {
    if (capture.seal !== experiment.seal || capture.sourceConsentVersion !== experiment.sourceConsentVersion) {
      throw conflict('Experiment snapshot is stale under current production governance');
    }
  }

  #evaluate(capture: Capture, policy: ReplayPolicy): Axes {
    const profiles = capture.inputs.filter((row) => row.layer === 'profile_item').map((row) => row.body.item)
      .flatMap((item) => item && typeof item === 'object' && 'status' in item ? [item.status] : []);
    const checked = profiles.filter((status) => status === 'confirmed' || status === 'corrected').length;
    const persona = capture.replayed.state.personality;
    const completePersona = persona && capture.roleEvents > 0 && capture.visibleRoleEvents === capture.roleEvents;
    const displacement = completePersona
      ? round6(Math.max(...Object.entries(constitution.anchors).map(([key, anchor]) => Math.abs(persona.traits[key as keyof typeof constitution.anchors] - anchor))))
      : 'unknown';
    return {
      userUnderstanding: [
        metric('profile-reviewed-fraction', fraction(checked, profiles.length), 'ratio', profiles.length),
        metric('profile-abstention-fraction', fraction(profiles.filter((status) => status === 'unknown').length, profiles.length), 'ratio', profiles.length),
      ],
      characterGrowth: [
        metric('independent-role-observations', capture.visibleRoleEvents, 'events', capture.visibleRoleEvents),
        metric('constitution-max-anchor-distance', displacement, 'trait-delta', completePersona ? capture.roleEvents : 0),
      ],
      longTermSystem: [
        metric('verified-commit-fraction', capture.sequence ? 1 : 'unknown', 'ratio', capture.sequence),
        metric('authorized-memory-count', capture.inputs.filter((row) => row.layer === 'memory').length, 'records', capture.inputs.length),
        metric('reviewed-reply-replacement-fraction', fraction(capture.replacements, capture.chatReplies), 'ratio', capture.chatReplies),
        metric('eligible-appraisals', policy === 'recorded-v1' ? capture.records.length
          : capture.records.filter(({ appraisal }) => appraisal.evidence.length >= 2).length, 'records', capture.records.length),
      ],
    };
  }

  #recorded(capture: Capture, policy: ReplayPolicy) {
    const modelOutputs = capture.records.filter(({ model }) => model).length;
    const outcomes = capture.records.map(({ appraisal, model }) => {
      const use = policy === 'evidence-strict-v1' && appraisal.evidence.length < 2
        ? { ...appraisal, confidence: Math.min(appraisal.confidence, 0.35) } : appraisal;
      return { model, result: assess(use) };
    });
    const ruleChanged = outcomes.filter(({ result }, index) => digest(result) !== digest(assess(capture.records[index].appraisal))).length;
    return { modelOutputs, ruleOutputs: outcomes.length - modelOutputs, outcomeHash: digest(outcomes), ruleChanged };
  }

  async #run(tx: M1WriteTransaction, source: M1ReadTransaction, capture: Capture, input: Request,
    key: IdempotencyKey, experiment?: ExperimentRecord) {
    if (await tx.getConsentVersion() !== input.expectedConsentVersion) throw staleConsent('pre_commit');
    let baseline: ReplayRun | null = null;
    if (input.baselineRunId) {
      baseline = tx.replayRun(input.baselineRunId) ?? (experiment && source.replayRun(input.baselineRunId)) ?? null;
      if (!baseline || baseline.result.status !== 'completed' || baseline.result.mode !== input.mode
        || baseline.throughSequence > (experiment?.snapshot.sourceSequence ?? source.runtime()?.state.sequence ?? 0)
        || (baseline.experimentId && baseline.experimentId !== experiment?.snapshot.experimentId)) throw missing();
      const current = baseline.throughSequence === capture.sequence ? capture : await this.capture(source, baseline.throughSequence);
      if (baseline.seal !== current.seal) throw conflict('Replay baseline is stale under current governance');
    }
    const policy: ReplayPolicy = experiment ? 'evidence-strict-v1' : tx.promotions()[0]?.policy ?? 'recorded-v1';
    const { result } = await idempotent(tx, key, () => {
      const appraisal = this.#recorded(capture, policy);
      const evaluation = input.mode === 'e2e' ? this.#evaluate(capture, policy) : undefined;
      const comparison: JsonObject = {
        throughSequence: capture.sequence, committedHash: capture.replayed.hash, matchesCommittedHistory: true,
        quarantinedEvents: capture.withheld, policy,
        ...(input.mode !== 'state' && { appraisal }),
        ...(input.mode === 'e2e' && { snapshot: capture.projection, reviewedMockReplies: capture.chatReplies, mockedTaskActions: capture.mockTaskActions }),
        ...(baseline && { baselineRunId: baseline.result.runId, baselineStateHash: baseline.result.stateHash ?? null,
          stateHashMatchesBaseline: baseline.result.stateHash === capture.replayed.hash,
          ...(input.mode !== 'state' && { baselineAppraisal: baseline.result.comparison?.appraisal ?? null,
            appraisalHashMatchesBaseline: baseline.result.comparison?.appraisal && typeof baseline.result.comparison.appraisal === 'object'
              && 'outcomeHash' in baseline.result.comparison.appraisal
              ? appraisal.outcomeHash === baseline.result.comparison.appraisal.outcomeHash : false }),
          ...(evaluation && baseline.result.evaluation && { axisDeltas: this.#deltas(evaluation, baseline.result.evaluation),
            baselineSnapshot: baseline.result.comparison?.snapshot ?? null }) }),
      };
      const status = (input.mode === 'appraisal' && !appraisal.modelOutputs) || (input.mode === 'e2e' && !capture.projection.authorizedEntities)
        ? 'inconclusive' : 'completed';
      const reply: ReplayResult = { runId: randomUUID(), mode: input.mode, projectionVersion: DAO_PROJECTION_VERSION, status,
        stateHash: capture.replayed.hash, comparison, ...(evaluation && { evaluation }), realSideEffects: 0, resurrectedEntities: 0 };
      tx.saveReplayRun({ result: reply, throughSequence: capture.sequence, seal: capture.seal, sourceConsentVersion: capture.sourceConsentVersion,
        ...(experiment && { experimentId: experiment.snapshot.experimentId }), policy });
      return Promise.resolve(reply);
    });
    const saved = tx.replayRun(result.runId);
    if (!saved) throw conflict('Recorded replay result is unavailable');
    const current = saved.throughSequence === capture.sequence ? capture : await this.capture(source, saved.throughSequence);
    if (saved.seal !== current.seal) throw conflict('Replay result is stale under current governance');
    return result;
  }

  #deltas(current: Axes, prior: Axes): JsonObject {
    const axis = (key: keyof Axes) => current[key].map(({ metric: id, value }) => {
      const base = prior[key].find((row) => row.metric === id)?.value;
      return { metric: id, delta: typeof value === 'number' && typeof base === 'number' ? round6(value - base) : 'unknown' };
    });
    return { userUnderstanding: axis('userUnderstanding'), characterGrowth: axis('characterGrowth'), longTermSystem: axis('longTermSystem') };
  }

  async run(scope: DaoScope, input: Request, key: IdempotencyKey) {
    if (input.projectionVersion && input.projectionVersion !== DAO_PROJECTION_VERSION) throw invalid('Unsupported replay projection version');
    const experiment = scope.env === 'exp' ? await this.store.read(scope, (tx) => tx.experiment()) : null;
    if (!experiment) return this.store.write(scope, async (tx) => this.#run(tx, tx, await this.capture(tx, input.throughSequence), input, key));
    return this.store.read(experiment.snapshot.sourceScope, async (source) => {
      const frozen = await this.capture(source, experiment.snapshot.sourceSequence);
      this.assertSnapshot(frozen, experiment);
      if (input.throughSequence !== undefined && input.throughSequence > frozen.sequence) throw invalid('Replay sequence exceeds the experiment snapshot');
      const requested = input.throughSequence !== undefined && input.throughSequence !== frozen.sequence
        ? await this.capture(source, input.throughSequence) : frozen;
      return this.store.writeExperiment(scope, (tx) => this.#run(tx, source, requested, input, key, experiment));
    });
  }
}

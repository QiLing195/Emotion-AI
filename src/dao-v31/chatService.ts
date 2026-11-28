import { randomUUID } from 'node:crypto';
import type { ApiError, DaoRequestBody, DaoScope, JsonObject, ProvenanceRecord } from '../contracts/dao-v31/index.ts';
import type { ChatFrame, ChatTurn, ReviewedReply } from './chatTypes.ts';
import { chatUse, isChatMessage } from './chatTypes.ts';
import { crisisReplacement, reviewChatInput, reviewChatOutput, safeReplacement } from './chatSafety.ts';
import type { ConsentManager } from './consentManager.ts';
import { conflict, DaoError, denied, invalid, missing } from './errors.ts';
import { integrityHash, jsonValue } from './exactJson.ts';
import type { IdempotencyKey } from './idempotency.ts';
import type { M1PersistencePort, M1ReadTransaction, M1WriteTransaction } from './m1Types.ts';
import { PersonalDataHub, readRequirements } from './dataHub.ts';
import { observeInteraction, roleEventId } from './characterIsolation.ts';
import type { Strategy, StrategyLayer } from './strategyLayer.ts';
import type { ModelProvider } from './modelProvider.ts';
import type { PsychologicalAnalyst } from './psychology.ts';
import { selectOutputMode } from './safetyPolicy.ts';
import { staleConsent, StateCoordinator } from './stateCoordinator.ts';

type Request = DaoRequestBody<'chatReply'>;
type Message = Extract<Request, { turnType: 'message' }>;
type Sender = (frame: ChatFrame) => void | Promise<void>;
type Admitted = { turn: ChatTurn; input: ReturnType<typeof reviewChatInput>; replay?: ReviewedReply };
const windowSize = 8;
const leaseMs = 22_000;

const frameError = (error: unknown): ApiError => error instanceof DaoError
  ? { code: error.code, message: error.message, retryable: error.retryable, ...(error.details && { details: error.details }) }
  : { code: 'UNAVAILABLE', message: 'The reply could not be completed', retryable: true };

export class ChatService {
  constructor(private readonly store: M1PersistencePort, private readonly consent: ConsentManager,
    private readonly coordinator: StateCoordinator, private readonly psychology: PsychologicalAnalyst,
    private readonly provider: ModelProvider, private readonly hub: PersonalDataHub,
    private readonly strategyLayer: StrategyLayer, private readonly now = Date.now) {}

  async #check(tx: M1ReadTransaction, expected: number, stage: 'pre_dispatch' | 'pre_external' | 'pre_commit') {
    const grant = await this.consent.check(tx, { scope: tx.scope, expectedVersion: expected,
      use: { ...chatUse, permission: 'allowCharacterUse' } }, stage);
    if (tx.collectionStopped(chatUse) || !(await this.consent.view(tx)).resolve(chatUse, 'allowUpload')) {
      throw denied('Chat requires current upload and character-use permissions');
    }
    return grant;
  }

  async #authorizedReplay(tx: M1ReadTransaction, turn: ChatTurn) {
    const entity = tx.entity(turn.entityId);
    if (!entity || !isChatMessage(entity) || tx.characterUseBlocked(turn.entityId)
      || !readRequirements(await this.consent.view(tx), entity, this.now())
      || !await this.strategyLayer.canReplay(tx, turn.advisoryContextId)) throw missing();
    return entity.body.data as unknown as ReviewedReply;
  }

  async prepare(scope: DaoScope, input: Request, idempotency: IdempotencyKey): Promise<Admitted> {
    const key = integrityHash(idempotency.key);
    const fingerprint = integrityHash(jsonValue(input));
    return this.store.write(scope, async (tx) => {
      const previous = tx.chatTurn(key);
      if (previous?.status === 'forgotten' || (previous?.entityId && tx.tombstone(previous.entityId))) throw missing();
      if (previous && previous.fingerprint !== fingerprint) throw new DaoError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key has already been used');
      if (previous?.status === 'running' && previous.expiresAt > this.now()) throw new DaoError(409, 'CONFLICT', 'This reply is already running', undefined, true);
      if (input.turnType === 'message') await this.#check(tx, input.expectedConsentVersion, 'pre_dispatch');
      else if (await tx.getConsentVersion() !== input.expectedConsentVersion) throw staleConsent('pre_dispatch');
      const turnId = previous?.turnId ?? randomUUID();
      const review = reviewChatInput(input.turnType === 'message' ? input.message : 'session end', scope, turnId, this.now());
      if (review.decision.findings.some(({ category }) => category === 'INVALID_INPUT')) throw invalid('The message is empty or contains invalid characters');
      if (previous?.status === 'completed') {
        if (previous.entityId) {
          return { turn: previous, input: review, replay: await this.#authorizedReplay(tx, previous) };
        }
        return { turn: previous, input: review, replay: { chunks: [] } };
      }
      const turn: ChatTurn = { key, fingerprint, turnId, entityId: input.turnType === 'message' ? (previous?.entityId ?? randomUUID()) : '',
        lease: randomUUID(), status: 'running', expiresAt: this.now() + leaseMs, consentVersion: input.expectedConsentVersion,
        mode: selectOutputMode(review.policy) };
      tx.saveChatTurn(turn);
      return { turn, input: review };
    });
  }

  #done(turn: ChatTurn, input: Request, reply: ReviewedReply): ChatFrame {
    return { event: 'reply_done', data: { turnId: turn.turnId, stateVersion: turn.stateVersion ?? 0,
      reason: input.turnType === 'session_end' ? 'session_ended' : reply.replacement ? 'safety_replaced' : 'completed' } };
  }

  #replacement(turn: ChatTurn, replacement: NonNullable<ReviewedReply['replacement']>): ChatFrame {
    return { event: 'safety_replaced', data: { turnId: turn.turnId, replacement: replacement.text, decision: replacement.decision } };
  }

  #assertLease(tx: M1ReadTransaction, turn: ChatTurn) {
    const active = tx.chatTurn(turn.key);
    if (active?.lease !== turn.lease || active.status !== 'running' || this.now() >= active.expiresAt) throw conflict('Chat turn lease expired');
  }

  async #commitMessage(tx: M1WriteTransaction, turn: ChatTurn, input: Message, reply: ReviewedReply, keepInput: boolean, strategy: Strategy) {
    const grant = await this.#check(tx, turn.consentVersion, 'pre_commit');
    this.#assertLease(tx, turn);
    const proof: ProvenanceRecord = {
      recordId: randomUUID(), scope: tx.scope, kind: 'collected', entity: { kind: 'event', entityId: turn.entityId },
      upstream: [], actor: { actorId: tx.scope.ownerId, kind: 'user' }, occurredAt: new Date(this.now()).toISOString(),
      consentVersion: turn.consentVersion, consentId: grant.consentId, source: { sourceId: chatUse.sourceId, category: chatUse.category,
        sensitivity: chatUse.sensitivity, collectionMode: chatUse.collectionMode },
    };
    const committed = await this.coordinator.apply(tx, {
      eventId: turn.turnId, turnId: turn.turnId, eventType: 'ChatTurnReviewed', source: 'chat-service', occurredAt: proof.occurredAt,
      baseVersion: tx.runtime()?.state.stateVersion ?? 0, consentVersion: turn.consentVersion,
      writeKind: 'commutative', change: { kind: 'increment', key: 'chatTurns', amount: 1 },
      provenance: { sourceId: chatUse.sourceId, evidenceIds: [turn.entityId], recordIds: [proof.recordId] },
    }, async (write, event) => {
      write.insertEntity({ ref: proof.entity, layer: 'raw_event', use: chatUse, occurredAt: proof.occurredAt, sequence: event.sequence,
        body: { type: 'chat-message', data: jsonValue({ ...reply, ...(keepInput && { message: input.message }) }) } as JsonObject });
      await write.appendProvenance(proof);
      if (keepInput) await write.appendProvenance({ ...proof, recordId: randomUUID(), kind: 'consumed',
        source: undefined, actor: { actorId: 'chat-service', kind: 'module' }, consumer: { kind: 'character', id: tx.scope.characterId } });
    });
    const advisoryContextId = await this.strategyLayer.recordUse(tx, strategy.advice, turn.consentVersion);
    let stateVersion = committed.stateVersion;
    if (keepInput && !reply.replacement) {
      const signal = observeInteraction(input.message);
      const observation = await this.hub.deriveInTransaction(tx, { entityId: randomUUID(), layer: 'role_observation', actorId: 'role-interaction',
        upstream: [proof.entity], use: chatUse, body: { signal }, consentVersion: turn.consentVersion });
      const provenance = await tx.getProvenance(observation.entityId);
      const role = await this.coordinator.apply(tx, { eventId: roleEventId(turn.turnId), eventType: 'RoleInteractionObserved', source: 'role-interaction',
        occurredAt: proof.occurredAt, parentEventId: turn.turnId, turnId: turn.turnId, baseVersion: stateVersion,
        consentVersion: turn.consentVersion, writeKind: 'exclusive', change: { kind: 'role_observed', observationId: observation.entityId, signal, rules: '1.0.0' },
        provenance: { evidenceIds: [observation.entityId], recordIds: provenance.map(({ recordId }) => recordId) } });
      stateVersion = role.stateVersion;
    }
    if ((tx.runtime()?.state.counters.chatTurns ?? 0) % windowSize === 0) {
      await this.psychology.analyzeInTransaction(tx, { expectedConsentVersion: turn.consentVersion, throughSequence: committed.sequence });
    }
    const done: ChatTurn = { ...turn, status: 'completed', stateVersion, expiresAt: 0, ...(advisoryContextId && { advisoryContextId }) };
    tx.saveChatTurn(done);
    return done;
  }

  async serve(scope: DaoScope, input: Request, admitted: Admitted, send: Sender, signal: AbortSignal) {
    const { turn, replay, input: review } = admitted;
    let strategy: Strategy = { style: 'neutral' };
    const guard = () => this.store.read(scope, async (tx) => {
      signal.throwIfAborted();
      if (input.turnType === 'message') {
        await this.#check(tx, turn.consentVersion, 'pre_external');
        if (replay) await this.#authorizedReplay(tx, turn);
        else await this.strategyLayer.check(tx, strategy.advice);
      } else if (await tx.getConsentVersion() !== turn.consentVersion) throw staleConsent('pre_external');
      if (!replay) this.#assertLease(tx, turn);
    });
    try {
      await guard();
      await send({ event: 'reply_started', data: { turnId: turn.turnId, mode: turn.mode } });
      if (replay) {
        for (const text of replay.chunks) {
          await guard();
          await send({ event: 'reply_delta', data: { turnId: turn.turnId, text } });
        }
        if (replay.replacement) { await guard(); await send(this.#replacement(turn, replay.replacement)); }
        await guard();
        await send(this.#done(turn, input, replay));
        return;
      }
      if (input.turnType === 'session_end') {
        const finalized = await this.store.write(scope, async (tx) => {
          this.#assertLease(tx, turn);
          signal.throwIfAborted();
          await this.psychology.analyzeInTransaction(tx, { expectedConsentVersion: turn.consentVersion });
          const closed: ChatTurn = { ...turn, status: 'completed', expiresAt: 0, stateVersion: tx.runtime()?.state.stateVersion ?? 0 };
          tx.saveChatTurn(closed);
          return closed;
        });
        await send(this.#done(finalized, input, { chunks: [] }));
        return;
      }

      const authorization = await this.consent.admit(scope, { ...chatUse, permission: 'allowCharacterUse' }, turn.consentVersion);
      const { reply, final } = await this.consent.execute(authorization, async (current) => {
        const controller = new AbortController();
        const modelSignal = AbortSignal.any([signal, current, controller.signal]);
        const chunks: string[] = [];
        let replacement: ReviewedReply['replacement'];
        let monitor: NodeJS.Timeout | undefined;
        let checking = false;
        try {
          if (review.decision.action !== 'allow') {
            const crisis = review.decision.findings.some(({ category }) => category === 'CRISIS_SUPPORT_REQUIRED');
            replacement = { text: crisis ? crisisReplacement : safeReplacement, decision: review.decision };
          } else {
            strategy = await this.store.read(scope, (tx) => this.strategyLayer.select(tx, input.message, !review.policy.sensitiveAction));
            await guard();
            if (strategy.advice) {
              monitor = setInterval(() => {
                if (checking || modelSignal.aborted) return;
                checking = true;
                void guard().catch((error: unknown) => controller.abort(error)).finally(() => { checking = false; });
              }, 150);
              monitor.unref();
            }
            for await (const step of reviewChatOutput(this.provider.reply({ message: input.message,
              style: strategy.style, sessionKey: JSON.stringify([scope.ownerId, scope.env, scope.characterId, scope.sessionId]) }, modelSignal), review.policy, turn.turnId)) {
              modelSignal.throwIfAborted();
              await guard();
              if (step.kind === 'replacement') { replacement = { text: safeReplacement, decision: step.decision }; break; }
              chunks.push(step.text);
              await send({ event: 'reply_delta', data: { turnId: turn.turnId, text: step.text } });
            }
            modelSignal.throwIfAborted();
          }
          return { chunks, ...(replacement && { replacement }) } satisfies ReviewedReply;
        } finally { clearInterval(monitor); controller.abort(); }
      }, async (tx, reply) => {
        signal.throwIfAborted();
        const final = await this.#commitMessage(tx, turn, input, reply, review.decision.action === 'allow' && !review.policy.sensitiveAction, strategy);
        return { reply, final };
      });
      await this.store.read(scope, async (tx) => {
        await this.#check(tx, turn.consentVersion, 'pre_commit');
        if (tx.tombstone(turn.entityId) || tx.characterUseBlocked(turn.entityId)
          || !await this.strategyLayer.canReplay(tx, final.advisoryContextId)) throw missing();
      });
      if (reply.replacement) await send(this.#replacement(turn, reply.replacement));
      await send(this.#done(final, input, reply));
    } catch (error) {
      if (!replay) await this.store.write(scope, (tx) => {
        const saved = tx.chatTurn(turn.key);
        if (saved?.lease === turn.lease && saved.status === 'running') tx.saveChatTurn({ ...saved, status: 'retryable', expiresAt: 0 });
      }).catch(() => {});
      if (!signal.aborted) await send({ event: 'error', data: frameError(error) });
    }
  }
}

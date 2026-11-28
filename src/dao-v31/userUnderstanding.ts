import { randomUUID } from 'node:crypto';
import type { DaoRequestBody, DaoResponseData, DaoScope, DaoStreamFrames, EntityRef, JsonObject } from '../contracts/dao-v31/index.ts';
import type { ConsentManager } from './consentManager.ts';
import type { PersonalDataHub } from './dataHub.ts';
import { round6 } from './determinism.ts';
import { conflict, denied, invalid, missing } from './errors.ts';
import { jsonValue } from './exactJson.ts';
import { idempotent } from './idempotency.ts';
import type { IdempotencyKey } from './idempotency.ts';
import type { ConsentedEntity, DataUse, M1PersistencePort, M1ReadTransaction, M1WriteTransaction } from './m1Types.ts';
import { staleConsent, StateCoordinator } from './stateCoordinator.ts';
import { validateSchema } from './validation.ts';
import { corroboratesHypothesis, hasDiagnosticWording, isProfileStatement } from './profileEvidence.ts';

type Profile = DaoResponseData<'getUserProfile'>;
type Item = Profile['items'][number];
type Layer = Item['layer'];
type Review = DaoRequestBody<'reviewProfileItem'>;
type Hypothesis = DaoStreamFrames['shadow_psychology']['data'];
type Evidence = Readonly<{ ref: EntityRef; use: DataUse }>;
export type ProfileOrigin = 'owner' | 'hypothesis';
export const layers = ['U0', 'U1', 'U2', 'U3', 'U4'] as const;
export const profilePurpose = 'user-understanding';
const duration = 86_400_000;
const lifetime: Record<Layer, number> = { U0: 180 * duration, U1: 2 * duration, U2: 90 * duration, U3: 30 * duration, U4: 365 * duration };

function unknownLayer(layer: Layer, now: number): Item {
  const span = lifetime[layer];
  const createdAt = Math.floor(now / span) * span;
  return { itemId: 'unknown-' + layer, layer, status: 'unknown', confidence: 'unknown', evidenceRefs: [],
    createdAt: new Date(createdAt).toISOString(), expiresAt: new Date(createdAt + span).toISOString() };
}

function profileText(value: string) {
  const clean = value.normalize('NFKC').trim();
  if (!clean || [...clean].length > 400 || /[\u0000-\u001f\u007f]/u.test(clean)) throw invalid('Invalid profile statement');
  return clean;
}

export function ownerProfileNote(data: JsonObject) {
  const { title, layer } = data;
  if (typeof title !== 'string' || typeof layer !== 'string' || !layers.includes(layer as Layer)) throw invalid('A profile note requires a valid layer and title');
  return { layer: layer as Layer, title: profileText(title) };
}

function itemFrom(entity: ConsentedEntity): Item {
  return validateSchema<Item>('ProfileItem', entity.body.item);
}

function originOf(entity: ConsentedEntity): ProfileOrigin {
  return entity.body.origin === 'owner' ? 'owner' : 'hypothesis';
}

export class UserUnderstanding {
  constructor(private readonly store: M1PersistencePort, private readonly hub: PersonalDataHub,
    private readonly consent: ConsentManager, private readonly coordinator: StateCoordinator, private readonly now = Date.now) {}

  async addNote(tx: M1WriteTransaction, layer: Layer, title: string, evidence: Evidence, version: number) {
    const stated = isProfileStatement(title);
    return this.#insert(tx, { layer, title: stated ? title : undefined, origin: 'owner',
      status: stated ? 'candidate' : 'unknown', confidence: stated ? 1 : 'unknown', evidence: [evidence.ref] },
      { ...evidence.use, purpose: profilePurpose }, version);
  }

  async addHypothesis(tx: M1WriteTransaction, hypothesis: Hypothesis, use: DataUse, version: number) {
    const profileUse = { ...use, purpose: profilePurpose };
    const consent = await this.consent.view(tx);
    if (!consent.resolve(profileUse, 'allowPsychologicalInference')) return;
    if (hypothesis.mode !== 'Shadow' || !hypothesis.alternativeExplanations.length || !hypothesis.evidenceRefs.length) return;
    if (![...hypothesis.evidenceRefs, ...hypothesis.counterEvidenceRefs].every((id) => {
      const entity = tx.entity(id);
      return entity && consent.resolve({ ...entity.use, purpose: profilePurpose }, 'allowPsychologicalInference');
    })) return;
    const layer = ['stress_coping', 'emotion_regulation', 'cognitive_appraisal'].includes(hypothesis.framework) ? 'U1' : 'U3';
    const refs = [{ kind: 'hypothesis', entityId: hypothesis.hypothesisId }] as const;
    const supported = corroboratesHypothesis(tx, hypothesis) && !hasDiagnosticWording(hypothesis.summary);
    await this.#insert(tx, { layer, title: supported ? hypothesis.summary : undefined, origin: 'hypothesis',
      status: supported ? 'candidate' : 'unknown', confidence: supported ? hypothesis.confidence : 'unknown',
      evidence: refs, maxExpiry: Date.parse(hypothesis.expiresAt) }, profileUse, version);
  }

  async #insert(tx: M1WriteTransaction, fields: {
    layer: Layer; title?: string; origin: ProfileOrigin; status: Item['status']; confidence: Item['confidence'];
    evidence: readonly EntityRef[]; maxExpiry?: number;
  }, use: DataUse, version: number) {
    const now = this.now();
    const id = randomUUID();
    const item: Item = {
      itemId: id, layer: fields.layer, status: fields.status, confidence: fields.confidence,
      ...(fields.title && { summary: fields.title }),
      evidenceRefs: fields.status === 'rejected' ? [] : fields.evidence.map(({ entityId }) => entityId),
      createdAt: new Date(now).toISOString(), expiresAt: new Date(Math.min(now + lifetime[fields.layer], fields.maxExpiry ?? Infinity)).toISOString(),
    };
    validateSchema<Item>('ProfileItem', item);
    tx.bumpProfileVersion();
    await this.hub.deriveInTransaction(tx, { entityId: id, layer: 'profile_item', upstream: fields.evidence, use,
      body: jsonValue({ item, origin: fields.origin, revision: tx.profileVersion() }) as JsonObject,
      consentVersion: version, actorId: 'user-understanding' });
    return item;
  }

  #view(tx: M1ReadTransaction, entity: ConsentedEntity): Item {
    const item = itemFrom(entity);
    if (item.expiresAt && Date.parse(item.expiresAt) <= this.now()) {
      return { itemId: item.itemId, layer: item.layer, status: 'expired', confidence: 'unknown',
        createdAt: item.createdAt, expiresAt: item.expiresAt, evidenceRefs: [] } satisfies Item;
    }
    const hypothesis = originOf(entity) === 'hypothesis' && item.evidenceRefs.length === 1
      ? tx.entity(item.evidenceRefs[0])?.body.hypothesis : undefined;
    const supported = originOf(entity) !== 'hypothesis' || (hypothesis !== undefined
      && corroboratesHypothesis(tx, validateSchema<Hypothesis>('PsychologyHypothesis', hypothesis)));
    if (item.status !== 'rejected' && (!supported || item.status === 'unknown' || (item.summary && !isProfileStatement(item.summary) && originOf(entity) === 'owner')
      || (item.summary && hasDiagnosticWording(item.summary)))) {
      const { summary: _summary, ...details } = item;
      return { ...details, status: 'unknown', confidence: 'unknown' };
    }
    if (item.status === 'candidate' && typeof item.confidence === 'number' && originOf(entity) === 'hypothesis') {
      return { ...item, confidence: round6(item.confidence * 2 ** (-Math.max(0, this.now() - Date.parse(item.createdAt)) / lifetime[item.layer])) };
    }
    return item;
  }

  async view(tx: M1ReadTransaction): Promise<Profile> {
    const byLayer = new Map<Layer, Item[]>();
    const entities = tx.entities('profile_item');
    const visible = await this.hub.authorizedEvidence(tx, entities.map(({ ref }) => ref));
    for (const entity of entities) {
      if (!visible.has(entity.ref.entityId)) continue;
      const item = this.#view(tx, entity);
      const items = byLayer.get(item.layer) ?? [];
      items.push(item);
      byLayer.set(item.layer, items);
    }
    const now = this.now();
    const items = layers.flatMap((layer): Item[] => byLayer.get(layer) ?? [unknownLayer(layer, now)]);
    return { version: tx.profileVersion(), items };
  }

  get(scope: DaoScope) {
    return this.store.read(scope, async (tx) => ({ data: await this.view(tx), version: await tx.getConsentVersion() }));
  }

  async #sources(tx: M1ReadTransaction, entity: ConsentedEntity) {
    const observations = new Map<string, EntityRef>();
    const visited = new Set<string>();
    const pending = [entity.ref];
    while (pending.length) {
      const ref = pending.pop()!;
      if (visited.has(ref.entityId)) continue;
      visited.add(ref.entityId);
      if (ref.kind === 'event' || ref.kind === 'observation') observations.set(ref.entityId, ref);
      else pending.push(...(await tx.getProvenance(ref.entityId)).flatMap(({ upstream }) => upstream));
    }
    return [...observations.values()];
  }

  async review(scope: DaoScope, id: string, input: Review, key: IdempotencyKey): Promise<DaoResponseData<'reviewProfileItem'>> {
    const response = await this.store.write(scope, async (tx) => {
      if (await tx.getConsentVersion() !== input.expectedConsentVersion) throw staleConsent('pre_commit');
      const { result } = await idempotent(tx, key, async () => {
        const target = tx.entity(id);
        if (!target || target.layer !== 'profile_item') throw missing();
        if (!(await this.hub.authorizedEvidence(tx, [target.ref])).size) throw denied();
        const current = this.#view(tx, target);
        if (['expired', 'rejected'].includes(current.status)) throw conflict('Profile item is no longer reviewable');
        const version = input.expectedConsentVersion;
        const requestId = randomUUID();
        const occurredAt = new Date(this.now()).toISOString();
        const event = (audit?: { evidenceIds: readonly string[]; recordIds: readonly string[] }) =>
          this.coordinator.apply(tx, { eventId: requestId, eventType: 'ProfileReviewed', source: 'user-understanding',
          occurredAt, baseVersion: tx.runtime()?.state.stateVersion ?? 0, consentVersion: version,
          writeKind: 'governed', governanceApproved: true, change: { kind: 'mark' }, ...(audit && { provenance: audit }) });

        if (input.action === 'confirm') {
          if (current.status === 'unknown' || !current.summary) throw conflict('Profile item needs an explicit correction or more evidence');
          if (current.status === 'confirmed' || current.status === 'corrected') return { itemId: id, invalidated: [] };
          tx.bumpProfileVersion();
          tx.saveProfileBody(id, jsonValue({ item: { ...current, status: 'confirmed', confidence: 1 },
            origin: originOf(target), revision: tx.profileVersion() }) as JsonObject);
          await event();
          await tx.appendProvenance({ recordId: randomUUID(), scope, kind: 'processed', entity: target.ref, upstream: [],
            actor: { actorId: scope.ownerId, kind: 'user' }, occurredAt, consentVersion: version, versions: { rule: 'profile-owner-review/1.0.0' } });
          return { itemId: id, invalidated: [] };
        }
        const correction = input.action === 'correct' ? profileText(input.correction) : undefined;
        if (correction !== undefined && !isProfileStatement(correction)) throw invalid('A correction must be a definite, non-diagnostic statement');
        const evidence = await this.#sources(tx, target);
        if (!evidence.length) throw conflict('Profile item has no retained source evidence');
        const roots = [target.ref, ...(await tx.getProvenance(id)).flatMap(({ upstream }) => upstream).filter(({ kind }) => kind === 'hypothesis')];
        const ids = new Set(roots.flatMap(({ entityId }) => tx.descendants(entityId)));
        const invalidated = [...ids].flatMap((entityId) => { const row = tx.entity(entityId); return row ? [row.ref] : []; });
        tx.removeEntities(invalidated.map((ref) => ({ ref, requestId, forgottenAt: occurredAt })));
        const reason = input.action === 'correct' ? 'profile-corrected' : 'profile-rejected';
        const recordIds: string[] = [];
        for (const anchor of evidence) {
          const recordId = randomUUID();
          await tx.appendProvenance({ recordId, scope, kind: 'invalidated', entity: anchor, upstream: [],
            actor: { actorId: scope.ownerId, kind: 'user' }, occurredAt, consentVersion: version,
            invalidation: { requestId, reason, affected: invalidated } });
          recordIds.push(recordId);
        }
        await event({ evidenceIds: evidence.map(({ entityId }) => entityId), recordIds });
        if (invalidated.some(({ kind }) => kind === 'memory')) tx.rebuildMemoryIndex();
        const item = await this.#insert(tx, { layer: current.layer, title: correction, origin: 'owner',
          status: correction ? 'corrected' : 'rejected', confidence: correction ? 1 : 'unknown', evidence }, target.use, version);
        return { itemId: item.itemId, invalidated };
      });
      const entity = tx.entity(result.itemId);
      if (!entity || !(await this.hub.authorizedEvidence(tx, [entity.ref])).size) throw missing();
      return { item: this.#view(tx, entity), invalidated: result.invalidated };
    });
    if (response.invalidated.length) await this.store.compactDeleted(scope.env);
    return response;
  }

  async preference(tx: M1ReadTransaction, entity: ConsentedEntity) {
    if (entity.layer !== 'profile_item' || originOf(entity) !== 'owner' || entity.use.category !== 'UserProvided'
      || !['Public', 'Personal'].includes(entity.use.sensitivity)) return;
    const item = this.#view(tx, entity);
    if (!item.summary || !item.expiresAt || item.layer !== 'U2' || !['confirmed', 'corrected'].includes(item.status)) return;
    const use = { ...entity.use, purpose: 'role-advisory' };
    if (!(await this.consent.view(tx)).resolve(use, 'allowCharacterUse')
      || !(await this.hub.authorizedEvidence(tx, [entity.ref], 'allowCharacterUse')).size) return;
    return { ref: entity.ref, use, summary: item.summary, expiresAt: Date.parse(item.expiresAt) };
  }

  async preferences(tx: M1ReadTransaction) {
    const revision = (entity: ConsentedEntity) => Number(entity.body.revision ?? 0);
    const candidates = [...tx.entities('profile_item')].sort((a, b) => revision(b) - revision(a) || b.sequence - a.sequence);
    const result: { ref: EntityRef; use: DataUse; summary: string; expiresAt: number }[] = [];
    for (const entity of candidates) {
      const item = await this.preference(tx, entity);
      if (item) result.push(item);
    }
    return result;
  }
}

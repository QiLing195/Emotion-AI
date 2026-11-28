import { createHash, randomUUID } from 'node:crypto';
import type { DaoRequestBody, DaoScope, DaoStreamFrames } from '../contracts/dao-v31/index.ts';
import type { ConsentManager } from './consentManager.ts';
import { psychologicalEvidenceUse } from './dataHub.ts';
import type { PersonalDataHub } from './dataHub.ts';
import { chatUse, isChatMessage } from './chatTypes.ts';
import { denied, invalid } from './errors.ts';
import { idempotent } from './idempotency.ts';
import type { IdempotencyKey } from './idempotency.ts';
import type { ConsentedEntity, M1PersistencePort, M1ReadTransaction, M1WriteTransaction } from './m1Types.ts';
import { staleConsent } from './stateCoordinator.ts';
import { validateSchema } from './validation.ts';

type Hypothesis = DaoStreamFrames['shadow_psychology']['data'];
type Draft = Pick<Hypothesis, 'framework' | 'summary' | 'evidenceRefs' | 'counterEvidenceRefs' | 'alternativeExplanations' | 'confidence'>;
type Window = DaoRequestBody<'analyzePsychology'>;
type Position = Readonly<{ sequence: number; id: string }>;
type Framework = Readonly<{ id: string; signals: RegExp; counter: RegExp; summary: string; alternative: string }>;
const lifetimeMs = 14 * 86_400_000;
const windowSize = 8;
const frameworks: readonly Framework[] = [
  { id: 'cognitive_appraisal', signals: /担心|失败|worr(?:y|ied)|fail/iu, counter: /顺利|能应付|went well|manageable/iu,
    summary: '事件的预期后果可能影响了当下感受。', alternative: '当前任务的客观难度或暂时疲劳也能解释同样的反应。' },
  { id: 'attachment', signals: /亲密|被拒绝|lonely|rejected|closeness/iu, counter: /有支持|很安心|supported|felt secure/iu,
    summary: '这段互动里的安全感或支持需求值得继续观察。', alternative: '单次拒绝、沟通时机或对方的临时安排也可能解释这次体验。' },
  { id: 'stress_coping', signals: /压力|紧绷|超负荷|stress|overwhelm/iu, counter: /放松|有余裕|relaxed|at ease/iu,
    summary: '近期感受可能和具体压力源及应对资源有关。', alternative: '短期工作量变化、睡眠或环境变化也可能解释这些表现。' },
  { id: 'self_determination', signals: /自主|被迫|选择权|autonomy|forced|no choice/iu, counter: /自愿|自己决定|chose|voluntary/iu,
    summary: '任务中的选择感、胜任感或归属感可能影响参与意愿。', alternative: '任务资源与时间安排的变化也可能影响投入程度。' },
  { id: 'emotion_regulation', signals: /冷静|平复|压抑|calm down|suppress|reframe/iu, counter: /难以平复|still upset|did not help/iu,
    summary: '记录提到的策略可能和当时的情绪调节有关。', alternative: '感受的变化也可能由事件结束或休息自然带来。' },
  { id: 'interpersonal', signals: /冲突|误会|边界|conflict|misunderst|boundar/iu, counter: /解决|澄清|resolved|clarified/iu,
    summary: '这次互动的期待或沟通边界可能有待澄清。', alternative: '信息不全、称谓歧义或语言风格差异同样可能造成误会。' },
];

export const psychologyFrameworks = Object.freeze(frameworks.map(({ id }) => id));
const normalized = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const distinct = (items: readonly string[]) => new Set(items).size === items.length;
const diagnosis = /(?:确诊|患有|人格障碍|you (?:have|are diagnosed with)|diagnos(?:is|ed))/iu;

export function validateHypothesis(draft: Draft, authorized: ReadonlySet<string>) {
  const evidence = [...draft.evidenceRefs, ...draft.counterEvidenceRefs];
  const summary = normalized(draft.summary);
  const alternatives = draft.alternativeExplanations.map(normalized);
  return psychologyFrameworks.includes(draft.framework) && Boolean(summary) && summary.length <= 400
    && draft.evidenceRefs.length >= 1 && evidence.length <= windowSize && distinct(evidence)
    && evidence.every((id) => authorized.has(id))
    && alternatives.length >= 1 && alternatives.length <= 4 && distinct(alternatives)
    && alternatives.every((value) => value.length >= 8 && value.length <= 400 && value !== summary && !diagnosis.test(value))
    && !diagnosis.test(summary)
    && (draft.confidence === 'unknown' || (Number.isFinite(draft.confidence) && draft.confidence >= 0 && draft.confidence <= 0.65));
}

function evidenceText(entity: ConsentedEntity): string {
  if (typeof entity.body.summary === 'string') return entity.body.summary.slice(0, 400);
  const detail = entity.body.data;
  if (isChatMessage(entity) && detail && typeof detail === 'object' && !Array.isArray(detail)
    && 'message' in detail && typeof detail.message === 'string') return detail.message.slice(0, 400);
  return '';
}

function hypothesisId(framework: string, refs: readonly string[]) {
  return 'shadow-' + createHash('sha256').update(JSON.stringify([framework, [...refs].sort()])).digest('hex');
}

export function hypothesisFrom(entity: ConsentedEntity, now: number): Hypothesis | null {
  if (entity.layer !== 'hypothesis' || entity.body.hypothesis === undefined) return null;
  const hypothesis = validateSchema<Hypothesis>('PsychologyHypothesis', entity.body.hypothesis);
  return Date.parse(hypothesis.expiresAt) > now ? hypothesis : null;
}

export class PsychologicalAnalyst {
  constructor(private readonly store: M1PersistencePort, private readonly hub: PersonalDataHub,
    private readonly consent: ConsentManager, private readonly now = Date.now,
    private readonly onCandidate?: (tx: M1WriteTransaction, candidate: Hypothesis, use: ConsentedEntity['use'], version: number) => Promise<void>) {}

  analyze(scope: DaoScope, input: Window, key?: IdempotencyKey) {
    return this.store.write(scope, async (tx) => {
      const { result } = await idempotent(tx, key, async () => {
        await this.analyzeInTransaction(tx, input, true);
        return { jobId: randomUUID(), mode: 'Shadow' as const };
      });
      return result;
    });
  }

  async analyzeInTransaction(tx: M1WriteTransaction, input: Window, manual = false) {
    const version = await tx.getConsentVersion();
    if (version !== input.expectedConsentVersion) throw staleConsent('pre_commit');
    const from = input.fromSequence ?? 0;
    const through = input.throughSequence ?? Number.MAX_SAFE_INTEGER;
    if (from > through) throw invalid('Invalid Shadow analysis window');
    const grants = await this.consent.view(tx);
    const candidates = [...tx.entities('observation'), ...tx.entities('raw_event').filter(isChatMessage)]
      .filter((entity) => entity.sequence >= from && entity.sequence <= through && evidenceText(entity)
        && grants.resolve(psychologicalEvidenceUse(entity), 'allowPsychologicalInference'))
      .sort((a, b) => b.sequence - a.sequence || a.ref.entityId.localeCompare(b.ref.entityId));
    const window: ConsentedEntity[] = [];
    for (const candidate of candidates) {
      if ((await this.hub.authorizedEvidence(tx, [candidate.ref])).size) window.push(candidate);
      if (window.length === windowSize) break;
    }
    if (!window.length && manual) {
      const available = (await tx.listConsents()).some((grant) => {
        const chat = grant.sourceId === chatUse.sourceId && grant.collectionMode === chatUse.collectionMode;
        const purpose = chat ? 'shadow-analysis' : grant.purposes[0];
        return purpose && grants.resolve({ ...grant, purpose, ...(chat && { dataScope: chatUse.dataScope }) }, 'allowPsychologicalInference');
      });
      if (!available) throw denied('Shadow analysis requires psychological inference permission');
    }
    const authorized = new Set(window.map(({ ref }) => ref.entityId));
    const time = this.now();
    for (const framework of frameworks) {
      const supporting = window.filter((entity) => framework.signals.test(evidenceText(entity)) && !framework.counter.test(evidenceText(entity)));
      const contradicting = window.filter((entity) => framework.counter.test(evidenceText(entity)));
      const all = [...supporting, ...contradicting];
      const draft: Draft = {
        framework: framework.id, summary: framework.summary, evidenceRefs: supporting.map(({ ref }) => ref.entityId),
        counterEvidenceRefs: contradicting.map(({ ref }) => ref.entityId), alternativeExplanations: [framework.alternative],
        confidence: supporting.length < 2 || contradicting.length >= supporting.length ? 'unknown' : contradicting.length ? 0.4 : 0.55,
      };
      if (!validateHypothesis(draft, authorized)) continue;
      const id = hypothesisId(framework.id, all.map(({ ref }) => ref.entityId));
      if (tx.entity(id) || tx.tombstone(id)) continue;
      const first = supporting[0];
      const use = psychologicalEvidenceUse(first);
      await this.hub.deriveInTransaction(tx, { entityId: id, layer: 'hypothesis', shadow: true,
        upstream: all.map(({ ref }) => ref), use, body: { summary: draft.summary },
        consentVersion: version, versions: { rule: 'psychology-shadow/1.0.0' }, actorId: 'psychological-analyst' });
      const hypothesis: Hypothesis = {
        ...draft, hypothesisId: id, mode: 'Shadow', scope: tx.scope, status: 'candidate',
        createdAt: new Date(time).toISOString(), expiresAt: new Date(time + lifetimeMs).toISOString(),
        provenanceIds: (await tx.getProvenance(id)).map(({ recordId }) => recordId),
      };
      validateSchema<Hypothesis>('PsychologyHypothesis', hypothesis);
      tx.sealHypothesis(id, hypothesis);
      await this.onCandidate?.(tx, hypothesis, use, version);
      tx.enqueue({ event: 'shadow_psychology', entityId: id });
    }
  }

  async view(tx: M1ReadTransaction, id: string, visible?: ReadonlySet<string>) {
    const entity = tx.entity(id);
    if (!entity || !(visible ?? await this.hub.authorizedEvidence(tx, [entity.ref])).has(id)) return null;
    const hypothesis = hypothesisFrom(entity, this.now());
    if (!hypothesis) return null;
    const grants = await this.consent.view(tx);
    return [...hypothesis.evidenceRefs, ...hypothesis.counterEvidenceRefs].every((ref) => {
      const evidence = tx.entity(ref);
      return evidence && grants.resolve(psychologicalEvidenceUse(evidence), 'allowPsychologicalInference');
    }) ? hypothesis : null;
  }

  list(scope: DaoScope, after: Position, limit: number) {
    return this.store.read(scope, async (tx) => {
      const visible = (await this.hub.visible(tx)).entities;
      const found: { position: Position; hypothesis: Hypothesis }[] = [];
      for (const entity of tx.entities('hypothesis')) {
        const id = entity.ref.entityId;
        if (entity.sequence < after.sequence || (entity.sequence === after.sequence && id <= after.id)) continue;
        const hypothesis = await this.view(tx, id, visible);
        if (hypothesis) found.push({ position: { sequence: entity.sequence, id }, hypothesis });
        if (found.length > limit) break;
      }
      return { items: found.slice(0, limit).map(({ hypothesis }) => hypothesis),
        next: found.length > limit ? found[limit - 1].position : undefined, version: await tx.getConsentVersion() };
    });
  }
}

import { round6 } from './determinism.ts';
import { invalid } from './errors.ts';
import { isIdentifier } from './sessionAuth.ts';

export const constitution = Object.freeze({
  id: 'dao-constitution-v1',
  anchors: Object.freeze({ warmth: 0.65, clarity: 0.6, autonomy: 0.75 }),
  radius: 0.15,
  maxStep: 0.00007,
});
type Trait = keyof typeof constitution.anchors;
export const interactionSignals = ['ordinary', 'appreciation', 'request_clarity', 'express_boundary', 'friction'] as const;
export type InteractionSignal = typeof interactionSignals[number];
export type RoleInteraction = Readonly<{
  kind: 'role_observed'; observationId: string; signal: InteractionSignal; rules: '1.0.0';
}>;
export type PersonaState = Readonly<{
  version: number; constitutionId: string; traits: Readonly<Record<Trait, number>>;
  interactionObservationIds: readonly string[];
}>;
export type RoleRelationship = Readonly<{ version: number; affinity: number; trust: number }>;

export const initialPersona: PersonaState = Object.freeze({
  version: 0, constitutionId: constitution.id, traits: constitution.anchors, interactionObservationIds: Object.freeze([]),
});
export const initialRoleRelationship: RoleRelationship = Object.freeze({ version: 0, affinity: 0, trust: 0 });
export const roleEventId = (turnId: string) => 'role-' + turnId;

const targets: Readonly<Record<InteractionSignal, Readonly<Record<Trait, number>>>> = {
  ordinary: { warmth: 0.06, clarity: 0.04, autonomy: 0.03 },
  appreciation: { warmth: 0.12, clarity: 0.06, autonomy: 0.03 },
  request_clarity: { warmth: 0.05, clarity: 0.14, autonomy: 0.06 },
  express_boundary: { warmth: 0.04, clarity: 0.08, autonomy: 0.13 },
  friction: { warmth: -0.10, clarity: 0.04, autonomy: 0.10 },
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function validateRoleInteraction(value: RoleInteraction) {
  if (value.rules !== '1.0.0' || !isIdentifier(value.observationId) || !interactionSignals.includes(value.signal)
    || Object.keys(value).length !== 4) throw invalid('Invalid role interaction event');
}

export function projectRoleObservation(persona: PersonaState, relationship: RoleRelationship, change: RoleInteraction) {
  const update = (trait: Trait) => {
    const anchor = constitution.anchors[trait];
    const current = persona.traits[trait];
    const delta = (anchor + targets[change.signal][trait] - current) * 0.001;
    return round6(clamp(current + clamp(delta, -constitution.maxStep, constitution.maxStep), anchor - constitution.radius, anchor + constitution.radius));
  };
  const affinityTarget = change.signal === 'friction' ? -0.2 : change.signal === 'appreciation' ? 0.65 : 0.25;
  const trustTarget = change.signal === 'friction' ? 0.15 : 0.55;
  return {
    personality: {
      version: persona.version + 1, constitutionId: constitution.id,
      traits: { warmth: update('warmth'), clarity: update('clarity'), autonomy: update('autonomy') },
      interactionObservationIds: [...persona.interactionObservationIds.slice(-63), change.observationId],
    } satisfies PersonaState,
    relationship: {
      version: relationship.version + 1,
      affinity: round6(clamp(relationship.affinity + (affinityTarget - relationship.affinity) * 0.005, -1, 1)),
      trust: round6(clamp(relationship.trust + (trustTarget - relationship.trust) * 0.003, 0, 1)),
    } satisfies RoleRelationship,
  };
}

/** Select a role observation from the direct turn, with a closed vocabulary. */
export function observeInteraction(message: string): InteractionSignal {
  const text = message.normalize('NFKC').trim();
  if (/^(?:请停止|不要称呼我|我想结束|(?:please stop|do not call me)\b)/iu.test(text)) return 'express_boundary';
  if (/^(?:请|能否|可以)?(?:解释|展开|分步骤)|^(?:please )?(?:explain|elaborate|walk me through)\b/iu.test(text)) return 'request_clarity';
  if (/^(?:谢谢|感谢|thanks|thank you)/iu.test(text)) return 'appreciation';
  if (/^(?:我不同意|你理解错了|(?:i disagree|you misunderstood)\b)/iu.test(text)) return 'friction';
  return 'ordinary';
}

import { randomUUID } from 'node:crypto';
import type { EntityRef } from '../contracts/dao-v31/index.ts';
import type { PersonalDataHub } from './dataHub.ts';
import { conflict } from './errors.ts';
import type { DataUse, M1ReadTransaction, M1WriteTransaction } from './m1Types.ts';
import type { UserUnderstanding } from './userUnderstanding.ts';

export type ReplyStyle = 'neutral' | 'concise' | 'step_by_step';
type Advice = Readonly<{ source: EntityRef; use: DataUse; version: number; expiresAt: number; style: Exclude<ReplyStyle, 'neutral'> }>;
export type Strategy = Readonly<{ style: ReplyStyle; advice?: Advice }>;

function directStyle(message: string): ReplyStyle {
  const text = message.normalize('NFKC').trim();
  if (/^(?:请|可以)?(?:简洁|简短|简单|一句话)|^(?:please )?(?:be brief|briefly|keep it short)\b/iu.test(text)) return 'concise';
  if (/^(?:请|能否|可以)?(?:详细|解释|分步骤|逐步)|^(?:please )?(?:explain|walk me through|step by step)\b/iu.test(text)) return 'step_by_step';
  return 'neutral';
}

function preferenceStyle(summary: string) {
  const text = summary.normalize('NFKC').trim();
  if (/^(?:我偏好简洁回复|我喜欢简短回复|i prefer concise replies)[。.!！]?$/iu.test(text)) return 'concise';
  if (/^(?:我偏好分步骤回复|我喜欢分步骤回复|i prefer step-by-step replies)[。.!！]?$/iu.test(text)) return 'step_by_step';
}

/** Advisory carries only an approved presentation hint across the role boundary. */
export class StrategyLayer {
  constructor(private readonly hub: PersonalDataHub, private readonly understanding: UserUnderstanding, private readonly now = Date.now) {}

  async select(tx: M1ReadTransaction, message: string, allowAdvisory: boolean): Promise<Strategy> {
    const direct = directStyle(message);
    if (direct !== 'neutral' || !allowAdvisory) return { style: direct };
    for (const item of await this.understanding.preferences(tx)) {
      const style = preferenceStyle(item.summary);
      if (!style) continue;
      const advice: Advice = { source: item.ref, use: item.use, version: tx.profileVersion(), expiresAt: item.expiresAt, style };
      return { style, advice };
    }
    return { style: 'neutral' };
  }

  async check(tx: M1ReadTransaction, advice?: Advice) {
    if (!advice) return;
    const source = tx.entity(advice.source.entityId);
    if (advice.version !== tx.profileVersion() || advice.expiresAt <= this.now()
      || !source || !await this.understanding.preference(tx, source)) {
      throw conflict('Advisory context changed before use');
    }
  }

  async recordUse(tx: M1WriteTransaction, advice: Advice | undefined, consentVersion: number) {
    if (!advice) return;
    await this.check(tx, advice);
    const context = await this.hub.deriveInTransaction(tx, {
      entityId: randomUUID(), layer: 'role_context', actorId: 'advisory-strategy', upstream: [advice.source], use: advice.use,
      body: { style: advice.style, expiresAt: advice.expiresAt }, consentVersion,
    });
    return context.entityId;
  }

  async canReplay(tx: M1ReadTransaction, id?: string) {
    if (!id) return true;
    const entity = tx.entity(id);
    return Boolean(entity?.layer === 'role_context' && typeof entity.body.expiresAt === 'number'
      && entity.body.expiresAt > this.now() && (await this.hub.authorizedEvidence(tx, [entity.ref], 'allowCharacterUse')).size);
  }
}

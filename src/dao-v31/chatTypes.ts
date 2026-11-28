import type { DaoChatFrames, OutputMode, SafetyDecision } from '../contracts/dao-v31/index.ts';
import type { ConsentedEntity, DataUse } from './m1Types.ts';

export const chatUse = { sourceId: 'dao-chat', category: 'UserProvided', sensitivity: 'Personal',
  collectionMode: 'on_demand', purpose: 'chat-reply', dataScope: ['chat-message'] } as const satisfies DataUse;

export function isChatMessage(entity: Pick<ConsentedEntity, 'layer' | 'body' | 'use'>) {
  return entity.layer === 'raw_event' && entity.body.type === 'chat-message'
    && entity.use.sourceId === chatUse.sourceId && entity.use.category === chatUse.category
    && entity.use.sensitivity === chatUse.sensitivity && entity.use.collectionMode === chatUse.collectionMode
    && entity.use.purpose === chatUse.purpose;
}

export type ChatTurn = Readonly<{
  key: string; fingerprint: string; turnId: string; entityId: string; consentVersion: number;
  lease: string; expiresAt: number; status: 'running' | 'retryable' | 'completed' | 'forgotten';
  mode: OutputMode; stateVersion?: number; advisoryContextId?: string;
}>;
export type ReviewedReply = Readonly<{ chunks: readonly string[]; replacement?: { text: string; decision: SafetyDecision } }>;
export type ChatFrame = { [K in keyof DaoChatFrames]: { event: K; data: DaoChatFrames[K]['data'] } }[keyof DaoChatFrames];

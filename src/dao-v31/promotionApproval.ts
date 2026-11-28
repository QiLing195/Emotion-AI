import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DaoScope } from '../contracts/dao-v31/index.ts';
import { denied } from './errors.ts';
import { isIdentifier, isScope, sessionKey } from './sessionAuth.ts';

export type ApprovalTarget = Readonly<{
  scope: DaoScope; experimentId: string; evaluationRunId: string; stateVersion: number; consentVersion: number;
}>;

const maximumSeconds = 900;
const validVersion = (version: number) => Number.isSafeInteger(version) && version >= 0;

function auth(secret: string, target: ApprovalTarget, base: string) {
  const { scope, experimentId, evaluationRunId, stateVersion, consentVersion } = target;
  return createHmac('sha256', sessionKey(secret)).update('dao-promotion-v1.').update(JSON.stringify([
    base, scope.ownerId, scope.env, scope.characterId, scope.sessionId, experimentId, evaluationRunId, stateVersion, consentVersion,
  ])).digest();
}

export function signPromotionApproval(secret: string, target: ApprovalTarget, seconds = 300, now = Date.now()) {
  if (!isScope(target.scope) || target.scope.env !== 'prod' || ![target.experimentId, target.evaluationRunId].every(isIdentifier)
    || ![target.stateVersion, target.consentVersion].every(validVersion) || !Number.isInteger(seconds) || seconds < 1 || seconds > maximumSeconds) {
    throw new Error('Invalid approval target or lifetime');
  }
  const issued = Math.floor(now / 1000);
  const base = `p1.${issued}.${issued + seconds}.${randomUUID()}`;
  return base + '.' + auth(secret, target, base).toString('base64url');
}

export function verifyPromotionApproval(secret: string | undefined, id: string, target: ApprovalTarget, now: number) {
  const match = /^(p1\.(\d{1,11})\.(\d{1,11})\.[0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/u.exec(id);
  if (!secret || !match || !/^[a-f0-9]{64}$/iu.test(secret)) throw denied('A valid human promotion approval is required');
  const [, base, issuedAt, expiresAt, token] = match;
  const current = Math.floor(now / 1000);
  if (Number(issuedAt) > current || Number(expiresAt) <= current || Number(expiresAt) - Number(issuedAt) > maximumSeconds) {
    throw denied('The promotion approval has expired or is not yet valid');
  }
  const received = Buffer.from(token, 'base64url');
  const expected = auth(secret, target, base);
  if (received.length !== expected.length || received.toString('base64url') !== token || !timingSafeEqual(received, expected)) {
    throw denied('The promotion approval does not match this evaluation and production state');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [characterId, sessionId, experimentId, evaluationRunId, state, consent, seconds = '300', ...extra] = process.argv.slice(2);
  const { DAO_OWNER_ID: ownerId, DAO_PROMOTION_SECRET: secret } = process.env;
  const scope: unknown = { ownerId, env: 'prod', characterId, sessionId };
  try {
    if (!secret || !isScope(scope) || extra.length || !/^\d+$/u.test(state) || !/^\d+$/u.test(consent)) {
      throw new Error('Usage: node src/dao-v31/promotionApproval.ts <characterId> <sessionId> <experimentId> <evaluationRunId> <stateVersion> <consentVersion> [seconds]');
    }
    process.stdout.write(signPromotionApproval(secret, { scope, experimentId, evaluationRunId,
      stateVersion: Number(state), consentVersion: Number(consent) }, Number(seconds)) + '\n');
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'Unable to sign approval') + '\n');
    process.exitCode = 1;
  }
}

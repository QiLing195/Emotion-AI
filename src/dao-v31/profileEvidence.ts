import type { DaoStreamFrames } from '../contracts/dao-v31/index.ts';
import { isChatMessage } from './chatTypes.ts';
import type { ConsentedEntity, M1ReadTransaction } from './m1Types.ts';

type Hypothesis = DaoStreamFrames['shadow_psychology']['data'];

// Explicit diagnosis wording stays with the source record, outside the profile and strategy.
export function hasDiagnosticWording(text: string) {
  return /诊断|确诊|患有|人格障碍|抑郁症|焦虑症|双相障碍|精神分裂症|(?:diagnos\w*|clinical depression|(?:personality|bipolar|anxiety) disorder|schizophrenia)\b/iu.test(text.normalize('NFKC'));
}

const uncertainty = /(?:也许|可能|大概|不知道|不确定|说不准|待定|缺少信息|信息不足|猜测|存疑|听说|传闻|转述|如果|假设|\b(?:maybe|perhaps|possibly|apparently|hypothetically|reportedly|not sure|unconfirmed|unclear|don't know|no information|if)\b)/iu;

export function isProfileStatement(text: string) {
  return !hasDiagnosticWording(text) && !uncertainty.test(text) && !/[？?]/u.test(text);
}

function sourceText(entity: ConsentedEntity) {
  if (entity.layer === 'observation' && typeof entity.body.summary === 'string') return entity.body.summary;
  const data = entity.body.data;
  if (isChatMessage(entity) && data && typeof data === 'object' && 'message' in data && typeof data.message === 'string') return data.message;
  return '';
}

function directReport(text: string) {
  return /^(?:我|本人|i\b)/iu.test(text) && isProfileStatement(text)
    && !/["“”「」『』]|(?:我(?:没有|没|并不|不觉得|不是|朋友|同事|家人|转发|读到|查过)|别人说|\b(?:i (?:do not|don't|did not|didn't|never|am not|read|heard|quoted|forwarded)|someone said)\b)/iu.test(text);
}

export function corroboratesHypothesis(tx: M1ReadTransaction, hypothesis: Pick<Hypothesis, 'confidence' | 'evidenceRefs' | 'counterEvidenceRefs'>) {
  if (typeof hypothesis.confidence !== 'number' || hypothesis.counterEvidenceRefs.length > 0) return false;
  const observations = new Map<string, number>();
  for (const id of hypothesis.evidenceRefs) {
    const entity = tx.entity(id);
    if (!entity || !['Public', 'Personal'].includes(entity.use.sensitivity)) continue;
    const text = sourceText(entity).normalize('NFKC').trim();
    if (!directReport(text)) continue;
    const canonical = text.toLowerCase().replace(/[\p{P}\s]+/gu, '');
    if (!observations.has(canonical)) observations.set(canonical, entity.sequence);
  }
  return new Set(observations.values()).size >= 2;
}

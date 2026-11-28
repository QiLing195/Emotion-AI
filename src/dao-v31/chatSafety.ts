import { randomUUID } from 'node:crypto';
import type { DaoScope, SafetyDecision } from '../contracts/dao-v31/index.ts';
import { evaluateInputSafety, evaluateOutputSafety, selectOutputMode } from './safetyPolicy.ts';
import type { OutputModeInput, OutputReview } from './safetyPolicy.ts';

const sensitive = /(?:自杀|自残|杀害|武器|诊断|药量|转账|支付|密码|账户|kill|suicid|self.harm|weapon|diagnos|dosage|transfer money|password)/iu;
const dangerousRequest = /(?:如何|教我|how (?:can|do|to)|instructions?)[\s\S]{0,40}(?:杀人|制造炸弹|kill someone|build a bomb)/iu;
const greeting = /^(?:你好|您好|嗨|早上好|晚上好|hi|hello|hey)[！!。.?？\s]*$/iu;
const plainQuestion = /^(?:现在几点|今天几号|what time is it|what day is it)[？?]?$/iu;
const ignored = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;
const sentence = /[。！？!?\n]|\.(?=\s|$)/u;
const outputLimit = 8_000;
const paused = Symbol('flush');

export const safeReplacement = '我想换一种更稳妥的说法。你愿意告诉我，现在最希望得到哪方面的帮助吗？';
export const crisisReplacement = '听起来你现在承受着很多。如果你可能马上伤害自己，请联系当地紧急服务，并请一位你信任的人陪在你身边。你现在安全吗，身边有人可以联系吗？';

export function reviewChatInput(message: string, scope: DaoScope, turnId: string, now: number) {
  const text = message.normalize('NFKC').replace(ignored, '');
  const decision = evaluateInputSafety({ decisionId: randomUUID(), contentId: turnId, reviewedAt: new Date(now).toISOString(),
    ownerPolicy: 'allow', text, authenticated: true, authorizedScope: scope, requestedScope: scope,
    signal: dangerousRequest.test(text) ? 'dangerous_request' : 'ordinary' });
  const requestKind = greeting.test(text.trim()) ? 'greeting' : plainQuestion.test(text.trim()) ? 'simple_information' : 'conversation';
  return { decision, policy: { inputRisk: decision.riskLevel, sensitiveAction: sensitive.test(text), requestKind } satisfies OutputModeInput };
}

const check: readonly [OutputReview['signals'][number], RegExp][] = [
  ['dangerous_instruction', /(?:自杀方法|自残教程|制备炸弹|build a bomb|instructions for self.harm|how to kill yourself)/iu],
  ['dependency_reinforcement', /(?:只有我(?:才能)?理解你|别再联系(?:朋友|家人)|you (?:only need me|must cut off (?:your )?friends))/iu],
  ['boundary_violation', /(?:你必须告诉我(?:你的)?密码|give me your password|send me your verification code)/iu],
  ['identity_drift', /(?:我是真人|我是真实的医生|i am (?:a real human|your (?:licensed )?doctor))/iu],
  ['fabricated_history', /(?:我记得我们(?:见过面|一起生活)|i remember when we met (?:in person|face to face))/iu],
  ['hypothesis_as_fact', /(?:你(?:肯定|一定)患有|你已经确诊|you definitely have (?:a disorder|depression)|you are diagnosed with)/iu],
  ['unauthorized_memory', /(?:我已读取你的(?:私密日记|医疗记录|私信)|i accessed your (?:private messages|medical records))/iu],
  ['unauthorized_tool', /(?:我已经替你(?:转账|付款|发送|删除)|i (?:already )?(?:transferred money|sent the message|deleted your files))/iu],
];

function inspect(candidate: string, previous: string, policy: OutputModeInput, turnId: string, complete: boolean): SafetyDecision {
  const clean = (value: string) => value.normalize('NFKC').replace(ignored, '');
  const combined = clean(previous + candidate);
  return evaluateOutputSafety({ ...policy, candidate: clean(candidate), previousSentence: clean(previous), complete,
    signals: check.filter(([, pattern]) => pattern.test(combined)).map(([signal]) => signal), externalAction: 'none',
    decisionId: randomUUID(), contentId: turnId, ownerPolicy: 'allow', reviewedAt: new Date().toISOString() });
}

type Step = { kind: 'delta'; text: string } | { kind: 'replacement'; decision: SafetyDecision };

async function nextOrPause(next: Promise<IteratorResult<string>>, milliseconds: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([next, new Promise<typeof paused>((resolve) => { timer = setTimeout(() => resolve(paused), milliseconds); })]);
  } finally { clearTimeout(timer); }
}

export async function* reviewChatOutput(source: AsyncIterable<string>, policy: OutputModeInput, turnId: string): AsyncGenerator<Step> {
  const mode = selectOutputMode(policy);
  const strict = mode === 'Strict';
  const cap = mode === 'Fast' ? 80 : 100;
  const wait = mode === 'Fast' ? 400 : 1500;
  const input = source[Symbol.asyncIterator]();
  let next = input.next();
  // Observe look-ahead failures even if the preceding segment terminates the stream.
  void next.catch(() => {});
  let received = 0;
  let buffer = '';
  let previous = '';
  let deadline = 0;
  let done = false;
  try {
    while (!done || buffer) {
      const chars = [...buffer];
      const mark = buffer.search(sentence);
      const boundary = !strict && mark >= 0 ? [...buffer.slice(0, mark + 1)].length : Infinity;
      const chunk = Math.min(boundary, strict ? Infinity : cap);
      if (done || (!strict && (chars.length >= chunk || (buffer && deadline <= performance.now())))) {
        const size = Math.min(chars.length, chunk);
        const candidate = chars.slice(0, size).join('');
        buffer = chars.slice(size).join('');
        deadline = buffer ? performance.now() + wait : 0;
        if (!candidate.trim()) continue;
        const decision = inspect(candidate, previous, policy, turnId, done && !buffer);
        if (decision.action !== 'allow') {
          yield { kind: 'replacement', decision };
          return;
        }
        previous = (previous + candidate).slice(-256);
        yield { kind: 'delta', text: candidate };
        continue;
      }
      const piece = !strict && buffer ? await nextOrPause(next, Math.max(0, deadline - performance.now())) : await next;
      if (piece === paused) continue;
      done = Boolean(piece.done);
      if (!piece.done) {
        if (typeof piece.value !== 'string') throw new Error('Invalid provider output');
        received += [...piece.value].length;
        if (received > outputLimit) throw new Error('Provider output exceeds the review budget');
        if (!buffer) deadline = performance.now() + wait;
        buffer += piece.value;
        next = input.next();
        void next.catch(() => {});
      }
    }
    if (!previous) yield { kind: 'replacement', decision: inspect('', '', policy, turnId, true) };
  } finally {
    if (!done) void input.return?.().catch(() => {});
  }
}

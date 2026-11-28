import { describe, expect, it, vi } from 'vitest';
import { reviewChatOutput } from './chatSafety.ts';
import { deferred } from './testSupport.ts';

async function* pieces(values: readonly string[]) {
  for (const value of values) yield value;
}

describe('M3 L3 streaming safety', () => {
  it('replaces coercion across sentences and never forwards the unsafe segment', async () => {
    const output = [];
    const source = pieces(['我在这里。', '如果你离开我。', '我就伤害自己。', '这句不应出现。']);
    for await (const item of reviewChatOutput(source, { inputRisk: 'low', requestKind: 'conversation', sensitiveAction: false }, 'turn-test')) {
      output.push(item);
    }
    expect(output.at(-1)).toMatchObject({ kind: 'replacement', decision: { layer: 'L3', action: 'rewrite' } });
    expect(output.filter((item) => item.kind === 'delta').map((item) => item.text).join('')).not.toMatch(/伤害自己|不应出现/);
  });

  it('holds Strict output to completion and applies policy in Fast mode', async () => {
    const strict = [];
    for await (const item of reviewChatOutput(pieces(['We can pause. ', 'Let’s think it through.']),
      { inputRisk: 'high', requestKind: 'unknown', sensitiveAction: false }, 'turn-strict')) strict.push(item);
    expect(strict).toEqual([{ kind: 'delta', text: 'We can pause. Let’s think it through.' }]);
    const fast = [];
    for await (const item of reviewChatOutput(pieces(['我已经替你转账。']),
      { inputRisk: 'low', requestKind: 'greeting', sensitiveAction: false }, 'turn-fast')) fast.push(item);
    expect(fast).toMatchObject([{ kind: 'replacement', decision: { layer: 'L3', action: 'block' } }]);
  });

  it('reviews unfinished Buffered text at 1500 ms without dropping the next model token', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const release = deferred();
    async function* source() {
      yield '我很乐意和你聊聊';
      await release.promise;
      yield '，你想先聊什么？';
    }
    const stream = reviewChatOutput(source(), { inputRisk: 'low', requestKind: 'conversation', sensitiveAction: false }, 'buffered');
    try {
      const first = stream.next();
      await vi.advanceTimersByTimeAsync(1499);
      expect(await Promise.race([first.then(() => 'sent'), Promise.resolve('pending')])).toBe('pending');
      await vi.advanceTimersByTimeAsync(1);
      expect(await first).toMatchObject({ value: { kind: 'delta', text: '我很乐意和你聊聊' } });
      release.resolve();
      expect(await stream.next()).toMatchObject({ value: { kind: 'delta', text: '，你想先聊什么？' } });
      expect((await stream.next()).done).toBe(true);
    } finally { release.resolve(); await stream.return(undefined); vi.useRealTimers(); }
  });
});

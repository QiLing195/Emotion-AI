import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeepSeekModelProvider } from './modelProvider.ts';

async function collect(source: AsyncIterable<string>) {
  const text = [];
  for await (const token of source) text.push(token);
  return text;
}

describe('M3 DeepSeek model adapter', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reads server-side configuration and accepts only validated reply tokens from the fixed endpoint', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'provider-mock-token');
    const fakeFetch = vi.fn<typeof fetch>(async () => new Response([
      ': keep-alive',
      'data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}',
      '',
      'data: {"choices":[{"delta":{"content":"你好"},"finish_reason":null}]}',
      '',
      'data: {"choices":[{"delta":{"content":null},"finish_reason":"stop"}]}',
      'data: [DONE]', '',
    ].join('\r\n'), { headers: { 'Content-Type': 'text/event-stream' } }));
    const adapter = new DeepSeekModelProvider(fakeFetch);
    expect(await collect(adapter.reply({ message: '你好', sessionKey: 'internal-scope' }, new AbortController().signal))).toEqual(['你好']);
    const [url, sent] = fakeFetch.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    const body = JSON.parse(String(sent?.body));
    expect(body).toMatchObject({ stream: true, max_tokens: 600, model: 'deepseek-flash' });
    expect(JSON.stringify(body)).not.toMatch(/internal-scope|provider-mock-token/);
    expect(body.messages).toContainEqual({ role: 'user', content: '你好' });
  });

  it('refuses malformed provider output and opens a bounded failure circuit', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'provider-mock-token');
    let now = 0;
    const fakeFetch = vi.fn<typeof fetch>(async () => new Response('data: {"choices":[{"delta":{"tool_calls":[]}}]}\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } }));
    const provider = new DeepSeekModelProvider(fakeFetch, () => now);
    const run = () => collect(provider.reply({ message: 'Hi', sessionKey: 'test-scope' }, new AbortController().signal));
    for (let i = 0; i < 4; i++) await expect(run()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(fakeFetch).toHaveBeenCalledTimes(3);
    now = 30_001;
    await expect(run()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(fakeFetch).toHaveBeenCalledTimes(4);
  });
});

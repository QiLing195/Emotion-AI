import { DaoError, invalid } from './errors.ts';
import type { ReplyStyle } from './strategyLayer.ts';

export interface ModelProvider {
  reply(input: { readonly message: string; readonly sessionKey: string; readonly style?: ReplyStyle }, signal: AbortSignal): AsyncIterable<string>;
}

const endpoint = 'https://api.deepseek.com/chat/completions';
const system = '你是道·AI 伴侣。请用用户的语言，简明、温和地回应当前消息。维护用户自主性和边界。' +
  '请以 AI 身份表述，只使用当前用户消息中的事实。避免诊断、虚构共同经历、提供危险指导或声称已操作外部工具。';
const hints: Record<ReplyStyle, string> = { neutral: '', concise: ' 优先使用简短回复。', step_by_step: ' 适合说明时，优先按步骤组织回答。' };
const budgetWindow = 60 * 60_000;
const outputBudget = 600;
const sessionBudget = 120_000;
const unavailable = () => new DaoError(503, 'UNAVAILABLE', 'The reply provider is currently unavailable', undefined, true);

type Packet = { content?: string; end?: boolean };

function packet(data: string): Packet {
  if (data === '[DONE]') return { end: true };
  const value: unknown = JSON.parse(data);
  if (!value || typeof value !== 'object' || !('choices' in value) || !Array.isArray(value.choices) || value.choices.length !== 1) {
    throw new Error('Malformed reply provider response');
  }
  const choice: unknown = value.choices[0];
  if (!choice || typeof choice !== 'object' || !('delta' in choice) || !choice.delta || typeof choice.delta !== 'object'
    || 'tool_calls' in choice.delta || ('finish_reason' in choice && choice.finish_reason !== null
      && choice.finish_reason !== 'stop' && choice.finish_reason !== 'length')) throw new Error('Unsupported reply provider response');
  const content = 'content' in choice.delta ? choice.delta.content : undefined;
  if (content !== undefined && content !== null && typeof content !== 'string') throw new Error('Invalid reply token');
  return { ...(typeof content === 'string' && { content }) };
}

async function* tokens(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decode = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let finished = false;
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      buffer += decode.decode(value, { stream: !done });
      if (buffer.length > 65_536) throw new Error('Reply provider frame exceeds size limit');
      const lines = buffer.split(/\r?\n/u);
      buffer = done ? '' : lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const item = packet(line.slice(5).trim());
        if (item.end) { finished = true; break; }
        if (item.content) yield item.content;
      }
      if (done && !finished) throw new Error('Incomplete reply provider stream');
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export class DeepSeekModelProvider implements ModelProvider {
  readonly #usage = new Map<string, { used: number; resetsAt: number }>();
  #active = 0;
  #failures = 0;
  #openUntil = 0;

  constructor(private readonly request: typeof fetch = fetch, private readonly now = Date.now) {}

  async *reply(input: { message: string; sessionKey: string; style?: ReplyStyle }, signal: AbortSignal) {
    const key = process.env.DEEPSEEK_API_KEY?.trim();
    const now = this.now();
    if (!key || this.#active >= 4 || now < this.#openUntil) throw unavailable();
    const instruction = system + hints[input.style ?? 'neutral'];
    const cost = Buffer.byteLength(input.message + instruction, 'utf8') + outputBudget;
    if (cost > 24_000) throw invalid('Chat input exceeds the model budget');
    for (const [id, usage] of this.#usage) if (now >= usage.resetsAt) this.#usage.delete(id);
    const balance = this.#usage.get(input.sessionKey) ?? { used: 0, resetsAt: now + budgetWindow };
    if (balance.used + cost > sessionBudget || (!this.#usage.has(input.sessionKey) && this.#usage.size >= 2_048)) {
      throw unavailable();
    }
    signal.throwIfAborted();
    this.#usage.set(input.sessionKey, { ...balance, used: balance.used + cost });
    this.#active++;
    const stop = new AbortController();
    try {
      const response = await this.request(endpoint, { method: 'POST', redirect: 'error',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        signal: AbortSignal.any([signal, stop.signal, AbortSignal.timeout(15_000)]), body: JSON.stringify({
          model: 'deepseek-flash', stream: true, max_tokens: outputBudget, thinking: { type: 'disabled' },
          messages: [{ role: 'system', content: instruction }, { role: 'user', content: input.message }],
        }) });
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        await response.body?.cancel().catch(() => {});
        throw unavailable();
      }
      yield* tokens(response.body);
      this.#failures = 0;
    } catch {
      signal.throwIfAborted();
      if (++this.#failures >= 3) { this.#openUntil = this.now() + 30_000; this.#failures = 0; }
      throw unavailable();
    } finally { stop.abort(); this.#active--; }
  }
}

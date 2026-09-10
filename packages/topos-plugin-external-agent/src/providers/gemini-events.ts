import type { ProviderResult, ProviderTurn, ProviderUsage } from '../ports.js';
import { EventDelivery, record } from './shared.js';
import { providerErrorText } from './provider-error.js';

export class GeminiEvents {
  public sessionId: string | undefined;
  public terminal: ProviderResult['status'] | undefined;
  public error: string | undefined;
  public usage: ProviderUsage | undefined;
  public initialized = false;
  private partial = '';
  private segment = 0;
  private lastFull: string | undefined;
  public constructor(
    turn: ProviderTurn,
    private readonly delivery: EventDelivery,
  ) {
    this.sessionId = turn.sessionId;
  }
  public receive(raw: unknown): void {
    const value = record(raw);
    if (this.terminal !== undefined) {
      return;
    }
    if (value.type === 'init') {
      if (
        typeof value.session_id !== 'string' ||
        !value.session_id ||
        (this.sessionId !== undefined && this.sessionId !== value.session_id)
      ) {
        throw new Error('Gemini 返回的会话标识无效或与恢复目标不一致。');
      }
      this.sessionId = value.session_id;
      if (!this.initialized) {
        this.delivery.emit({ kind: 'session', sessionId: this.sessionId });
      }
      this.initialized = true;
      this.delivery.emit({ kind: 'observation', data: raw });
    } else if (
      value.type === 'message' &&
      value.role === 'assistant' &&
      typeof value.content === 'string'
    ) {
      this.message(value.content, value.delta === true);
    } else if (value.type === 'result') {
      this.endMessage();
      this.usage = geminiUsage(value.stats);
      this.terminal = value.status === 'success' ? 'completed' : 'failed';
      this.delivery.emit({ kind: 'observation', data: raw });
      if (this.terminal === 'failed') {
        this.error = providerErrorText(value.error ?? 'Gemini 执行失败。');
      }
    } else if (value.type === 'error' && value.severity === 'error') {
      this.error = providerErrorText(value.message ?? value.error ?? value);
      this.delivery.emit({ kind: 'observation', data: raw });
    } else {
      if (value.type === 'tool_use') {
        this.endMessage();
        this.lastFull = undefined;
      }
      this.delivery.emit({ kind: 'observation', data: raw });
    }
  }
  private message(text: string, delta: boolean): void {
    if (!delta && text === this.lastFull) {
      return;
    }
    const remaining =
      delta || !text.startsWith(this.partial) ? text : text.slice(this.partial.length);
    this.partial += remaining;
    this.delivery.emit({ kind: 'text', messageId: `gemini-${this.segment}`, text: remaining });
    if (!delta) {
      this.lastFull = text;
      this.endMessage();
    }
  }
  public endMessage(): void {
    if (!this.partial) {
      return;
    }
    this.delivery.emit({ kind: 'text', messageId: `gemini-${this.segment}`, text: '', done: true });
    this.partial = '';
    this.segment++;
  }
}
export function geminiUsage(raw: unknown): ProviderUsage | undefined {
  const stats = record(raw);
  if (
    typeof stats.input_tokens !== 'number' ||
    typeof stats.output_tokens !== 'number' ||
    !Number.isFinite(stats.input_tokens) ||
    !Number.isFinite(stats.output_tokens) ||
    stats.input_tokens < 0 ||
    stats.output_tokens < 0
  ) {
    return undefined;
  }
  const cached =
    typeof stats.cached === 'number' && Number.isFinite(stats.cached) && stats.cached >= 0
      ? stats.cached
      : 0;
  return {
    inputTokens: stats.input_tokens,
    outputTokens: stats.output_tokens,
    cachedInputTokens: cached,
    cacheWriteInputTokens: 0,
  };
}

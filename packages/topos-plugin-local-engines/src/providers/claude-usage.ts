import type { ProviderUsage } from '../ports.js';
import { record } from './shared.js';
import { claudeUsage } from './usage.js';

/** 每个消息的usage是累计快照；增量、完整消息和重复包不能相加。 */
export class ClaudeUsageLedger {
  private current: string | undefined;
  private readonly messages = new Map<string, Record<string, number>>();
  public observe(raw: unknown): void {
    const value = record(raw);
    if (value.type === 'stream_event') {
      this.observe(value.event);
      return;
    }
    const message = record(value.message);
    let id: string | undefined;
    if (
      (value.type === 'message_start' || value.type === 'assistant') &&
      typeof message.id === 'string'
    ) {
      id = message.id;
      if (value.type === 'message_start') {
        this.current = id;
      }
    } else if (value.type === 'message_delta') {
      id = this.current;
    }
    if (!id) {
      return;
    }
    const usage = record(value.type === 'message_delta' ? value.usage : message.usage);
    const previous = this.messages.get(id) ?? {};
    for (const key of [
      'input_tokens',
      'output_tokens',
      'cache_read_input_tokens',
      'cache_creation_input_tokens',
    ]) {
      const count = usage[key];
      if (typeof count === 'number' && Number.isFinite(count) && count >= 0) {
        previous[key] = Math.max(previous[key] ?? 0, count);
      }
    }
    this.messages.set(id, previous);
  }
  public total(): ProviderUsage | undefined {
    const usages = [...this.messages.values()].flatMap((value) => {
      const usage = claudeUsage(value);
      return usage ? [usage] : [];
    });
    if (!usages.length) {
      return undefined;
    }
    return usages.reduce(
      (total, usage) => ({
        inputTokens: total.inputTokens + usage.inputTokens,
        outputTokens: total.outputTokens + usage.outputTokens,
        cachedInputTokens: total.cachedInputTokens + usage.cachedInputTokens,
        cacheWriteInputTokens: total.cacheWriteInputTokens + usage.cacheWriteInputTokens,
      }),
      { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 },
    );
  }
}
export function preferredUsage(
  reported: ProviderUsage | undefined,
  observed: ProviderUsage | undefined,
): ProviderUsage | undefined {
  return reported && reported.inputTokens + reported.outputTokens > 0
    ? reported
    : (observed ?? reported);
}

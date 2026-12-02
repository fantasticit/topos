import type { ProviderUsage } from '../ports.js';
import { record } from './shared.js';

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
export function claudeUsage(raw: unknown): ProviderUsage | undefined {
  const value = record(raw);
  if (typeof value.input_tokens !== 'number' || typeof value.output_tokens !== 'number') {
    return undefined;
  }
  const cachedInputTokens = count(value.cache_read_input_tokens);
  const cacheWriteInputTokens = count(value.cache_creation_input_tokens);
  return {
    inputTokens: count(value.input_tokens) + cachedInputTokens + cacheWriteInputTokens,
    outputTokens: count(value.output_tokens),
    cachedInputTokens,
    cacheWriteInputTokens,
  };
}
export function codexUsage(raw: unknown): ProviderUsage | undefined {
  const value = record(raw);
  if (typeof value.inputTokens !== 'number' || typeof value.outputTokens !== 'number') {
    return undefined;
  }
  return {
    inputTokens: count(value.inputTokens),
    outputTokens: count(value.outputTokens),
    cachedInputTokens: count(value.cachedInputTokens),
    cacheWriteInputTokens: count(value.cacheWriteInputTokens),
  };
}
export function subtractUsage(total: ProviderUsage, baseline: ProviderUsage): ProviderUsage {
  return {
    inputTokens: Math.max(0, total.inputTokens - baseline.inputTokens),
    outputTokens: Math.max(0, total.outputTokens - baseline.outputTokens),
    cachedInputTokens: Math.max(0, total.cachedInputTokens - baseline.cachedInputTokens),
    cacheWriteInputTokens: Math.max(
      0,
      total.cacheWriteInputTokens - baseline.cacheWriteInputTokens,
    ),
  };
}

import type { ProviderResult, ProviderTurn, ProviderUsage } from '../ports.js';
import { EventDelivery, record } from './shared.js';
import { providerErrorText } from './provider-error.js';

/** AGY 的事件协议独立于 Gemini CLI，身份与终态均以结构化字段判定。 */
export class AntigravityEvents {
  public sessionId: string | undefined;
  public terminal: ProviderResult['status'] | undefined;
  public error: string | undefined;
  public initialized = false;
  private readonly steps = new Map<number, ProviderUsage>();
  private readonly incompleteUsage = new Set<number>();
  private readonly resumed: boolean;
  private readonly closed = new Set<number>();
  private readonly open = new Set<number>();
  private hasText = false;
  private reported: ProviderUsage | undefined;

  public constructor(
    turn: ProviderTurn,
    private readonly delivery: EventDelivery,
  ) {
    this.sessionId = turn.sessionId;
    this.resumed = turn.sessionId !== undefined;
  }
  public get usage(): ProviderUsage | undefined {
    if (!this.resumed && this.reported) {
      return this.reported;
    }
    if (this.incompleteUsage.size || !this.steps.size) {
      return undefined;
    }
    return [...this.steps.values()].reduce(
      (sum, item) => ({
        inputTokens: sum.inputTokens + item.inputTokens,
        outputTokens: sum.outputTokens + item.outputTokens,
        cachedInputTokens: sum.cachedInputTokens + item.cachedInputTokens,
        cacheWriteInputTokens: 0,
      }),
      { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 },
    );
  }
  public receive(raw: unknown): void {
    if (this.terminal !== undefined) {
      return;
    }
    const value = record(raw);
    if (value.event === 'init') {
      this.identity(value.conversation_id);
      if (!this.initialized) {
        this.delivery.emit({ kind: 'session', sessionId: this.sessionId! });
      }
      this.initialized = true;
    } else if (value.event === 'step_update') {
      const step = record(value.step_update);
      this.identity(step.conversation_id);
      if (!this.initialized) {
        throw new Error('Antigravity CLI 未初始化会话便返回了执行步骤。');
      }
      this.step(step);
      // 正文已按独立事件记录；工具、用量和未知步骤继续保存原始观察。
      if (step.step_type === 'agent_response') {
        return;
      }
    } else if (value.event === 'result') {
      const result = record(value.result);
      if (result.status === 'SUCCESS' || result.conversation_id) {
        this.identity(result.conversation_id);
      }
      this.endMessage();
      this.reported = antigravityUsage(result.usage);
      this.terminal = resultStatus(result.status);
      if (!this.hasText && typeof result.response === 'string' && result.response) {
        this.delivery.emit({
          kind: 'text',
          messageId: 'agy-result',
          text: result.response,
          done: true,
        });
      }
      if (result.error !== undefined || this.terminal === 'failed') {
        this.error = providerErrorText(
          result.error ?? `Antigravity CLI 执行未完成（${String(result.status)}）。`,
        );
      }
    }
    this.delivery.emit({ kind: 'observation', data: raw });
  }
  private identity(id: unknown): void {
    if (typeof id !== 'string' || !id || (this.sessionId !== undefined && this.sessionId !== id)) {
      throw new Error('Antigravity CLI 返回的会话标识无效或与恢复目标不一致。');
    }
    this.sessionId = id;
  }
  private step(step: Record<string, unknown>): void {
    const index = step.step_index;
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) {
      throw new Error('Antigravity CLI 返回了无效的步骤编号。');
    }
    const usage = antigravityUsage(step.usage);
    if (usage) {
      this.steps.set(index, usage);
      this.incompleteUsage.delete(index);
    } else if (['agent_response', 'checkpoint'].includes(String(step.step_type))) {
      this.incompleteUsage.add(index);
    }
    if (step.step_type !== 'agent_response' || this.closed.has(index)) {
      return;
    }
    if (typeof step.text_delta === 'string' && step.text_delta) {
      this.hasText = true;
      this.open.add(index);
      this.delivery.emit({ kind: 'text', messageId: `agy-${index}`, text: step.text_delta });
    }
    if (step.state === 'DONE') {
      this.close(index);
    }
  }
  private close(index: number): void {
    if (this.open.delete(index)) {
      this.delivery.emit({ kind: 'text', messageId: `agy-${index}`, text: '', done: true });
    }
    this.closed.add(index);
  }
  public endMessage(): void {
    for (const index of this.open) {
      this.close(index);
    }
  }
}

export function antigravityUsage(raw: unknown): ProviderUsage | undefined {
  const value = record(raw);
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (!valid(value.input_tokens) || !valid(value.output_tokens)) {
    return undefined;
  }
  return {
    inputTokens: value.input_tokens,
    outputTokens: value.output_tokens,
    cachedInputTokens: valid(value.cache_read_tokens) ? value.cache_read_tokens : 0,
    cacheWriteInputTokens: 0,
  };
}

function resultStatus(status: unknown): ProviderResult['status'] {
  if (status === 'SUCCESS') {
    return 'completed';
  }
  return status === 'CANCELED' || status === 'INTERRUPTED' ? 'cancelled' : 'failed';
}

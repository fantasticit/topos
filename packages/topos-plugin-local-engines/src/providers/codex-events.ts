import { codexUsage, subtractUsage } from './usage.js';
import type { ProviderEvent, ProviderUsage } from '../ports.js';
import type { ProviderResult } from '../ports.js';
import { EventDelivery, record } from './shared.js';
import { codexBridgedItem, codexItemEvents, codexUsageEvent } from './engine-events.js';
import { codexErrorCause, providerErrorText } from './provider-error.js';
import type { FailureCause } from '../failure-cause.js';
import { NO_BRIDGED_TOOLS, type BridgedTools } from './tool-bridge.js';

export class CodexEvents {
  public readonly completed: Promise<ProviderResult['status']>;
  public threadId: string | undefined;
  public turnId: string | undefined;
  public error: string | undefined;
  /** 程序在 `TurnError.codexErrorInfo` 里报出的类别；只认登录失效。 */
  public errorCause: FailureCause | undefined;
  public usage: ProviderUsage | undefined;
  private usageBaseline: ProviderUsage | undefined;
  private settled = false;
  private accepting = false;
  private resolve!: (status: ProviderResult['status']) => void;
  private readonly partials = new Map<string, string>();
  /** 已经发过开始的工具条目；完成时没见过开始才补一帧。 */
  private readonly startedTools = new Set<string>();
  /** 开始了还没完成的桥接工具调用；轮次结束时它们按取消收场。 */
  private readonly openBridged = new Set<string>();

  /**
   * `bridged` 是这一轮的桥接工具查找表（`tool-bridge.ts`）；这一轮没挂工具服务即缺省的空表。
   * `portCancelled` 是这一轮里端口按取消结算的调用（`tool-bridge.ts` 的 `noteCancelled` 记入）。
   */
  public constructor(
    private readonly delivery: EventDelivery,
    private readonly bridged: BridgedTools = NO_BRIDGED_TOOLS,
    private readonly portCancelled: ReadonlySet<string> = new Set(),
  ) {
    this.completed = new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  /**
   * 这一轮收场。还开着的桥接工具调用在这里按取消定形、不带输出：程序在轮次结束时不撤回它们，
   * 也不再报它们的完成（迟到的完成带着旧轮次，已不收），而这一轮收场时本插件会在桥上中止它们
   * （`codex-thread.ts`）——它们没有执行完，不该随轮次终态记成成功。程序自带工具的行不在这里
   * 收，照旧由呈现层按轮次终态收场。
   */
  public finish(status: ProviderResult['status']): void {
    if (!this.settled) {
      this.settled = true;
      for (const callId of this.openBridged) {
        this.delivery.emit({ kind: 'tool', phase: 'end', callId, status: 'cancelled', output: '' });
      }
      this.openBridged.clear();
      this.resolve(status);
    }
  }
  public start(): void {
    this.accepting = true;
  }
  public get finished(): boolean {
    return this.settled;
  }

  public receive(method: string, params: Record<string, unknown>): void {
    if (!this.accepts(method, params)) {
      return;
    }
    if (method === 'thread/tokenUsage/updated' && this.accepting && this.tokenUsage(params)) {
      return;
    }
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      const id = String(params.itemId);
      this.partials.set(id, (this.partials.get(id) ?? '') + params.delta);
      this.delivery.emit({ kind: 'text', text: params.delta, messageId: id });
    } else if (method === 'item/completed') {
      this.item(record(params.item));
    } else if (method === 'turn/completed') {
      const turn = record(params.turn);
      this.turnId = typeof turn.id === 'string' ? turn.id : this.turnId;
      if (turn.error !== undefined && turn.error !== null) {
        this.error = providerErrorText(turn.error);
        this.errorCause ??= codexErrorCause(turn.error);
      }
      this.finish(terminalStatus(turn.status, this.error));
    } else if (method === 'error') {
      if (params.willRetry !== true) {
        this.error = providerErrorText(params.error ?? params);
        this.errorCause ??= codexErrorCause(params.error);
        this.finish('failed');
      }
      this.delivery.emit({ kind: 'observation', data: { method, params } });
    } else {
      for (const event of this.notification(method, params)) {
        this.delivery.emit(event);
      }
    }
  }

  /** 累计用量算得出来就发结构化用量并交回真；算不出来交回假，由调用方原样落观察。 */
  private tokenUsage(params: Record<string, unknown>): boolean {
    const value = record(params.tokenUsage);
    const total = codexUsage(value.total);
    const last = codexUsage(value.last);
    if (!total || !last) {
      return false;
    }
    this.usageBaseline ??= subtractUsage(total, last);
    this.usage = subtractUsage(total, this.usageBaseline);
    this.delivery.emit(codexUsageEvent(this.usage, value));
    return true;
  }

  /** 工具开始、命令输出与推理摘要直接定形；其余原样落观察。 */
  private notification(method: string, params: Record<string, unknown>): ProviderEvent[] {
    if (method === 'item/started') {
      const item = record(params.item);
      const tools = codexItemEvents('started', item, false, this.bridged);
      if (tools !== undefined) {
        this.startedTools.add(String(item.id));
        if (codexBridgedItem(item)) {
          this.openBridged.add(String(item.id));
        }
        return tools;
      }
    } else if (method === 'item/commandExecution/outputDelta' && typeof params.delta === 'string') {
      return [
        { kind: 'tool', phase: 'progress', callId: String(params.itemId), text: params.delta },
      ];
    } else if (method === 'item/reasoning/summaryTextDelta' && typeof params.delta === 'string') {
      return [{ kind: 'thinking', text: params.delta }];
    }
    return [{ kind: 'observation', data: { method, params } }];
  }

  private accepts(method: string, params: Record<string, unknown>): boolean {
    if (this.settled) {
      return false;
    }
    if (!this.accepting && method === 'thread/tokenUsage/updated') {
      return false;
    }
    if (!this.accepting && (method.startsWith('turn/') || method.startsWith('item/'))) {
      return false;
    }
    if (
      typeof params.threadId === 'string' &&
      this.threadId !== undefined &&
      params.threadId !== this.threadId
    ) {
      return false;
    }
    const incomingTurn = params.turnId ?? record(params.turn).id;
    if (
      typeof incomingTurn === 'string' &&
      this.turnId !== undefined &&
      incomingTurn !== this.turnId
    ) {
      return false;
    }
    if (method === 'turn/started' && typeof incomingTurn === 'string') {
      this.turnId = incomingTurn;
    }
    return true;
  }

  private item(item: Record<string, unknown>): void {
    if (item.type === 'agentMessage' && typeof item.text === 'string') {
      const partial = this.partials.get(String(item.id)) ?? '';
      const remaining = item.text.startsWith(partial) ? item.text.slice(partial.length) : item.text;
      this.partials.set(String(item.id), item.text);
      this.delivery.emit({ kind: 'text', text: remaining, messageId: String(item.id), done: true });
      return;
    }
    this.openBridged.delete(String(item.id));
    const tools = codexItemEvents(
      'completed',
      item,
      this.startedTools.has(String(item.id)),
      this.bridged,
    );
    const cancelled = codexBridgedItem(item) && this.portCancelled.has(String(item.id));
    for (const event of tools ?? [{ kind: 'observation' as const, data: item }]) {
      this.delivery.emit(cancelled ? cancelledEnd(event) : event);
    }
  }
}

/**
 * 端口按取消结算的桥接工具：结束帧改判为取消、不带输出。程序只看得到错误标记，按它报的是失败；
 * 与这一轮收场时按取消收场的桥接工具行同一形状。
 */
function cancelledEnd(event: ProviderEvent): ProviderEvent {
  return event.kind === 'tool' && event.phase === 'end'
    ? { kind: 'tool', phase: 'end', callId: event.callId, status: 'cancelled', output: '' }
    : event;
}

function terminalStatus(status: unknown, error: string | undefined): ProviderResult['status'] {
  if (status === 'interrupted') {
    return 'cancelled';
  }
  return status === 'completed' && error === undefined ? 'completed' : 'failed';
}

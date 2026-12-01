import { codexUsage, subtractUsage } from './usage.js';
import type { ProviderUsage } from '../ports.js';
import type { ProviderResult } from '../ports.js';
import { EventDelivery, record } from './shared.js';
import { providerErrorText, signedOutCause } from './provider-error.js';
import type { FailureCause } from '../failure-cause.js';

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

  public constructor(private readonly delivery: EventDelivery) {
    this.completed = new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  public finish(status: ProviderResult['status']): void {
    if (!this.settled) {
      this.settled = true;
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
    if (method === 'thread/tokenUsage/updated' && this.accepting) {
      const value = record(params.tokenUsage);
      const total = codexUsage(value.total);
      const last = codexUsage(value.last);
      if (total && last) {
        this.usageBaseline ??= subtractUsage(total, last);
        this.usage = subtractUsage(total, this.usageBaseline);
      }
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
        this.errorCause ??= signedOutCause(turn.error);
      }
      this.finish(terminalStatus(turn.status, this.error));
    } else if (method === 'error') {
      if (params.willRetry !== true) {
        this.error = providerErrorText(params.error ?? params);
        this.errorCause ??= signedOutCause(params.error);
        this.finish('failed');
      }
      this.delivery.emit({ kind: 'observation', data: { method, params } });
    } else {
      this.delivery.emit({ kind: 'observation', data: { method, params } });
    }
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
    } else {
      this.delivery.emit({ kind: 'observation', data: item });
    }
  }
}

function terminalStatus(status: unknown, error: string | undefined): ProviderResult['status'] {
  if (status === 'interrupted') {
    return 'cancelled';
  }
  return status === 'completed' && error === undefined ? 'completed' : 'failed';
}

import { randomUUID } from 'node:crypto';
import type { InboundMessage } from '@topos/plugin-assistant-channels';

interface Batch {
  messages: InboundMessage[];
  cursor: string;
}

const MAX_QUEUED = 100;

export class GatewayInbox {
  private readonly messages: InboundMessage[] = [];
  private readonly waiting = new Set<() => void>();
  private pending?: Batch;

  enqueue(message: InboundMessage): boolean {
    if (this.messages.length >= MAX_QUEUED) {
      return false;
    }
    this.messages.push(message);
    this.wake();
    return true;
  }

  wake(): void {
    for (const notify of this.waiting) {
      notify();
    }
  }

  async receive(cursor: string, signal: AbortSignal, disconnected: AbortSignal): Promise<Batch> {
    signal.throwIfAborted();
    if (this.pending?.cursor === cursor) {
      delete this.pending;
    }
    if (this.pending !== undefined) {
      return this.pending;
    }
    const lifetime = AbortSignal.any([signal, disconnected]);
    if (this.messages.length === 0) {
      await this.wait(lifetime);
    }
    signal.throwIfAborted();
    if (this.messages.length === 0) {
      disconnected.throwIfAborted();
    }
    this.pending ??= { messages: this.messages.splice(0), cursor: randomUUID() };
    return this.pending;
  }

  private wait(signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        this.waiting.delete(done);
        signal.removeEventListener('abort', done);
        resolve();
      };
      this.waiting.add(done);
      signal.addEventListener('abort', done, { once: true });
    });
  }
}

export interface LocalEnginesTaskChange {
  readonly cursor: string;
  readonly payload: {
    readonly epoch: string;
    readonly workspaceId: string;
    readonly version: number;
  };
}

interface Subscriber {
  readonly queue: Map<string, LocalEnginesTaskChange>;
  overflowed: boolean;
  wake?: (() => void) | undefined;
}

const MAX_PENDING_WORKSPACES = 256;

function enqueue(subscriber: Subscriber, event: LocalEnginesTaskChange): void {
  const workspaceId = event.payload.workspaceId;
  subscriber.queue.delete(workspaceId);
  if (subscriber.queue.size >= MAX_PENDING_WORKSPACES) {
    subscriber.queue.clear();
    subscriber.overflowed = true;
    return;
  }
  subscriber.queue.set(workspaceId, event);
}

function dequeue(subscriber: Subscriber): LocalEnginesTaskChange | undefined {
  const first = subscriber.queue.entries().next().value as
    [string, LocalEnginesTaskChange] | undefined;
  if (first === undefined) {
    return undefined;
  }
  subscriber.queue.delete(first[0]);
  return first[1];
}

function subscriberIterator(
  subscriber: Subscriber,
  subscribers: Set<Subscriber>,
  signal: AbortSignal,
): AsyncIterableIterator<LocalEnginesTaskChange> {
  let closed = false;
  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    subscribers.delete(subscriber);
    signal.removeEventListener('abort', close);
    subscriber.wake?.();
    subscriber.wake = undefined;
  };
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted) {
    close();
  }
  return {
    async next(): Promise<IteratorResult<LocalEnginesTaskChange>> {
      while (!closed) {
        if (subscriber.overflowed) {
          close();
          throw new Error('外部 Agent 监控主题积压已超限，请重新读取快照。');
        }
        const event = dequeue(subscriber);
        if (event !== undefined) {
          return { done: false, value: event };
        }
        await new Promise<void>((resolve) => {
          subscriber.wake = resolve;
        });
      }
      return { done: true, value: undefined };
    },
    async return(): Promise<IteratorResult<LocalEnginesTaskChange>> {
      close();
      return { done: true, value: undefined };
    },
    async throw(error?: unknown): Promise<IteratorResult<LocalEnginesTaskChange>> {
      close();
      throw error;
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}

function cursorSequence(cursor: string, epoch: string): number {
  const prefix = `${epoch}:`;
  const raw = cursor.startsWith(prefix) ? cursor.slice(prefix.length) : '';
  const sequence = Number(raw);
  if (!Number.isSafeInteger(sequence) || sequence < 0 || String(sequence) !== raw) {
    throw new Error('外部 Agent 监控主题游标无效。');
  }
  return sequence;
}

/** owner 内的短期失效日志：任务一变按工作区发一次，界面据它重读自己的任务。 */
export function createLocalEnginesTaskChangeFeed(epoch: string) {
  const history: LocalEnginesTaskChange[] = [];
  const subscribers = new Set<Subscriber>();
  let sequence = 0;

  const publish = (workspaceId: string, version: number): void => {
    const event = Object.freeze({
      cursor: `${epoch}:${String(++sequence)}`,
      payload: Object.freeze({ epoch, workspaceId, version }),
    });
    history.push(event);
    if (history.length > 256) {
      history.splice(0, history.length - 256);
    }
    for (const subscriber of subscribers) {
      enqueue(subscriber, event);
      subscriber.wake?.();
      subscriber.wake = undefined;
    }
  };

  const subscribe = (cursor: string | undefined, signal: AbortSignal) => {
    const after = cursor === undefined ? sequence : cursorSequence(cursor, epoch);
    const first = history[0];
    if (
      after > sequence ||
      (first !== undefined && after < cursorSequence(first.cursor, epoch) - 1)
    ) {
      throw new Error('外部 Agent 监控主题游标已经失效。');
    }
    const subscriber: Subscriber = { queue: new Map(), overflowed: false };
    for (const event of history) {
      if (cursorSequence(event.cursor, epoch) > after) {
        enqueue(subscriber, event);
      }
    }
    subscribers.add(subscriber);
    return subscriberIterator(subscriber, subscribers, signal);
  };

  return Object.freeze({
    publish,
    subscribe,
    subscriberCount: (): number => subscribers.size,
  });
}

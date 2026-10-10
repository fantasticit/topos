/**
 * 资料库变更源：「我的文件」界面据它实时补上新发布 / 取代的文件（硬切 C3c 迁入隔离界面后
 * 经 G5 主题桥恢复的那条实时补行）。
 *
 * 它只说「哪个工作区的资料库刚变了」，不带条目本身：界面收到后重新列一次，资料库 control
 * 给出的才是当前事实（清理状态、取代关系都在那里）。也因此积压按工作区合并成最新一条，
 * 订阅之前的变化不补发——界面打开时本来就会完整列一次，断线续订时 App 的主题桥发 resync。
 */
export interface LibraryChange {
  readonly cursor: string;
  readonly payload: { readonly workspaceId: string };
}

interface Subscriber {
  readonly queue: Map<string, LibraryChange>;
  wake?: (() => void) | undefined;
}

/** 一个订阅者最多积压多少个工作区；超出即丢掉最早的那个（界面反正会整页重列）。 */
const MAX_PENDING_WORKSPACES = 64;

function subscriberIterator(
  subscriber: Subscriber,
  subscribers: Set<Subscriber>,
  signal: AbortSignal,
): AsyncIterableIterator<LibraryChange> {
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
    async next(): Promise<IteratorResult<LibraryChange>> {
      while (!closed) {
        const first = subscriber.queue.entries().next().value as
          [string, LibraryChange] | undefined;
        if (first !== undefined) {
          subscriber.queue.delete(first[0]);
          return { done: false, value: first[1] };
        }
        await new Promise<void>((resolve) => {
          subscriber.wake = resolve;
        });
      }
      return { done: true, value: undefined };
    },
    async return(): Promise<IteratorResult<LibraryChange>> {
      close();
      return { done: true, value: undefined };
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}

export function createLibraryChangeFeed() {
  const subscribers = new Set<Subscriber>();
  let sequence = 0;

  const publish = (workspaceId: string): void => {
    const change: LibraryChange = Object.freeze({
      cursor: String(++sequence),
      payload: Object.freeze({ workspaceId }),
    });
    for (const subscriber of subscribers) {
      subscriber.queue.delete(workspaceId);
      if (subscriber.queue.size >= MAX_PENDING_WORKSPACES) {
        const oldest = subscriber.queue.keys().next().value as string;
        subscriber.queue.delete(oldest);
      }
      subscriber.queue.set(workspaceId, change);
      subscriber.wake?.();
      subscriber.wake = undefined;
    }
  };

  const subscribe = (signal: AbortSignal): AsyncIterable<LibraryChange> => {
    const subscriber: Subscriber = { queue: new Map() };
    subscribers.add(subscriber);
    return subscriberIterator(subscriber, subscribers, signal);
  };

  return Object.freeze({
    publish,
    subscribe,
    subscriberCount: (): number => subscribers.size,
  });
}

/**
 * 本插件模块实例里唯一的一份。发布路径（工具与轮次末收录，经 `announcedArtifacts`）与主题
 * 贡献同在一次激活装进来的同一个模块图里，因此共用它；与 `artifactLibraryFor` 那张按工作区
 * 记的表同一种生命周期。
 */
export const libraryChanges = createLibraryChangeFeed();

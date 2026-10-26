/*
 * 插件界面的主题订阅桥：iframe 经独占端口请求订阅，App 代它向宿主订阅并把事件推回端口。
 *
 * **授权在这里，不在 iframe 里**：订阅身份永远取界面所属插件（签发会话时就定了），
 * 主题必须出现在该插件清单声明的 `topics` 里；目录没给出清单即一个都不放（fail-closed）。
 * 宿主还会再核一次「该插件确实拥有这个主题」，但那一层防的是 App，不是 iframe。
 *
 * 本文件只用相对导入：验收包要跨包复用它，而那边的 `@/` 指向宿主源码。
 */
import type { SurfaceTopicPush } from '@topos/plugin-contract';

import type {
  OpenPluginTopicRequest,
  PluginTopicSubscription,
} from '../../platform/host/plugin-topic-client.js';

/** 每个界面端口同时持有的订阅上限；与端口在途请求上限同一量级。 */
export const MAX_SURFACE_TOPIC_SUBSCRIPTIONS = 8;

export interface SurfaceTopicSource {
  openPluginTopic?(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription>;
}

export interface SurfaceTopicBridge {
  subscribe(subscriptionId: string, topic: string): Promise<{ readonly accepted: true }>;
  unsubscribe(subscriptionId: string): { readonly accepted: true };
  /** 页面隐藏时保留订阅意图，但释放宿主订阅并停止投递。 */
  suspend(): void;
  /** 页面返回时重开宿主订阅，并要求界面重新同步可能错过的数据。 */
  resume(): void;
  /** 目录刷新后主动关闭已撤销的主题，释放订阅额度。 */
  refresh(): void;
  /** 端口关闭、界面卸载或插件停用：关掉全部宿主订阅，此后一条都不再投递。 */
  dispose(): void;
}

interface TopicEntry {
  readonly topic: string;
  seq: number;
  subscription?: PluginTopicSubscription;
  /** 当前连接请求所属的可见期；旧请求悬挂时不妨碍新可见期重新连接。 */
  opening?: number;
  abortOpen?: AbortController;
  /** 页面隐藏或订阅撤销时结束端口上的等待，宿主打开请求仍由代际检查回收。 */
  stopWaiting?: () => void;
  /** 这一轮宿主订阅投递过事件；没投递过就结束的不再续订，免得原地打转。 */
  delivered: boolean;
}

interface TopicState {
  disposed: boolean;
  suspended: boolean;
  epoch: number;
}

export function createSurfaceTopicBridge(input: {
  readonly pluginId: string;
  readonly topics: readonly string[] | (() => readonly string[] | undefined) | undefined;
  /** 取当前的宿主桥；重连之后拿到的是新桥。 */
  readonly source: () => SurfaceTopicSource | undefined;
  readonly post: (push: SurfaceTopicPush) => void;
}): SurfaceTopicBridge {
  const entries = new Map<string, TopicEntry>();
  const state: TopicState = { disposed: false, suspended: false, epoch: 0 };
  const allowed = (topic: string): boolean => topicsAllowed(input.topics, topic);

  const current = (subscriptionId: string, entry: TopicEntry): boolean =>
    !state.disposed && !state.suspended && entries.get(subscriptionId) === entry;

  const open = async (subscriptionId: string, entry: TopicEntry): Promise<void> => {
    const source = input.source();
    if (source?.openPluginTopic === undefined) {
      throw new Error('当前后台服务不支持插件更新订阅。');
    }
    entry.delivered = false;
    const started = state.epoch;
    entry.opening = started;
    const abort = new AbortController();
    entry.abortOpen = abort;
    let subscription: PluginTopicSubscription;
    try {
      subscription = await source.openPluginTopic({
        pluginId: input.pluginId,
        topic: entry.topic,
        signal: abort.signal,
        listener: ({ payload }) => {
          if (!current(subscriptionId, entry) || entry.subscription !== subscription) {
            return;
          }
          if (!allowed(entry.topic)) {
            entries.delete(subscriptionId);
            subscription.close();
            return;
          }
          entry.seq += 1;
          entry.delivered = true;
          input.post({
            kind: 'topos.surface.topic',
            subscriptionId,
            event: { type: 'message', seq: entry.seq, payload },
          });
        },
      });
    } catch (error) {
      if (state.epoch !== started) {
        restartTopicIfVisible(entries, state, allowed, open, subscriptionId, entry);
        return;
      }
      throw error;
    } finally {
      if (entry.opening === started) {
        delete entry.opening;
      }
      if (entry.abortOpen === abort) {
        delete entry.abortOpen;
      }
    }
    if (state.epoch !== started) {
      subscription.close();
      restartTopicIfVisible(entries, state, allowed, open, subscriptionId, entry);
      return;
    }
    if (!current(subscriptionId, entry) || !allowed(entry.topic)) {
      subscription.close();
      if ((!state.suspended || !allowed(entry.topic)) && entries.get(subscriptionId) === entry) {
        entries.delete(subscriptionId);
      }
      return;
    }
    entry.subscription = subscription;
    void subscription.closed.then(({ code }) => {
      if (
        code !== 'CLIENT_CLOSED' &&
        current(subscriptionId, entry) &&
        entry.subscription === subscription
      ) {
        resyncTopic(entries, input.post, open, subscriptionId, entry);
      }
    });
  };

  return {
    subscribe: (subscriptionId, topic) =>
      subscribeTopic(entries, state, allowed, open, subscriptionId, topic),
    unsubscribe: (subscriptionId) => unsubscribeTopic(entries, subscriptionId),
    ...suspensionActions(entries, state, allowed, open, input.post),
    refresh: () => revokeUndeclared(entries, allowed),
    dispose() {
      state.disposed = true;
      closeEntries(entries);
    },
  };
}

function restartTopicIfVisible(
  entries: Map<string, TopicEntry>,
  state: TopicState,
  allowed: (topic: string) => boolean,
  open: (subscriptionId: string, entry: TopicEntry) => Promise<void>,
  subscriptionId: string,
  entry: TopicEntry,
): void {
  queueMicrotask(() => {
    if (
      state.disposed ||
      state.suspended ||
      entries.get(subscriptionId) !== entry ||
      !allowed(entry.topic) ||
      entry.subscription !== undefined ||
      entry.opening === state.epoch
    ) {
      return;
    }
    void open(subscriptionId, entry).catch(() => {
      if (entries.get(subscriptionId) === entry) {
        entries.delete(subscriptionId);
      }
    });
  });
}

function resyncTopic(
  entries: Map<string, TopicEntry>,
  post: (push: SurfaceTopicPush) => void,
  open: (subscriptionId: string, entry: TopicEntry) => Promise<void>,
  subscriptionId: string,
  entry: TopicEntry,
): void {
  const retry = entry.delivered;
  delete entry.subscription;
  post({ kind: 'topos.surface.topic', subscriptionId, event: { type: 'resync' } });
  if (!retry) {
    entries.delete(subscriptionId);
    return;
  }
  open(subscriptionId, entry).catch(() => {
    if (entries.get(subscriptionId) === entry) {
      entries.delete(subscriptionId);
    }
  });
}

async function subscribeTopic(
  entries: Map<string, TopicEntry>,
  state: TopicState,
  allowed: (topic: string) => boolean,
  open: (subscriptionId: string, entry: TopicEntry) => Promise<void>,
  subscriptionId: string,
  topic: string,
): Promise<{ readonly accepted: true }> {
  revokeUndeclared(entries, allowed);
  if (state.disposed || !allowed(topic)) {
    throw new Error('该界面无权订阅这个主题。');
  }
  if (entries.has(subscriptionId) || entries.size >= MAX_SURFACE_TOPIC_SUBSCRIPTIONS) {
    throw new Error('订阅过多或订阅标识重复。');
  }
  // 首轮订阅视为「投递过」：宿主一侧第一次结束时总要续订一次。
  const entry: TopicEntry = { topic, seq: 0, delivered: true };
  entries.set(subscriptionId, entry);
  if (state.suspended) {
    return { accepted: true };
  }
  const stopped = new Promise<void>((resolve) => {
    entry.stopWaiting = resolve;
  });
  const started = state.epoch;
  try {
    await Promise.race([open(subscriptionId, entry), stopped]);
  } catch (error) {
    if (entries.get(subscriptionId) === entry) {
      entries.delete(subscriptionId);
    }
    throw error;
  } finally {
    delete entry.stopWaiting;
  }
  if (state.epoch === started && entries.get(subscriptionId) === entry) {
    entry.delivered = true;
  }
  return { accepted: true };
}

function unsubscribeTopic(
  entries: Map<string, TopicEntry>,
  subscriptionId: string,
): { readonly accepted: true } {
  const entry = entries.get(subscriptionId);
  entries.delete(subscriptionId);
  entry?.stopWaiting?.();
  entry?.abortOpen?.abort();
  entry?.subscription?.close();
  return { accepted: true };
}

function suspensionActions(
  entries: Map<string, TopicEntry>,
  state: TopicState,
  allowed: (topic: string) => boolean,
  open: (subscriptionId: string, entry: TopicEntry) => Promise<void>,
  post: (push: SurfaceTopicPush) => void,
): Pick<SurfaceTopicBridge, 'suspend' | 'resume'> {
  return {
    suspend() {
      if (state.disposed || state.suspended) {
        return;
      }
      state.suspended = true;
      state.epoch += 1;
      for (const entry of entries.values()) {
        entry.stopWaiting?.();
        entry.abortOpen?.abort();
        entry.subscription?.close();
        delete entry.subscription;
      }
    },
    resume() {
      if (state.disposed || !state.suspended) {
        return;
      }
      state.suspended = false;
      revokeUndeclared(entries, allowed);
      const resumed = state.epoch;
      for (const [subscriptionId, entry] of entries) {
        queueMicrotask(() => {
          if (
            !state.suspended &&
            state.epoch === resumed &&
            entries.get(subscriptionId) === entry
          ) {
            post({ kind: 'topos.surface.topic', subscriptionId, event: { type: 'resync' } });
          }
        });
        if (entry.subscription !== undefined || entry.opening === state.epoch) {
          continue;
        }
        void open(subscriptionId, entry).catch(() => {
          if (entries.get(subscriptionId) === entry) {
            entries.delete(subscriptionId);
          }
        });
      }
    },
  };
}

function closeEntries(entries: Map<string, TopicEntry>): void {
  for (const entry of entries.values()) {
    entry.stopWaiting?.();
    entry.abortOpen?.abort();
    entry.subscription?.close();
  }
  entries.clear();
}

function revokeUndeclared(
  entries: Map<string, TopicEntry>,
  allowed: (topic: string) => boolean,
): void {
  for (const [subscriptionId, entry] of entries) {
    if (!allowed(entry.topic)) {
      entries.delete(subscriptionId);
      entry.stopWaiting?.();
      entry.abortOpen?.abort();
      entry.subscription?.close();
    }
  }
}

function topicsAllowed(
  declared: readonly string[] | (() => readonly string[] | undefined) | undefined,
  topic: string,
): boolean {
  const topics = typeof declared === 'function' ? declared() : declared;
  return topics?.includes(topic) === true;
}

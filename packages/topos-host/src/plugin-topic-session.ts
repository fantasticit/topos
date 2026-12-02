import type {
  PluginDataScopeHandle,
  PluginIdentity,
  PluginTopicContribution,
  PluginTopicEvent,
} from '@topos/plugin-node-api';
import type { OwnedPluginContribution } from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { createPluginPlatformContext } from './plugin-platform-context.js';
import {
  isPluginTopicClientFrame,
  materializePluginTopicEvent,
  parsePluginTopicClientFrame,
  PLUGIN_TOPIC_ACK_WINDOW,
  PluginTopicWireError,
  type PluginSubscribeFrame,
  type PluginTopicClientFrame,
  type PluginTopicClosedCode,
  type PluginTopicServerFrame,
} from './plugin-topic-wire.js';

type SendTopicFrame = (frame: PluginTopicServerFrame) => void;

const MAX_PLUGIN_TOPIC_SUBSCRIPTIONS = 64;

export interface PluginTopicSession {
  handle(raw: unknown): boolean;
  close(): Promise<void>;
}

interface TopicOwner {
  readonly record: OwnedPluginContribution;
  readonly contribution: PluginTopicContribution;
  readonly scope?: PluginDataScopeHandle;
}

interface TopicSubscription {
  readonly request: PluginSubscribeFrame;
  readonly subscriptionId: string;
  readonly abort: AbortController;
  setup?: Promise<void>;
  iterator?: AsyncIterator<PluginTopicEvent>;
  pump: Promise<void> | undefined;
  close?: Promise<void>;
  owner?: TopicOwner;
  lastSent: number;
  lastAck: number;
  sourceDone: boolean;
  returnCalled: boolean;
  returnWork?: Promise<void>;
  opened: boolean;
  closing: boolean;
}

function sameIdentity(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

function topicContributionOf(value: unknown): PluginTopicContribution | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const candidate = value as Readonly<Record<string, unknown>>;
  return candidate.api === 'topos.platform-topic.v1' &&
    (candidate.dataScope === undefined || candidate.dataScope === 'user') &&
    typeof candidate.subscribe === 'function'
    ? (value as PluginTopicContribution)
    : undefined;
}

function activeRecord(host: ToposHost, pluginId: string, topic: string): OwnedPluginContribution {
  const records =
    host.pluginContributions?.list('topic').filter((record) => {
      return (
        record.plugin.id === pluginId &&
        record.id === topic &&
        host.pluginContributions?.generationState(record.plugin) === 'active'
      );
    }) ?? [];
  if (records.length !== 1) {
    throw new Error('topic-unavailable');
  }
  return records[0]!;
}

function assertOwnerActive(host: ToposHost, owner: TopicOwner): void {
  const scoped = owner.scope?.assertActive().plugin;
  if (
    (scoped !== undefined && !sameIdentity(scoped, owner.record.plugin)) ||
    host.pluginContributions?.generationState(owner.record.plugin) !== 'active' ||
    !host.pluginContributions.list('topic').includes(owner.record)
  ) {
    throw new Error('plugin-unavailable');
  }
}

function assertCatalogOwner(host: ToposHost, request: PluginSubscribeFrame): void {
  const entry = pluginCatalogOf(host).find(
    (candidate) => candidate.manifest.id === request.pluginId,
  );
  if (entry === undefined || (entry.state !== 'active' && entry.state !== 'degraded')) {
    throw new Error('plugin-unavailable');
  }
  if (!(entry.manifest.declares.topics ?? []).includes(request.topic)) {
    throw new Error('topic-unavailable');
  }
}

async function ownerOf(host: ToposHost, request: PluginSubscribeFrame): Promise<TopicOwner> {
  assertCatalogOwner(host, request);
  const record = activeRecord(host, request.pluginId, request.topic);
  const contribution = topicContributionOf(record.value);
  if (contribution === undefined) {
    throw new Error('topic-unavailable');
  }
  if (contribution.dataScope !== 'user') {
    const owner = { record, contribution };
    assertOwnerActive(host, owner);
    return owner;
  }
  const user = await openHostPluginUserScope(host);
  const scope = await user?.readyScopeOf(request.pluginId);
  if (scope === undefined) {
    throw new Error('plugin-unavailable');
  }
  const owner = { record, contribution, scope };
  assertOwnerActive(host, owner);
  return owner;
}

function closeMessage(code: PluginTopicClosedCode): string {
  switch (code) {
    case 'unsubscribed':
      return '插件主题订阅已取消。';
    case 'completed':
      return '插件主题订阅已结束。';
    case 'ack-ahead':
      return '确认位置超过已投递位置，订阅已关闭。';
    case 'invalid-event':
      return '插件发布了无效的主题事件，订阅已关闭。';
    case 'invalid-request':
      return '插件主题请求无效。';
    case 'topic-unavailable':
      return '插件未提供该主题。';
    case 'plugin-unavailable':
      return '插件当前不可用。';
    case 'failed':
      return '插件主题订阅异常结束。';
  }
}

function failureCode(error: unknown, closing: boolean): PluginTopicClosedCode {
  if (closing) {
    return 'unsubscribed';
  }
  return error instanceof Error && error.message === 'plugin-unavailable'
    ? 'plugin-unavailable'
    : 'failed';
}

class HostPluginTopicSession implements PluginTopicSession {
  private readonly byRequest = new Map<string, TopicSubscription>();
  private readonly bySubscription = new Map<string, TopicSubscription>();
  private readonly stopDrain: () => void;
  private sequence = 0;
  private closed = false;
  private closing?: Promise<void>;

  constructor(
    private readonly host: ToposHost,
    private readonly send: SendTopicFrame,
  ) {
    this.stopDrain =
      host.pluginContributions?.onDrain((plugin) => this.drainPlugin(plugin)) ?? (() => undefined);
  }

  handle(raw: unknown): boolean {
    if (!isPluginTopicClientFrame(raw)) {
      return false;
    }
    let frame: PluginTopicClientFrame;
    try {
      frame = parsePluginTopicClientFrame(raw);
    } catch (error: unknown) {
      const record = raw as Readonly<Record<string, unknown>>;
      this.rejectReferencedSubscriptions(
        typeof record.requestId === 'string' ? record.requestId : undefined,
        typeof record.subscriptionId === 'string' ? record.subscriptionId : undefined,
      );
      if (!(error instanceof PluginTopicWireError)) {
        throw error;
      }
      return true;
    }
    if (frame.type === 'plugin-subscribe') {
      this.subscribe(frame);
    } else if (frame.type === 'plugin-topic-ack') {
      this.ack(frame.subscriptionId, frame.through);
    } else {
      this.unsubscribe(frame.requestId, frame.subscriptionId);
    }
    return true;
  }

  private subscribe(request: PluginSubscribeFrame): void {
    if (
      this.closed ||
      this.byRequest.has(request.requestId) ||
      this.bySubscription.size >= MAX_PLUGIN_TOPIC_SUBSCRIPTIONS
    ) {
      this.emitClosed(request.requestId, undefined, 'invalid-request');
      return;
    }
    const subscription: TopicSubscription = {
      request,
      subscriptionId: `plugin-topic-${String((this.sequence += 1))}`,
      abort: new AbortController(),
      lastSent: 0,
      lastAck: 0,
      sourceDone: false,
      returnCalled: false,
      pump: undefined,
      opened: false,
      closing: false,
    };
    this.byRequest.set(request.requestId, subscription);
    this.bySubscription.set(subscription.subscriptionId, subscription);
    subscription.setup = this.open(subscription);
  }

  private async open(subscription: TopicSubscription): Promise<void> {
    let owner: TopicOwner;
    try {
      owner = await ownerOf(this.host, subscription.request);
      subscription.owner = owner;
    } catch (error: unknown) {
      const code =
        error instanceof Error && error.message === 'topic-unavailable'
          ? 'topic-unavailable'
          : 'plugin-unavailable';
      await this.finish(subscription, subscription.closing ? 'unsubscribed' : code);
      return;
    }
    if (subscription.closing) {
      await this.finish(subscription, 'unsubscribed');
      return;
    }
    try {
      const iterable = await owner.contribution.subscribe(
        createPluginPlatformContext(this.host, owner.scope, owner.record.plugin.id),
        {
          ...(subscription.request.cursor === undefined
            ? {}
            : { cursor: subscription.request.cursor }),
          signal: subscription.abort.signal,
        },
      );
      assertOwnerActive(this.host, owner);
      subscription.iterator = iterable[Symbol.asyncIterator]();
      if (subscription.closing) {
        await this.finish(subscription, 'unsubscribed');
        return;
      }
      subscription.opened = true;
      this.send({
        type: 'plugin-subscription-opened',
        requestId: subscription.request.requestId,
        subscriptionId: subscription.subscriptionId,
        plugin: owner.record.plugin,
      });
      this.startPump(subscription);
    } catch (error: unknown) {
      await this.finish(subscription, failureCode(error, subscription.closing));
    }
  }

  private startPump(subscription: TopicSubscription): void {
    if (subscription.pump !== undefined || subscription.closing || subscription.sourceDone) {
      return;
    }
    const pumping = this.pump(subscription)
      .catch((error: unknown) => {
        process.stderr.write(`[topos-host] 插件主题订阅清理失败：${String(error)}\n`);
      })
      .finally(() => {
        if (subscription.pump === pumping) {
          subscription.pump = undefined;
          if (
            !subscription.closing &&
            !subscription.sourceDone &&
            subscription.lastSent - subscription.lastAck < PLUGIN_TOPIC_ACK_WINDOW
          ) {
            this.startPump(subscription);
          }
        }
      });
    subscription.pump = pumping;
  }

  private async pump(subscription: TopicSubscription): Promise<void> {
    try {
      while (
        !subscription.closing &&
        subscription.lastSent - subscription.lastAck < PLUGIN_TOPIC_ACK_WINDOW
      ) {
        const result = await subscription.iterator?.next();
        if (result === undefined) {
          throw new Error('iterator-unavailable');
        }
        const owner = subscription.owner;
        if (owner === undefined) {
          throw new Error('plugin-unavailable');
        }
        assertOwnerActive(this.host, owner);
        if (subscription.closing) {
          return;
        }
        if (result.done) {
          subscription.sourceDone = true;
          if (subscription.lastAck === subscription.lastSent) {
            await this.finish(subscription, 'completed');
          }
          return;
        }
        let event: PluginTopicEvent;
        try {
          event = materializePluginTopicEvent(result.value);
        } catch {
          await this.finish(subscription, 'invalid-event');
          return;
        }
        subscription.lastSent += 1;
        this.send({
          type: 'plugin-topic',
          subscriptionId: subscription.subscriptionId,
          pluginId: owner.record.plugin.id,
          topic: subscription.request.topic,
          generation: owner.record.plugin.generation,
          deliveryId: subscription.lastSent,
          cursor: event.cursor,
          payload: event.payload,
        });
      }
    } catch (error: unknown) {
      await this.finish(subscription, failureCode(error, subscription.closing));
    }
  }

  private ack(subscriptionId: string, through: number): void {
    const subscription = this.bySubscription.get(subscriptionId);
    if (subscription === undefined || subscription.closing || through <= subscription.lastAck) {
      return;
    }
    if (through > subscription.lastSent) {
      void this.closeSubscription(subscription, 'ack-ahead');
      return;
    }
    subscription.lastAck = through;
    if (subscription.sourceDone && subscription.lastAck === subscription.lastSent) {
      void this.finish(subscription, 'completed').catch(() => undefined);
      return;
    }
    this.startPump(subscription);
  }

  private unsubscribe(requestId?: string, subscriptionId?: string): void {
    const bySubscription =
      subscriptionId === undefined ? undefined : this.bySubscription.get(subscriptionId);
    const byRequest = requestId === undefined ? undefined : this.byRequest.get(requestId);
    if (
      requestId !== undefined &&
      subscriptionId !== undefined &&
      (byRequest === undefined || bySubscription === undefined || byRequest !== bySubscription)
    ) {
      this.rejectReferencedSubscriptions(requestId, subscriptionId);
      return;
    }
    const subscription = bySubscription ?? byRequest;
    if (subscription === undefined) {
      this.emitClosed(requestId, subscriptionId, 'unsubscribed');
      return;
    }
    void this.closeSubscription(subscription, 'unsubscribed', requestId).catch(() => undefined);
  }

  private rejectReferencedSubscriptions(requestId?: string, subscriptionId?: string): void {
    const referenced = new Set<TopicSubscription>();
    if (requestId !== undefined) {
      const subscription = this.byRequest.get(requestId);
      if (subscription !== undefined) {
        referenced.add(subscription);
      }
    }
    if (subscriptionId !== undefined) {
      const subscription = this.bySubscription.get(subscriptionId);
      if (subscription !== undefined) {
        referenced.add(subscription);
      }
    }
    if (referenced.size === 0) {
      this.emitClosed(requestId, subscriptionId, 'invalid-request');
      return;
    }
    for (const subscription of referenced) {
      void this.closeSubscription(subscription, 'invalid-request').catch(() => undefined);
    }
  }

  private closeSubscription(
    subscription: TopicSubscription,
    code: PluginTopicClosedCode,
    requestId?: string,
  ): Promise<void> {
    if (subscription.close !== undefined) {
      return subscription.close;
    }
    subscription.closing = true;
    subscription.abort.abort();
    this.publishClose(subscription, code, requestId);
    const initialReturn = this.returnIterator(subscription);
    subscription.close = (async () => {
      let failure: unknown;
      try {
        await initialReturn;
      } catch (error) {
        failure = error;
      }
      await subscription.setup?.catch((error: unknown) => void (failure ??= error));
      try {
        await this.returnIterator(subscription);
      } catch (error) {
        failure ??= error;
      }
      await subscription.pump?.catch((error: unknown) => void (failure ??= error));
      if (failure !== undefined) {
        throw failure;
      }
    })();
    return subscription.close;
  }

  private async finish(
    subscription: TopicSubscription,
    code: PluginTopicClosedCode,
    requestId?: string,
  ): Promise<void> {
    subscription.closing = true;
    subscription.abort.abort();
    this.publishClose(subscription, code, requestId);
    await this.returnIterator(subscription);
  }

  private returnIterator(subscription: TopicSubscription): Promise<void> {
    if (subscription.returnWork !== undefined) {
      return subscription.returnWork;
    }
    if (subscription.returnCalled || subscription.iterator?.return === undefined) {
      return Promise.resolve();
    }
    subscription.returnCalled = true;
    subscription.returnWork = Promise.resolve(subscription.iterator.return()).then(() => undefined);
    return subscription.returnWork;
  }

  private publishClose(
    subscription: TopicSubscription,
    code: PluginTopicClosedCode,
    requestId?: string,
  ): void {
    if (!this.byRequest.has(subscription.request.requestId)) {
      return;
    }
    this.byRequest.delete(subscription.request.requestId);
    this.bySubscription.delete(subscription.subscriptionId);
    this.emitClosed(
      requestId ?? (subscription.opened ? undefined : subscription.request.requestId),
      subscription.subscriptionId,
      code,
    );
  }

  private emitClosed(
    requestId: string | undefined,
    subscriptionId: string | undefined,
    code: PluginTopicClosedCode,
  ): void {
    this.send({
      type: 'plugin-subscription-closed',
      ...(requestId === undefined ? {} : { requestId }),
      ...(subscriptionId === undefined ? {} : { subscriptionId }),
      code,
      message: closeMessage(code),
    });
  }

  private async drainPlugin(plugin: PluginIdentity): Promise<void> {
    const owned = [...this.bySubscription.values()].filter((subscription) => {
      return subscription.owner === undefined
        ? subscription.request.pluginId === plugin.id
        : sameIdentity(subscription.owner.record.plugin, plugin);
    });
    await Promise.all(
      owned.map((subscription) => this.closeSubscription(subscription, 'plugin-unavailable')),
    );
  }

  close(): Promise<void> {
    this.closing ??= this.closeAll();
    return this.closing;
  }

  private async closeAll(): Promise<void> {
    this.closed = true;
    this.stopDrain();
    await Promise.all(
      [...this.bySubscription.values()].map((subscription) =>
        this.closeSubscription(subscription, 'unsubscribed'),
      ),
    );
  }
}

export function createPluginTopicSession(
  host: ToposHost,
  send: SendTopicFrame,
): PluginTopicSession {
  return new HostPluginTopicSession(host, send);
}

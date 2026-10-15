export const PLUGIN_TOPIC_ACK_WINDOW = 16;
export const PLUGIN_TOPIC_CURSOR_MAX_BYTES = 512;
export const PLUGIN_TOPIC_PAYLOAD_MAX_BYTES = 1024 * 1024;

export interface PluginSubscribeFrame {
  readonly type: 'plugin-subscribe';
  readonly requestId: string;
  readonly pluginId: string;
  readonly topic: string;
  readonly cursor?: string | undefined;
}

export interface PluginTopicAckFrame {
  readonly type: 'plugin-topic-ack';
  readonly subscriptionId: string;
  readonly through: number;
}

export interface PluginUnsubscribeFrame {
  readonly type: 'plugin-unsubscribe';
  readonly requestId?: string | undefined;
  readonly subscriptionId?: string | undefined;
}

export type PluginTopicClientFrame =
  PluginSubscribeFrame | PluginTopicAckFrame | PluginUnsubscribeFrame;

export type PluginTopicClosedCode =
  | 'invalid-request'
  | 'plugin-unavailable'
  | 'topic-unavailable'
  | 'invalid-event'
  | 'ack-ahead'
  | 'unsubscribed'
  | 'completed'
  | 'failed';

export type PluginTopicServerFrame =
  | {
      readonly type: 'plugin-subscription-opened';
      readonly requestId: string;
      readonly subscriptionId: string;
      readonly plugin: {
        readonly id: string;
        readonly version: string;
        readonly generation: number;
      };
    }
  | {
      readonly type: 'plugin-topic';
      readonly subscriptionId: string;
      readonly pluginId: string;
      readonly topic: string;
      readonly generation: number;
      readonly deliveryId: number;
      readonly cursor: string;
      readonly payload: unknown;
    }
  | {
      readonly type: 'plugin-subscription-closed';
      readonly requestId?: string | undefined;
      readonly subscriptionId?: string | undefined;
      readonly code: PluginTopicClosedCode;
      readonly message: string;
    };

export class PluginTopicWireError extends Error {}

function recordOf(raw: unknown): Readonly<Record<string, unknown>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new PluginTopicWireError('插件主题帧必须是对象。');
  }
  return raw as Readonly<Record<string, unknown>>;
}

function nonemptyString(raw: Readonly<Record<string, unknown>>, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new PluginTopicWireError(`${key} 必须是非空字符串。`);
  }
  return value;
}

function optionalNonemptyString(
  raw: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  return raw[key] === undefined ? undefined : nonemptyString(raw, key);
}

function subscribeFrame(raw: Readonly<Record<string, unknown>>): PluginSubscribeFrame {
  const cursor = optionalNonemptyString(raw, 'cursor');
  if (cursor !== undefined && Buffer.byteLength(cursor, 'utf8') > PLUGIN_TOPIC_CURSOR_MAX_BYTES) {
    throw new PluginTopicWireError('cursor 超过 512 字节上限。');
  }
  return {
    type: 'plugin-subscribe',
    requestId: nonemptyString(raw, 'requestId'),
    pluginId: nonemptyString(raw, 'pluginId'),
    topic: nonemptyString(raw, 'topic'),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

function ackFrame(raw: Readonly<Record<string, unknown>>): PluginTopicAckFrame {
  const through = raw.through;
  if (!Number.isSafeInteger(through) || Number(through) < 0) {
    throw new PluginTopicWireError('through 必须是非负安全整数。');
  }
  return {
    type: 'plugin-topic-ack',
    subscriptionId: nonemptyString(raw, 'subscriptionId'),
    through: Number(through),
  };
}

function unsubscribeFrame(raw: Readonly<Record<string, unknown>>): PluginUnsubscribeFrame {
  const requestId = optionalNonemptyString(raw, 'requestId');
  const subscriptionId = optionalNonemptyString(raw, 'subscriptionId');
  if (requestId === undefined && subscriptionId === undefined) {
    throw new PluginTopicWireError('取消订阅必须指定 requestId 或 subscriptionId。');
  }
  return {
    type: 'plugin-unsubscribe',
    ...(requestId === undefined ? {} : { requestId }),
    ...(subscriptionId === undefined ? {} : { subscriptionId }),
  };
}

export function isPluginTopicClientFrame(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const type = (raw as Readonly<Record<string, unknown>>).type;
  return (
    type === 'plugin-subscribe' || type === 'plugin-topic-ack' || type === 'plugin-unsubscribe'
  );
}

export function parsePluginTopicClientFrame(raw: unknown): PluginTopicClientFrame {
  const record = recordOf(raw);
  switch (record.type) {
    case 'plugin-subscribe':
      return subscribeFrame(record);
    case 'plugin-topic-ack':
      return ackFrame(record);
    case 'plugin-unsubscribe':
      return unsubscribeFrame(record);
    default:
      throw new PluginTopicWireError('未知的插件主题帧。');
  }
}

export function materializePluginTopicEvent(event: unknown): {
  readonly cursor: string;
  readonly payload: unknown;
} {
  const record = recordOf(event);
  const cursor = nonemptyString(record, 'cursor');
  if (Buffer.byteLength(cursor, 'utf8') > PLUGIN_TOPIC_CURSOR_MAX_BYTES) {
    throw new PluginTopicWireError('主题事件 cursor 超过 512 字节上限。');
  }
  let payload: string | undefined;
  try {
    payload = JSON.stringify(record.payload);
  } catch {
    throw new PluginTopicWireError('主题事件 payload 不能序列化为 JSON。');
  }
  if (
    payload === undefined ||
    Buffer.byteLength(payload, 'utf8') > PLUGIN_TOPIC_PAYLOAD_MAX_BYTES
  ) {
    throw new PluginTopicWireError('主题事件 payload 无效或超过 1 MiB 上限。');
  }
  return Object.freeze({ cursor, payload: JSON.parse(payload) as unknown });
}

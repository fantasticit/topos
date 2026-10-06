export interface PluginTopicOpenedFrame {
  readonly type: 'plugin-subscription-opened';
  readonly requestId: string;
  readonly subscriptionId: string;
  readonly plugin: {
    readonly id: string;
    readonly version: string;
    readonly generation: number;
  };
}

export interface PluginTopicDeliveryFrame {
  readonly type: 'plugin-topic';
  readonly subscriptionId: string;
  readonly pluginId: string;
  readonly topic: string;
  readonly generation: number;
  readonly deliveryId: number;
  readonly cursor: string;
  readonly payload: unknown;
}

export interface PluginTopicClosedFrame {
  readonly type: 'plugin-subscription-closed';
  readonly requestId?: string;
  readonly subscriptionId?: string;
  readonly code: string;
  readonly message: string;
}

export type PluginTopicServerFrame =
  PluginTopicOpenedFrame | PluginTopicDeliveryFrame | PluginTopicClosedFrame;

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function nonemptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function naturalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function openedFrameOf(
  body: Readonly<Record<string, unknown>>,
): PluginTopicOpenedFrame | undefined {
  const plugin = recordOf(body.plugin);
  const requestId = nonemptyString(body.requestId);
  const subscriptionId = nonemptyString(body.subscriptionId);
  const id = nonemptyString(plugin?.id);
  const version = nonemptyString(plugin?.version);
  const generation = naturalNumber(plugin?.generation);
  if (
    requestId === null ||
    subscriptionId === null ||
    id === null ||
    version === null ||
    generation === null
  ) {
    return undefined;
  }
  return {
    type: 'plugin-subscription-opened',
    requestId,
    subscriptionId,
    plugin: { id, version, generation },
  };
}

function deliveryFrameOf(
  body: Readonly<Record<string, unknown>>,
): PluginTopicDeliveryFrame | undefined {
  const subscriptionId = nonemptyString(body.subscriptionId);
  const pluginId = nonemptyString(body.pluginId);
  const topic = nonemptyString(body.topic);
  const generation = naturalNumber(body.generation);
  const deliveryId = naturalNumber(body.deliveryId);
  const cursor = nonemptyString(body.cursor);
  if (
    subscriptionId === null ||
    pluginId === null ||
    topic === null ||
    generation === null ||
    deliveryId === null ||
    cursor === null
  ) {
    return undefined;
  }
  return {
    type: 'plugin-topic',
    subscriptionId,
    pluginId,
    topic,
    generation,
    deliveryId,
    cursor,
    payload: body.payload,
  };
}

function closedFrameOf(
  body: Readonly<Record<string, unknown>>,
): PluginTopicClosedFrame | undefined {
  const requestId = body.requestId === undefined ? undefined : nonemptyString(body.requestId);
  const subscriptionId =
    body.subscriptionId === undefined ? undefined : nonemptyString(body.subscriptionId);
  const code = nonemptyString(body.code);
  const message = nonemptyString(body.message);
  if (
    (requestId === undefined && subscriptionId === undefined) ||
    requestId === null ||
    subscriptionId === null ||
    code === null ||
    message === null
  ) {
    return undefined;
  }
  return {
    type: 'plugin-subscription-closed',
    ...(requestId === undefined ? {} : { requestId }),
    ...(subscriptionId === undefined ? {} : { subscriptionId }),
    code,
    message,
  };
}

/** 白名单解码 `/agent` 上由插件主题 broker 发来的三类服务端帧。 */
export function parsePluginTopicServerFrame(raw: unknown): PluginTopicServerFrame | undefined {
  const body = recordOf(raw);
  if (body?.type === 'plugin-subscription-opened') {
    return openedFrameOf(body);
  }
  if (body?.type === 'plugin-topic') {
    return deliveryFrameOf(body);
  }
  if (body?.type === 'plugin-subscription-closed') {
    return closedFrameOf(body);
  }
  return undefined;
}

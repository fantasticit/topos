import type { SurfacePlatformRequest, SurfaceReport } from '@topos/plugin-contract';

import type { SurfaceTopicBridge } from './plugin-surface-topics.js';

const MAX_IN_FLIGHT = 8;

export interface SurfacePortRequest {
  readonly requestId: string;
  readonly capability: string;
  readonly input: Record<string, unknown>;
}

function requestOf(value: unknown): SurfacePortRequest | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return row.kind === 'topos.surface.request' &&
    typeof row.requestId === 'string' &&
    row.requestId.trim() !== '' &&
    typeof row.capability === 'string' &&
    row.capability.trim() !== '' &&
    typeof row.input === 'object' &&
    row.input !== null &&
    !Array.isArray(row.input)
    ? {
        requestId: row.requestId,
        capability: row.capability,
        input: row.input as Record<string, unknown>,
      }
    : null;
}

function failure(port: MessagePort, requestId: string, code: string, message: string): void {
  port.postMessage({
    kind: 'topos.surface.response',
    requestId,
    outcome: { ok: false, code, message },
  });
}

const STABLE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;

/**
 * 交给插件界面的稳定错误码。宿主 JSON-RPC 失败的数字码在 `code`、稳定码在 `data.code`；
 * 平台自己抛的错误把稳定码直接挂在 `code` 上。两处都只认大写稳定码，其余一律归为通用失败，
 * 不把任意错误对象转交出去。
 */
export function surfaceErrorCode(error: unknown): string {
  const row = (typeof error === 'object' && error !== null ? error : {}) as {
    readonly code?: unknown;
    readonly data?: unknown;
  };
  const data = (typeof row.data === 'object' && row.data !== null ? row.data : {}) as {
    readonly code?: unknown;
  };
  for (const candidate of [data.code, row.code]) {
    if (typeof candidate === 'string' && STABLE_CODE.test(candidate)) {
      return candidate;
    }
  }
  return 'PLUGIN_SURFACE_REQUEST_FAILED';
}

/** 把独占端口上的请求逐条交给 `perform`，限并发、限重复，并在关闭后丢弃迟到的应答。 */
export function bindSurfacePort(
  port: MessagePort,
  perform: (request: SurfacePortRequest) => Promise<unknown>,
  onClose?: () => void,
  onSignal?: (value: unknown) => boolean,
): () => void {
  const inFlight = new Set<string>();
  let closed = false;
  port.onmessage = (event) => {
    if (onSignal?.(event.data) === true) {
      return;
    }
    const request = requestOf(event.data);
    if (request === null) {
      return;
    }
    if (inFlight.has(request.requestId) || inFlight.size >= MAX_IN_FLIGHT) {
      failure(
        port,
        request.requestId,
        'PLUGIN_SURFACE_RATE_LIMITED',
        '请求过于频繁。请等待当前操作完成后重试。',
      );
      return;
    }
    inFlight.add(request.requestId);
    void perform(request)
      .then(
        (value) => {
          if (!closed) {
            port.postMessage({
              kind: 'topos.surface.response',
              requestId: request.requestId,
              outcome: { ok: true, value },
            });
          }
        },
        (error: unknown) => {
          if (!closed) {
            const code =
              error instanceof Error && error.name === 'SurfaceNotVisibleError'
                ? 'PLUGIN_SURFACE_NOT_VISIBLE'
                : surfaceErrorCode(error);
            failure(port, request.requestId, code, '该操作未能完成。请检查插件状态后重试。');
          }
        },
      )
      .finally(() => {
        inFlight.delete(request.requestId);
      });
  };
  port.start();
  return () => {
    closed = true;
    inFlight.clear();
    port.onmessage = null;
    onClose?.();
    port.close();
  };
}

type ChannelRequest = Extract<
  SurfacePlatformRequest,
  { readonly capability: `topic.${string}` | 'surface.report' | 'surface.dismiss' }
>;

export interface SurfaceChannel {
  readonly topics: SurfaceTopicBridge;
  readonly report?: ((report: SurfaceReport) => void) | undefined;
  /** 收起承载这张界面的浮层；返回 `false` 表示此刻没有可收起的（浮层已关或该位置不是浮层）。 */
  readonly dismiss?: (() => boolean) | undefined;
}

export function isChannelRequest(request: SurfacePlatformRequest): request is ChannelRequest {
  return (
    request.capability.startsWith('topic.') ||
    request.capability === 'surface.report' ||
    request.capability === 'surface.dismiss'
  );
}

/** 主题订阅与摘要上报：只作用于这一个端口，不经过宿主的 control 面。 */
export function performChannelRequest(
  channel: SurfaceChannel,
  request: ChannelRequest,
): Promise<unknown> {
  if (request.capability === 'topic.subscribe') {
    return channel.topics.subscribe(request.input.subscriptionId, request.input.topic);
  }
  if (request.capability === 'topic.unsubscribe') {
    return Promise.resolve(channel.topics.unsubscribe(request.input.subscriptionId));
  }
  if (request.capability === 'surface.dismiss') {
    return channel.dismiss?.() === true
      ? Promise.resolve({ accepted: true })
      : Promise.reject(new Error('此位置没有可收起的浮层。'));
  }
  if (channel.report === undefined) {
    return Promise.reject(new Error('此位置不接收界面摘要。'));
  }
  channel.report(request.input);
  return Promise.resolve({ accepted: true });
}

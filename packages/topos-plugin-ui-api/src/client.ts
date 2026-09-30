import {
  PLUGIN_SURFACE_PROTOCOL,
  type PluginSurfaceHandshake,
  type PluginSurfaceRequest,
  type PluginSurfaceResponse,
} from './index.js';

interface ParentEndpoint {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface PluginSurfaceEnvironment {
  readonly href: string;
  readonly parent: ParentEndpoint;
  addMessageListener(listener: (event: MessageEvent) => void): void;
  removeMessageListener(listener: (event: MessageEvent) => void): void;
  randomId(): string;
}

export interface PluginSurfaceClient {
  call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  close(): void;
}

interface ConnectionIdentity {
  readonly nonce: string;
  readonly generation: number;
}

function identityOf(href: string): ConnectionIdentity {
  const query = new URL(href).searchParams;
  const nonce = query.get('nonce') ?? '';
  const generation = Number(query.get('generation'));
  if (nonce === '' || !Number.isSafeInteger(generation) || generation < 1) {
    throw new Error('插件界面缺少有效的连接身份。');
  }
  return { nonce, generation };
}

function browserEnvironment(): PluginSurfaceEnvironment {
  return {
    href: window.location.href,
    parent: window.parent,
    addMessageListener: (listener) => window.addEventListener('message', listener),
    removeMessageListener: (listener) => window.removeEventListener('message', listener),
    randomId: () => crypto.randomUUID(),
  };
}

function responseOf(value: unknown): PluginSurfaceResponse | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return row.kind === 'topos.surface.response' && typeof row.requestId === 'string'
    ? (value as PluginSurfaceResponse)
    : null;
}

function clientOf(port: MessagePort, randomId: () => string): PluginSurfaceClient {
  const pending = new Map<
    string,
    { readonly resolve: (value: unknown) => void; readonly reject: (reason: Error) => void }
  >();
  let closed = false;
  port.onmessage = (event) => {
    const response = responseOf(event.data);
    const request = response === null ? undefined : pending.get(response.requestId);
    if (response === null || request === undefined) {
      return;
    }
    pending.delete(response.requestId);
    if (response.outcome.ok) {
      request.resolve(response.outcome.value);
    } else {
      request.reject(new Error(response.outcome.message));
    }
  };
  port.start();
  return Object.freeze({
    call(method: string, params: Readonly<Record<string, unknown>> = {}) {
      if (closed || method.trim() === '') {
        return Promise.reject(new Error('插件界面连接不可用。'));
      }
      const requestId = randomId();
      return new Promise<unknown>((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
        const request: PluginSurfaceRequest = {
          kind: 'topos.surface.request',
          requestId,
          capability: method,
          input: params,
        };
        port.postMessage(request);
      });
    },
    callControl(method: string, params: Readonly<Record<string, unknown>> = {}) {
      return this.call('control.call', { method, params });
    },
    close() {
      if (closed) {
        return;
      }
      closed = true;
      port.onmessage = null;
      port.close();
      for (const request of pending.values()) {
        request.reject(new Error('插件界面连接已关闭。'));
      }
      pending.clear();
    },
  });
}

export function connectPluginSurface(
  surfaceId: string,
  environment: PluginSurfaceEnvironment = browserEnvironment(),
): Promise<PluginSurfaceClient> {
  if (surfaceId.trim() === '') {
    throw new Error('插件界面标识不能为空。');
  }
  const identity = identityOf(environment.href);
  return new Promise((resolve) => {
    const connected = (event: MessageEvent) => {
      const row = event.data as Record<string, unknown> | null;
      if (
        event.source !== environment.parent ||
        row?.kind !== 'topos.surface.connected' ||
        row.surfaceId !== surfaceId ||
        row.generation !== identity.generation ||
        event.ports[0] === undefined
      ) {
        return;
      }
      environment.removeMessageListener(connected);
      resolve(clientOf(event.ports[0], environment.randomId));
    };
    environment.addMessageListener(connected);
    const handshake: PluginSurfaceHandshake = {
      kind: 'topos.surface.connect',
      protocol: PLUGIN_SURFACE_PROTOCOL,
      nonce: identity.nonce,
      surfaceId,
      generation: identity.generation,
    };
    environment.parent.postMessage(handshake, '*');
  });
}

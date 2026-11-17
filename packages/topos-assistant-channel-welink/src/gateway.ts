import { createHmac, randomUUID } from 'node:crypto';
import { hostname, platform } from 'node:os';
import WebSocket, { type RawData } from 'ws';
import { ConnectorAuthenticationError, DeliveryError } from '@topos/plugin-assistant-channels';
import { nonEmpty, recordOf } from './auth.js';
import type { GatewayInbox } from './inbox.js';
import { inboundOf } from './messages.js';

export interface GatewayOptions {
  url: string;
  ak: string;
  sk: string;
  mac: string;
  inbox: GatewayInbox;
  legacy: boolean;
  handshakeMs?: number;
  heartbeatMs?: number;
}

function authProtocol(ak: string, sk: string): string {
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const sign = createHmac('sha256', sk).update(`${ak}${ts}${nonce}`).digest('base64');
  return `auth.${Buffer.from(JSON.stringify({ ak, ts, nonce, sign })).toString('base64url')}`;
}

function frameOf(raw: RawData): Record<string, unknown> | undefined {
  try {
    const data = Array.isArray(raw) ? Buffer.concat(raw) : raw;
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const frame = recordOf(JSON.parse(bytes.toString('utf8')));
    return Object.keys(frame).length === 0 ? undefined : frame;
  } catch {
    return undefined;
  }
}

function registrationRejected(type: unknown): boolean {
  return type === 'register_rejected' || type === 'register_failed' || type === 'error';
}

function isCreateSession(frame: Record<string, unknown>): boolean {
  return (
    frame.type === 'invoke' &&
    (frame.action === 'createSession' || frame.action === 'create_session')
  );
}

function invokeResponse(frame: Record<string, unknown>): Record<string, unknown> | undefined {
  if (frame.type !== 'invoke') {
    return undefined;
  }
  const traceId = nonEmpty(frame.traceId);
  if (frame.action === 'queryStatus' || frame.action === 'status_query') {
    return { type: 'status_response', opencodeOnline: true, traceId };
  }
  if (isCreateSession(frame)) {
    const session = randomUUID();
    return {
      type: 'session_created',
      welinkSessionId: nonEmpty(frame.welinkSessionId) ?? '',
      toolSessionId: session,
      session: { sessionId: session },
      traceId,
    };
  }
  return undefined;
}

export class Gateway {
  private readonly ws: WebSocket;
  private readonly lifetime = new AbortController();
  private readonly registration: NodeJS.Timeout;
  private heartbeat?: NodeJS.Timeout;
  private receiver?: { signal: AbortSignal; stop: () => void };
  private registered = false;
  private pong = true;
  readonly ready: Promise<void>;

  constructor(private readonly options: GatewayOptions) {
    const timeout = options.handshakeMs ?? 15_000;
    this.ws = new WebSocket(options.url, [authProtocol(options.ak, options.sk)], {
      // WeLink 内网网关使用自签证书，证书例外仅作用于此连接。
      rejectUnauthorized: false,
      handshakeTimeout: timeout,
      maxPayload: 256 * 1024,
      perMessageDeflate: false,
    });
    let resolveReady!: () => void;
    let rejectReady!: (error: unknown) => void;
    this.ready = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    this.signal.addEventListener('abort', () => rejectReady(this.signal.reason), { once: true });
    this.registration = setTimeout(() => {
      this.close(new Error('WeLink 网关注册超时。'));
    }, timeout);
    this.registration.unref();
    this.ws.on('open', () => {
      const { mac } = options;
      void this.write({
        type: 'register',
        deviceName: hostname() || 'Topos',
        os: platform(),
        toolType: 'opencode',
        toolVersion: '1.0.0',
        pluginVersion: '0.0.1',
        ...(mac === '' ? {} : { macAddress: mac }),
      }).catch((error: unknown) => this.close(error));
    });
    this.ws.on('message', (raw) => {
      const frame = frameOf(raw);
      if (frame === undefined || this.signal.aborted) {
        return;
      }
      if (!this.registered) {
        if (registrationRejected(frame.type)) {
          this.close(new Error('WeLink 网关拒绝注册。'));
          return;
        }
        // 部分网关会直接请求创建会话，不单独发送 register_ok。
        const startsSession =
          isCreateSession(frame) && nonEmpty(frame.welinkSessionId) !== undefined;
        if (frame.type !== 'register_ok' && !startsSession) {
          return;
        }
        this.registered = true;
        clearTimeout(this.registration);
        this.startHeartbeat();
        resolveReady();
      }
      this.handleFrame(frame);
    });
    this.ws.on('unexpected-response', (request, response) => {
      response.resume();
      request.destroy();
      const status = response.statusCode;
      const error =
        status === 401 || status === 403
          ? new ConnectorAuthenticationError()
          : new Error('WeLink 网关拒绝连接。');
      this.close(error);
    });
    this.ws.on('error', () => this.close());
    this.ws.on('close', () => this.close());
    this.ws.on('pong', () => {
      this.pong = true;
    });
  }

  get signal(): AbortSignal {
    return this.lifetime.signal;
  }

  bindReceiver(signal: AbortSignal): void {
    if (this.receiver?.signal === signal) {
      return;
    }
    this.unbindReceiver();
    const stop = () => this.close();
    this.receiver = { signal, stop };
    signal.addEventListener('abort', stop, { once: true });
  }

  private unbindReceiver(): void {
    if (this.receiver !== undefined) {
      this.receiver.signal.removeEventListener('abort', this.receiver.stop);
      delete this.receiver;
    }
  }

  close(reason: unknown = new Error('WeLink 网关连接已断开。')): void {
    if (this.signal.aborted) {
      return;
    }
    this.unbindReceiver();
    this.lifetime.abort(reason);
    clearTimeout(this.registration);
    clearInterval(this.heartbeat);
    this.ws.terminate();
  }

  async send(session: string, text: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.ws.readyState !== WebSocket.OPEN) {
      throw new DeliveryError('retryable');
    }
    try {
      await this.write({
        type: 'tool_event',
        toolSessionId: session,
        event: {
          protocol: 'cloud',
          type: 'text.done',
          properties: { messageId: randomUUID(), partId: randomUUID(), content: text },
        },
      });
      signal.throwIfAborted();
      await this.write({ type: 'tool_done', toolSessionId: session });
    } catch {
      this.close();
      throw new DeliveryError('uncertain');
    }
  }

  private handleFrame(frame: Record<string, unknown>): void {
    const response = invokeResponse(frame);
    if (response !== undefined) {
      void this.write(response).catch((error: unknown) => this.close(error));
      return;
    }
    const message = inboundOf(frame, this.options.legacy);
    if (message !== undefined && !this.options.inbox.enqueue(message)) {
      this.close();
    }
  }

  private startHeartbeat(): void {
    this.heartbeat = setInterval(() => {
      if (!this.pong || this.ws.readyState !== WebSocket.OPEN) {
        this.close();
        return;
      }
      this.pong = false;
      this.ws.ping(undefined, undefined, (error) => {
        if (error) {
          this.close(error);
        }
      });
      void this.write({ type: 'heartbeat', timestamp: Date.now() }).catch((error: unknown) =>
        this.close(error),
      );
    }, this.options.heartbeatMs ?? 30_000);
    this.heartbeat.unref();
  }

  private write(frame: Record<string, unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.send(JSON.stringify(frame), (error) => {
        if (!error) {
          resolve();
        } else {
          reject(error);
        }
      });
    });
  }
}

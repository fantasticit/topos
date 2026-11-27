import type { InboundMessage } from '@topos/plugin-assistant-channels/transport';
interface Frame {
  op: number;
  s?: number;
  t?: string;
  d?: Record<string, unknown>;
}
export class GatewayProtocol {
  private sequence: number | null = null;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private acknowledged = true;
  private accept!: () => void;
  private fail!: (error: Error) => void;
  private readonly initialized: Promise<void>;
  constructor(
    private readonly token: string,
    private readonly botId: string,
    private readonly push: (message: InboundMessage) => Promise<void>,
  ) {
    this.initialized = new Promise((resolve, reject) => {
      this.accept = resolve;
      this.fail = reject;
    });
  }
  async receive(raw: string, socket: WebSocket): Promise<void> {
    const event = JSON.parse(raw) as Frame;
    if (event.op === 10) {
      this.startHeartbeat(socket, Number(event.d?.heartbeat_interval));
      socket.send(
        JSON.stringify({
          op: 2,
          d: {
            token: this.token,
            intents: 37377,
            properties: { os: process.platform, browser: 'Topos', device: 'Topos' },
          },
        }),
      );
    } else if (event.op === 11) {
      this.acknowledged = true;
    } else if (event.op === 1) {
      this.ping(socket);
    } else if (event.op === 7 || event.op === 9) {
      socket.close();
    } else if (event.t === 'READY') {
      this.accept();
    } else if (event.t === 'MESSAGE_CREATE') {
      await this.message(event.d ?? {});
    }
    if (typeof event.s === 'number') {
      this.sequence = event.s;
    }
  }
  async wait(socket: WebSocket, signal: AbortSignal, disconnected: () => void): Promise<void> {
    const close = () => {
      clearInterval(this.heartbeat);
      this.fail(new Error('CONNECTOR_GATEWAY_DISCONNECTED'));
      disconnected();
    };
    socket.addEventListener('close', close, { once: true });
    const abort = () => socket.close();
    signal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(() => {
      this.fail(new Error('CONNECTOR_GATEWAY_TIMEOUT'));
      socket.close();
    }, 15_000);
    try {
      await this.initialized;
      signal.throwIfAborted();
    } catch (error) {
      socket.close();
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    socket.addEventListener('close', () => signal.removeEventListener('abort', abort), {
      once: true,
    });
  }
  private startHeartbeat(socket: WebSocket, interval: number): void {
    if (!Number.isFinite(interval) || interval < 100 || interval > 300_000) {
      throw new Error('CONNECTOR_HEARTBEAT_INVALID');
    }
    clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (!this.acknowledged) {
        socket.close();
        return;
      }
      this.acknowledged = false;
      this.ping(socket);
    }, interval);
  }
  private ping(socket: WebSocket): void {
    socket.send(JSON.stringify({ op: 1, d: this.sequence }));
  }
  private async message(data: Record<string, unknown>): Promise<void> {
    const author = data.author as { id?: string; bot?: boolean } | undefined;
    if (!author?.id || author.bot || typeof data.content !== 'string' || !data.content) {
      return;
    }
    const mentions = data.mentions as { id: string }[] | undefined;
    await this.push({
      id: String(data.id),
      sender: author.id,
      conversation: String(data.channel_id),
      text: data.content,
      group: typeof data.guild_id === 'string',
      mentioned: mentions?.some((one) => one.id === this.botId) ?? false,
      context: String(data.id),
    });
  }
}

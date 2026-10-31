import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type AiBot from '@wecom/aibot-node-sdk';
import {
  DeliveryError,
  type ConnectorAdapter,
  type ConnectorDefinition,
  type Credential,
  type InboundMessage,
} from '@topos/plugin-assistant-channels';
import { WECOM_ICON } from './icon.js';

interface Client {
  connect(): unknown;
  disconnect(): void;
  on(event: string, listener: (value: unknown) => void): unknown;
  sendMessage(
    target: string,
    body: { msgtype: 'markdown'; markdown: { content: string } },
  ): Promise<unknown>;
}
interface Channel {
  active: boolean;
  client: Client;
  ready: Promise<void>;
  messages: InboundMessage[];
  pending?: { messages: InboundMessage[]; cursor: string } | undefined;
  wake?: (() => void) | undefined;
}
const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
const DEFINITION: ConnectorDefinition = {
  id: 'wecom',
  name: '企业微信',
  description: '连接智能机器人，接收私聊与群内提及，将结果回复给允许的成员或群。',
  auth: 'credentials',
  icon: WECOM_ICON,
  setup: {
    title: '接入企业微信智能机器人',
    instructions: '在企业微信智能机器人的 API 模式配置中获取凭据。凭据仅由本机宿主保存。',
    credentialFields: [
      { key: 'botId', label: '机器人 ID', secret: false, required: true },
      { key: 'secret', label: '机器人 Secret', secret: true, required: true },
    ],
    senderMode: 'allowlist',
  },
  capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: true },
};
// 认证要走一次真实网络往返，超时必须显式给出；缺省参数会退化成 0 毫秒并让每次连接立刻失败。
const AUTHENTICATION_TIMEOUT_MS = 15_000;
function objectOf(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
}

// 用到才载入：SDK 的依赖树很大，而没配置这个渠道的用户永远走不到这里。工厂是同步接口。
const require = createRequire(import.meta.url);

export function createWecomAdapter(
  factory: (credential: Credential) => Client = (credential) =>
    new (require('@wecom/aibot-node-sdk') as typeof AiBot).WSClient({
      botId: credential.botId ?? '',
      secret: credential.secret ?? '',
      logger,
    }) as unknown as Client,
): ConnectorAdapter {
  const channels = new Map<string, Channel>();
  const keyOf = (credential: Credential): string =>
    createHash('sha256').update(JSON.stringify(credential)).digest('hex');
  const channelOf = (credential: Credential): Channel => {
    if (!credential.botId || !credential.secret) {
      throw new Error('请填写机器人 ID 和 Secret。');
    }
    const key = keyOf(credential);
    const existing = channels.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const channel = createChannel(factory(credential), () => {
      channels.delete(key);
    });
    channels.set(key, channel);
    channel.client.connect();
    return channel;
  };
  return adapterOf(channels, keyOf, channelOf);
}

function adapterOf(
  channels: Map<string, Channel>,
  keyOf: (credential: Credential) => string,
  channelOf: (credential: Credential) => Channel,
): ConnectorAdapter {
  return {
    definition: DEFINITION,
    textLimit: 4000,
    authorize: async (id, credential, signal) => {
      const channel = channelOf(credential);
      await abortable(channel.ready, signal);
      return {
        state: {
          id,
          provider: 'wecom',
          status: 'confirmed',
          account: credential.botId ?? '',
          expiresAt: Date.now() + 300_000,
        },
        poll: async () => ({ status: 'confirmed', credential, account: credential.botId ?? '' }),
        close: () => undefined,
      };
    },
    receive: async (credential, cursor, signal) => {
      const channel = channelOf(credential);
      await abortable(channel.ready, signal);
      if (channel.pending !== undefined) {
        if (cursor !== channel.pending.cursor) {
          return channel.pending;
        }
        channel.pending = undefined;
      }
      if (channel.messages.length === 0) {
        await abortable(
          new Promise<void>((resolve) => {
            channel.wake = resolve;
          }),
          signal,
        );
      }
      channel.wake = undefined;
      channel.pending = { messages: channel.messages.splice(0), cursor: randomUUID() };
      return channel.pending;
    },
    send: async (credential, target, text, _context, signal) => {
      const channel = channelOf(credential);
      try {
        await abortable(channel.ready, signal);
      } catch {
        throw new DeliveryError('retryable');
      }
      let result;
      try {
        result = objectOf(
          await abortable(
            channel.client.sendMessage(target.conversation, {
              msgtype: 'markdown',
              markdown: { content: text },
            }),
            signal,
          ),
        );
      } catch (error: unknown) {
        const acknowledgement = objectOf(error);
        if (acknowledgement.errcode !== undefined && acknowledgement.errcode !== 0) {
          throw new DeliveryError('failed');
        }
        throw new DeliveryError('uncertain');
      }
      if (result.errcode !== undefined && result.errcode !== 0) {
        throw new DeliveryError('failed');
      }
    },
    close: (credential) => {
      const key = keyOf(credential);
      const channel = channels.get(key);
      if (channel !== undefined) {
        channel.active = false;
        channel.wake?.();
        channel.client.disconnect();
      }
      channels.delete(key);
    },
  };
}
function messageOf(frame: unknown): InboundMessage | undefined {
  const body = objectOf(objectOf(frame).body);
  const sender = objectOf(body.from).userid;
  const text = objectOf(body.text).content;
  const group = body.chattype === 'group';
  if (
    typeof body.msgid !== 'string' ||
    typeof sender !== 'string' ||
    typeof text !== 'string' ||
    (group && typeof body.chatid !== 'string')
  ) {
    return undefined;
  }
  // 官方智能机器人群回调只包含提及机器人的消息；不把普通群历史当任务。
  return {
    id: body.msgid,
    sender,
    conversation: group ? String(body.chatid) : sender,
    text,
    group,
    mentioned: group,
    receivedAt: Date.now(),
  };
}
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      reject(new Error('连接已停止。'));
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    void promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', abort);
    });
  });
}

function createChannel(client: Client, onFailure: () => void): Channel {
  const channel: Channel = { active: true, client, messages: [], ready: Promise.resolve() };
  channel.ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('企业微信认证超时，请检查机器人配置。'));
    }, AUTHENTICATION_TIMEOUT_MS);
    client.on('authenticated', () => {
      clearTimeout(timer);
      resolve();
    });
    client.on('error', () => {
      clearTimeout(timer);
      reject(new Error('企业微信连接失败，请检查机器人配置。'));
    });
  });
  void channel.ready.catch(() => {
    client.disconnect();
    onFailure();
  });
  client.on('message.text', (frame) => {
    const message = messageOf(frame);
    if (channel.active && message !== undefined && channel.messages.length < 100) {
      channel.messages.push(message);
      channel.wake?.();
    }
  });
  return channel;
}

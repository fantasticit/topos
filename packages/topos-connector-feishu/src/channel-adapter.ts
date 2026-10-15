import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  ConnectorAdapter,
  ConnectorAdapterContext,
  ConnectorDefinition,
  ConnectorProvider,
  Credential,
} from '@topos/plugin-assistant-channels';
import { FEISHU_ICON } from './channel-icon.js';
import { authorizeFeishu } from './channel-auth.js';
import { feishuMessageOf } from './channel-message.js';
import { feishuQueue, type ChannelDocuments } from './channel-queue.js';
import { createFeishuTransport, type FeishuTransport } from './channel-transport.js';

export const FEISHU_CHANNEL_DEFINITION: ConnectorDefinition = {
  id: 'feishu',
  icon: FEISHU_ICON,
  name: '飞书集成',
  description: '通过飞书机器人向助理发送任务，在私聊或提及机器人的群会话中接收回复。',
  auth: 'qr',
  setup: {
    title: '接入飞书机器人',
    instructions:
      '使用飞书扫描二维码，在手机端创建并确认机器人。绑定后，扫码账号可向此助理发送任务并接收回复。',
    credentialFields: [],
    senderMode: 'authenticated-account',
  },
  capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: true },
};

export const feishuChannelProvider: ConnectorProvider = Object.freeze({
  version: '1.0.0',
  definition: FEISHU_CHANNEL_DEFINITION,
  createAdapter(context: ConnectorAdapterContext) {
    if (context.documents === undefined || context.documentNamespace === undefined) {
      throw new Error('飞书消息通道缺少文档存储上下文。');
    }
    return createFeishuAdapter(context.documents, context.documentNamespace);
  },
});

export function createFeishuAdapter(
  docs: ChannelDocuments,
  documentNamespace: string,
  factory: (credential: Credential) => FeishuTransport = createFeishuTransport,
  fetcher: typeof fetch = fetch,
): ConnectorAdapter {
  const channels = new Map<
    string,
    {
      transport: FeishuTransport;
      queue: ReturnType<typeof feishuQueue>;
      ready?: Promise<void>;
      detach?: () => void;
    }
  >();
  const channelOf = (credential: Credential) => {
    if (!credential.appId?.trim() || !credential.appSecret?.trim()) {
      throw new Error('请填写飞书应用的 App ID 和 App Secret。');
    }
    const key = keyOf(credential);
    let channel = channels.get(key);
    if (channel === undefined) {
      channel = {
        transport: factory(credential),
        queue: feishuQueue(docs, `${documentNamespace}/feishu/${key}.json`),
      };
      channels.set(key, channel);
    }
    return channel;
  };
  return {
    definition: FEISHU_CHANNEL_DEFINITION,
    textLimit: 4000,
    authorize: (id, _credential, signal) => authorizeFeishu(fetcher, id, signal),
    receive: async (credential, cursor, signal) => {
      signal.throwIfAborted();
      const channel = channelOf(credential);
      try {
        channel.transport.check();
      } catch (error) {
        channel.detach?.();
        channel.transport.close();
        channels.delete(keyOf(credential));
        throw error;
      }
      channel.ready ??= (async () => {
        const close = () => {
          channel.transport.close();
          channels.delete(keyOf(credential));
        };
        signal.addEventListener('abort', close, { once: true });
        channel.detach = () => signal.removeEventListener('abort', close);
        const botId = await channel.transport.identity(signal);
        await channel.transport.listen(async (event) => {
          const message = feishuMessageOf(event, botId);
          if (message !== undefined) {
            await channel.queue.push(message);
          }
        }, signal);
      })().catch((error: unknown) => {
        channel.detach?.();
        channel.transport.close();
        channels.delete(keyOf(credential));
        throw error;
      });
      await channel.ready;
      const batch = await channel.queue.read(cursor);
      if (batch.messages.length === 0) {
        await delay(500, undefined, { signal });
      }
      return batch;
    },
    send: async (credential, target, text, _context, signal) => {
      await channelOf(credential).transport.send(target.conversation, text, signal);
    },
    close: (credential) => {
      channels.get(keyOf(credential))?.detach?.();
      channels.get(keyOf(credential))?.transport.close();
      channels.delete(keyOf(credential));
    },
  };
}

const keyOf = (credential: Credential): string =>
  createHash('sha256')
    .update(JSON.stringify([credential.appId, credential.appSecret]))
    .digest('hex');

import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { ConnectorAdapter, ConnectorDefinition, Credential } from '@topos/plugin-connectors';
import { feishuMessageOf } from './feishu-message.js';
import { feishuQueue, type ChannelDocuments } from './feishu-queue.js';
import { createFeishuTransport, type FeishuTransport } from './feishu-transport.js';

export const FEISHU_CHANNEL_DEFINITION: ConnectorDefinition = {
  id: 'feishu',
  name: '飞书集成',
  description: '通过飞书机器人向助理发送任务，在私聊或提及机器人的群会话中接收回复。',
  auth: 'credentials',
  setup: {
    title: '接入飞书机器人',
    instructions:
      '创建企业自建应用并启用机器人，订阅接收消息事件，选择长连接接收方式并发布应用。允许成员请填写 Open ID；群会话还需填写群 ID。',
    credentialFields: [
      { key: 'appId', label: 'App ID', secret: false, required: true },
      { key: 'appSecret', label: 'App Secret', secret: true, required: true },
    ],
    senderMode: 'allowlist',
  },
  capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: true },
};

export function createFeishuAdapter(
  docs: ChannelDocuments,
  userId: string,
  factory: (credential: Credential) => FeishuTransport = createFeishuTransport,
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
        queue: feishuQueue(docs, `users/${userId}/channels/feishu/${key}.json`),
      };
      channels.set(key, channel);
    }
    return channel;
  };
  return {
    definition: FEISHU_CHANNEL_DEFINITION,
    textLimit: 4000,
    authorize: async (id, credential, signal) => {
      const transport = factory(credential);
      try {
        const account = await transport.identity(signal);
        return {
          state: {
            id,
            provider: 'feishu',
            status: 'confirmed',
            account,
            expiresAt: Date.now() + 300_000,
          },
          poll: async () => ({ status: 'confirmed', credential, account }),
          close: () => transport.close(),
        };
      } finally {
        transport.close();
      }
    },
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

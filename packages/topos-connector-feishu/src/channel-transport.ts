import type { Client, WSClient } from '@larksuiteoapi/node-sdk';
import { DeliveryError, type Credential } from '@topos/plugin-assistant-channels';

export interface FeishuTransport {
  identity(signal: AbortSignal): Promise<string>;
  listen(onMessage: (event: unknown) => Promise<void>, signal: AbortSignal): Promise<void>;
  send(chatId: string, text: string, signal: AbortSignal): Promise<void>;
  check(): void;
  close(): void;
}

// SDK 调试输出包含事件正文；只通过运行时去敏诊断报告连接失败。
const logger = {
  error: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  debug: () => undefined,
  trace: () => undefined,
};

function once<T>(load: () => T): () => T {
  let loaded: { readonly value: T } | undefined;
  return () => (loaded ??= { value: load() }).value;
}

export function createFeishuTransport(credential: Credential): FeishuTransport {
  // 用到才载入：SDK 的依赖树很大，而没配置这个渠道的用户永远走不到这里。
  const sdk = once(() => import('@larksuiteoapi/node-sdk'));
  const optionsOf = async () => ({
    appId: credential.appId ?? '',
    appSecret: credential.appSecret ?? '',
    domain: (await sdk()).Domain.Feishu,
    logger,
  });
  const client = once<Promise<Client>>(async () => new (await sdk()).Client(await optionsOf()));
  let socket: WSClient | undefined;
  let failure: Error | undefined;
  return {
    identity: async (signal) => {
      const result = await (
        await client()
      ).request<{ code?: number; bot?: { open_id?: string } }>({
        method: 'GET',
        url: 'https://open.feishu.cn/open-apis/bot/v3/info',
        timeout: 15_000,
        signal,
      });
      if (result.code !== 0 || !result.bot?.open_id) {
        throw new Error('飞书机器人验证失败，请检查应用凭据、机器人能力与发布状态。');
      }
      return result.bot.open_id;
    },
    listen: async (onMessage, signal) => {
      const { WSClient: Socket, EventDispatcher } = await sdk();
      const options = await optionsOf();
      return new Promise<void>((resolve, reject) => {
        const clean = (): void => {
          clearTimeout(timer);
          signal.removeEventListener('abort', fail);
        };
        const fail = (): void => {
          clean();
          failure = new Error('飞书长连接未就绪，请检查事件订阅的长连接模式。');
          socket?.close({ force: true });
          reject(failure);
        };
        const timer = setTimeout(fail, 15_000);
        if (signal.aborted) {
          fail();
          return;
        }
        signal.addEventListener('abort', fail, { once: true });
        socket = new Socket({
          ...options,
          onReady: () => {
            failure = undefined;
            clean();
            resolve();
          },
          onError: () => {
            clean();
            fail();
          },
        });
        void socket
          .start({
            eventDispatcher: new EventDispatcher({}).register({
              'im.message.receive_v1': onMessage,
            }),
          })
          .catch(() => {
            clean();
            fail();
          });
      });
    },
    send: async (chatId, text, signal) => {
      let response;
      try {
        response = await (
          await client()
        ).request<{ code?: number }>({
          method: 'POST',
          url: 'https://open.feishu.cn/open-apis/im/v1/messages',
          params: { receive_id_type: 'chat_id' },
          data: { receive_id: chatId, msg_type: 'text', content: JSON.stringify({ text }) },
          timeout: 15_000,
          signal,
        });
      } catch {
        throw new DeliveryError('uncertain');
      }
      if (response.code !== 0) {
        throw new DeliveryError('failed');
      }
    },
    check: () => {
      if (failure !== undefined) {
        throw failure;
      }
    },
    close: () => socket?.close({ force: true }),
  };
}

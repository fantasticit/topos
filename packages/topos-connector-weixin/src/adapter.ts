import { randomUUID } from 'node:crypto';
import {
  ConnectorAuthenticationError,
  DeliveryError,
  type ConnectorAdapter,
  type InboundMessage,
} from '@topos/plugin-connectors';
import { authorize } from './auth.js';
import { BASE_URL, objectOf, request } from './http.js';
import { WEIXIN_ICON } from './icon.js';

export function createWeixinAdapter(fetcher: typeof fetch = fetch): ConnectorAdapter {
  return {
    definition: {
      id: 'weixin',
      name: '微信',
      description: '通过微信 ClawBot 私聊接收任务，并将结果回复给绑定的本人账号。',
      auth: 'qr',
      icon: WEIXIN_ICON,
      setup: {
        title: '接入微信 ClawBot',
        instructions: '获取二维码后，使用微信扫码并按提示完成授权。',
        credentialFields: [],
        verificationCodeLabel: '微信验证码',
        senderMode: 'authenticated-account',
      },
      capabilities: {
        receiveTasks: true,
        reply: true,
        sendProactive: 'conditional',
        groups: false,
      },
    },
    textLimit: 2000,
    authorize: (id, _credential, signal) => authorize(fetcher, id, signal),
    receive: async (credential, cursor, signal) => {
      const result = await request(
        fetcher,
        credential.baseUrl ?? BASE_URL,
        'ilink/bot/getupdates',
        signal,
        { get_updates_buf: cursor },
        credential.token,
      );
      if (result.errcode === -14 || result.ret === -14) {
        throw new ConnectorAuthenticationError();
      }
      if (
        (result.ret !== undefined && result.ret !== 0) ||
        (result.errcode !== undefined && result.errcode !== 0)
      ) {
        throw new Error('微信接收失败，请检查账号授权。');
      }
      return {
        cursor: typeof result.get_updates_buf === 'string' ? result.get_updates_buf : cursor,
        messages: Array.isArray(result.msgs) ? result.msgs.flatMap(messageOf) : [],
      };
    },
    send: async (credential, target, text, context, signal) => {
      if (context === undefined || context === '') {
        throw new DeliveryError('waiting-user');
      }
      let result;
      try {
        result = await request(
          fetcher,
          credential.baseUrl ?? BASE_URL,
          'ilink/bot/sendmessage',
          signal,
          {
            msg: {
              from_user_id: '',
              to_user_id: target.sender,
              client_id: randomUUID(),
              message_type: 2,
              message_state: 2,
              context_token: context,
              item_list: [{ type: 1, text_item: { text } }],
            },
          },
          credential.token,
        );
      } catch {
        throw new DeliveryError('uncertain');
      }
      if (result.ret !== undefined && result.ret !== 0) {
        throw new DeliveryError('waiting-user');
      }
    },
  };
}
function messageOf(raw: unknown): InboundMessage[] {
  const value = objectOf(raw);
  if (
    value.message_type !== 1 ||
    typeof value.from_user_id !== 'string' ||
    (typeof value.message_id !== 'string' && typeof value.message_id !== 'number')
  ) {
    return [];
  }
  const text = Array.isArray(value.item_list)
    ? value.item_list
        .flatMap((rawItem) => {
          const item = objectOf(rawItem);
          const content = objectOf(item.text_item).text;
          return item.type === 1 && typeof content === 'string' ? [content] : [];
        })
        .join('\n')
    : '';
  if (text === '') {
    return [];
  }
  return [
    {
      id: String(value.message_id),
      sender: value.from_user_id,
      conversation: value.from_user_id,
      text,
      group: false,
      ...(typeof value.context_token === 'string' ? { context: value.context_token } : {}),
      ...(typeof value.create_time_ms === 'number' ? { receivedAt: value.create_time_ms } : {}),
    },
  ];
}

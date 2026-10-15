import { randomUUID } from 'node:crypto';
import {
  ConnectorAuthenticationError,
  DeliveryError,
  type ConnectorAdapter,
  type ConnectorAdapterContext,
  type ConnectorAttachment,
  type InboundMessage,
} from '@topos/plugin-assistant-channels';
import { authorize } from './auth.js';
import { BASE_URL, objectOf, request } from './http.js';
import { WEIXIN_ICON } from './icon.js';
import { outboundItems, receiveAttachments } from './media.js';

export function createWeixinAdapter(
  fetcher: typeof fetch = fetch,
  context?: ConnectorAdapterContext,
): ConnectorAdapter {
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
        media: {
          inbound: ['image', 'audio', 'video', 'file'],
          outbound: ['image', 'video', 'file'],
        },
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
      const messages = Array.isArray(result.msgs)
        ? (
            await Promise.all(result.msgs.map((raw) => messageOf(raw, context, fetcher, signal)))
          ).flat()
        : [];
      return {
        cursor: typeof result.get_updates_buf === 'string' ? result.get_updates_buf : cursor,
        messages,
      };
    },
    send: sender(fetcher, context),
  };
}

function sender(fetcher: typeof fetch, context: ConnectorAdapterContext | undefined) {
  const send: ConnectorAdapter['send'] = async (
    credential,
    target,
    text,
    replyContext,
    signal,
    attachments = [],
  ) => {
    if (replyContext === undefined || replyContext === '') {
      throw new DeliveryError('waiting-user');
    }
    let mediaItems: Record<string, unknown>[];
    try {
      mediaItems = await outboundItems(credential, target, attachments, context, fetcher, signal);
    } catch {
      throw new DeliveryError('retryable');
    }
    const items = [...(text === '' ? [] : [{ type: 1, text_item: { text } }]), ...mediaItems];
    /*
     * **一次 `send` 里发出去的条目收不回来。**
     *
     * 文字与每个附件各是一次请求，而投递进度只记在引擎的分片粒度上，表达不了
     * 「前两条成功、第三条失败」。所以只要已经发出去过一条，后面任何失败都只能
     * 报**结果不确定**——报 `failed` 的话，用户一点重试，前面那几条会在对方
     * 会话里再出现一次。
     */
    const uncertainAfter = (sent: number, kind: 'failed' | 'uncertain'): never => {
      throw new DeliveryError(sent > 0 ? 'uncertain' : kind);
    };
    for (const [index, item] of items.entries()) {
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
              context_token: replyContext,
              item_list: [item],
            },
          },
          credential.token,
        );
      } catch {
        throw new DeliveryError('uncertain');
      }
      if (result.errcode === -14 || result.ret === -14) {
        /*
         * 令牌失效走重新授权，与 `receive` 同一条判定；当成普通失败只会白耗重试次数。
         * `index > 0` 时同时报出"已经发出去一部分"——否则重新授权之后的那一次重试
         * 会把前面发成功的原样再发一遍。
         */
        throw new ConnectorAuthenticationError(index > 0);
      }
      if (
        (result.ret !== undefined && result.ret !== 0) ||
        (result.errcode !== undefined && result.errcode !== 0)
      ) {
        uncertainAfter(index, 'failed');
      }
    }
  };
  return send;
}
const ATTACHMENTS_LOST_NOTE =
  '（系统说明：对方发来的附件没有下载成功，本条消息不含附件内容。请告知对方重新发送。）';

async function messageOf(
  raw: unknown,
  context: ConnectorAdapterContext | undefined,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<InboundMessage[]> {
  const value = objectOf(raw);
  if (
    value.message_type !== 1 ||
    typeof value.from_user_id !== 'string' ||
    (typeof value.message_id !== 'string' && typeof value.message_id !== 'number')
  ) {
    return [];
  }
  const items = Array.isArray(value.item_list) ? value.item_list : [];
  const text = items
    .flatMap((rawItem) => {
      const item = objectOf(rawItem);
      const content = objectOf(item.text_item).text;
      const voiceText = objectOf(item.voice_item).text;
      if (item.type === 1 && typeof content === 'string') {
        return [content];
      }
      return item.type === 3 && typeof voiceText === 'string' ? [voiceText] : [];
    })
    .join('\n');
  const attachments: ConnectorAttachment[] = await receiveAttachments(
    items,
    context,
    fetcher,
    signal,
  );
  const mediaReceived = items.some((rawItem) =>
    [2, 3, 4, 5].includes(Number(objectOf(rawItem).type)),
  );
  // 附件没下载成功不是对方说的话：正文留空，另以系统说明交代，模型才不会把提示当成对方的请求。
  const attachmentsLost = mediaReceived && attachments.length === 0;
  if (text === '' && attachments.length === 0 && !attachmentsLost) {
    return [];
  }
  return [
    {
      id: String(value.message_id),
      sender: value.from_user_id,
      conversation: value.from_user_id,
      text,
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(attachmentsLost ? { systemNote: ATTACHMENTS_LOST_NOTE } : {}),
      group: false,
      ...(typeof value.context_token === 'string' ? { context: value.context_token } : {}),
      ...(typeof value.create_time_ms === 'number' ? { receivedAt: value.create_time_ms } : {}),
    },
  ];
}

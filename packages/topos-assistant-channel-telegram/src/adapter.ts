import {
  channelJson,
  confirmedAuth,
  ConnectorAuthenticationError,
  type ConnectorAdapter,
  type Credential,
  type InboundMessage,
} from '@topos/plugin-assistant-channels/transport';
import { DEFINITION } from './definition.js';
interface Update {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; is_bot?: boolean };
    chat: { id: number; type: string };
    text?: string;
    entities?: { type: string; offset: number; length: number }[];
    date?: number;
  };
}
export function createAdapter(
  _context?: unknown,
  fetchImpl: typeof fetch = fetch,
): ConnectorAdapter {
  const names = new Map<string, string>();
  const request = async (
    credential: Credential,
    method: string,
    body: unknown,
    signal: AbortSignal,
    sending = false,
  ) => {
    const token = credential.token;
    if (!token || !/^\d+:[a-zA-Z0-9_-]+$/.test(token)) {
      throw new ConnectorAuthenticationError();
    }
    const result = await channelJson(
      fetchImpl,
      `https://api.telegram.org/bot${token}/${method}`,
      body,
      {},
      signal,
      sending,
    );
    if (result.ok !== true) {
      throw new ConnectorAuthenticationError();
    }
    return result.result;
  };
  return {
    definition: DEFINITION,
    textLimit: 4000,
    async authorize(id, credential, signal) {
      const account = (await request(credential, 'getMe', {}, signal)) as {
        id: number;
        username?: string;
      };
      if (!Number.isSafeInteger(account.id)) {
        throw new ConnectorAuthenticationError();
      }
      names.set(credential.token!, account.username ?? '');
      return confirmedAuth(id, DEFINITION.id, credential, String(account.id));
    },
    async receive(credential, cursor, signal) {
      const offset = cursor === '' ? 0 : Number(cursor);
      if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new Error('CONNECTOR_CURSOR_INVALID');
      }
      const updates = (await request(
        credential,
        'getUpdates',
        { offset, timeout: 25, limit: 100, allowed_updates: ['message'] },
        signal,
      )) as Update[];
      if (!Array.isArray(updates)) {
        throw new Error('CONNECTOR_RESPONSE_INVALID');
      }
      const messages = updates.flatMap((update) =>
        messageOf(update, names.get(credential.token!) ?? ''),
      );
      return {
        messages,
        cursor: String(
          updates.reduce((next, update) => Math.max(next, update.update_id + 1), offset),
        ),
      };
    },
    async send(credential, target, text, context, signal, attachments) {
      if (attachments?.length) {
        throw new Error('CONNECTOR_MEDIA_UNSUPPORTED');
      }
      await request(
        credential,
        'sendMessage',
        {
          chat_id: target.conversation,
          text,
          ...(context && /^\d+$/.test(context)
            ? { reply_parameters: { message_id: Number(context) } }
            : {}),
        },
        signal,
        true,
      );
    },
    close(credential) {
      names.delete(credential.token ?? '');
    },
  };
}
function messageOf(update: Update, username: string): InboundMessage[] {
  const message = update.message;
  if (!message?.from || message.from.is_bot || !message.text) {
    return [];
  }
  const group = message.chat.type !== 'private';
  const mentioned =
    message.entities?.some(
      (entity) =>
        entity.type === 'mention' &&
        message.text!.slice(entity.offset, entity.offset + entity.length).toLowerCase() ===
          `@${username.toLowerCase()}`,
    ) ?? false;
  return [
    {
      id: String(update.update_id),
      sender: String(message.from.id),
      conversation: String(message.chat.id),
      text: message.text,
      group,
      mentioned,
      context: String(message.message_id),
      ...(message.date === undefined ? {} : { receivedAt: message.date * 1000 }),
    },
  ];
}
